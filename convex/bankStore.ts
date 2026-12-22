import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, internalQuery, type MutationCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import {
  cleanSettings,
  dayOf,
  openFor,
  openTransactions,
  settingsFor,
  settingsRow,
  settingsValidator,
  shiftDay,
  type AccountInfo,
  type PayRuleData,
} from './bankData';
import { grossUp, matchesRule, spendingAccount } from '../packages/core/src/bank';
import { budgetOf } from './access';
import { findRecord, writeRecord } from './records';
import { validExtra } from '../packages/core/src/extra';
import type { ExtraPay } from '../packages/core/src/types';

// The database side of bank syncing. The actions in plaid.ts talk to Plaid
// and seal what it sends; these functions store it. All are internal.

// Rows deleted or written per transaction. More continues in scheduled runs.
const BATCH = 400;

export const item = internalQuery({
  args: { item: v.id('plaidItems') },
  handler: async (ctx, args) => {
    const row = await ctx.db.get('plaidItems', args.item);
    if (!row) return null;
    return { ...row, settings: await settingsFor(ctx, row.userId) };
  },
});

export const userItems = internalQuery({
  args: { userId: v.id('users') },
  handler: async (ctx, { userId }) =>
    ctx.db
      .query('plaidItems')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(20),
});

export const itemByPlaidId = internalQuery({
  args: { itemId: v.string() },
  handler: async (ctx, { itemId }) =>
    ctx.db
      .query('plaidItems')
      .withIndex('by_item', (q) => q.eq('itemId', itemId))
      .unique(),
});

export const allItems = internalQuery({
  args: { after: v.optional(v.id('plaidItems')) },
  handler: async (ctx, { after }) => {
    const page = await ctx.db
      .query('plaidItems')
      .paginate({ numItems: 200, cursor: after ?? null });
    return { ids: page.page.map((i) => i._id), cursor: page.isDone ? null : page.continueCursor };
  },
});

export async function saveSettings(
  ctx: MutationCtx,
  userId: Id<'users'>,
  settings: typeof settingsValidator.type,
) {
  const clean = cleanSettings(settings);
  const row = await settingsRow(ctx, userId);
  const before = await settingsFor(ctx, userId);
  if (row) await ctx.db.patch('bankSettings', row._id, clean);
  else await ctx.db.insert('bankSettings', { userId, ...clean });
  // Turning something off deletes what was stored for it.
  if (before.balances && !clean.balances) await clearBalances(ctx, userId);
  if (before.transactions && !clean.transactions) {
    for (const item of await ctx.db
      .query('plaidItems')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(20))
      await ctx.db.patch('plaidItems', item._id, { cursor: undefined });
    await ctx.scheduler.runAfter(0, internal.bankStore.deleteTransactions, { userId });
  }
  return clean;
}

async function clearBalances(ctx: MutationCtx, userId: Id<'users'>) {
  const accounts = await ctx.db
    .query('bankAccounts')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(200);
  for (const a of accounts)
    if (a.balance !== undefined || a.terms !== undefined)
      await ctx.db.patch('bankAccounts', a._id, {
        balance: undefined,
        balanceAt: undefined,
        terms: undefined,
      });
}

export const deleteTransactions = internalMutation({
  args: { userId: v.id('users') },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    // Stop if transactions were turned back on; a fresh sync replaces them.
    if ((await settingsFor(ctx, userId)).transactions) return null;
    const rows = await ctx.db
      .query('bankTransactions')
      .withIndex('by_user_day', (q) => q.eq('userId', userId))
      .take(BATCH);
    for (const row of rows) await ctx.db.delete('bankTransactions', row._id);
    if (rows.length === BATCH)
      await ctx.scheduler.runAfter(0, internal.bankStore.deleteTransactions, { userId });
    return null;
  },
});

export const saveItem = internalMutation({
  args: {
    userId: v.id('users'),
    itemId: v.string(),
    token: v.string(),
    institution: v.string(),
    settings: settingsValidator,
  },
  returns: v.id('plaidItems'),
  handler: async (ctx, args) => {
    await saveSettings(ctx, args.userId, args.settings);
    const existing = await ctx.db
      .query('plaidItems')
      .withIndex('by_item', (q) => q.eq('itemId', args.itemId))
      .unique();
    if (existing) {
      if (existing.userId !== args.userId) throw new Error('This bank login belongs to someone else.');
      await ctx.db.patch('plaidItems', existing._id, {
        token: args.token,
        institution: args.institution,
        status: 'ok',
      });
      return existing._id;
    }
    return ctx.db.insert('plaidItems', {
      userId: args.userId,
      itemId: args.itemId,
      token: args.token,
      institution: args.institution,
      status: 'ok',
    });
  },
});

export const saveAccounts = internalMutation({
  args: {
    item: v.id('plaidItems'),
    accounts: v.array(
      v.object({
        key: v.string(),
        info: v.string(),
        balance: v.optional(v.string()),
        terms: v.optional(v.string()),
      }),
    ),
    // Terms were fetched, so an account without them has none now. Null
    // when the bank doesn't report terms at all.
    termsChecked: v.optional(v.boolean()),
    noTerms: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get('plaidItems', args.item);
    if (!item) return null;
    const { balances } = await settingsFor(ctx, item.userId);
    const now = Date.now();
    if (args.noTerms && !item.noTerms) await ctx.db.patch('plaidItems', item._id, { noTerms: true });
    const kept = new Set<string>();
    for (const a of args.accounts) {
      const existing = await ctx.db
        .query('bankAccounts')
        .withIndex('by_user_key', (q) => q.eq('userId', item.userId).eq('key', a.key))
        .unique();
      const balance = balances && a.balance ? { balance: a.balance, balanceAt: now } : {};
      const terms = balances && args.termsChecked ? { terms: a.terms } : {};
      if (existing) {
        await ctx.db.patch('bankAccounts', existing._id, { info: a.info, ...balance, ...terms });
        kept.add(existing._id);
      } else {
        kept.add(
          await ctx.db.insert('bankAccounts', {
            userId: item.userId,
            item: item._id,
            key: a.key,
            info: a.info,
            ...balance,
            ...terms,
          }),
        );
      }
    }
    // An account the bank no longer shares goes, with its transactions.
    for (const old of await ctx.db
      .query('bankAccounts')
      .withIndex('by_item', (q) => q.eq('item', item._id))
      .take(200))
      if (!kept.has(old._id)) await deleteAccount(ctx, old);
    return null;
  },
});

async function deleteAccount(ctx: MutationCtx, account: Doc<'bankAccounts'>) {
  const rows = await ctx.db
    .query('bankTransactions')
    .withIndex('by_account', (q) => q.eq('account', account._id))
    .take(BATCH);
  for (const row of rows) await ctx.db.delete('bankTransactions', row._id);
  if (rows.length === BATCH) {
    await ctx.scheduler.runAfter(0, internal.bankStore.deleteAccountLater, { account: account._id });
    return;
  }
  await ctx.db.delete('bankAccounts', account._id);
  // Budget lines saving into it no longer name an account.
  const budget = await budgetOf(ctx, account.userId);
  if (budget?.categories.some((c) => c.account === account._id))
    await ctx.db.patch('budgets', budget._id, {
      categories: budget.categories.map(({ account: linked, ...c }) =>
        linked === account._id ? c : { ...c, ...(linked ? { account: linked } : {}) },
      ),
    });
}

export const deleteAccountLater = internalMutation({
  args: { account: v.id('bankAccounts') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const account = await ctx.db.get('bankAccounts', args.account);
    if (account) await deleteAccount(ctx, account);
    return null;
  },
});

const sealedTxn = v.object({
  key: v.string(),
  accountKey: v.string(),
  day: v.string(),
  data: v.string(),
});

export const saveTransactions = internalMutation({
  args: {
    item: v.id('plaidItems'),
    upserts: v.array(sealedTxn),
    removed: v.array(v.string()),
    cursor: v.optional(v.string()), // Sealed. Saved with the last batch of a sync.
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get('plaidItems', args.item);
    if (!item) return null;
    const userId = item.userId;
    // Transactions were turned off while this sync ran.
    if (!(await settingsFor(ctx, userId)).transactions) return null;
    const accounts = new Map<string, Id<'bankAccounts'>>();
    const accountFor = async (key: string) => {
      if (!accounts.has(key)) {
        const row = await ctx.db
          .query('bankAccounts')
          .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('key', key))
          .unique();
        if (row) accounts.set(key, row._id);
      }
      return accounts.get(key);
    };
    const find = (key: string) =>
      ctx.db
        .query('bankTransactions')
        .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('key', key))
        .unique();
    for (const t of args.upserts) {
      const account = await accountFor(t.accountKey);
      if (!account) continue;
      const existing = await find(t.key);
      if (existing)
        await ctx.db.patch('bankTransactions', existing._id, { account, day: t.day, data: t.data });
      else
        await ctx.db.insert('bankTransactions', {
          userId,
          account,
          key: t.key,
          day: t.day,
          data: t.data,
        });
    }
    for (const key of args.removed) {
      const existing = await find(key);
      if (existing) await ctx.db.delete('bankTransactions', existing._id);
    }
    // Older history than the last pay check covers, like the year a new bank
    // sends after linking: check every deposit against pay rules again.
    const settings = await settingsRow(ctx, userId);
    const oldest = args.upserts.reduce<string | null>(
      (a, t) => (a === null || t.day < a ? t.day : a),
      null,
    );
    if (
      settings?.payScanned &&
      oldest &&
      oldest < shiftDay(settings.payScanned, -PAY_LOOKBACK_DAYS)
    )
      await ctx.db.patch('bankSettings', settings._id, { payScanned: undefined });
    if (args.cursor !== undefined) await ctx.db.patch('plaidItems', item._id, { cursor: args.cursor });
    return null;
  },
});

// Longer than an action can run, so a crashed sync can't block the bank for good.
const SYNC_CLAIM_MS = 11 * 60 * 1000;

/**
 * Claims the bank for one sync. Plaid's webhooks often arrive while a sync is
 * running, and two syncs at once fight over the same records. A sync that
 * can't claim it leaves a note for the running one to sync once more.
 */
export const startSync = internalMutation({
  args: { item: v.id('plaidItems'), attempt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get('plaidItems', args.item);
    if (!item) return false;
    if (item.syncing !== undefined && item.syncing > Date.now()) {
      await ctx.db.patch('plaidItems', item._id, {
        again: Math.min(item.again ?? args.attempt, args.attempt),
      });
      return false;
    }
    await ctx.db.patch('plaidItems', item._id, {
      syncing: Date.now() + SYNC_CLAIM_MS,
      again: undefined,
    });
    return true;
  },
});

export const finishSync = internalMutation({
  args: {
    item: v.id('plaidItems'),
    status: v.union(v.literal('ok'), v.literal('relink'), v.literal('error')),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get('plaidItems', args.item);
    if (!item) return null;
    await ctx.db.patch('plaidItems', item._id, {
      status: args.status,
      syncing: undefined,
      again: undefined,
      ...(args.status === 'ok' ? { syncedAt: Date.now() } : {}),
    });
    if (item.again !== undefined)
      await ctx.scheduler.runAfter(0, internal.plaid.syncItem, {
        item: item._id,
        attempt: item.again,
      });
    if (args.status === 'ok' && (await settingsFor(ctx, item.userId)).pay)
      await ctx.scheduler.runAfter(0, internal.bankStore.importPay, { userId: item.userId });
    return null;
  },
});

export const setStatus = internalMutation({
  args: {
    itemId: v.string(),
    status: v.union(v.literal('ok'), v.literal('relink'), v.literal('error')),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db
      .query('plaidItems')
      .withIndex('by_item', (q) => q.eq('itemId', args.itemId))
      .unique();
    if (item) await ctx.db.patch('plaidItems', item._id, { status: args.status });
    return null;
  },
});

/** Deletes a bank login and everything stored from it. */
export async function deleteItem(ctx: MutationCtx, item: Doc<'plaidItems'>) {
  const accounts = await ctx.db
    .query('bankAccounts')
    .withIndex('by_item', (q) => q.eq('item', item._id))
    .take(200);
  for (const account of accounts) await deleteAccount(ctx, account);
  await ctx.db.delete('plaidItems', item._id);
}

export const removeItem = internalMutation({
  args: { item: v.id('plaidItems') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const item = await ctx.db.get('plaidItems', args.item);
    if (item) await deleteItem(ctx, item);
    return null;
  },
});

/** Erases every bank record of a person, for account deletion. Tokens go to Plaid first. */
export async function eraseBankData(ctx: MutationCtx, userId: Id<'users'>) {
  for (const item of await ctx.db
    .query('plaidItems')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(20)) {
    await ctx.scheduler.runAfter(0, internal.plaid.forgetAtPlaid, {
      userId,
      itemId: item.itemId,
      token: item.token,
    });
    await deleteItem(ctx, item);
  }
  const settings = await settingsRow(ctx, userId);
  if (settings) await ctx.db.delete('bankSettings', settings._id);
  for (const rule of await ctx.db
    .query('payRules')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .take(200)) {
    await deleteImports(ctx, rule._id);
    await ctx.db.delete('payRules', rule._id);
  }
  for (const goal of await ctx.db
    .query('savingsGoals')
    .withIndex('by_owner', (q) => q.eq('owner', userId))
    .take(200))
    await ctx.db.delete('savingsGoals', goal._id);
}

export async function deleteImports(ctx: MutationCtx, rule: Id<'payRules'>) {
  const rows = await ctx.db
    .query('bankImports')
    .withIndex('by_rule', (q) => q.eq('rule', rule))
    .take(2000);
  for (const row of rows) await ctx.db.delete('bankImports', row._id);
  return rows;
}

/**
 * Takes back the pay entries a rule made so the next import makes them again
 * with the rule's new settings. Entries the person deleted themselves stay
 * deleted: their deposits stay marked as done.
 */
export async function redoEntries(ctx: MutationCtx, userId: Id<'users'>, rule: Id<'payRules'>) {
  const rows = await ctx.db
    .query('bankImports')
    .withIndex('by_rule', (q) => q.eq('rule', rule))
    .take(2000);
  for (const row of rows) {
    const entry = await findRecord(ctx, userId, 'extra', row.extraId);
    if (!entry?.data) continue;
    await writeRecord(ctx, userId, 'extra', row.extraId, null, { existing: entry });
    await ctx.db.delete('bankImports', row._id);
  }
}

/**
 * A workplace switched between take-home and before-tax pay, or changed how
 * it's employed: its rules' pay entries are redone, since that decides
 * whether deposits are worked back to pay before tax.
 */
export const redoWorkplace = internalMutation({
  args: { userId: v.id('users'), workplaceId: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, workplaceId }) => {
    const rules = await ctx.db
      .query('payRules')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(50);
    let redone = false;
    for (const r of rules) {
      const rule = await openFor<PayRuleData>(userId, r.data);
      if (rule.workplaceId !== workplaceId || !rule.afterTax) continue;
      await redoEntries(ctx, userId, r._id);
      redone = true;
    }
    if (redone) {
      await rescanPay(ctx, userId);
      await ctx.scheduler.runAfter(0, internal.bankStore.importPay, { userId });
    }
    return null;
  },
});

// Transactions checked per run of importPay. More continue in scheduled runs.
const PAY_PAGE = 300;
// Each check starts this many days before the last one ended, to catch
// transactions that post late or are dated back.
export const PAY_LOOKBACK_DAYS = 30;

/** Makes the next pay import check every deposit from each rule's start again. */
export async function rescanPay(ctx: MutationCtx, userId: Id<'users'>) {
  const row = await settingsRow(ctx, userId);
  if (row?.payScanned) await ctx.db.patch('bankSettings', row._id, { payScanned: undefined });
}

/**
 * Makes pay entries from deposits that match the person's pay rules. Each
 * deposit is imported once: deleting or editing the entry afterwards sticks.
 * Transactions are read a page at a time, oldest first, from the earliest
 * rule's start, or from a little before the last check ended.
 */
export const importPay = internalMutation({
  args: {
    userId: v.id('users'),
    // Set on the runs that continue a check: where it is and the days it covers.
    cursor: v.optional(v.string()),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = args;
    const settings = await settingsRow(ctx, userId);
    if (!settings || !(await settingsFor(ctx, userId)).pay) return null;
    const rules = await Promise.all(
      (
        await ctx.db
          .query('payRules')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .take(50)
      ).map(async (r) => ({ id: r._id, ...(await openFor<PayRuleData>(userId, r.data)) })),
    );
    const active = rules.filter((r) => r.kind !== 'track');
    if (!active.length) return null;
    const earliest = active.reduce((a, r) => (r.from < a ? r.from : a), active[0].from);
    const to = args.to ?? dayOf(Date.now());
    let from = args.from;
    if (from === undefined) {
      const resume = settings.payScanned && shiftDay(settings.payScanned, -PAY_LOOKBACK_DAYS);
      from = resume && resume > earliest ? resume : earliest;
    }
    const start = from;
    const page = await ctx.db
      .query('bankTransactions')
      .withIndex('by_user_day', (q) => q.eq('userId', userId).gte('day', start).lte('day', to))
      .paginate({ cursor: args.cursor ?? null, numItems: PAY_PAGE });
    // Loans and investments post their own interest and payments, so only
    // chequing, savings and card transactions can be pay.
    const spending = new Set<string>();
    for (const a of await ctx.db
      .query('bankAccounts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .take(100))
      if (spendingAccount((await openFor<AccountInfo>(userId, a.info)).type)) spending.add(a._id);
    const txns = await openTransactions(
      userId,
      page.page.filter((row) => spending.has(row.account)),
    );
    const user = await ctx.db.get('users', userId);
    const workplaces = new Map<string, Doc<'workplaces'>['data']>();
    const workplace = async (id: string) => {
      if (!workplaces.has(id)) {
        const row = await ctx.db
          .query('workplaces')
          .withIndex('by_user_record', (q) => q.eq('userId', userId).eq('id', id))
          .unique();
        workplaces.set(id, row?.data ?? null);
      }
      return workplaces.get(id);
    };
    for (const t of txns) {
      // A deposit counts once, for the first rule that takes it.
      const rule = active.find((r) => matchesRule(t, r));
      if (!rule) continue;
      const done = await ctx.db
        .query('bankImports')
        .withIndex('by_user_transaction', (q) => q.eq('userId', userId).eq('transaction', t.id))
        .unique();
      if (done) continue;
      const place = await workplace(rule.workplaceId);
      if (!place) continue; // The workplace was deleted
      const employment = place.employment ?? 'employee';
      const deposit = -t.amount;
      const afterTax = rule.afterTax && employment !== 'self';
      // After-tax paycheques and bonuses are worked back to pay before tax,
      // unless the workplace records take-home pay. Other after-tax deposits,
      // like tips, are irregular, so they're kept as take-home pay instead.
      const grossed = afterTax && !place.takeHome && (rule.kind === 'pay' || rule.kind === 'bonus');
      const amount =
        grossed
          ? grossUp(deposit, rule.perYear, user?.province ?? 'AB', employment, Number(t.day.slice(0, 4)))
          : Math.round(deposit * 100) / 100;
      const kind: ExtraPay['kind'] = rule.kind === 'pay' ? 'salary' : rule.kind === 'track' ? 'other' : rule.kind;
      const extraId = 'bank-' + t.id.slice(0, 20).replace(/[^A-Za-z0-9]/g, '');
      const entry = {
        workplaceId: rule.workplaceId,
        kind,
        day: t.day,
        amount,
        direct: kind === 'tips',
        // Each deposit says for itself whether it's after tax, so cash tips
        // deposited before tax are taxed even where paycheques are take-home.
        takeHome: afterTax && !grossed,
        // Says where an estimate came from, like "From a $810.00 deposit, after tax".
        note:
          (rule.match.kind === 'cash' ? 'Cash deposit' : 'Bank deposit') +
          (amount !== Math.round(deposit * 100) / 100
            ? ` of $${deposit.toFixed(2)}, after tax`
            : ''),
      };
      if (!validExtra({ id: extraId, ...entry })) continue;
      const existing = await findRecord(ctx, userId, 'extra', extraId);
      // An entry removed along with its old rule comes back for the new one.
      if (!existing?.data) await writeRecord(ctx, userId, 'extra', extraId, entry, { existing });
      await ctx.db.insert('bankImports', { userId, transaction: t.id, rule: rule.id, extraId });
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.bankStore.importPay, {
        userId,
        cursor: page.continueCursor,
        from: start,
        to,
      });
    else await ctx.db.patch('bankSettings', settings._id, { payScanned: to });
    return null;
  },
});
