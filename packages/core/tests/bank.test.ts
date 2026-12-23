import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cadenceOf,
  coveredBy,
  detectRecurring,
  estimateBudget,
  goalPlan,
  grossUp,
  incomeSources,
  otherIncome,
  isCashDeposit,
  matchesRule,
  matchTransfers,
  monthFlow,
  regularTransfers,
  sourceKey,
  sourceName,
  transactionName,
  type BankTxn,
} from '../src/bank';
import { estimateTaxes } from '../src/taxes';
import { blindIndex, open, seal } from '../src/vault';

let next = 0;
const txn = (day: string, amount: number, name: string, extra: Partial<BankTxn> = {}): BankTxn => ({
  id: 't' + next++,
  accountId: 'chequing',
  day,
  amount,
  name,
  merchant: null,
  category: null,
  detailed: null,
  channel: null,
  pending: false,
  ...extra,
});

test('source keys ignore payment noise', () => {
  assert.equal(sourceKey({ name: 'POS PURCHASE NETFLIX.COM 866-579', merchant: null }), 'netflix');
  assert.equal(sourceKey({ name: 'whatever', merchant: 'Netflix' }), 'netflix');
});

test("a card's own wording doesn't name the payee", () => {
  const card = { name: 'Prepaid Visa purchase', merchant: null };
  const tims = { ...card, raw: 'PREPAID VISA PURCHASE: TIM HORTONS #1234' };
  const shell = { ...card, raw: 'Prepaid Visa purchase SHELL C12345' };
  assert.equal(sourceKey(tims), 'tim hortons');
  assert.equal(sourceName(tims), 'Tim Hortons');
  assert.equal(transactionName(tims), 'TIM HORTONS #1234');
  assert.notEqual(sourceKey(tims), sourceKey(shell));
  // Plaid's counterparty comes before the raw description.
  assert.equal(sourceName({ ...tims, counterparty: "Tim Horton's" }), "Tim Horton's");
  // With nothing better, the card's words still group as before.
  assert.equal(sourceKey(card), 'prepaid visa purchase');
  assert.equal(transactionName(card), 'Prepaid Visa purchase');
  assert.equal(sourceKey({ name: 'PREPAID TIM HORTONS', merchant: null }), 'tim hortons');
});

test('payees that already said who they were keep their keys', () => {
  const extra = { counterparty: 'Someone Else', raw: 'SOMETHING ELSE ENTIRELY' };
  assert.equal(sourceKey({ name: 'APPLE.COM/BILL', merchant: 'Apple', ...extra }), 'apple');
  assert.equal(sourceKey({ name: 'POS PURCHASE NETFLIX.COM 866-579', merchant: null, ...extra }), 'netflix');
  assert.equal(sourceName({ name: 'x', merchant: 'Netflix', ...extra }), 'Netflix');
  assert.equal(transactionName({ name: 'POS PURCHASE NETFLIX.COM', merchant: null }), 'POS PURCHASE NETFLIX.COM');
});

test('cadence needs gaps that agree', () => {
  assert.equal(cadenceOf(['2026-01-01', '2026-02-01', '2026-03-01']), 'monthly');
  assert.equal(cadenceOf(['2026-01-02', '2026-01-16', '2026-01-30', '2026-02-13']), 'biweekly');
  assert.equal(cadenceOf(['2026-01-01', '2026-01-09', '2026-03-20']), null);
  // Two weekly payments aren't enough to call it weekly.
  assert.equal(cadenceOf(['2026-01-01', '2026-01-08']), null);
});

test('recurring costs are found, and one-off or stopped ones are not', () => {
  const rent = { category: 'RENT_AND_UTILITIES', detailed: 'RENT_AND_UTILITIES_RENT' };
  const txns = [
    txn('2026-09-01', 1800, 'Rent payment', rent),
    txn('2026-10-01', 1800, 'Rent payment', rent),
    txn('2026-11-01', 1800, 'Rent payment', rent),
    txn('2026-12-01', 1800, 'Rent payment', rent),
    txn('2026-10-12', 16.99, 'NETFLIX.COM', { category: 'ENTERTAINMENT' }),
    txn('2026-11-12', 16.99, 'NETFLIX.COM', { category: 'ENTERTAINMENT' }),
    txn('2026-12-12', 16.99, 'NETFLIX.COM', { category: 'ENTERTAINMENT' }),
    // Stopped in the summer.
    txn('2026-05-03', 60, 'Gym Club', { category: 'PERSONAL_CARE' }),
    txn('2026-06-03', 60, 'Gym Club', { category: 'PERSONAL_CARE' }),
    // Groceries at varying amounts are not a regular cost.
    txn('2026-11-02', 84, 'Grocer', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    txn('2026-12-02', 152, 'Grocer', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    // A transfer is not a cost.
    txn('2026-11-05', 500, 'E-TRANSFER SENT', { category: 'TRANSFER_OUT' }),
    txn('2026-12-05', 500, 'E-TRANSFER SENT', { category: 'TRANSFER_OUT' }),
  ];
  const found = detectRecurring(txns, '2026-12-20');
  assert.deepEqual(
    found.map((f) => [f.name, f.cadence, f.monthly, f.category]),
    [
      ['Rent', 'monthly', 1800, 'Rent'],
      ['Netflix', 'monthly', 16.99, 'Entertainment'],
    ],
  );
  assert.equal(coveredBy(found[0], ['Food', 'Savings']), undefined);
  assert.equal(coveredBy(found[0], ['Rent or mortgage']), 'Rent or mortgage');
  assert.equal(coveredBy(found[0], ['rent']), 'rent');
});

test('a budget estimate averages each category per month', () => {
  const txns = [
    txn('2026-10-01', 300, 'Grocer', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    txn('2026-11-01', 300, 'Grocer', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    txn('2026-12-01', 300, 'Grocer', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    txn('2026-09-25', 900, 'Payroll', { category: 'INCOME' }),
  ];
  const estimate = estimateBudget(txns, '2026-12-28');
  assert.deepEqual(estimate, [{ name: 'Groceries', amount: 310 }]);
});

test('regular costs with their own line are left out of the category estimate', () => {
  const fun = { category: 'ENTERTAINMENT', detailed: 'ENTERTAINMENT_TV_AND_MOVIES' };
  const txns = [
    txn('2026-10-02', 20, 'Netflix', fun),
    txn('2026-11-02', 20, 'Netflix', fun),
    txn('2026-12-02', 20, 'Netflix', fun),
    txn('2026-10-15', 90, 'Cinema', fun),
    txn('2026-11-15', 90, 'Cinema', fun),
    txn('2026-12-15', 90, 'Cinema', fun),
  ];
  assert.deepEqual(estimateBudget(txns, '2026-12-28'), [{ name: 'Entertainment', amount: 115 }]);
  const netflix = sourceKey(txns[0]);
  assert.deepEqual(estimateBudget(txns, '2026-12-28', new Set([netflix])), [
    { name: 'Entertainment', amount: 95 },
  ]);
  // Only the regular cost: nothing left over for the category.
  assert.deepEqual(estimateBudget(txns.slice(0, 3), '2026-12-28', new Set([netflix])), []);
});

test('pay and cash deposits are grouped by source and account', () => {
  const pay = { category: 'INCOME', detailed: 'INCOME_WAGES' };
  const txns = [
    txn('2026-11-06', -1200, 'ACME CORP PAYROLL', pay),
    txn('2026-11-20', -1200, 'ACME CORP PAYROLL', pay),
    txn('2026-12-04', -1250, 'ACME CORP PAYROLL', pay),
    txn('2026-12-06', -140, 'ATM CASH DEPOSIT', { category: 'TRANSFER_IN', detailed: 'TRANSFER_IN_DEPOSIT' }),
    txn('2026-12-07', -60, 'Coffee refund', { category: 'FOOD_AND_DRINK' }),
  ];
  const sources = incomeSources(txns, '2026-12-20');
  assert.deepEqual(
    sources.map((s) => [s.kind, s.key, s.count, s.typical, s.cadence]),
    [
      ['source', 'acme payroll', 3, 1200, 'biweekly'],
      ['cash', 'cash', 1, 140, null],
    ],
  );
  assert.ok(isCashDeposit(txns[3]));
  const rule = { match: { kind: 'cash' as const }, accountId: 'chequing', from: '2026-12-01' };
  assert.ok(matchesRule(txns[3], rule));
  assert.ok(!matchesRule(txns[3], { ...rule, accountId: 'savings' }));
  assert.ok(!matchesRule(txns[0], { match: { kind: 'source', key: 'acme payroll' }, from: '2026-12-01' }));
});

test('other money in, like PayPal, is grouped by source and can be matched', () => {
  const app = { category: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' };
  const txns = [
    txn('2026-11-03', -85, 'PAYPAL TRANSFER', app),
    txn('2026-12-11', -40.5, 'PAYPAL TRANSFER', app),
    txn('2026-12-12', -300, 'ONLINE TRANSFER', app),
    txn('2026-12-13', -500, 'TFR FROM SAVINGS', { category: 'TRANSFER_IN', detailed: 'TRANSFER_IN_SAVINGS' }),
    txn('2026-12-14', -60, 'Coffee refund', { category: 'FOOD_AND_DRINK' }),
    txn('2026-12-15', -2, 'INTEREST', { category: 'INCOME', detailed: 'INCOME_INTEREST_EARNED' }),
    txn('2026-12-16', -1200, 'ACME CORP PAYROLL', { category: 'INCOME', detailed: 'INCOME_WAGES' }),
  ];
  const sources = otherIncome(txns, '2026-12-20');
  // PayPal keeps its name rather than joining every other transfer.
  assert.deepEqual(
    sources.map((s) => [s.key, s.name, s.count]),
    [
      ['transfer', 'Transfer', 1],
      ['paypal transfer', 'Paypal Transfer', 2],
    ],
  );
  const rule = { match: { kind: 'source' as const, key: 'paypal transfer' }, from: '2026-01-01' };
  assert.ok(matchesRule(txns[0], rule));
  assert.ok(!matchesRule(txns[2], rule));
  // Rules made from pay deposits match as before.
  const pay = { match: { kind: 'source' as const, key: 'acme payroll' }, from: '2026-01-01' };
  assert.ok(matchesRule(txns[6], pay));
});

test('grossing up a paycheque leaves the same take-home after tax', () => {
  const gross = grossUp(1500, 26, 'ON', 'employee', 2026);
  assert.ok(gross > 1500);
  const net = estimateTaxes(new Map([[2026, gross * 26]]), {}, 'ON')!.netIncome / 26;
  assert.ok(Math.abs(net - 1500) < 1, `net ${net}`);
});

test('transfers between household members match by amount and day', () => {
  const t = (day: string, amount: number, name: string) =>
    txn(day, amount, name, { category: amount > 0 ? 'TRANSFER_OUT' : 'TRANSFER_IN' });
  const members = [
    { userId: 'alex', firstName: 'Alex', txn: t('2026-10-28', 900, 'E-TRANSFER TO SAM') },
    { userId: 'sam', firstName: 'Sam', txn: t('2026-10-29', -900, 'E-TRANSFER FROM ALEX') },
    { userId: 'alex', firstName: 'Alex', txn: t('2026-11-28', 900, 'INTERAC E-TRANSFER') },
    { userId: 'sam', firstName: 'Sam', txn: t('2026-11-28', -900, 'INTERAC E-TRANSFER') },
    // Same amount but too far apart.
    { userId: 'alex', firstName: 'Alex', txn: t('2026-12-01', 50, 'E-TRANSFER') },
    { userId: 'sam', firstName: 'Sam', txn: t('2026-12-12', -50, 'E-TRANSFER') },
  ];
  const found = matchTransfers(members);
  assert.deepEqual(
    found.map((f) => [f.from, f.to, f.amount, f.day, f.named]),
    [
      ['alex', 'sam', 900, '2026-11-28', false],
      ['alex', 'sam', 900, '2026-10-28', true],
    ],
  );
  assert.deepEqual(regularTransfers(found), [{ from: 'alex', to: 'sam', amount: 900, months: 2 }]);
});

test('a goal with a date needs a monthly amount; one with a monthly amount gets a date', () => {
  const dated = goalPlan(
    { target: 10000, saved: 4000, startSaved: 4000, startDay: '2026-12-20', targetDay: '2027-12-20' },
    '2026-12-20',
  );
  assert.equal(dated.left, 6000);
  assert.ok(Math.abs(dated.monthly - 500) < 1);
  const paced = goalPlan(
    { target: 10000, saved: 4000, startSaved: 2000, startDay: '2026-08-20', monthly: 500 },
    '2026-12-20',
  );
  assert.equal(paced.monthsLeft, 12);
  assert.equal(paced.finishDay?.slice(0, 7), '2027-12');
  assert.ok(paced.pace! >= 490 && paced.onTrack);
  const done = goalPlan({ target: 100, saved: 120, startSaved: 0, startDay: '2026-01-01' }, '2026-12-20');
  assert.ok(done.done);
});

test('sealed values open only with the same key and context', async () => {
  const key = 'a'.repeat(64);
  const sealed = await seal({ amount: 12.5 }, key, 'user1');
  assert.notEqual(sealed, await seal({ amount: 12.5 }, key, 'user1'));
  assert.deepEqual(await open(sealed, key, 'user1'), { amount: 12.5 });
  await assert.rejects(open(sealed, key, 'user2'));
  await assert.rejects(open(sealed, 'b'.repeat(64), 'user1'));
  assert.equal(await blindIndex('txn_1', key, 'user1'), await blindIndex('txn_1', key, 'user1'));
  assert.notEqual(await blindIndex('txn_1', key, 'user1'), await blindIndex('txn_1', key, 'user2'));
});

test('the month so far counts money in and out, but not moves between own accounts', () => {
  const t = (day: string, amount: number, name: string, accountId: string, extra: Partial<BankTxn> = {}) =>
    txn(day, amount, name, { accountId, ...extra });
  const flow = monthFlow([
    t('2026-12-05', -810, 'Payroll', 'chequing', { category: 'INCOME', detailed: 'INCOME_WAGES' }),
    t('2026-12-06', -500, 'ATM Cash Deposit', 'chequing', { category: 'TRANSFER_IN', detailed: 'TRANSFER_IN_DEPOSIT' }),
    t('2026-12-07', 60, 'Grocer', 'card', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    t('2026-12-08', -15, 'Grocer refund', 'card', { category: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES' }),
    // Paying the card from chequing, and moving money to savings: not in or out.
    t('2026-12-10', 200, 'Card payment', 'chequing', { category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' }),
    t('2026-12-11', -200, 'Payment thank you', 'card', { category: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' }),
    t('2026-12-12', 300, 'Transfer to savings', 'chequing', { category: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' }),
    t('2026-12-12', -300, 'Transfer from chequing', 'savings', { category: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' }),
    // An e-transfer to someone else is money out.
    t('2026-12-14', 900, 'E-Transfer to Sam', 'chequing', { category: 'TRANSFER_OUT', detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER' }),
  ]);
  assert.equal(flow.moneyIn, 1325);
  assert.equal(flow.moneyOut, 960);
  assert.equal(flow.net, 365);
  assert.deepEqual(flow.in.map((l) => [l.label, l.amount]), [
    ['Pay', 810],
    ['Cash deposits', 500],
    ['Refunds and returns', 15],
  ]);
  assert.deepEqual(flow.out.map((l) => [l.label, l.amount]), [
    ['Sent to other people', 900],
    ['Groceries', 60],
  ]);
  assert.equal(flow.moved.length, 4);
});

test('matchSpending sorts spending into budget lines', async () => {
  const { matchSpending, monthFlow } = await import('../src/bank');
  const base = { accountId: 'chq', merchant: null, channel: null, pending: false };
  const t = (id: string, amount: number, name: string, category: string | null, detailed: string | null, merchant: string | null = null) => ({
    ...base, id, day: '2026-12-05', amount, name, category, detailed, merchant,
  });
  const txns = [
    t('1', 15.99, 'NETFLIX.COM', 'ENTERTAINMENT', 'ENTERTAINMENT_TV_AND_MOVIES', 'Netflix'),
    t('2', 80, 'SAFEWAY', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 'Safeway'),
    t('3', 25, 'MCDONALDS', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_FAST_FOOD', "McDonald's"),
    t('4', 60, 'SHELL', 'TRANSPORTATION', 'TRANSPORTATION_GAS', 'Shell'),
    t('5', 700, 'E-TRANSFER TO SAM', 'TRANSFER_OUT', 'TRANSFER_OUT_ACCOUNT_TRANSFER'),
    t('6', 40, 'BEST BUY', 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ELECTRONICS', 'Best Buy'),
    t('7', -20, 'SAFEWAY REFUND', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES', 'Safeway'),
    t('8', 12, 'SPOTIFY', 'ENTERTAINMENT', 'ENTERTAINMENT_MUSIC_AND_AUDIO', 'Spotify'),
  ];
  const m = matchSpending(
    monthFlow(txns),
    [
      { id: 'netflix', name: 'Netflix', group: 'Streaming' },
      { id: 'food', name: 'Food' },
      { id: 'disney', name: 'Disney+', group: 'Streaming' },
    ],
    new Map([['4', 'food']]),
    [{ id: 'rent', name: 'Rent' }],
    [{ day: '2026-12-06', amount: 700 }],
  );
  assert.deepEqual(m.byLine.get('netflix')?.map((x) => x.id), ['1']);
  // Groceries and eating out are both "food"; the logged gas purchase too.
  assert.deepEqual(m.byLine.get('food')?.map((x) => x.id).sort(), ['2', '3', '4', '7']);
  assert.deepEqual(m.household.get('sent')?.map((x) => x.id), ['5']);
  // Spotify has no line, but entertainment fits the Streaming group.
  assert.deepEqual(m.byGroup.get('Streaming')?.map((x) => x.id), ['8']);
  assert.deepEqual(m.unplanned.map((l) => l.label), ['Shopping']);
});

test('internet and phone bills are separate categories', async () => {
  const { budgetCategoryFor } = await import('../src/bank');
  const bill = (detailed: string) => txn('2026-12-01', 80, 'BILL', { category: 'RENT_AND_UTILITIES', detailed });
  assert.equal(budgetCategoryFor(bill('RENT_AND_UTILITIES_INTERNET_AND_CABLE')), 'Internet');
  assert.equal(budgetCategoryFor(bill('RENT_AND_UTILITIES_TELEPHONE')), 'Phone');
});

test('category rules move a payee, or one transaction, to another category', async () => {
  const { applyCategoryRules, budgetCategoryFor } = await import('../src/bank');
  const shop = { category: 'GENERAL_MERCHANDISE', detailed: 'GENERAL_MERCHANDISE_SUPERSTORES', merchant: 'Costco' };
  const a = txn('2026-12-01', 180, 'COSTCO WHOLESALE #123', shop);
  const b = txn('2026-12-08', 60, 'COSTCO WHOLESALE #123', shop);
  const refund = txn('2026-12-09', -20, 'COSTCO WHOLESALE #123', shop);
  const card = txn('2026-12-10', 500, 'PAYMENT THANK YOU', {
    category: 'LOAN_PAYMENTS',
    detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
  });
  const rent = txn('2026-12-01', 1400, 'E-TRANSFER TO LANDLORD', {
    category: 'TRANSFER_OUT',
    detailed: 'TRANSFER_OUT_ACCOUNT_TRANSFER',
  });
  const out = applyCategoryRules([a, b, refund, card, rent], {
    payees: [
      { key: sourceKey(a), name: 'Costco', category: 'Groceries' },
      { key: sourceKey(card), name: 'Card', category: 'Shopping' },
    ],
    txns: [
      { id: b.id, category: 'Home' },
      { id: rent.id, category: 'Rent' },
    ],
  });
  assert.deepEqual(
    out.map((t) => [budgetCategoryFor(t), t.chosenFor ?? null]),
    [
      ['Groceries', 'payee'],
      ['Home', 'one'], // A single choice wins over the payee's
      ['Groceries', 'payee'], // Refunds follow their payee
      [null, null], // Paying a card isn't spending
      ['Rent', 'one'], // An e-transfer can be rent
    ],
  );
  const flow = monthFlow(out);
  assert.deepEqual(
    flow.out.map((l) => l.label).sort(),
    ['Credit card payments', 'Groceries', 'Home', 'Rent'],
  );
});

test('a line can be told which categories it counts', async () => {
  const { lineCategories, lineForCategory, matchSpending } = await import('../src/bank');
  // By name, "Internet and phone" counts both.
  assert.deepEqual(lineCategories({ name: 'Internet and phone' }), ['Internet', 'Phone']);
  assert.deepEqual(lineCategories({ name: 'Groceries', matches: [] }), ['Groceries']);
  const internetOnly = { id: 'net', name: 'Internet and phone', matches: ['Internet'] };
  assert.deepEqual(lineCategories(internetOnly), ['Internet']);
  assert.equal(lineForCategory('Phone', [internetOnly]), null);

  const bill = (id: string, detailed: string) =>
    txn('2026-12-03', 70, 'TELCO ' + id, { id, category: 'RENT_AND_UTILITIES', detailed });
  const txns = [
    bill('internet', 'RENT_AND_UTILITIES_INTERNET_AND_CABLE'),
    bill('phone', 'RENT_AND_UTILITIES_TELEPHONE'),
    txn('2026-12-04', 210, 'COSTCO', { id: 'costco', category: 'GENERAL_MERCHANDISE', chosen: 'Groceries' }),
  ];
  // Shared internet; the phone bill stays the person's own.
  const before = matchSpending(monthFlow(txns), [], new Map(), [{ id: 'net', name: 'Internet and phone' }]);
  assert.deepEqual(before.household.get('net')?.map((t) => t.id).sort(), ['internet', 'phone']);
  const after = matchSpending(
    monthFlow(txns),
    [{ id: 'food', name: 'Food', matches: ['Groceries', 'Eating out'] }],
    new Map(),
    [internetOnly],
  );
  assert.deepEqual(after.household.get('net')?.map((t) => t.id), ['internet']);
  assert.deepEqual(after.byLine.get('food')?.map((t) => t.id), ['costco']);
  assert.deepEqual(after.unplanned.map((l) => l.label), ['Phone']);
});
