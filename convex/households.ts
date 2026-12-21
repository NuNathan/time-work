import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { HOUR, RateLimiter } from '@convex-dev/rate-limiter';
import { components } from './_generated/api';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { province } from './schema';
import type { Doc, Id } from './_generated/dataModel';
import { budgetOf, MAX_MEMBERS, listMembers, membership, requireUser } from './access';

// A household lets people see each other's hours, pay and taxes together and
// share a budget. Anyone with the invite code can ask to join, and the owner
// (who created it, or took it over) lets them in or turns them down. Any
// member can leave. The owner can also rename it, change the code and remove
// members.

const MAX_NAME = 40;
// No 0/O or 1/I/L, so codes read clearly when shared aloud.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
// People waiting at once, so a leaked code can't flood the owner.
const MAX_REQUESTS = 20;

// Wrong codes only: 10 at once, then 10 an hour. A code is one of 31^8 (about
// 850 billion), so guessing one this way is hopeless, and a right guess only
// gets a request the owner has to approve.
const limiter = new RateLimiter(components.rateLimiter, {
  wrongHouseholdCode: { kind: 'token bucket', rate: 10, period: HOUR, capacity: 10 },
});

function cleanName(name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new ConvexError('Enter a household name.');
  if (trimmed.length > MAX_NAME) throw new ConvexError(`Use at most ${MAX_NAME} characters.`);
  return trimmed;
}

/** A random code of CODE_LENGTH symbols from ALPHABET, with no bias. */
function randomCode() {
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(CODE_LENGTH * 2))) {
      // 248 is the largest multiple of 31 that fits in a byte.
      if (byte < 248 && code.length < CODE_LENGTH) code += ALPHABET[byte % ALPHABET.length];
    }
  }
  return code;
}

async function newCode(ctx: MutationCtx) {
  for (;;) {
    const code = randomCode();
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

/** The caller's waiting request to join a household, if any. */
function requestOf(ctx: QueryCtx, userId: Id<'users'>) {
  return ctx.db
    .query('joinRequests')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
}

function requestsFor(ctx: QueryCtx, householdId: Id<'households'>) {
  return ctx.db
    .query('joinRequests')
    .withIndex('by_household', (q) => q.eq('householdId', householdId))
    .take(MAX_REQUESTS);
}

/** Withdraws the person's request to join a household, if they have one. */
export async function dropRequest(ctx: MutationCtx, userId: Id<'users'>) {
  const request = await requestOf(ctx, userId);
  if (request) await ctx.db.delete('joinRequests', request._id);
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
      // People waiting to join, oldest first. Only the owner sees them.
      requests: v.array(v.object({ userId: v.id('users'), fullName: v.string() })),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const member = await membership(ctx, userId);
    const household = member && (await ctx.db.get('households', member.householdId));
    if (!household) return null;
    const rows = await listMembers(ctx, household._id);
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
    const isOwner = household.owner === userId;
    const requests = isOwner
      ? await Promise.all(
          (await requestsFor(ctx, household._id)).map(async (r) => ({
            userId: r.userId,
            fullName: (await ctx.db.get('users', r.userId))?.fullName ?? 'Someone',
          })),
        )
      : [];
    return {
      id: household._id,
      name: household.name,
      code: household.code,
      isOwner,
      members,
      requests,
    };
  },
});

/** The household the caller asked to join and is waiting on, or null. */
export const pending = query({
  args: {},
  returns: v.union(v.null(), v.object({ householdName: v.string() })),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const request = await requestOf(ctx, userId);
    const household = request && (await ctx.db.get('households', request.householdId));
    return household ? { householdName: household.name } : null;
  },
});

export const create = mutation({
  args: { name: v.string() },
  returns: v.id('households'),
  handler: async (ctx, { name }) => {
    const userId = await requireUser(ctx);
    if (await membership(ctx, userId)) throw new ConvexError('Leave your current household first.');
    // Starting a household withdraws a request to join another.
    await dropRequest(ctx, userId);
    const householdId = await ctx.db.insert('households', {
      name: cleanName(name),
      owner: userId,
      code: await newCode(ctx),
    });
    await ctx.db.insert('members', { householdId, userId });
    return householdId;
  },
});

/**
 * Asks to join the household with this invite code. The owner then approves
 * or declines. A new request replaces the caller's earlier one. Returns the
 * error instead of throwing it, so a wrong code still counts toward the limit.
 */
export const join = mutation({
  args: { code: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(true), householdName: v.string() }),
    v.object({ ok: v.literal(false), error: v.string() }),
  ),
  handler: async (ctx, { code }) => {
    const userId = await requireUser(ctx);
    if (await membership(ctx, userId)) throw new ConvexError('Leave your current household first.');
    const limited = await limiter.check(ctx, 'wrongHouseholdCode', { key: userId });
    if (!limited.ok) {
      const minutes = Math.ceil(limited.retryAfter / 60_000);
      return {
        ok: false as const,
        error: `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      };
    }
    const household = await ctx.db
      .query('households')
      .withIndex('by_code', (q) => q.eq('code', code.trim().toUpperCase().replace(/[\s-]/g, '')))
      .unique();
    if (!household) {
      await limiter.limit(ctx, 'wrongHouseholdCode', { key: userId });
      return { ok: false as const, error: 'No household has that code. Check it and try again.' };
    }
    if ((await listMembers(ctx, household._id)).length >= MAX_MEMBERS)
      throw new ConvexError('That household is full.');
    const earlier = await requestOf(ctx, userId);
    if (earlier?.householdId === household._id)
      return { ok: true as const, householdName: household.name };
    if ((await requestsFor(ctx, household._id)).length >= MAX_REQUESTS)
      throw new ConvexError('Too many people are waiting to join that household. Try again later.');
    if (earlier) await ctx.db.delete('joinRequests', earlier._id);
    await ctx.db.insert('joinRequests', { householdId: household._id, userId });
    return { ok: true as const, householdName: household.name };
  },
});

/** Withdraws the caller's request to join a household. */
export const cancelRequest = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await dropRequest(ctx, await requireUser(ctx));
    return null;
  },
});

/** The request this person made to join the owner's household. */
async function requestTo(ctx: MutationCtx, householdId: Id<'households'>, userId: Id<'users'>) {
  const request = await requestOf(ctx, userId);
  if (request?.householdId !== householdId)
    throw new ConvexError('That request is gone. They may have cancelled it.');
  return request;
}

/** Lets someone who asked to join into the owner's household. */
export const approve = mutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { household } = await requireOwner(ctx);
    const request = await requestTo(ctx, household._id, args.userId);
    if (await membership(ctx, args.userId)) {
      await ctx.db.delete('joinRequests', request._id);
      throw new ConvexError('They have joined another household since asking.');
    }
    if ((await listMembers(ctx, household._id)).length >= MAX_MEMBERS)
      throw new ConvexError(`A household can have at most ${MAX_MEMBERS} members.`);
    await ctx.db.delete('joinRequests', request._id);
    await ctx.db.insert('members', { householdId: household._id, userId: args.userId });
    return null;
  },
});

/** Turns down a request to join the owner's household. */
export const decline = mutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { household } = await requireOwner(ctx);
    const request = await requestTo(ctx, household._id, args.userId);
    await ctx.db.delete('joinRequests', request._id);
    return null;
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

/** Replaces the invite code, so the old one stops working. Waiting requests stay. */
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
  const lock = await ctx.db
    .query('budgetLocks')
    .withIndex('by_household', (q) => q.eq('householdId', household._id))
    .unique();
  if (lock) await ctx.db.delete('budgetLocks', lock._id);
  for (const request of await requestsFor(ctx, household._id))
    await ctx.db.delete('joinRequests', request._id);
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
  const budget = await budgetOf(ctx, owner);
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
