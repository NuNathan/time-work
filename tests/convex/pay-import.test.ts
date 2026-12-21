import { afterEach, expect, test, vi } from 'vitest';
import { internal } from '../../convex/_generated/api';
import { sealFor } from '../../convex/bankData';
import { sourceKey } from '../../packages/core/src/bank';
import { setup } from './setup';

// importPay in convex/bankStore.ts turns deposits into pay entries.

afterEach(() => vi.useRealTimers());

test('pay import reads every page of transactions, so recent deposits aren’t missed', async () => {
  vi.useFakeTimers();
  const { t, person } = setup();
  const ana = await person('Ana Lee');
  const deposit = { name: 'ACME CORP PAYROLL', merchant: null };
  await t.run(async (ctx) => {
    await ctx.db.insert('bankSettings', {
      userId: ana,
      balances: false,
      transactions: true,
      pay: true,
      household: false,
    });
    await ctx.db.insert('workplaces', {
      userId: ana,
      id: 'cafe',
      editedAt: 1,
      data: { name: 'Juniper Café', color: '#6243d9', hourlyRate: null, createdAt: 1 },
      updatedAt: 0n,
    } as never);
    const item = await ctx.db.insert('plaidItems', {
      userId: ana,
      itemId: 'item',
      token: 'sealed',
      institution: 'sealed',
      status: 'ok',
    });
    const account = await ctx.db.insert('bankAccounts', {
      userId: ana,
      item,
      key: 'chequing',
      info: await sealFor(ana, {
        name: 'Chequing',
        officialName: null,
        mask: null,
        type: 'depository',
        subtype: 'checking',
      }),
    });
    await ctx.db.insert('payRules', {
      userId: ana,
      data: await sealFor(ana, {
        match: { kind: 'source', key: sourceKey(deposit) },
        name: 'Acme',
        workplaceId: 'cafe',
        kind: 'pay',
        afterTax: false,
        perYear: 26,
        from: '2026-01-01',
      }),
    });
    // Many purchases, older than the one paycheque at the end: more than a
    // few pages of transactions.
    const txn = (key: string, day: string, data: object) =>
      sealFor(ana, { merchant: null, category: null, detailed: null, channel: null, pending: false, currency: 'CAD', ...data }).then(
        (sealed) => ctx.db.insert('bankTransactions', { userId: ana, account, key, day, data: sealed }),
      );
    for (let i = 0; i < 700; i++)
      await txn(`buy${i}`, `2026-${String(1 + (i % 10)).padStart(2, '0')}-10`, {
        amount: 12.5,
        name: 'COFFEE SHOP',
      });
    await txn('pay', '2026-11-28', { amount: -1600, ...deposit, category: 'INCOME', detailed: 'INCOME_WAGES' });
  });

  await t.mutation(internal.bankStore.importPay, { userId: ana });
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  const result = await t.run(async (ctx) => ({
    entries: (await ctx.db.query('extra').collect()).map((e) => e.data),
    settings: await ctx.db.query('bankSettings').first(),
  }));
  expect(result.entries).toEqual([
    expect.objectContaining({ workplaceId: 'cafe', kind: 'salary', day: '2026-11-28', amount: 1600 }),
  ]);
  // The next import starts near the end of this one instead of from the start.
  expect(result.settings?.payScanned).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});
