import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query } from './_generated/server';
import { openFor, sealFor, settingsFor, type Terms } from './bankData';
import { requireUser } from './access';

// What the person sets for the Savings and loans page: a rate, payment or
// contribution, and whether it counts toward retirement, for each of their
// accounts, plus when they plan to retire. All of it is sealed.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export type Plan = { rate: number | null; monthly: number | null; retirement: boolean | null };
export const noPlan: Plan = { rate: null, monthly: null, retirement: null };

const termsValidator = v.object({
  rate: v.union(v.number(), v.null()),
  minimum: v.union(v.number(), v.null()),
  nextDue: v.union(v.string(), v.null()),
  lastPayment: v.union(v.number(), v.null()),
});

const planValidator = v.object({
  rate: v.union(v.number(), v.null()),
  monthly: v.union(v.number(), v.null()),
  retirement: v.union(v.boolean(), v.null()),
});

/** The person's plans by account, and their retirement month. */
export const mine = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      retireOn: v.union(v.string(), v.null()),
      plans: v.array(
        v.object({
          account: v.id('bankAccounts'),
          plan: planValidator,
          // What the bank reports for a loan or card, while balances are on.
          terms: v.union(termsValidator, v.null()),
        }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get('users', userId);
    if (!user) return null;
    const rows = await ctx.db
      .query('bankAccounts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(100);
    const { balances } = await settingsFor(ctx, userId);
    const plans = [];
    for (const row of rows) {
      const terms = balances && row.terms ? await openFor<Terms>(userId, row.terms) : null;
      if (row.plan || terms)
        plans.push({
          account: row._id,
          plan: row.plan ? { ...noPlan, ...(await openFor<Plan>(userId, row.plan)) } : noPlan,
          terms,
        });
    }
    return {
      retireOn: user.retireOn ? await openFor<string>(userId, user.retireOn) : null,
      plans,
    };
  },
});

const finite = (n: number | null, max: number, what: string) => {
  if (n === null) return null;
  if (!Number.isFinite(n) || n < 0 || n > max) throw new ConvexError(`Enter a ${what} from 0 to ${max.toLocaleString('en-CA')}.`);
  return Math.round(n * 100) / 100;
};

export const savePlan = mutation({
  args: { account: v.id('bankAccounts'), plan: planValidator },
  returns: v.null(),
  handler: async (ctx, { account, plan }) => {
    const userId = await requireUser(ctx);
    const row = await ctx.db.get('bankAccounts', account);
    if (!row || row.userId !== userId) throw new ConvexError('That account was not found.');
    const clean: Plan = {
      rate: finite(plan.rate, 50, 'rate'),
      monthly: finite(plan.monthly, 1_000_000, 'monthly amount'),
      retirement: plan.retirement,
    };
    const empty = clean.rate === null && clean.monthly === null && clean.retirement === null;
    await ctx.db.patch('bankAccounts', account, {
      plan: empty ? undefined : await sealFor(userId, clean),
    });
    return null;
  },
});

export const setRetirement = mutation({
  args: { retireOn: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { retireOn }) => {
    const userId = await requireUser(ctx);
    if (retireOn !== null) {
      if (!MONTH.test(retireOn)) throw new ConvexError('Choose a month.');
      const year = Number(retireOn.slice(0, 4));
      const now = new Date().getUTCFullYear();
      if (year < now || year > now + 80) throw new ConvexError('Choose a month in the next 80 years.');
    }
    await ctx.db.patch('users', userId, {
      retireOn: retireOn === null ? undefined : await sealFor(userId, retireOn),
    });
    return null;
  },
});
