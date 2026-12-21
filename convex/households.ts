import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { province } from './schema';
import type { Doc, Id } from './_generated/dataModel';

// A household lets people see each other's hours, pay and taxes together and
// share a budget. Anyone with the invite code can join, and any member can
// leave. The person who created it can rename it, change the code and remove
// members.

const MAX_MEMBERS = 12;
const MAX_NAME = 40;
// No 0/O or 1/I/L, so codes read clearly when shared aloud.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export async function requireUser(ctx: QueryCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError('Sign in to continue.');
  return userId;
}

export async function membership(ctx: QueryCtx, userId: Id<'users'>) {
  return ctx.db
    .query('members')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
}

/** True when `other` is the caller or shares the caller's household. */
export async function canView(ctx: QueryCtx, userId: Id<'users'>, other: Id<'users'>) {
  if (userId === other) return true;
  const [mine, theirs] = await Promise.all([membership(ctx, userId), membership(ctx, other)]);
  return !!mine && !!theirs && mine.householdId === theirs.householdId;
}

function cleanName(name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new ConvexError('Enter a household name.');
  if (trimmed.length > MAX_NAME) throw new ConvexError(`Use at most ${MAX_NAME} characters.`);
  return trimmed;
}

async function newCode(ctx: MutationCtx) {
  for (;;) {
    let code = '';
    for (let i = 0; i < 8; i++) code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    const taken = await ctx.db
      .query('households')
      .withIndex('by_code', (q) => q.eq('code', code))
      .unique();
    if (!taken) return code;
  }
}

async function requireOwner(ctx: MutationCtx) {
  const userId = await requireUser(ctx);
  const member = await membership(ctx, userId);
  const household = member && (await ctx.db.get('households', member.householdId));
  if (!household) throw new ConvexError('You’re not in a household.');
  if (household.owner !== userId)
    throw new ConvexError('Only the person who created the household can do this.');
  return { userId, household };
}

const memberValidator = v.object({
  userId: v.id('users'),
  fullName: v.string(),
  province,
  isMe: v.boolean(),
  isOwner: v.boolean(),
});

/** The caller's household and its members, or null. */
export const mine = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      id: v.id('households'),
      name: v.string(),
      code: v.string(),
      isOwner: v.boolean(),
      members: v.array(memberValidator),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const member = await membership(ctx, userId);
    const household = member && (await ctx.db.get('households', member.householdId));
    if (!household) return null;
    const rows = await ctx.db
      .query('members')
      .withIndex('by_household', (q) => q.eq('householdId', household._id))
      .take(MAX_MEMBERS);
    const members = await Promise.all(
      rows.map(async (row) => {
        const user = await ctx.db.get('users', row.userId);
        return {
          userId: row.userId,
          fullName: user?.fullName ?? 'Member',
          province: user?.province ?? ('AB' as const),
          isMe: row.userId === userId,
          isOwner: row.userId === household.owner,
        };
      }),
    );
    return {
      id: household._id,
      name: household.name,
      code: household.code,
      isOwner: household.owner === userId,
      members,
    };
  },
});

export const create = mutation({
  args: { name: v.string() },
  returns: v.id('households'),
  handler: async (ctx, { name }) => {
    const userId = await requireUser(ctx);
    if (await membership(ctx, userId)) throw new ConvexError('Leave your current household first.');
    const householdId = await ctx.db.insert('households', {
      name: cleanName(name),
      owner: userId,
      code: await newCode(ctx),
    });
    await ctx.db.insert('members', { householdId, userId });
    return householdId;
  },
});

export const join = mutation({
  args: { code: v.string() },
  returns: v.id('households'),
  handler: async (ctx, { code }) => {
    const userId = await requireUser(ctx);
    if (await membership(ctx, userId)) throw new ConvexError('Leave your current household first.');
    const household = await ctx.db
      .query('households')
      .withIndex('by_code', (q) => q.eq('code', code.trim().toUpperCase().replace(/[\s-]/g, '')))
      .unique();
    if (!household) throw new ConvexError('No household has that code. Check it and try again.');
    const count = (
      await ctx.db
        .query('members')
        .withIndex('by_household', (q) => q.eq('householdId', household._id))
        .take(MAX_MEMBERS)
    ).length;
    if (count >= MAX_MEMBERS) throw new ConvexError('That household is full.');
    await ctx.db.insert('members', { householdId: household._id, userId });
    return household._id;
  },
});

export const rename = mutation({
  args: { name: v.string() },
  returns: v.null(),
  handler: async (ctx, { name }) => {
    const { household } = await requireOwner(ctx);
    await ctx.db.patch('households', household._id, { name: cleanName(name) });
    return null;
  },
});

/** Replaces the invite code, so the old one stops working. */
export const resetCode = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    const { household } = await requireOwner(ctx);
    const code = await newCode(ctx);
    await ctx.db.patch('households', household._id, { code });
    return code;
  },
});

export const removeMember = mutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId, household } = await requireOwner(ctx);
    if (args.userId === userId) throw new ConvexError('Use Leave household instead.');
    const member = await membership(ctx, args.userId);
    if (member?.householdId !== household._id) return null;
    await ctx.db.delete('members', member._id);
    await unlinkAccounts(ctx, household._id, args.userId);
    return null;
  },
});

/**
 * Takes someone out of their household. If they created it, the longest-standing
 * member takes over. The last person to leave deletes it and its budget.
 */
export async function leaveHousehold(ctx: MutationCtx, userId: Id<'users'>) {
  const member = await membership(ctx, userId);
  if (!member) return;
  await ctx.db.delete('members', member._id);
  await unlinkAccounts(ctx, member.householdId, userId);
  const household = await ctx.db.get('households', member.householdId);
  if (!household) return;
  const next = await ctx.db
    .query('members')
    .withIndex('by_household', (q) => q.eq('householdId', household._id))
    .first();
  if (next) {
    if (household.owner === userId)
      await ctx.db.patch('households', household._id, { owner: next.userId });
    return;
  }
  await deleteBudget(ctx, household._id);
  for (const goal of await ctx.db
    .query('savingsGoals')
    .withIndex('by_owner', (q) => q.eq('owner', household._id))
    .take(100))
    await ctx.db.delete('savingsGoals', goal._id);
  const tax = await ctx.db
    .query('householdTax')
    .withIndex('by_household', (q) => q.eq('householdId', household._id))
    .unique();
  if (tax) await ctx.db.delete('householdTax', tax._id);
  await ctx.db.delete('households', household._id);
}

/** Stops a departing member's accounts counting toward the household's goals. */
async function unlinkAccounts(
  ctx: MutationCtx,
  householdId: Id<'households'>,
  userId: Id<'users'>,
) {
  const goals = await ctx.db
    .query('savingsGoals')
    .withIndex('by_owner', (q) => q.eq('owner', householdId))
    .take(100);
  for (const goal of goals) {
    const kept = [];
    for (const id of goal.accounts) {
      const account = await ctx.db.get('bankAccounts', id);
      if (account && account.userId !== userId) kept.push(id);
    }
    if (kept.length !== goal.accounts.length)
      await ctx.db.patch('savingsGoals', goal._id, { accounts: kept });
  }
}

/** Deletes a budget and up to a few thousand of its expenses. */
export async function deleteBudget(ctx: MutationCtx, owner: Id<'users'> | Id<'households'>) {
  const budget = await ctx.db
    .query('budgets')
    .withIndex('by_owner', (q) => q.eq('owner', owner))
    .unique();
  if (budget) await ctx.db.delete('budgets', budget._id);
  const expenses: Doc<'expenses'>[] = await ctx.db
    .query('expenses')
    .withIndex('by_owner_month', (q) => q.eq('owner', owner))
    .take(4000);
  for (const e of expenses) await ctx.db.delete('expenses', e._id);
}

export const leave = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await leaveHousehold(ctx, await requireUser(ctx));
    return null;
  },
});
