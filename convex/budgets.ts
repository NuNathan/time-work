import { ConvexError, v, type Infer } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { budgetCategory, budgetIncome } from './schema';
import {
  budgetOf,
  checkAmount as checkAny,
  firstNameOf,
  memberIds,
  membership,
  ownerFor,
  requireMembership,
  requireUser,
  scope,
} from './access';
import { sharedDuplicates } from '../packages/core/src/budget';

// A personal budget belongs to the signed-in person. A household budget lists
// the costs its members share, each with a split that says what part each
// member pays. Every member can edit it, and each member's part shows in their
// own budget. Amounts are dollars per month.

const MAX_CATEGORIES = 40;
const MAX_NAME = 40;
const MAX_NOTE = 80;
const MAX_AMOUNT = 10_000_000;

const checkAmount = (amount: number, what: string) => checkAny(amount, what, MAX_AMOUNT);

/** The categories a line counts, trimmed and without repeats. */
function checkMatches(matches: string[] | undefined) {
  if (!matches) return undefined;
  if (matches.length > 40) throw new ConvexError('Choose at most 40 categories for a line.');
  const seen = new Map<string, string>();
  for (const m of matches) {
    const name = m.trim().replace(/\s+/g, ' ');
    if (!name || name.length > MAX_NAME) throw new ConvexError('Invalid category.');
    if (!seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()];
}

const budgetValidator = v.object({ income: budgetIncome, categories: v.array(budgetCategory) });
type Category = Infer<typeof budgetCategory>;

/** Checks a household item's split. Custom percents are whole and add up to 100. */
function checkSplit(split: Category['split'], members: Set<string>): Category['split'] {
  if (split?.mode !== 'custom') return split;
  const seen = new Set<string>();
  let total = 0;
  for (const s of split.shares) {
    if (!members.has(s.userId) || seen.has(s.userId))
      throw new ConvexError('A split names someone who isn’t in the household.');
    if (!Number.isInteger(s.percent) || s.percent < 0 || s.percent > 100)
      throw new ConvexError('Use whole percents from 0 to 100 in each split.');
    seen.add(s.userId);
    total += s.percent;
  }
  if (total !== 100) throw new ConvexError('Make each custom split add up to 100%.');
  return split;
}

// One person at a time edits a household's shared costs. Opening an edit
// takes the lock for LOCK_MS, and the editor's page renews it while the edit
// is open, so a closed tab frees it within two minutes. Saving releases it.
export const LOCK_MS = 2 * 60_000;

/** The lock someone other than `userId` holds on the household's shared costs, if any. */
async function heldByOther(ctx: QueryCtx, householdId: Id<'households'>, userId: Id<'users'>) {
  const lock = await ctx.db
    .query('budgetLocks')
    .withIndex('by_household', (q) => q.eq('householdId', householdId))
    .unique();
  if (!lock || lock.userId === userId || lock.until <= Date.now()) return null;
  // Someone who left the household no longer holds it.
  if ((await membership(ctx, lock.userId))?.householdId !== householdId) return null;
  return lock;
}

/**
 * Refuses a change to the household's shared costs while another member is
 * editing them. Every function that changes a household budget calls this.
 */
export async function requireUnlocked(
  ctx: QueryCtx,
  householdId: Id<'households'>,
  userId: Id<'users'>,
) {
  const lock = await heldByOther(ctx, householdId, userId);
  if (!lock) return;
  const name = await firstNameOf(ctx, lock.userId);
  throw new ConvexError(
    `${name} is editing the shared costs. You can change them once they save or close their edits.`,
  );
}

/** Counts a change to a household budget. See `version` in the schema. */
export const nextVersion = (budget: { version?: number } | null) => (budget?.version ?? 0) + 1;

async function releaseLock(ctx: MutationCtx, householdId: Id<'households'>, userId: Id<'users'>) {
  const lock = await ctx.db
    .query('budgetLocks')
    .withIndex('by_household', (q) => q.eq('householdId', householdId))
    .unique();
  if (lock?.userId === userId) await ctx.db.delete('budgetLocks', lock._id);
}

/** Who is editing the household's shared costs, and until when, or null. */
export const editor = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ userId: v.id('users'), name: v.string(), mine: v.boolean(), until: v.number() }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const member = await membership(ctx, userId);
    if (!member) return null;
    const lock = await ctx.db
      .query('budgetLocks')
      .withIndex('by_household', (q) => q.eq('householdId', member.householdId))
      .unique();
    if (!lock) return null;
    return {
      userId: lock.userId,
      name: await firstNameOf(ctx, lock.userId),
      mine: lock.userId === userId,
      until: lock.until,
    };
  },
});

/**
 * Takes or renews the lock on the household's shared costs. Returns false
 * with the editor's first name while someone else holds it.
 */
export const startEditing = mutation({
  args: {},
  returns: v.union(
    v.object({ ok: v.literal(true), until: v.number() }),
    v.object({ ok: v.literal(false), name: v.string() }),
  ),
  handler: async (ctx) => {
    const userId = await requireUser(ctx);
    const member = await requireMembership(ctx, userId);
    const other = await heldByOther(ctx, member.householdId, userId);
    if (other) return { ok: false as const, name: await firstNameOf(ctx, other.userId) };
    const until = Date.now() + LOCK_MS;
    const lock = await ctx.db
      .query('budgetLocks')
      .withIndex('by_household', (q) => q.eq('householdId', member.householdId))
      .unique();
    if (lock) await ctx.db.patch('budgetLocks', lock._id, { userId, until });
    else await ctx.db.insert('budgetLocks', { householdId: member.householdId, userId, until });
    return { ok: true as const, until };
  },
});

/** Gives up the lock, when the editor discards their edits or leaves the page. */
export const stopEditing = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const member = await membership(ctx, userId);
    if (member) await releaseLock(ctx, member.householdId, userId);
    return null;
  },
});

export const get = query({
  args: { scope },
  returns: v.union(
    v.null(),
    v.object({ ...budgetValidator.fields, version: v.number() }),
  ),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    if (args.scope === 'household' && !(await membership(ctx, userId))) return null;
    const owner = await ownerFor(ctx, userId, args.scope);
    const budget = await budgetOf(ctx, owner);
    return (
      budget && {
        income: budget.income,
        categories: budget.categories,
        version: budget.version ?? 0,
      }
    );
  },
});

export const save = mutation({
  // `version` is the household budget's version when the edit began.
  args: { scope, budget: budgetValidator, version: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const owner = await ownerFor(ctx, userId, args.scope);
    if (args.scope === 'household')
      await requireUnlocked(ctx, owner as Id<'households'>, userId);
    const { income } = args.budget;
    if (args.budget.categories.length > MAX_CATEGORIES)
      throw new ConvexError(`Use at most ${MAX_CATEGORIES} categories.`);
    const ids = new Set<string>();
    const members =
      args.scope === 'household' ? await memberIds(ctx, owner as Id<'households'>) : null;
    // Saving lines in a personal budget may name one of the person's own
    // accounts. An account that's since been disconnected is dropped.
    const accounts = new Set<string>();
    if (args.scope === 'me')
      for (const c of args.budget.categories) {
        if (!c.account || c.kind !== 'saving' || accounts.has(c.account)) continue;
        const account = await ctx.db.get('bankAccounts', c.account);
        if (account && account.userId !== userId)
          throw new ConvexError('Savings can only go into your own accounts.');
        if (account) accounts.add(c.account);
      }
    const categories = args.budget.categories.map((c) => {
      const name = c.name.trim();
      if (!name || name.length > MAX_NAME)
        throw new ConvexError(`Give each category a name of up to ${MAX_NAME} characters.`);
      if (!c.id || c.id.length > 40 || ids.has(c.id)) throw new ConvexError('Invalid category.');
      ids.add(c.id);
      const clean: Category = {
        id: c.id,
        name,
        kind: c.kind,
        amount: checkAmount(c.amount, 'monthly amount'),
      };
      // Only shared items are split.
      if (members && c.split) clean.split = checkSplit(c.split, members);
      if (c.account && c.kind === 'saving' && accounts.has(c.account)) clean.account = c.account;
      const matches = checkMatches(c.matches);
      if (matches) clean.matches = matches;
      const group = c.group?.trim();
      if (group) {
        if (group.length > MAX_NAME)
          throw new ConvexError(`Give each group a name of up to ${MAX_NAME} characters.`);
        clean.group = group;
      }
      return clean;
    });
    // A personal budget is for costs outside the household. Shared costs are
    // already in the person's household share, so don't plan them twice.
    if (args.scope === 'me') {
      const member = await membership(ctx, userId);
      const shared =
        member &&
        (await budgetOf(ctx, member.householdId));
      const repeat = shared && sharedDuplicates(categories, shared.categories)[0];
      if (repeat)
        throw new ConvexError(
          `${repeat.name} is already a household cost, so your part of it is in your household share. Remove it from your own spending.`,
        );
    }
    // A household plans with its members' own take-home pay.
    const clean =
      args.scope === 'household'
        ? { source: 'tracked' as const }
        : income.source === 'manual'
          ? {
              source: 'manual' as const,
              gross: checkAmount(income.gross, 'monthly income'),
              taxes: checkAmount(income.taxes, 'monthly tax amount'),
            }
          : income;
    const existing = await budgetOf(ctx, owner);
    if (
      args.scope === 'household' &&
      args.version !== undefined &&
      args.version !== (existing?.version ?? 0)
    )
      throw new ConvexError(
        'The shared costs changed after you started editing. Discard your edits to see the latest, then make them again.',
      );
    const version = args.scope === 'household' ? { version: nextVersion(existing) } : {};
    if (existing)
      await ctx.db.patch('budgets', existing._id, { income: clean, categories, ...version });
    else await ctx.db.insert('budgets', { owner, income: clean, categories, ...version });
    if (args.scope === 'household') await releaseLock(ctx, owner as Id<'households'>, userId);
    return null;
  },
});

/**
 * Moves lines from the person's own budget to the household's, split equally
 * to start: one line, or a whole group, which keeps its group name. Both
 * budgets change together, so a cost is never in both. Lines may be unsaved
 * yet, so they're passed in. Spending already logged against them stays in the
 * person's own log.
 */
export const moveToHousehold = mutation({
  args: {
    lines: v.array(
      v.object({
        id: v.string(),
        name: v.string(),
        amount: v.number(),
        kind: v.union(v.literal('spending'), v.literal('saving')),
        matches: v.optional(v.array(v.string())),
      }),
    ),
    group: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const member = await requireMembership(ctx, userId);
    await requireUnlocked(ctx, member.householdId, userId);
    if (!args.lines.length || args.lines.length > MAX_CATEGORIES)
      throw new ConvexError('Choose what to move.');
    const group = args.group?.trim();
    if (group !== undefined && group.length > MAX_NAME) throw new ConvexError('Invalid group.');
    const shared = await budgetOf(ctx, member.householdId);
    const list = [...(shared?.categories ?? [])];
    if (list.length + args.lines.length > MAX_CATEGORIES)
      throw new ConvexError(
        `The household budget can hold ${MAX_CATEGORIES} costs; it has ${list.length}.`,
      );
    for (const c of args.lines) {
      const name = c.name.trim();
      if (!name || name.length > MAX_NAME)
        throw new ConvexError(`Give each line a name of up to ${MAX_NAME} characters first.`);
      if (!c.id || c.id.length > 40) throw new ConvexError('Invalid category.');
      if (sharedDuplicates([{ name }], list).length)
        throw new ConvexError(
          `The household already has ${name}. Remove it from your own budget instead.`,
        );
      // Keep the id so spending already logged under it can still be named.
      const id = list.some((x) => x.id === c.id)
        ? c.id.slice(0, 30) + Math.random().toString(36).slice(2, 10)
        : c.id;
      list.push({
        id,
        name,
        amount: checkAmount(c.amount, 'monthly amount'),
        kind: c.kind,
        split: { mode: 'equal' },
        ...(group ? { group } : {}),
        ...(c.matches ? { matches: checkMatches(c.matches) } : {}),
      });
    }
    if (shared)
      await ctx.db.patch('budgets', shared._id, { categories: list, version: nextVersion(shared) });
    else
      await ctx.db.insert('budgets', {
        owner: member.householdId,
        income: { source: 'tracked' },
        categories: list,
        version: 1,
      });
    const moved = new Set(args.lines.map((c) => c.id));
    const mine = await budgetOf(ctx, userId);
    if (mine?.categories.some((c) => moved.has(c.id)))
      await ctx.db.patch('budgets', mine._id, {
        categories: mine.categories.filter((c) => !moved.has(c.id)),
      });
    return null;
  },
});

const expenseValidator = v.object({
  id: v.id('expenses'),
  day: v.string(),
  categoryId: v.string(),
  amount: v.number(),
  note: v.union(v.string(), v.null()),
  addedBy: v.id('users'),
  paidBy: v.id('users'),
  bankKey: v.union(v.string(), v.null()),
});

/**
 * The income each household member plans with in their own budget, or null
 * for someone with no budget yet. Members already see each other's pay, so
 * this shares nothing new. Income splits and the household totals use it.
 */
export const memberIncomes = query({
  args: {},
  returns: v.array(v.object({ userId: v.id('users'), income: v.union(v.null(), budgetIncome) })),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const member = await membership(ctx, userId);
    if (!member) return [];
    const ids = [...(await memberIds(ctx, member.householdId))] as Id<'users'>[];
    return Promise.all(
      ids.map(async (id) => {
        const budget = await budgetOf(ctx, id);
        return { userId: id, income: budget?.income ?? null };
      }),
    );
  },
});

/** Spending recorded against a budget in one month, newest first. */
export const expenses = query({
  args: { scope, month: v.string() },
  returns: v.array(expenseValidator),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    if (args.scope === 'household' && !(await membership(ctx, userId))) return [];
    const owner = await ownerFor(ctx, userId, args.scope);
    const rows = await ctx.db
      .query('expenses')
      .withIndex('by_owner_month', (q) => q.eq('owner', owner).eq('month', args.month))
      .order('desc')
      .take(2000);
    return rows
      .map((e) => ({
        id: e._id,
        day: e.day,
        categoryId: e.categoryId,
        amount: e.amount,
        note: e.note ?? null,
        addedBy: e.addedBy,
        paidBy: e.paidBy ?? e.addedBy,
        bankKey: e.bankKey ?? null,
      }))
      .sort((a, b) => b.day.localeCompare(a.day));
  },
});

export const addExpense = mutation({
  args: {
    scope,
    day: v.string(),
    categoryId: v.string(),
    amount: v.number(),
    note: v.optional(v.string()),
    paidBy: v.optional(v.id('users')),
    // The bank transaction this was recorded from, as bank.transactions gives its id.
    bankKey: v.optional(v.string()),
  },
  returns: v.id('expenses'),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const owner = await ownerFor(ctx, userId, args.scope);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.day)) throw new ConvexError('Choose a date.');
    const amount = checkAmount(args.amount, 'amount');
    if (amount === 0) throw new ConvexError('Enter an amount above $0.');
    const note = args.note?.trim() || undefined;
    if (note && note.length > MAX_NOTE)
      throw new ConvexError(`Keep the note to ${MAX_NOTE} characters.`);
    let paidBy: Id<'users'> | undefined;
    if (args.scope === 'household' && args.paidBy && args.paidBy !== userId) {
      if (!(await memberIds(ctx, owner as Id<'households'>)).has(args.paidBy))
        throw new ConvexError('Choose someone in the household as the payer.');
      paidBy = args.paidBy;
    }
    if (args.bankKey !== undefined) {
      const txn = await ctx.db
        .query('bankTransactions')
        .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('key', args.bankKey!))
        .unique();
      if (!txn) throw new ConvexError('That bank transaction is gone.');
      const month = await ctx.db
        .query('expenses')
        .withIndex('by_owner_month', (q) => q.eq('owner', owner).eq('month', args.day.slice(0, 7)))
        .take(2000);
      if (month.some((e) => e.bankKey === args.bankKey))
        throw new ConvexError('That transaction is already in the spending log.');
    }
    return ctx.db.insert('expenses', {
      owner,
      month: args.day.slice(0, 7),
      day: args.day,
      categoryId: args.categoryId,
      amount,
      note,
      addedBy: userId,
      paidBy,
      bankKey: args.bankKey,
    });
  },
});

export const removeExpense = mutation({
  args: { scope, id: v.id('expenses') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const owner = await ownerFor(ctx, userId, args.scope);
    const expense = await ctx.db.get('expenses', args.id);
    if (expense?.owner !== owner) return null;
    await ctx.db.delete('expenses', args.id);
    return null;
  },
});
