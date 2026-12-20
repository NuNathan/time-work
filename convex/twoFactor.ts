import { ConvexError, v, type Infer } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { MINUTE, RateLimiter } from '@convex-dev/rate-limiter';
import { components } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { env, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import {
  checkAppCode,
  cleanRecoveryCode,
  decryptSecret,
  encryptSecret,
  isAppCode,
  isRecoveryCode,
  newRecoveryCodes,
  newSecret,
  newToken,
  setupLink,
  sha256,
} from '../packages/core/src/two-factor';

// Only wrong codes use up the allowance, like the password check: 5 at once,
// then 1 a minute. A 6-digit code with a step of drift either way has 3 in a
// million chances per guess, and a guesser must know the password first.
const limiter = new RateLimiter(components.rateLimiter, {
  wrongTwoFactorCode: { kind: 'token bucket', rate: 1, period: MINUTE, capacity: 5 },
});

// Long enough to find the phone and open the app, short enough that a
// forgotten tab can't finish the sign-in hours later.
const CHALLENGE_MS = 10 * MINUTE;

export const codeError = v.union(
  v.object({ error: v.literal('WRONG_CODE') }),
  v.object({ error: v.literal('RATE_LIMITED'), retryAfterMs: v.number() }),
);
export type CodeError = Infer<typeof codeError>;

const failed = v.object({ ok: v.literal(false), error: codeError });
const withCodes = v.union(
  v.object({ ok: v.literal(true), recoveryCodes: v.array(v.string()) }),
  failed,
);

// The secret column holds the key encrypted with TWO_FACTOR_KEY, never the key itself.
const encrypt = (secret: string, userId: Id<'users'>) =>
  encryptSecret(secret, env.TWO_FACTOR_KEY, userId);
const decrypt = (row: Doc<'twoFactor'>) =>
  decryptSecret(row.secret, env.TWO_FACTOR_KEY, row.userId);

async function settings(ctx: QueryCtx, userId: Id<'users'>) {
  return await ctx.db
    .query('twoFactor')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
}

export async function hasTwoFactor(ctx: QueryCtx, userId: Id<'users'>) {
  return (await settings(ctx, userId))?.enabled === true;
}

async function signedIn(ctx: QueryCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new ConvexError('Sign in first.');
  }
  return userId;
}

async function rateLimited(ctx: MutationCtx, userId: Id<'users'>): Promise<CodeError | null> {
  const status = await limiter.check(ctx, 'wrongTwoFactorCode', { key: userId });
  return status.ok ? null : { error: 'RATE_LIMITED', retryAfterMs: status.retryAfter };
}

async function wrongCode(ctx: MutationCtx, userId: Id<'users'>): Promise<CodeError> {
  await limiter.limit(ctx, 'wrongTwoFactorCode', { key: userId });
  return { error: 'WRONG_CODE' };
}

/**
 * Checks a code from the authenticator app, or an unused recovery code, which
 * it then uses up. Returns null when the code is accepted. Callers must return
 * the error instead of throwing, so the rate limit and used codes are saved.
 */
export async function verifyCode(
  ctx: MutationCtx,
  userId: Id<'users'>,
  code: string,
): Promise<CodeError | null> {
  const limited = await rateLimited(ctx, userId);
  if (limited) {
    return limited;
  }

  const row = await settings(ctx, userId);
  if (!row?.enabled) {
    return await wrongCode(ctx, userId);
  }

  // The two kinds of code never look alike, so only app codes need the key.
  // Recovery codes keep working even if TWO_FACTOR_KEY is lost.
  if (isAppCode(code)) {
    const step = checkAppCode(await decrypt(row), code, row.lastStep ?? null, Date.now());
    if (step !== null) {
      await ctx.db.patch('twoFactor', row._id, { lastStep: step });
      return null;
    }
  } else if (isRecoveryCode(code)) {
    const hash = await sha256(cleanRecoveryCode(code));
    const match = await ctx.db
      .query('recoveryCodes')
      .withIndex('by_user_hash', (q) => q.eq('userId', userId).eq('hash', hash))
      .unique();
    if (match) {
      await ctx.db.delete('recoveryCodes', match._id);
      return null;
    }
  }

  return await wrongCode(ctx, userId);
}

async function deleteRecoveryCodes(ctx: MutationCtx, userId: Id<'users'>) {
  const rows = await ctx.db
    .query('recoveryCodes')
    .withIndex('by_user_hash', (q) => q.eq('userId', userId))
    .collect();
  for (const row of rows) {
    await ctx.db.delete('recoveryCodes', row._id);
  }
}

async function replaceRecoveryCodes(ctx: MutationCtx, userId: Id<'users'>) {
  await deleteRecoveryCodes(ctx, userId);
  const codes = newRecoveryCodes();
  for (const code of codes) {
    const hash = await sha256(cleanRecoveryCode(code));
    await ctx.db.insert('recoveryCodes', { userId, hash });
  }
  return codes;
}

async function deleteChallenges(ctx: MutationCtx, userId: Id<'users'>) {
  const rows = await ctx.db
    .query('signInChallenges')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  for (const row of rows) {
    await ctx.db.delete('signInChallenges', row._id);
  }
}

/** Removes two-step verification and everything that belongs to it. */
export async function forgetTwoFactor(ctx: MutationCtx, userId: Id<'users'>) {
  const row = await settings(ctx, userId);
  if (row) {
    await ctx.db.delete('twoFactor', row._id);
  }
  await deleteRecoveryCodes(ctx, userId);
  await deleteChallenges(ctx, userId);
}

/**
 * Called once the password is right. Returns a token the client sends back
 * with the code. It replaces any earlier unfinished sign-in.
 */
export async function startChallenge(ctx: MutationCtx, userId: Id<'users'>) {
  await deleteChallenges(ctx, userId);
  const token = newToken();
  await ctx.db.insert('signInChallenges', {
    userId,
    hash: await sha256(token),
    expiresAt: Date.now() + CHALLENGE_MS,
  });
  return token;
}

/** The person a sign-in token belongs to, or null if it's unknown or expired. */
export async function challengeUser(ctx: MutationCtx, token: string) {
  const hash = await sha256(token);
  const row = await ctx.db
    .query('signInChallenges')
    .withIndex('by_hash', (q) => q.eq('hash', hash))
    .unique();
  if (!row) {
    return null;
  }
  if (row.expiresAt < Date.now()) {
    await ctx.db.delete('signInChallenges', row._id);
    return null;
  }
  return row.userId;
}

export const finishChallenge = deleteChallenges;

export const status = query({
  args: {},
  // Null when signed out, so the Account page doesn't error while signing out.
  returns: v.union(v.null(), v.object({ enabled: v.boolean(), recoveryCodesLeft: v.number() })),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return null;
    }
    if (!(await hasTwoFactor(ctx, userId))) {
      return { enabled: false, recoveryCodesLeft: 0 };
    }
    const codes = await ctx.db
      .query('recoveryCodes')
      .withIndex('by_user_hash', (q) => q.eq('userId', userId))
      .take(50);
    return { enabled: true, recoveryCodesLeft: codes.length };
  },
});

/**
 * Makes a new shared key for the person to add to an authenticator app. It
 * takes effect only once `confirmSetup` gets a code made with it.
 */
export const startSetup = mutation({
  args: {},
  returns: v.object({ secret: v.string(), link: v.string() }),
  handler: async (ctx) => {
    const userId = await signedIn(ctx);
    const row = await settings(ctx, userId);
    if (row?.enabled) {
      throw new ConvexError('Two-step verification is already on.');
    }

    const secret = newSecret();
    const stored = await encrypt(secret, userId);
    if (row) {
      await ctx.db.patch('twoFactor', row._id, { secret: stored, lastStep: undefined });
    } else {
      await ctx.db.insert('twoFactor', { userId, secret: stored, enabled: false });
    }

    const email = await ctx.runQuery(components.authUsername.public.getUsername, { userId });
    return { secret, link: setupLink(secret, email ?? 'Timework') };
  },
});

/** Turns two-step verification on and returns the recovery codes, once. */
export const confirmSetup = mutation({
  args: { code: v.string() },
  returns: withCodes,
  handler: async (ctx, { code }) => {
    const userId = await signedIn(ctx);
    const row = await settings(ctx, userId);
    if (!row || row.enabled) {
      throw new ConvexError('Start setup again.');
    }

    const limited = await rateLimited(ctx, userId);
    if (limited) {
      return { ok: false as const, error: limited };
    }

    const step = checkAppCode(await decrypt(row), code, null, Date.now());
    if (step === null) {
      return { ok: false as const, error: await wrongCode(ctx, userId) };
    }

    await ctx.db.patch('twoFactor', row._id, { enabled: true, lastStep: step });
    return { ok: true as const, recoveryCodes: await replaceRecoveryCodes(ctx, userId) };
  },
});

/** Replaces the recovery codes. Takes a current code, so a device left signed in can't. */
export const renewRecoveryCodes = mutation({
  args: { code: v.string() },
  returns: withCodes,
  handler: async (ctx, { code }) => {
    const userId = await signedIn(ctx);
    const error = await verifyCode(ctx, userId, code);
    if (error) {
      return { ok: false as const, error };
    }
    return { ok: true as const, recoveryCodes: await replaceRecoveryCodes(ctx, userId) };
  },
});

/** Turns two-step verification off. Takes a current code or a recovery code. */
export const disable = mutation({
  args: { code: v.string() },
  returns: v.union(v.object({ ok: v.literal(true) }), failed),
  handler: async (ctx, { code }) => {
    const userId = await signedIn(ctx);
    const error = await verifyCode(ctx, userId, code);
    if (error) {
      return { ok: false as const, error };
    }
    await forgetTwoFactor(ctx, userId);
    return { ok: true as const };
  },
});
