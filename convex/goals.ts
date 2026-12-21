import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import {
  budgetOf,
  checkAmount as checkAny,
  DAY,
  firstNameOf,
  membership,
  ownerFor,
  requireUser,
  scope,
} from './access';
import { openFor, settingsFor, type AccountInfo, type Balance } from './bankData';
import { goalPlan } from '../packages/core/src/bank';
import { sharedDuplicates } from '../packages/core/src/budget';
import { nextVersion, requireUnlocked } from './budgets';

// Savings goals for a person or a household. A goal's progress comes from the
// balances of the accounts linked to it, or from an amount entered by hand.
// People link only their own accounts. Linking one to a household goal shows
// that account's balance to the household, which the app says when linking.

const MAX_GOALS = 30;
const MAX_AMOUNT = 100_000_000;

/** Each linked account's balance, if its owner still shares balances and can be seen. */
async function linked(ctx: QueryCtx, goal: Doc<'savingsGoals'>, viewer: Id<'users'>) {
  const household =
    goal.owner === viewer ? null : ((await membership(ctx, viewer))?.householdId ?? null);
  const out = [];
  for (const id of goal.accounts) {
    const account = await ctx.db.get('bankAccounts', id);
    if (!account) continue;
    // A household goal only counts accounts of people still in the household.
    if (account.userId !== viewer) {
      const theirs = await membership(ctx, account.userId);
      if (!household || theirs?.householdId !== household) continue;
    }
    const settings = await settingsFor(ctx, account.userId);
    const info = await openFor<AccountInfo>(account.userId, account.info);
    const balance =
      settings.balances && account.balance
        ? await openFor<Balance>(account.userId, account.balance)
        : null;
    out.push({
      id,
      name: info.name,
      mask: info.mask,
      owner: await firstNameOf(ctx, account.userId, 'Member'),
      mine: account.userId === viewer,
      balance: balance?.current ?? null,
    });
  }
  return out;
}

const savedFrom = (goal: Doc<'savingsGoals'>, accounts: { balance: number | null }[]) =>
  goal.accounts.length ? accounts.reduce((a, x) => a + (x.balance ?? 0), 0) : goal.saved;

export const list = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id('savingsGoals'),
      scope,
      name: v.string(),
      target: v.number(),
      targetDay: v.union(v.string(), v.null()),
      monthly: v.union(v.number(), v.null()),
      saved: v.number(),
      startSaved: v.number(),
      startDay: v.string(),
      createdByMe: v.boolean(),
      // The goal's monthly amount in its owner's budget, if it's been added.
      inBudget: v.union(v.number(), v.null()),
      accounts: v.array(
        v.object({
          id: v.id('bankAccounts'),
          name: v.string(),
          mask: v.union(v.string(), v.null()),
          owner: v.string(),
          mine: v.boolean(),
          balance: v.union(v.number(), v.null()),
        }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const member = await membership(ctx, userId);
    const owners: (Id<'users'> | Id<'households'>)[] = [userId];
    if (member) owners.push(member.householdId);
    const out = [];
    for (const owner of owners) {
      const goals = await ctx.db
        .query('savingsGoals')
        .withIndex('by_owner', (q) => q.eq('owner', owner))
        .take(MAX_GOALS);
      const budget = await budgetOf(ctx, owner);
      for (const goal of goals) {
        const accounts = await linked(ctx, goal, userId);
        out.push({
          id: goal._id,
          scope: owner === userId ? ('me' as const) : ('household' as const),
          name: goal.name,
          target: goal.target,
          targetDay: goal.targetDay ?? null,
          monthly: goal.monthly ?? null,
          saved: Math.round(savedFrom(goal, accounts) * 100) / 100,
          startSaved: goal.startSaved,
          startDay: goal.startDay,
          createdByMe: goal.createdBy === userId,
          inBudget: budget?.categories.find((c) => c.id === budgetLineId(goal._id))?.amount ?? null,
          accounts,
        });
      }
    }
    return out;
  },
});

/** The budget line a goal adds, so it's updated rather than added twice. */
const budgetLineId = (goal: Id<'savingsGoals'>) => 'goal-' + goal.slice(-12);

const checkAmount = (amount: number, what: string) => checkAny(amount, what, MAX_AMOUNT);

export const save = mutation({
  args: {
    id: v.optional(v.id('savingsGoals')),
    scope,
    name: v.string(),
    target: v.number(),
    targetDay: v.union(v.string(), v.null()),
    monthly: v.union(v.number(), v.null()),
    saved: v.number(),
    accounts: v.array(v.id('bankAccounts')), // The caller's own accounts to link
    today: v.string(),
  },
  returns: v.id('savingsGoals'),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const name = args.name.trim();
    if (!name || name.length > 40) throw new ConvexError('Give the goal a name of up to 40 characters.');
    const target = checkAmount(args.target, 'target');
    if (target === 0) throw new ConvexError('Enter a target above $0.');
    if (args.targetDay !== null && !DAY.test(args.targetDay)) throw new ConvexError('Choose a date.');
    if (!DAY.test(args.today)) throw new ConvexError('Invalid date.');
    const monthly = args.monthly === null ? null : checkAmount(args.monthly, 'monthly amount');
    const saved = checkAmount(args.saved, 'saved amount');
    const mine = [...new Set(args.accounts)];
    if (mine.length > 10) throw new ConvexError('Link at most 10 accounts.');
    for (const id of mine) {
      const account = await ctx.db.get('bankAccounts', id);
      if (account?.userId !== userId) throw new ConvexError('You can only link your own accounts.');
    }
    const owner = await ownerFor(ctx, userId, args.scope);
    const fields = {
      name,
      target,
      targetDay: args.targetDay ?? undefined,
      monthly: monthly ?? undefined,
      saved,
    };
    if (args.id) {
      const goal = await ctx.db.get('savingsGoals', args.id);
      if (!goal || goal.owner !== owner) throw new ConvexError('That goal is gone.');
      // Keep accounts other members linked; change only the caller's own.
      const others = [];
      for (const id of goal.accounts) {
        const account = await ctx.db.get('bankAccounts', id);
        if (account && account.userId !== userId) others.push(id);
      }
      await ctx.db.patch('savingsGoals', goal._id, { ...fields, accounts: [...others, ...mine] });
      return goal._id;
    }
    const count = (
      await ctx.db
        .query('savingsGoals')
        .withIndex('by_owner', (q) => q.eq('owner', owner))
        .take(MAX_GOALS)
    ).length;
    if (count >= MAX_GOALS) throw new ConvexError(`Use at most ${MAX_GOALS} goals.`);
    const id = await ctx.db.insert('savingsGoals', {
      owner,
      createdBy: userId,
      ...fields,
      accounts: mine,
      startSaved: 0,
      startDay: args.today,
    });
    // Progress is measured from what's in the goal today.
    const goal = (await ctx.db.get('savingsGoals', id))!;
    const startSaved = savedFrom(goal, await linked(ctx, goal, userId));
    await ctx.db.patch('savingsGoals', id, { startSaved: Math.round(startSaved * 100) / 100 });
    return id;
  },
});

export const remove = mutation({
  args: { id: v.id('savingsGoals') },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireUser(ctx);
    const goal = await ctx.db.get('savingsGoals', id);
    if (!goal) return null;
    const member = await membership(ctx, userId);
    if (goal.owner !== userId && goal.owner !== member?.householdId) return null;
    await ctx.db.delete('savingsGoals', id);
    return null;
  },
});

/**
 * Puts the goal's monthly amount in its budget as savings, replacing the
 * line an earlier call added.
 */
export const addToBudget = mutation({
  args: { id: v.id('savingsGoals'), today: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const goal = await ctx.db.get('savingsGoals', args.id);
    const member = await membership(ctx, userId);
    if (!goal || (goal.owner !== userId && goal.owner !== member?.householdId))
      throw new ConvexError('That goal is gone.');
    if (!DAY.test(args.today)) throw new ConvexError('Invalid date.');
    const accounts = await linked(ctx, goal, userId);
    const plan = goalPlan(
      {
        target: goal.target,
        saved: savedFrom(goal, accounts),
        startSaved: goal.startSaved,
        startDay: goal.startDay,
        targetDay: goal.targetDay,
        monthly: goal.monthly,
      },
      args.today,
    );
    if (plan.monthly <= 0)
      throw new ConvexError('Set a target date or a monthly amount for this goal first.');
    const amount = Math.min(10_000_000, Math.ceil(plan.monthly));
    const budget = await budgetOf(ctx, goal.owner);
    const id = budgetLineId(goal._id);
    const household = goal.owner !== userId;
    if (household) await requireUnlocked(ctx, goal.owner as Id<'households'>, userId);
    // A personal goal saved in one account puts its budget line there too.
    const mine = accounts.filter((a) => a.mine);
    const account = !household && mine.length === 1 ? mine[0].id : undefined;
    const line = {
      id,
      name: goal.name,
      amount,
      kind: 'saving' as const,
      ...(household ? { split: { mode: 'equal' as const } } : {}),
      ...(account ? { account } : {}),
    };
    if (!budget) {
      await ctx.db.insert('budgets', {
        owner: goal.owner,
        income: { source: 'tracked' },
        categories: [line],
        ...(household ? { version: 1 } : {}),
      });
      return amount;
    }
    const existing = budget.categories.find((c) => c.id === id);
    if (!existing && budget.categories.length >= 40)
      throw new ConvexError('The budget already has 40 categories.');
    if (!household && member) {
      const shared = await budgetOf(ctx, member.householdId);
      if (shared && sharedDuplicates([line], shared.categories).length)
        throw new ConvexError(`${goal.name} is already a household cost. Rename the goal first.`);
    }
    const categories = existing
      ? budget.categories.map((c) =>
          c.id === id ? { ...c, name: line.name, amount, account: c.account ?? account } : c,
        )
      : [...budget.categories, line];
    await ctx.db.patch('budgets', budget._id, {
      categories,
      ...(household ? { version: nextVersion(budget) } : {}),
    });
    return amount;
  },
});
