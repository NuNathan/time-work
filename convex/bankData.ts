import { v, type Infer } from 'convex/values';
import { env, type QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { blindIndex, open, seal } from '../packages/core/src/vault';
import {
  applyCategoryRules,
  noCategoryRules,
  spendingAccount,
  type BankTxn,
  type CategoryRules,
  type PayMatch,
} from '../packages/core/src/bank';

// Sealing and reading bank data. Every sealed value is tied to its owner, so
// a value moved to another person's row won't open. Access tokens are also
// tied to their item.

const owner = (userId: Id<'users'>) => 'user:' + userId;
const tokenContext = (userId: Id<'users'>, itemId: string) => `token:${userId}:${itemId}`;

export const sealFor = (userId: Id<'users'>, value: unknown) =>
  seal(value, env.BANK_DATA_KEY, owner(userId));
export const openFor = <T>(userId: Id<'users'>, stored: string) =>
  open<T>(stored, env.BANK_DATA_KEY, owner(userId));
export const sealToken = (userId: Id<'users'>, itemId: string, token: string) =>
  seal(token, env.BANK_DATA_KEY, tokenContext(userId, itemId));
export const openToken = (userId: Id<'users'>, itemId: string, stored: string) =>
  open<string>(stored, env.BANK_DATA_KEY, tokenContext(userId, itemId));
/** The stored form of one of Plaid's ids. */
export const plaidKey = (userId: Id<'users'>, kind: 'account' | 'transaction', id: string) =>
  blindIndex(kind + ':' + id, env.BANK_DATA_KEY, owner(userId));

export type Institution = { name: string; id: string | null };
export type AccountInfo = {
  name: string;
  officialName: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
};
export type Balance = {
  current: number | null;
  available: number | null;
  limit: number | null;
  currency: string | null;
};
/**
 * A loan or card's terms as the bank reports them (Plaid Liabilities): the
 * yearly interest rate, the minimum or regular payment, and when it's due.
 */
export type Terms = {
  rate: number | null;
  minimum: number | null;
  nextDue: string | null;
  lastPayment: number | null;
};
/** What's sealed for each transaction. */
export type TxnData = Omit<BankTxn, 'id' | 'accountId' | 'day'> & { currency: string | null };

export const payKind = v.union(
  v.literal('pay'), // A paycheque or payment for work
  v.literal('tips'),
  v.literal('bonus'),
  v.literal('other'),
  v.literal('track'), // Label the deposits as pay from the workplace, without adding pay
);
export const payMatch = v.union(
  v.object({ kind: v.literal('source'), key: v.string() }),
  v.object({ kind: v.literal('cash') }),
);
export const payRuleData = v.object({
  match: payMatch,
  name: v.string(), // The source as shown when the rule was made
  accountId: v.optional(v.id('bankAccounts')),
  workplaceId: v.string(),
  kind: payKind,
  afterTax: v.boolean(), // Deposits are take-home pay, so estimate the pay before tax
  perYear: v.number(), // Paycheques a year, for estimating tax
  from: v.string(), // YYYY-MM-DD, the first deposit to import
});
export type PayRuleData = Infer<typeof payRuleData> & { match: PayMatch };

export const settingsValidator = v.object({
  balances: v.boolean(),
  transactions: v.boolean(),
  pay: v.boolean(),
  household: v.boolean(),
});
export type Settings = Infer<typeof settingsValidator>;
export const noSettings: Settings = {
  balances: false,
  transactions: false,
  pay: false,
  household: false,
};

/** Pay and household matching read transactions, so they're off without them. */
export function cleanSettings(s: Settings): Settings {
  return {
    balances: s.balances,
    transactions: s.transactions,
    pay: s.transactions && s.pay,
    household: s.transactions && s.household,
  };
}

export async function settingsRow(ctx: QueryCtx, userId: Id<'users'>) {
  return ctx.db
    .query('bankSettings')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
}

export async function settingsFor(ctx: QueryCtx, userId: Id<'users'>): Promise<Settings> {
  const row = await settingsRow(ctx, userId);
  return row
    ? { balances: row.balances, transactions: row.transactions, pay: row.pay, household: row.household }
    : noSettings;
}

/** The budget categories a person chose in place of the bank's. */
export async function categoryRulesFor(ctx: QueryCtx, userId: Id<'users'>): Promise<CategoryRules> {
  const row = await settingsRow(ctx, userId);
  return row?.categories ? openFor<CategoryRules>(userId, row.categories) : noCategoryRules;
}

/** Transactions with the categories their owner chose for them. */
export async function withCategories(ctx: QueryCtx, userId: Id<'users'>, txns: BankTxn[]) {
  return applyCategoryRules(txns, await categoryRulesFor(ctx, userId));
}

/** Opens transaction rows into the shape the bank calculations use. */
export async function openTransactions(
  userId: Id<'users'>,
  rows: Doc<'bankTransactions'>[],
): Promise<BankTxn[]> {
  return Promise.all(
    rows.map(async (row) => {
      const data = await openFor<TxnData>(userId, row.data);
      return {
        id: row.key,
        accountId: row.account,
        day: row.day,
        amount: data.amount,
        name: data.name,
        merchant: data.merchant,
        counterparty: data.counterparty ?? null,
        raw: data.raw ?? null,
        category: data.category,
        detailed: data.detailed,
        channel: data.channel,
        pending: data.pending,
      };
    }),
  );
}

/**
 * A person's transactions from one day to another, inclusive, oldest first.
 * With `spendingOnly`, only those in chequing, savings and credit card
 * accounts: loans and investments post their own interest and payments.
 */
export async function transactionsBetween(
  ctx: QueryCtx,
  userId: Id<'users'>,
  from: string,
  to: string,
  { limit = 4000, spendingOnly = false } = {},
) {
  let rows = await ctx.db
    .query('bankTransactions')
    .withIndex('by_user_day', (q) => q.eq('userId', userId).gte('day', from).lte('day', to))
    .take(limit);
  if (spendingOnly) {
    const keep = new Set<string>();
    for (const a of await ctx.db
      .query('bankAccounts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(100))
      if (spendingAccount((await openFor<AccountInfo>(userId, a.info)).type)) keep.add(a._id);
    rows = rows.filter((r) => keep.has(r.account));
  }
  return openTransactions(userId, rows);
}

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const shiftDay = (day: string, days: number) =>
  dayOf(Date.parse(day + 'T12:00:00Z') + days * 86400000);
