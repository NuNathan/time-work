import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { internalMutation, mutation, type MutationCtx } from './_generated/server';
import { components, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { syncTables } from './schema';
import { deleteBudget, dropRequest, leaveHousehold } from './households';
import { forgetTwoFactor } from './twoFactor';
import { eraseBankData } from './bankStore';

// Rows deleted per transaction. A larger account continues in scheduled runs.
const BATCH = 500;

/**
 * Removes the account so it can't be used again: ends every session, frees
 * the username and deletes the user. Synced data is deleted in batches.
 */
async function eraseAccount(ctx: MutationCtx, userId: Id<'users'>) {
  const sessions = await ctx.runQuery(components.auth.public.listSessions, { userId });
  if (sessions.length)
    await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: sessions.map((s) => s.sessionId),
    });
  await ctx.runMutation(components.authUsername.public.deleteUsername, { userId });
  await forgetTwoFactor(ctx, userId);
  await leaveHousehold(ctx, userId);
  await dropRequest(ctx, userId);
  // Revokes bank access at Plaid and deletes every bank record.
  await eraseBankData(ctx, userId);
  await deleteBudget(ctx, userId);
  if (await ctx.db.get('users', userId)) await ctx.db.delete('users', userId);
  await eraseBatch(ctx, userId);
}

async function eraseBatch(ctx: MutationCtx, userId: Id<'users'>) {
  let left = BATCH;
  for (const table of syncTables) {
    const rows = await ctx.db
      .query(table)
      .withIndex('by_user_record', (q) => q.eq('userId', userId))
      .take(left);
    for (const row of rows) await ctx.db.delete(table, row._id);
    left -= rows.length;
    if (left === 0) {
      await ctx.scheduler.runAfter(0, internal.account.eraseData, { userId });
      return;
    }
  }
  // Transactions of deleted bank accounts that didn't fit in one go.
  const txns = await ctx.db
    .query('bankTransactions')
    .withIndex('by_user_day', (q) => q.eq('userId', userId))
    .take(left);
  for (const row of txns) await ctx.db.delete('bankTransactions', row._id);
  const imports = await ctx.db
    .query('bankImports')
    .withIndex('by_user_transaction', (q) => q.eq('userId', userId))
    .take(Math.max(0, left - txns.length));
  for (const row of imports) await ctx.db.delete('bankImports', row._id);
  if (txns.length + imports.length >= left)
    await ctx.scheduler.runAfter(0, internal.account.eraseData, { userId });
}

export const eraseData = internalMutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await eraseBatch(ctx, userId);
    return null;
  },
});

/**
 * Permanently deletes the signed-in account and everything synced to it. The
 * password is checked again, so a device left signed in can't do this alone.
 */
export const deleteAccount = mutation({
  args: { password: v.string() },
  returns: v.union(
    v.object({ deleted: v.literal(true) }),
    v.object({ deleted: v.literal(false), error: v.string() }),
  ),
  handler: async (ctx, { password }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError('Sign in to delete your account.');
    const check = await ctx.runMutation(components.authPassword.public.verifyPassword, {
      userId,
      password,
    });
    if (!check.success)
      return {
        deleted: false as const,
        error:
          check.userError.error === 'RATE_LIMITED'
            ? `Too many attempts. Try again in ${Math.ceil(check.userError.retryAfterMs / 1000)} seconds.`
            : 'That password is incorrect.',
      };
    await eraseAccount(ctx, userId);
    return { deleted: true as const };
  },
});

/**
 * For the deployment owner: deletes an account by email, for example from
 * `npx convex run account:deleteByEmail '{"email":"..."}'`.
 */
export const deleteByEmail = internalMutation({
  args: { email: v.string() },
  returns: v.union(v.null(), v.id('users')),
  handler: async (ctx, { email }) => {
    const userId = await ctx.runQuery(components.authUsername.public.getUserIdByUsername, {
      // Sign-up stores emails in lowercase.
      username: email.trim().toLowerCase(),
    });
    if (userId === null) return null;
    const id = ctx.db.normalizeId('users', userId);
    if (id === null) return null;
    await eraseAccount(ctx, id);
    return id;
  },
});
