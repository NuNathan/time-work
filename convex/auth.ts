import { components, internal } from './_generated/api';
import { env, mutation, type MutationCtx } from './_generated/server';
import type { RegisteredMutation } from 'convex/server';
import { setupConvexAuth } from '@convex-dev/auth/server';
import {
  setupUsernamePassword,
  type SignUpResult,
} from '@convex-dev/auth/methods/username-password/server';
import {
  ConvexError,
  v,
  type Infer,
  type ObjectType,
  type PropertyValidators,
  type Validator,
} from 'convex/values';
import { province } from './schema';
import { mayRegister, profileProblem } from '../packages/core/src/profile';
import {
  challengeUser,
  codeError,
  finishChallenge,
  hasTwoFactor,
  startChallenge,
  verifyCode,
} from './twoFactor';

const DAY_SECONDS = 24 * 60 * 60;

// A session ends after a week without use. The apps refresh it whenever they
// are open (about once a minute), which restarts the week, so someone who
// uses Timework stays signed in. The year cap only ends sessions that have
// been in use every week for a year.
const auth = setupConvexAuth({
  component: components.auth,
  refreshInactivityTimeoutSeconds: 7 * DAY_SECONDS,
  sessionMaxLifetimeSeconds: 365 * DAY_SECONDS,
});
export const { signOut, refreshSession, isAuthenticated } = auth;

// Email is the case-insensitive login identifier. It is not proof of mailbox ownership.
const passwordMethod = setupUsernamePassword(auth, {
  component: components.authPassword,
  usernameComponent: components.authUsername,
}).attachUserCallbacks({ createUser: internal.users.createUser });
// Don't export signInWithUsernamePassword: it starts a session from the
// password alone, skipping two-step verification. Use signIn below.
export const { changePassword } = passwordMethod;

// The built-in createUser callback receives an empty profile. Keep signup and
// the profile write in one transaction, with no separate public signup route.
// Convex 1.52 exposes the registered mutation handler only at runtime.
const register = (
  passwordMethod.signUpWithUsernamePassword as unknown as {
    _handler: (
      ctx: MutationCtx,
      credentials: { username: string; password: string },
    ) => Promise<SignUpResult>;
  }
)._handler;

// SIGNUP_EMAILS, when set, limits who can create an account.
type SignUpClosed = { status: 'error'; userError: { error: 'SIGN_UP_CLOSED' } };

export const signUp = mutation({
  args: { email: v.string(), fullName: v.string(), province, password: v.string() },
  handler: async (ctx, args): Promise<SignUpResult | SignUpClosed> => {
    const email = args.email.trim().toLowerCase();
    const fullName = args.fullName.trim();
    const issue = profileProblem(email, fullName, args.province);
    if (issue) throw new ConvexError(issue);
    if (!mayRegister(email, env.SIGNUP_EMAILS)) {
      return { status: 'error', userError: { error: 'SIGN_UP_CLOSED' } };
    }
    const result = await register(ctx, { username: email, password: args.password });
    if (result.status === 'complete') {
      const id = ctx.db.normalizeId('users', result.tokens.userId);
      if (!id) throw Error('Invalid account.');
      await ctx.db.patch('users', id, { fullName, province: args.province });
    }
    return result;
  },
});

// Sign-in checks the password, then, for accounts with two-step verification,
// a code from the authenticator app or a recovery code. Convex Auth 2.1 has no
// public second-factor API yet; bindMethod is how its own methods mint
// sessions, and it is marked internal, so check this when upgrading.
const tokens = v.object({
  accessToken: v.string(),
  refreshToken: v.string(),
  refreshTokenExpiresAt: v.number(),
  userId: v.string(),
});

// The part of the internal bindMethod type used here. The published types
// leave it out.
type SignInCtx = MutationCtx & {
  convexAuth: {
    completeSignIn(args: {
      userId: string;
      profile: Record<string, never>;
      authenticatedBy: object;
    }): Promise<Infer<typeof tokens>>;
  };
};

type BindMethod = (options: { name: string; createUser: unknown }) => {
  authMutation<
    Args extends PropertyValidators,
    Returns extends Validator<any, 'required', any>,
  >(fn: {
    args: Args;
    returns: Returns;
    handler: (ctx: SignInCtx, args: ObjectType<Args>) => Promise<Infer<Returns>>;
  }): RegisteredMutation<'public', ObjectType<Args>, Promise<Infer<Returns>>>;
};

const passwordAndCode = (auth as unknown as { bindMethod: BindMethod }).bindMethod({
  name: 'passwordAndCode',
  createUser: internal.users.refuseSignUp,
});

const complete = v.object({ status: v.literal('complete'), tokens });

/** Starts a session for someone who has passed every sign-in check. */
async function completeSignIn(ctx: SignInCtx, userId: string) {
  const tokens = await ctx.convexAuth.completeSignIn({
    userId,
    profile: {},
    authenticatedBy: components.authPassword,
  });
  return { status: 'complete' as const, tokens };
}

export const signIn = passwordAndCode.authMutation({
  args: { email: v.string(), password: v.string() },
  returns: v.union(
    complete,
    // Two-step verification is on: send the challenge back with a code.
    v.object({ status: v.literal('needsCode'), challenge: v.string() }),
    v.object({
      status: v.literal('error'),
      userError: v.union(
        v.object({ error: v.literal('USER_NOT_FOUND') }),
        v.object({ error: v.literal('INVALID_CREDENTIALS') }),
        v.object({ error: v.literal('RATE_LIMITED'), retryAfterMs: v.number() }),
      ),
    }),
  ),
  handler: async (ctx, { email, password }) => {
    const userId = await ctx.runQuery(components.authUsername.public.getUserIdByUsername, {
      username: email.trim().toLowerCase(),
    });
    if (userId === null) {
      return { status: 'error' as const, userError: { error: 'USER_NOT_FOUND' as const } };
    }

    const check = await ctx.runMutation(components.authPassword.public.verifyPassword, {
      userId,
      password,
    });
    if (!check.success) {
      // Pass a rate limit through; report every other failure as a wrong password.
      const userError =
        check.userError.error === 'RATE_LIMITED'
          ? check.userError
          : { error: 'INVALID_CREDENTIALS' as const };
      return { status: 'error' as const, userError };
    }

    const id = ctx.db.normalizeId('users', userId);
    if (!id) {
      throw Error('Invalid account.');
    }
    if (await hasTwoFactor(ctx, id)) {
      return { status: 'needsCode' as const, challenge: await startChallenge(ctx, id) };
    }

    return await completeSignIn(ctx, userId);
  },
});

export const signInWithCode = passwordAndCode.authMutation({
  args: { challenge: v.string(), code: v.string() },
  returns: v.union(
    complete,
    v.object({
      status: v.literal('error'),
      // EXPIRED: the password step was too long ago. Start again.
      userError: v.union(codeError, v.object({ error: v.literal('EXPIRED') })),
    }),
  ),
  handler: async (ctx, { challenge, code }) => {
    const userId = await challengeUser(ctx, challenge);
    if (!userId) {
      return { status: 'error' as const, userError: { error: 'EXPIRED' as const } };
    }

    const error = await verifyCode(ctx, userId, code);
    if (error) {
      return { status: 'error' as const, userError: error };
    }

    await finishChallenge(ctx, userId);
    return await completeSignIn(ctx, userId);
  },
});
