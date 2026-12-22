import { expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { sealFor } from '../../convex/bankData';
import { setup } from './setup';

// chooseCategory in convex/bank.ts: putting bank spending in the budget
// category the person wants, for a payee or for one transaction.

async function withCostco() {
  const { t, as, person } = setup();
  const ana = await person('Ana Lee');
  await t.run(async (ctx) => {
    await ctx.db.insert('bankSettings', {
      userId: ana,
      balances: false,
      transactions: true,
      pay: false,
      household: false,
    });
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
      key: 'card',
      info: await sealFor(ana, { name: 'Visa', officialName: null, mask: null, type: 'credit', subtype: null }),
    });
    const txn = async (key: string, day: string, data: object) =>
      ctx.db.insert('bankTransactions', {
        userId: ana,
        account,
        key,
        day,
        data: await sealFor(ana, {
          merchant: null,
          detailed: null,
          channel: null,
          pending: false,
          currency: 'CAD',
          ...data,
        }),
      });
    const costco = { name: 'COSTCO WHOLESALE #123', merchant: 'Costco', category: 'GENERAL_MERCHANDISE' };
    await txn('c1', '2026-12-01', { amount: 180, ...costco });
    await txn('c2', '2026-12-08', { amount: 60, ...costco });
    await txn('pay', '2026-12-10', {
      amount: 500,
      name: 'PAYMENT THANK YOU',
      category: 'LOAN_PAYMENTS',
      detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
    });
  });
  const read = async () =>
    Object.fromEntries(
      (await as(ana).query(api.bank.transactions, { from: '2026-12-01', to: '2026-12-31' })).map(
        (t) => [t.id, [t.chosen ?? null, t.chosenFor ?? null]],
      ),
    );
  return { as: as(ana), read };
}

test('a payee’s category covers all its payments, and one transaction can differ', async () => {
  const { as, read } = await withCostco();
  await as.mutation(api.bank.chooseCategory, { txn: 'c1', category: 'Groceries', payee: true });
  expect(await read()).toMatchObject({
    c1: ['Groceries', 'payee'],
    c2: ['Groceries', 'payee'],
    pay: [null, null],
  });
  expect(await as.query(api.bank.categoryRules, {})).toEqual({
    payees: [{ key: 'costco', name: 'Costco', category: 'Groceries' }],
    single: 0,
  });

  await as.mutation(api.bank.chooseCategory, { txn: 'c2', category: 'Home', payee: false });
  expect(await read()).toMatchObject({ c1: ['Groceries', 'payee'], c2: ['Home', 'one'] });

  // Back to the payee's category: the single choice is no longer needed.
  await as.mutation(api.bank.chooseCategory, { txn: 'c2', category: 'Groceries', payee: false });
  expect((await as.query(api.bank.categoryRules, {})).single).toBe(0);

  // The bank's category for every payment again.
  await as.mutation(api.bank.chooseCategory, { txn: 'c1', category: null, payee: true });
  expect(await read()).toMatchObject({ c1: [null, null], c2: [null, null] });
});

test('only spending can be given a category', async () => {
  const { as } = await withCostco();
  await expect(
    as.mutation(api.bank.chooseCategory, { txn: 'pay', category: 'Shopping', payee: true }),
  ).rejects.toThrow('Only spending');
  await expect(
    as.mutation(api.bank.chooseCategory, { txn: 'nope', category: 'Shopping', payee: true }),
  ).rejects.toThrow('gone');
});

test('forgetting a payee’s category', async () => {
  const { as, read } = await withCostco();
  await as.mutation(api.bank.chooseCategory, { txn: 'c1', category: 'Groceries', payee: true });
  await as.mutation(api.bank.forgetCategory, { payee: 'costco' });
  expect(await read()).toMatchObject({ c1: [null, null] });
});

test('a budget line keeps the categories it counts', async () => {
  const { as } = await withCostco();
  await as.mutation(api.budgets.save, {
    scope: 'me',
    budget: {
      income: { source: 'tracked' },
      categories: [
        {
          id: 'net',
          name: 'Internet and phone',
          amount: 90,
          kind: 'spending',
          matches: [' Internet ', 'internet'],
        },
      ],
    },
  });
  const saved = await as.query(api.budgets.get, { scope: 'me' });
  expect(saved?.categories[0].matches).toEqual(['Internet']);
});
