import assert from 'node:assert/strict';
import test from 'node:test';
import type { BankTxn } from '../src/bank';
import {
  accountActivity,
  grow,
  inTodaysDollars,
  monthAfter,
  monthsUntil,
  owedAfter,
  paidFrom,
  payoff,
} from '../src/projection';

let next = 0;
const txn = (day: string, amount: number, name: string, extra: Partial<BankTxn> = {}): BankTxn => ({
  id: 'p' + next++,
  accountId: 'loan',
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

test('a debt is paid off with interest, or never when payments only cover interest', () => {
  // $10,000 at 6% with $200 a month: about 58 months.
  const p = payoff(10000, 6, 200);
  assert.equal(p.months, 58);
  assert.ok(p.interest! > 1400 && p.interest! < 1600);
  assert.deepEqual(payoff(10000, 12, 100), { months: null, interest: null });
  assert.equal(payoff(1200, 0, 100).months, 12);
  assert.equal(owedAfter(1200, 0, 100, 5), 700);
  assert.equal(owedAfter(1200, 0, 100, 50), 0);
});

test('savings grow with contributions and interest', () => {
  assert.equal(grow(1000, 0, 100, 12), 2200);
  // 5% a year compounded monthly on $10,000 for ten years: about $16,470.
  const g = grow(10000, 5, 0, 120);
  assert.ok(g > 16400 && g < 16500);
  assert.equal(monthsUntil('2026-12-20', '2056-06'), 354);
  assert.equal(monthsUntil('2026-12-20', '2020-01'), 0);
  assert.equal(monthAfter('2026-12-20', 14), '2028-02');
  assert.equal(inTodaysDollars(1020, 12), 1000);
});

test('a loan account says what is paid each month and the rate its interest suggests', () => {
  const payment = { category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT' };
  const interest = { category: 'BANK_FEES', detailed: 'BANK_FEES_INTEREST_CHARGE' };
  const txns = [
    txn('2026-09-28', -311.95, 'Payment', payment),
    txn('2026-10-21', 107.88, 'Interest', interest),
    txn('2026-10-28', -311.95, 'Payment', payment),
    txn('2026-11-21', 111.47, 'Interest', interest),
    txn('2026-11-28', -311.95, 'Payment', payment),
    txn('2026-12-21', 107.88, 'Interest', interest),
  ];
  const a = accountActivity(txns, 'debt', 25000, '2026-12-21');
  assert.equal(a.found.length, 3);
  assert.ok(a.monthly > 300 && a.monthly < 330, String(a.monthly));
  assert.ok(a.rate! > 5 && a.rate! < 5.5, String(a.rate));
  const from = txn('2026-11-27', 311.95, 'Student loan payment', {
    accountId: 'chequing',
    category: 'LOAN_PAYMENTS',
  });
  assert.equal(paidFrom(txns[4], [from])?.id, from.id);
  assert.equal(paidFrom(txns[0], [from]), null);
});

test('payments too close together to be a schedule are not trusted', () => {
  const payment = { category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CAR_PAYMENT' };
  const txns = Array.from({ length: 20 }, (_, i) =>
    txn(`2026-12-${String(i + 2).padStart(2, '0')}`, -(500 + i), 'Monthly payment', payment),
  );
  const a = accountActivity(txns, 'debt', 500, '2026-12-21');
  assert.equal(a.pattern, 'irregular');
  assert.equal(a.monthly, 0);
  assert.equal(a.found.length, 20);
});

test('a credit card paid off each month is paid in full', () => {
  const pay = { category: 'LOAN_PAYMENTS', detailed: 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' };
  const txns = [
    txn('2026-10-05', 900, 'Groceries'),
    txn('2026-10-20', -880, 'Payment', pay),
    txn('2026-11-05', 1000, 'Groceries'),
    txn('2026-11-20', -1000, 'Payment', pay),
    txn('2026-12-05', 950, 'Groceries'),
    txn('2026-12-20', -950, 'Payment', pay),
  ];
  const a = accountActivity(txns, 'card', 300, '2026-12-21');
  assert.ok(a.paidInFull);
});
