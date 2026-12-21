import assert from 'node:assert/strict';
import test from 'node:test';
import {
  balances,
  cleanCustom,
  divide,
  settleUp,
  sharedDuplicates,
  splitFractions,
  wholePercents,
  type Split,
} from '../src/budget';

const pair = ['sam', 'alex'];
const obj = (m: Map<string, number>) => Object.fromEntries(m);

test('an even split gives each member the same part', () => {
  assert.deepEqual(obj(splitFractions({ mode: 'equal' }, pair)), { sam: 0.5, alex: 0.5 });
  assert.deepEqual(obj(splitFractions(undefined, pair)), { sam: 0.5, alex: 0.5 });
});

test('an income split follows take-home pay', () => {
  const f = splitFractions({ mode: 'income' }, pair, { sam: 3000, alex: 1000 });
  assert.deepEqual(obj(f), { sam: 0.75, alex: 0.25 });
});

test('an income split with no income logged falls back to even', () => {
  assert.deepEqual(obj(splitFractions({ mode: 'income' }, pair, {})), { sam: 0.5, alex: 0.5 });
});

test('a custom split ignores people who left and scales the rest', () => {
  const split: Split = {
    mode: 'custom',
    shares: [
      { userId: 'sam', percent: 40 },
      { userId: 'gone', percent: 40 },
      { userId: 'alex', percent: 20 },
    ],
  };
  const f = splitFractions(split, pair);
  assert.ok(Math.abs(f.get('sam')! - 2 / 3) < 1e-9);
  assert.ok(Math.abs(f.get('alex')! - 1 / 3) < 1e-9);
});

test('dividing keeps every cent', () => {
  const three = splitFractions({ mode: 'equal' }, ['a', 'b', 'c']);
  const parts = divide(100, three);
  assert.equal(
    [...parts.values()].reduce((a, b) => a + b, 0),
    100,
  );
  assert.deepEqual([...parts.values()].sort(), [33.33, 33.33, 33.34]);
  assert.deepEqual(obj(divide(1599.99, splitFractions(undefined, pair))), {
    sam: 800,
    alex: 799.99,
  });
});

test('whole percents add up to 100', () => {
  const p = wholePercents(splitFractions({ mode: 'equal' }, ['a', 'b', 'c']));
  assert.equal(
    [...p.values()].reduce((a, b) => a + b, 0),
    100,
  );
});

test('cleaning a custom split drops former members and returns to 100%', () => {
  assert.deepEqual(
    cleanCustom(
      [
        { userId: 'sam', percent: 30 },
        { userId: 'gone', percent: 70 },
      ],
      pair,
    ),
    {
      mode: 'custom',
      shares: [
        { userId: 'sam', percent: 100 },
        { userId: 'alex', percent: 0 },
      ],
    },
  );
  assert.deepEqual(cleanCustom([{ userId: 'gone', percent: 100 }], pair), { mode: 'equal' });
});

test('balances compare what each person paid with their part', () => {
  const splits = new Map<string, Split | undefined>([
    [
      'rent',
      {
        mode: 'custom',
        shares: [
          { userId: 'sam', percent: 60 },
          { userId: 'alex', percent: 40 },
        ],
      },
    ],
    ['food', { mode: 'equal' }],
  ]);
  const list = balances(
    [
      { categoryId: 'rent', amount: 2000, paidBy: 'sam' },
      { categoryId: 'food', amount: 300, paidBy: 'alex' },
      { categoryId: 'removed', amount: 100, paidBy: 'alex' },
    ],
    splits,
    pair,
  );
  assert.deepEqual(list, [
    { userId: 'sam', paid: 2000, owed: 1200 + 150 + 50, sent: 0, balance: 600 },
    { userId: 'alex', paid: 400, owed: 800 + 150 + 50, sent: 0, balance: -600 },
  ]);
  assert.deepEqual(settleUp(list), [{ from: 'alex', to: 'sam', amount: 600 }]);
});

test('a transfer between members settles part of what is owed', () => {
  const list = balances(
    [{ categoryId: 'rent', amount: 2000, paidBy: 'sam' }],
    new Map(),
    pair,
    {},
    [
      { from: 'alex', to: 'sam', amount: 900 },
      { from: 'alex', to: 'someone who left', amount: 50 },
    ],
  );
  assert.deepEqual(list, [
    { userId: 'sam', paid: 2000, owed: 1000, sent: -900, balance: 100 },
    { userId: 'alex', paid: 0, owed: 1000, sent: 900, balance: -100 },
  ]);
  assert.deepEqual(settleUp(list), [{ from: 'alex', to: 'sam', amount: 100 }]);
});

test('settling up with three people uses few payments', () => {
  const payments = settleUp([
    { userId: 'a', paid: 0, owed: 0, sent: 0, balance: 90 },
    { userId: 'b', paid: 0, owed: 0, sent: 0, balance: -60 },
    { userId: 'c', paid: 0, owed: 0, sent: 0, balance: -30 },
  ]);
  assert.deepEqual(payments, [
    { from: 'b', to: 'a', amount: 60 },
    { from: 'c', to: 'a', amount: 30 },
  ]);
  assert.deepEqual(settleUp([{ userId: 'a', paid: 5, owed: 5, sent: 0, balance: 0 }]), []);
});

test('personal categories that repeat a household cost are found by name', () => {
  const dupes = sharedDuplicates(
    [{ name: 'Rent' }, { name: ' groceries ' }, { name: 'Gym' }],
    [{ name: 'rent' }, { name: 'Groceries' }, { name: 'Internet' }],
  );
  assert.deepEqual(
    dupes.map((d) => d.name),
    ['Rent', ' groceries '],
  );
});
