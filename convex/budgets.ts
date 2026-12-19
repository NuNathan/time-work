import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { budgetCategory, budgetIncome } from './schema';
import { membership, requireUser } from './households';

// A personal budget belongs to the signed-in person. A household budget is
// shared by every member. Amounts are dollars per month.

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
    const categories = args.budget.categories.map((c) => {
      const name = c.name.trim();
      if (!name || name.length > MAX_NAME)
        throw new ConvexError(`Give each category a name of up to ${MAX_NAME} characters.`);
      if (!c.id || c.id.length > 40 || ids.has(c.id)) throw new ConvexError('Invalid category.');
      ids.add(c.id);
      return { ...c, name, amount: checkAmount(c.amount, 'monthly amount') };
    });
    const clean =
      income.source === 'manual'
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
    return ctx.db.insert('expenses', {
      owner,
      month: args.day.slice(0, 7),
      day: args.day,
      categoryId: args.categoryId,
      amount,
      note,
      addedBy: userId,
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
