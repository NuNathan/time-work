import { ConvexError, v, type Infer } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { budgetCategory, budgetIncome } from './schema';
import { membership, requireUser } from './households';
import { sharedDuplicates } from '../packages/core/src/budget';

// A personal budget belongs to the signed-in person. A household budget lists
// the costs its members share, each with a split that says what part each
// member pays. Every member can edit it, and each member's part shows in their
// own budget. Amounts are dollars per month.

const MAX_CATEGORIES = 40;
const MAX_NAME = 40;
const MAX_NOTE = 80;
const MAX_AMOUNT = 10_000_000;

const scope = v.union(v.literal('me'), v.literal('household'));
type Scope = 'me' | 'household';

async function ownerFor(ctx: QueryCtx, userId: Id<'users'>, which: Scope) {
  if (which === 'me') return userId;
  const member = await membership(ctx, userId);
  if (!member) throw new ConvexError('Join or create a household first.');
  return member.householdId;
}

function checkAmount(amount: number, what: string) {
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_AMOUNT)
    throw new ConvexError(`Enter a ${what} between $0 and $10,000,000.`);
  return Math.round(amount * 100) / 100;
}

const budgetValidator = v.object({ income: budgetIncome, categories: v.array(budgetCategory) });
type Category = Infer<typeof budgetCategory>;

async function memberIds(ctx: QueryCtx, householdId: Id<'households'>) {
  const rows = await ctx.db
    .query('members')
    .withIndex('by_household', (q) => q.eq('householdId', householdId))
    .take(12);
  return new Set<string>(rows.map((r) => r.userId));
}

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

/** The budget for this person or their household, or null if none is saved. */
export const get = query({
  args: { scope },
  returns: v.union(v.null(), budgetValidator),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    if (args.scope === 'household' && !(await membership(ctx, userId))) return null;
    const owner = await ownerFor(ctx, userId, args.scope);
    const budget = await ctx.db
      .query('budgets')
      .withIndex('by_owner', (q) => q.eq('owner', owner))
      .unique();
    return budget && { income: budget.income, categories: budget.categories };
  },
});

export const save = mutation({
  args: { scope, budget: budgetValidator },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const owner = await ownerFor(ctx, userId, args.scope);
    const { income } = args.budget;
    if (args.budget.categories.length > MAX_CATEGORIES)
      throw new ConvexError(`Use at most ${MAX_CATEGORIES} categories.`);
    const ids = new Set<string>();
    const members =
      args.scope === 'household' ? await memberIds(ctx, owner as Id<'households'>) : null;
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
      return clean;
    });
    // A personal budget is for costs outside the household. Shared costs are
    // already in the person's household share, so don't plan them twice.
    if (args.scope === 'me') {
      const member = await membership(ctx, userId);
      const shared =
        member &&
        (await ctx.db
          .query('budgets')
          .withIndex('by_owner', (q) => q.eq('owner', member.householdId))
          .unique());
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
    const existing = await ctx.db
      .query('budgets')
      .withIndex('by_owner', (q) => q.eq('owner', owner))
      .unique();
    if (existing) await ctx.db.patch('budgets', existing._id, { income: clean, categories });
    else await ctx.db.insert('budgets', { owner, income: clean, categories });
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
        const budget = await ctx.db
          .query('budgets')
          .withIndex('by_owner', (q) => q.eq('owner', id))
          .unique();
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
    return ctx.db.insert('expenses', {
      owner,
      month: args.day.slice(0, 7),
      day: args.day,
      categoryId: args.categoryId,
      amount,
      note,
      addedBy: userId,
      paidBy,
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
