import { components, internal } from './_generated/api';
import { mutation, type MutationCtx } from './_generated/server';
import { setupConvexAuth } from '@convex-dev/auth/server';
import {
  setupUsernamePassword,
  type SignUpResult,
} from '@convex-dev/auth/methods/username-password/server';
import { ConvexError, v } from 'convex/values';
import { province } from './schema';
import { profileProblem } from '../packages/core/src/profile';

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

// Email is the case-insensitive login identifier. It is not proof of mailbox ownership.
const passwordMethod = setupUsernamePassword(auth, {
  component: components.authPassword,
  usernameComponent: components.authUsername,
}).attachUserCallbacks({ createUser: internal.users.createUser });
export const { signInWithUsernamePassword, changePassword } = passwordMethod;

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

export const signUp = mutation({
  args: { email: v.string(), fullName: v.string(), province, password: v.string() },
  handler: async (ctx, args): Promise<SignUpResult> => {
    const email = args.email.trim().toLowerCase();
    const fullName = args.fullName.trim();
    const issue = profileProblem(email, fullName, args.province);
    if (issue) throw new ConvexError(issue);
    const result = await register(ctx, { username: email, password: args.password });
    if (result.status === 'complete') {
      const id = ctx.db.normalizeId('users', result.tokens.userId);
      if (!id) throw Error('Invalid account.');
      await ctx.db.patch('users', id, { fullName, province: args.province });
    }
    return result;
  },
});
