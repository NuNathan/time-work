import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { internal } from './_generated/api';
import { env, mutation, query, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { DAY, firstNameOf, membership, listMembers, requireUser } from './access';
import {
  categoryRulesFor,
  openFor,
  openTransactions,
  payRuleData,
  sealFor,
  settingsFor,
  settingsRow,
  settingsValidator,
  shiftDay,
  transactionsBetween,
  type AccountInfo,
  type Balance,
  type Institution,
  type PayRuleData,
  withCategories,
} from './bankData';
import { findRecord, writeRecord } from './records';
import { deleteImports, redoEntries, rescanPay, saveSettings } from './bankStore';
import {
  bankCategoryFor,
  canRecategorize,
  detectRecurring,
  isPersonTransfer,
  sourceKey,
  sourceName,
  type CategoryRules,
  matchTransfers,
  regularTransfers,
  type BankTxn,
  type MemberTxn,
} from '../packages/core/src/bank';

// What the apps read and change about bank connections. Everything here is
// for the signed-in person's own banks, except householdTransfers, which
// shares only matched transfers between members who all turned that on.


export const overview = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      configured: v.boolean(),
      allowed: v.boolean(), // This account may connect banks (users.canLinkBanks)
      sandbox: v.boolean(),
      settings: settingsValidator,
      chosen: v.boolean(), // They've picked what to share at least once
      dismissed: v.array(v.string()),
      items: v.array(
        v.object({
          id: v.id('plaidItems'),
          name: v.string(),
          status: v.union(v.literal('ok'), v.literal('relink'), v.literal('error')),
          syncedAt: v.union(v.number(), v.null()),
          accounts: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const row = await settingsRow(ctx, userId);
    const items = await ctx.db
      .query('plaidItems')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(20);
    return {
      configured: !!env.PLAID_CLIENT_ID && !!env.PLAID_SECRET,
      allowed: (await ctx.db.get('users', userId))?.canLinkBanks === true,
      sandbox: (env.PLAID_ENV ?? 'sandbox') === 'sandbox',
      settings: await settingsFor(ctx, userId),
      chosen: !!row,
      dismissed: row?.dismissed ? await openFor<string[]>(userId, row.dismissed) : [],
      items: await Promise.all(
        items.map(async (item) => ({
          id: item._id,
          name: (await openFor<Institution>(userId, item.institution)).name,
          status: item.status,
          syncedAt: item.syncedAt ?? null,
          accounts: (
            await ctx.db
              .query('bankAccounts')
              .withIndex('by_item', (q) => q.eq('item', item._id))
              .take(100)
          ).length,
        })),
      ),
    };
  },
});

const balanceValidator = v.object({
  current: v.union(v.number(), v.null()),
  available: v.union(v.number(), v.null()),
  limit: v.union(v.number(), v.null()),
  currency: v.union(v.string(), v.null()),
});

export const accountValidator = v.object({
  id: v.id('bankAccounts'),
  item: v.id('plaidItems'),
  bank: v.string(),
  name: v.string(),
  mask: v.union(v.string(), v.null()),
  type: v.string(),
  subtype: v.union(v.string(), v.null()),
  balance: v.union(balanceValidator, v.null()),
  balanceAt: v.union(v.number(), v.null()),
});

/** Opens a person's accounts. Balances only while they share balances. */
export async function openAccounts(ctx: QueryCtx, userId: Id<'users'>, rows: Doc<'bankAccounts'>[]) {
  const { balances } = await settingsFor(ctx, userId);
  const banks = new Map<string, string>();
  return Promise.all(
    rows.map(async (a) => {
      if (!banks.has(a.item)) {
        const item = await ctx.db.get('plaidItems', a.item);
        banks.set(a.item, item ? (await openFor<Institution>(userId, item.institution)).name : 'Bank');
      }
      const info = await openFor<AccountInfo>(userId, a.info);
      return {
        id: a._id,
        item: a.item,
        bank: banks.get(a.item)!,
        name: info.name,
        mask: info.mask,
        type: info.type,
        subtype: info.subtype,
        balance: balances && a.balance ? await openFor<Balance>(userId, a.balance) : null,
        balanceAt: balances ? (a.balanceAt ?? null) : null,
      };
    }),
  );
}

export const accounts = query({
  args: {},
  returns: v.array(accountValidator),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query('bankAccounts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(100);
    return openAccounts(ctx, userId, rows);
  },
});

const txnValidator = v.object({
  id: v.string(),
  accountId: v.string(),
  day: v.string(),
  amount: v.number(),
  name: v.string(),
  merchant: v.union(v.string(), v.null()),
  counterparty: v.optional(v.union(v.string(), v.null())),
  raw: v.optional(v.union(v.string(), v.null())),
  category: v.union(v.string(), v.null()),
  detailed: v.union(v.string(), v.null()),
  channel: v.union(v.string(), v.null()),
  pending: v.boolean(),
  chosen: v.optional(v.string()),
  chosenFor: v.optional(v.union(v.literal('payee'), v.literal('one'))),
});

/** The person's transactions from one day to another, inclusive, newest first. */
export const transactions = query({
  args: { from: v.string(), to: v.string() },
  returns: v.array(txnValidator),
  handler: async (ctx, { from, to }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    if (!DAY.test(from) || !DAY.test(to) || from > to) throw new ConvexError('Invalid dates.');
    if (Date.parse(to) - Date.parse(from) > 400 * 86400000)
      throw new ConvexError('Ask for at most 400 days at a time.');
    if (!(await settingsFor(ctx, userId)).transactions) return [];
    const txns = await transactionsBetween(ctx, userId, from, to);
    return (await withCategories(ctx, userId, txns)).reverse();
  },
});

// How many category choices a person can keep. The oldest single-transaction
// choices make way for new ones.
const MAX_PAYEE_RULES = 500;
const MAX_TXN_RULES = 2000;
const MAX_CATEGORY = 40;

/** The payees the person put in a category of their own choosing. */
export const categoryRules = query({
  args: {},
  returns: v.object({
    payees: v.array(v.object({ key: v.string(), name: v.string(), category: v.string() })),
    single: v.number(), // Transactions given a category on their own
  }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return { payees: [], single: 0 };
    const rules = await categoryRulesFor(ctx, userId);
    return { payees: rules.payees, single: rules.txns.length };
  },
});

/**
 * Puts a transaction in a budget category, or back in the bank's with
 * `category: null`. With `payee`, every payment to the same place goes there
 * too, past and future, like Costco as Groceries; a single transaction's own
 * choice still wins over its payee's.
 */
export const chooseCategory = mutation({
  args: { txn: v.string(), category: v.union(v.string(), v.null()), payee: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const row = await ctx.db
      .query('bankTransactions')
      .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('key', args.txn))
      .unique();
    const settings = await settingsRow(ctx, userId);
    if (!row || !settings) throw new ConvexError('That transaction is gone.');
    const [txn] = await openTransactions(userId, [row]);
    if (!canRecategorize(txn)) throw new ConvexError('Only spending can go in a budget category.');
    const category = args.category?.trim().replace(/\s+/g, ' ') || null;
    if (category && category.length > MAX_CATEGORY)
      throw new ConvexError(`Give the category a name of up to ${MAX_CATEGORY} characters.`);
    // Choosing what the bank already says is the same as no choice.
    const own = category && category !== bankCategoryFor(txn) ? category : null;
    const rules = await categoryRulesFor(ctx, userId);
    const key = sourceKey(txn);
    const next: CategoryRules = {
      // This transaction follows its payee from now on, or its new category.
      txns: rules.txns.filter((r) => r.id !== txn.id),
      payees: rules.payees,
    };
    if (args.payee) {
      next.payees = rules.payees.filter((r) => r.key !== key);
      if (own) next.payees.push({ key, name: sourceName(txn).slice(0, 80), category: own });
      if (next.payees.length > MAX_PAYEE_RULES)
        throw new ConvexError(`You can choose categories for up to ${MAX_PAYEE_RULES} payees.`);
    } else {
      const payee = rules.payees.find((r) => r.key === key)?.category ?? null;
      // A single choice is only needed where it differs from the payee's.
      const wanted = category ?? bankCategoryFor(txn);
      if (wanted && (payee ? wanted !== payee : own))
        next.txns = [...next.txns, { id: txn.id, category: wanted }].slice(-MAX_TXN_RULES);
    }
    await ctx.db.patch('bankSettings', settings._id, { categories: await sealFor(userId, next) });
    return null;
  },
});

/** Forgets a payee's category, or every single-transaction choice with `single`. */
export const forgetCategory = mutation({
  args: { payee: v.optional(v.string()), single: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const settings = await settingsRow(ctx, userId);
    if (!settings?.categories) return null;
    const rules = await categoryRulesFor(ctx, userId);
    const next: CategoryRules = {
      payees: rules.payees.filter((r) => r.key !== args.payee),
      txns: args.single ? [] : rules.txns,
    };
    await ctx.db.patch('bankSettings', settings._id, { categories: await sealFor(userId, next) });
    return null;
  },
});

export const updateSettings = mutation({
  args: { settings: settingsValidator },
  returns: settingsValidator,
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const before = await settingsFor(ctx, userId);
    const after = await saveSettings(ctx, userId, args.settings);
    // Fetch what was just turned on.
    if ((after.transactions && !before.transactions) || (after.balances && !before.balances))
      for (const item of await ctx.db
        .query('plaidItems')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .take(20))
        await ctx.scheduler.runAfter(0, internal.plaid.syncItem, { item: item._id, attempt: 0 });
    if (after.pay && !before.pay) {
      await rescanPay(ctx, userId);
      await ctx.scheduler.runAfter(0, internal.bankStore.importPay, { userId });
    }
    return after;
  },
});

/** Hides, or shows again, a suggestion such as a regular cost. */
export const dismiss = mutation({
  args: { key: v.string(), hidden: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    if (args.key.length > 120) throw new ConvexError('Invalid suggestion.');
    const row = await settingsRow(ctx, userId);
    if (!row) return null;
    const list = row.dismissed ? await openFor<string[]>(userId, row.dismissed) : [];
    const next = args.hidden
      ? [...new Set([...list, args.key])].slice(-300)
      : list.filter((k) => k !== args.key);
    await ctx.db.patch('bankSettings', row._id, { dismissed: await sealFor(userId, next) });
    return null;
  },
});

const ruleValidator = v.object({
  id: v.id('payRules'),
  rule: payRuleData,
  imported: v.number(),
});

export const payRules = query({
  args: {},
  returns: v.array(ruleValidator),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query('payRules')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(50);
    return Promise.all(
      rows.map(async (r) => ({
        id: r._id,
        rule: await openFor<PayRuleData>(userId, r.data),
        imported: (
          await ctx.db
            .query('bankImports')
            .withIndex('by_rule', (q) => q.eq('rule', r._id))
            .take(1000)
        ).length,
      })),
    );
  },
});

/** Adds or changes a rule that turns matching deposits into pay at a workplace. */
export const savePayRule = mutation({
  args: { id: v.optional(v.id('payRules')), rule: payRuleData },
  returns: v.id('payRules'),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const { rule } = args;
    if (!DAY.test(rule.from)) throw new ConvexError('Choose a start date.');
    if (!rule.name.trim() || rule.name.length > 80) throw new ConvexError('Invalid deposit name.');
    if (rule.match.kind === 'source' && (!rule.match.key || rule.match.key.length > 80))
      throw new ConvexError('Invalid deposit source.');
    if (![1, 4, 12, 24, 26, 52].includes(rule.perYear))
      throw new ConvexError('Choose how often you’re paid.');
    const place = await ctx.db
      .query('workplaces')
      .withIndex('by_user_record', (q) => q.eq('userId', userId).eq('id', rule.workplaceId))
      .unique();
    if (!place?.data) throw new ConvexError('Choose one of your workplaces.');
    if (rule.accountId) {
      const account = await ctx.db.get('bankAccounts', rule.accountId);
      if (account?.userId !== userId) throw new ConvexError('Choose one of your accounts.');
    }
    const data = await sealFor(userId, { ...rule, name: rule.name.trim() });
    let id = args.id;
    if (id) {
      const existing = await ctx.db.get('payRules', id);
      if (existing?.userId !== userId) throw new ConvexError('That rule is gone.');
      const before = await openFor<PayRuleData>(userId, existing.data);
      await ctx.db.patch('payRules', id, { data });
      if (countingChanged(before, rule)) await redoEntries(ctx, userId, id);
    } else {
      const count = (
        await ctx.db
          .query('payRules')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .take(50)
      ).length;
      if (count >= 50) throw new ConvexError('Use at most 50 pay rules.');
      id = await ctx.db.insert('payRules', { userId, data });
    }
    // A new or changed rule may match deposits from long ago.
    await rescanPay(ctx, userId);
    await ctx.scheduler.runAfter(0, internal.bankStore.importPay, { userId });
    return id;
  },
});

// What decides the pay entries a rule makes. Changing any of these redoes them.
const countingChanged = (a: PayRuleData, b: PayRuleData) =>
  a.workplaceId !== b.workplaceId ||
  a.kind !== b.kind ||
  a.afterTax !== b.afterTax ||
  a.perYear !== b.perYear ||
  a.from !== b.from ||
  (a.accountId ?? null) !== (b.accountId ?? null);

/**
 * Deletes a pay rule. With `removeEntries`, the pay entries it made are
 * deleted too; otherwise they stay, and those deposits aren't imported again.
 */
export const removePayRule = mutation({
  args: { id: v.id('payRules'), removeEntries: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireUser(ctx);
    const rule = await ctx.db.get('payRules', args.id);
    if (rule?.userId !== userId) return null;
    if (args.removeEntries) {
      for (const row of await deleteImports(ctx, rule._id)) {
        const entry = await findRecord(ctx, userId, 'extra', row.extraId);
        if (entry?.data) await writeRecord(ctx, userId, 'extra', row.extraId, null, { existing: entry });
      }
    }
    await ctx.db.delete('payRules', rule._id);
    return null;
  },
});

// Phone plans are usually each person's own, so they aren't suggested here.
const SHARED_BILLS = ['Rent', 'Mortgage', 'Utilities', 'Internet'];

/**
 * Money household members sent each other, found by matching one member's
 * outgoing transfer with another's incoming one. Only members who turned on
 * household matching take part, and only the matches are shared: amount,
 * day, and who sent it to whom. Regular transfers that line up with a bill the
 * recipient pays, like rent, come back as a suggested shared cost.
 */
export const householdTransfers = query({
  args: { from: v.string(), to: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      sharing: v.boolean(), // The caller has household matching on
      members: v.array(v.object({ userId: v.id('users'), sharing: v.boolean() })),
      transfers: v.array(
        v.object({
          from: v.id('users'),
          to: v.id('users'),
          amount: v.number(),
          day: v.string(),
          named: v.boolean(),
        }),
      ),
      regular: v.array(
        v.object({
          from: v.id('users'),
          to: v.id('users'),
          amount: v.number(),
          months: v.number(),
          bill: v.union(v.null(), v.object({ category: v.string(), monthly: v.number() })),
        }),
      ),
    }),
  ),
  handler: async (ctx, { from, to }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    if (!DAY.test(from) || !DAY.test(to) || from > to) throw new ConvexError('Invalid dates.');
    if (Date.parse(to) - Date.parse(from) > 130 * 86400000)
      throw new ConvexError('Ask for at most four months at a time.');
    const member = await membership(ctx, userId);
    if (!member) return null;
    const rows = await listMembers(ctx, member.householdId);
    const members = await Promise.all(
      rows.map(async (r) => {
        const s = await settingsFor(ctx, r.userId);
        return { userId: r.userId, sharing: s.transactions && s.household };
      }),
    );
    const sharing = members.find((m) => m.userId === userId)?.sharing ?? false;
    // Seeing others' transfers takes sharing your own.
    if (!sharing) return { sharing, members, transfers: [], regular: [] };
    const byMember = new Map<Id<'users'>, BankTxn[]>();
    const candidates: MemberTxn[] = [];
    for (const m of members.filter((m) => m.sharing)) {
      const txns = await withCategories(
        ctx,
        m.userId,
        await transactionsBetween(ctx, m.userId, shiftDay(from, -5), shiftDay(to, 5), {
          spendingOnly: true,
        }),
      );
      byMember.set(m.userId, txns);
      const firstName = await firstNameOf(ctx, m.userId, '');
      for (const txn of txns)
        if (isPersonTransfer(txn)) candidates.push({ userId: m.userId, firstName, txn });
    }
    const transfers = matchTransfers(candidates).filter((t) => t.day >= from && t.day <= to);
    const regular = regularTransfers(transfers).map((r) => {
      const bills = detectRecurring(byMember.get(r.to as Id<'users'>) ?? [], to)
        .filter((c) => SHARED_BILLS.includes(c.category) && c.monthly >= r.amount * 0.98)
        .sort((a, b) => a.monthly - b.monthly);
      return {
        from: r.from as Id<'users'>,
        to: r.to as Id<'users'>,
        amount: r.amount,
        months: r.months,
        bill: bills[0] ? { category: bills[0].category, monthly: bills[0].monthly } : null,
      };
    });
    return {
      sharing,
      members,
      transfers: transfers.map((t) => ({
        from: t.from as Id<'users'>,
        to: t.to as Id<'users'>,
        amount: t.amount,
        day: t.day,
        named: t.named,
      })),
      regular,
    };
  },
});
