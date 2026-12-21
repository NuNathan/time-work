import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { mutation, query } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { membership, requireUser } from './households';

// How a household's members are related for tax. Spouses and common-law
// partners file as a couple for credits and benefits; roommates and other
// family file on their own. Any member can change it.

const kind = v.union(
  v.literal('married'),
  v.literal('commonLaw'),
  v.literal('roommates'),
  v.literal('family'),
);
const pair = v.object({
  a: v.id('users'),
  b: v.id('users'),
  kind,
  since: v.optional(v.string()),
});
const info = v.object({ pairs: v.array(pair), children: v.number() });

async function memberIds(ctx: Parameters<typeof membership>[0], householdId: Id<'households'>) {
  const rows = await ctx.db
    .query('members')
    .withIndex('by_household', (q) => q.eq('householdId', householdId))
    .take(12);
  return new Set<string>(rows.map((r) => r.userId));
}

export const get = query({
  args: {},
  returns: v.union(v.null(), info),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const member = await membership(ctx, userId);
    if (!member) return null;
    const row = await ctx.db
      .query('householdTax')
      .withIndex('by_household', (q) => q.eq('householdId', member.householdId))
      .unique();
    const ids = await memberIds(ctx, member.householdId);
    // Leave out anyone who has left.
    const pairs = (row?.pairs ?? []).filter((p) => ids.has(p.a) && ids.has(p.b));
    return { pairs, children: row?.children ?? 0 };
  },
});

export const save = mutation({
  args: info,
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const member = await membership(ctx, userId);
    if (!member) throw new ConvexError('Join or create a household first.');
    const ids = await memberIds(ctx, member.householdId);
    if (!Number.isInteger(args.children) || args.children < 0 || args.children > 20)
      throw new ConvexError('Enter a number of children from 0 to 20.');
    const seen = new Set<string>();
    const partnered = new Set<string>();
    for (const p of args.pairs) {
      if (p.a === p.b || !ids.has(p.a) || !ids.has(p.b))
        throw new ConvexError('Choose two people in the household.');
      const key = [p.a, p.b].sort().join(':');
      if (seen.has(key)) throw new ConvexError('Each pair of people can be listed once.');
      seen.add(key);
      if (p.since !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(p.since))
        throw new ConvexError('Choose the month the relationship started.');
      if (p.kind === 'married' || p.kind === 'commonLaw') {
        if (partnered.has(p.a) || partnered.has(p.b))
          throw new ConvexError('Each person can have one spouse or common-law partner.');
        partnered.add(p.a);
        partnered.add(p.b);
      }
    }
    const row = await ctx.db
      .query('householdTax')
      .withIndex('by_household', (q) => q.eq('householdId', member.householdId))
      .unique();
    if (row) await ctx.db.patch('householdTax', row._id, { pairs: args.pairs, children: args.children });
    else
      await ctx.db.insert('householdTax', {
        householdId: member.householdId,
        pairs: args.pairs,
        children: args.children,
      });
    return null;
  },
});
