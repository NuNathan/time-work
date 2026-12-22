import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeBackup, readBackup } from '../src/backup';
import { calcEarnings } from '../src/earnings';
import { extraLabel, parseAmount, validExtra } from '../src/extra';
import { annual, ledger } from '../src/ledger';
import tables from '../src/tax-brackets.json';
import { estimateTaxes } from '../src/taxes';
import { localTimestamp } from '../src/time';
import type { ExtraPay, Workplace } from '../src/types';

const cafe: Workplace = {
  id: 'cafe',
  name: 'Juniper Café',
  color: '#6243D9',
  hourlyRate: 17,
  tips: 'direct',
  createdAt: 0,
};
const pay = (
  id: string,
  day: string,
  amount: number,
  kind: ExtraPay['kind'] = 'tips',
  direct = kind === 'tips',
): ExtraPay => ({ id, kind, day, amount, direct });

test('amounts accept dollars and cents as people type them', () => {
  assert.equal(parseAmount('85'), 85);
  assert.equal(parseAmount('$85.50'), 85.5);
  assert.equal(parseAmount(' 1,250.00 '), 1250);
  assert.equal(parseAmount('.5'), 0.5);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('85.555'), null);
  assert.equal(parseAmount('-5'), null);
  assert.equal(parseAmount('ten'), null);
  assert.equal(extraLabel({ kind: 'bonus', note: 'Holiday' }), 'Bonus · Holiday');
  assert.equal(validExtra(pay('a', '2026-12-18', 85.5)), true);
  assert.equal(validExtra(pay('b', '2026-12-18', 85.555)), false);
  assert.equal(validExtra(pay('c', '2026-02-30', 10)), false);
  // Only tips can be paid outside payroll.
  assert.equal(validExtra(pay('d', '2026-12-18', 100, 'bonus', true)), false);
});

test('extra pay adds to earnings in its own year, without adding hours', () => {
  const now = localTimestamp('2027-01-02', '12:00');
  const places = [
    {
      ...cafe,
      hoursEntries: [
        {
          id: 'h',
          period: 'day' as const,
          day: '2026-12-31',
          hours: 6,
          hourlyRate: 17,
        },
      ],
      extraPay: [
        pay('t1', '2026-12-31', 120),
        pay('t2', '2027-01-01', 80.25),
        pay('p', '2027-01-01', 40, 'tips', false),
        pay('b', '2027-01-02', 200, 'bonus'),
      ],
    },
    // A workplace with only extra pay still appears.
    {
      ...cafe,
      id: 'gig',
      name: 'Catering',
      hourlyRate: null,
      extraPay: [pay('o', '2027-01-02', 50, 'other')],
    },
  ];
  const all = calcEarnings([], places, false, now);
  assert.equal(all.annual.get(2026), 6 * 17 + 120);
  assert.equal(all.annual.get(2027), 80.25 + 40 + 200 + 50);
  assert.equal(all.directTips.get(2026), 120);
  assert.equal(all.directTips.get(2027), 80.25);
  assert.equal(all.totalExtra, 120 + 80.25 + 40 + 200 + 50);
  const [first, second] = all.byWorkplace;
  assert.deepEqual([first.name, first.hours, first.extra], ['Juniper Café', 6, 440.25]);
  assert.deepEqual([second.name, second.hours, second.earnings], ['Catering', 0, 50]);
  const current = calcEarnings([], places, true, now);
  assert.equal(current.totalEarnings, 370.25);
  assert.equal(current.byWorkplace[0].hours, 0);
});

test('direct tips are taxed as income without CPP or EI', () => {
  const wages = estimateTaxes(new Map([[2026, 30000]]))!;
  const withTips = estimateTaxes(new Map([[2026, 40000]]), {
    directTips: new Map([[2026, 10000]]),
  })!;
  const payrollTips = estimateTaxes(new Map([[2026, 40000]]))!;
  assert.equal(withTips.cpp.toFixed(2), wages.cpp.toFixed(2));
  assert.equal(withTips.cpp.toFixed(2), ((30000 - 3500) * 0.0595).toFixed(2));
  assert.equal(withTips.ei.toFixed(2), (30000 * 0.0163).toFixed(2));
  assert(withTips.federal > wages.federal);
  assert(withTips.provincial > wages.provincial);
  assert(payrollTips.cpp > withTips.cpp);
  assert(payrollTips.ei > withTips.ei);
});

test('backups validate extra pay and merge new entries by ID', () => {
  const local = {
    workplaces: [{ ...cafe, extraPay: [pay('a', '2026-12-17', 60)] }],
    tasks: [],
  };
  const incoming = readBackup(
    JSON.stringify({
      workplaces: [
        {
          ...cafe,
          extraPay: [pay('a', '2026-12-17', 60), pay('b', '2026-12-18', 85.5)],
        },
      ],
      tasks: [],
    }),
  );
  const merged = mergeBackup(local, incoming);
  assert.deepEqual(
    merged.workplaces[0].extraPay?.map((e) => e.id),
    ['a', 'b'],
  );
  const bad = (w: object) => JSON.stringify({ workplaces: [{ ...cafe, ...w }], tasks: [] });
  assert.throws(() => readBackup(bad({ extraPay: [pay('x', '2026-12-18', -4)] })), /extra pay/);
  assert.throws(
    () =>
      readBackup(
        bad({
          extraPay: [pay('x', '2026-12-18', 4), pay('x', '2026-12-19', 5)],
        }),
      ),
    /extra pay/,
  );
  assert.throws(() => readBackup(bad({ tips: 'sometimes' })), /tips setting/);
  // Backups from before this feature have neither field.
  assert.doesNotThrow(() => readBackup(bad({ tips: undefined })));
});

test('self-employment pays both halves of CPP and no EI', () => {
  const t = tables['2026'];
  const self = estimateTaxes(new Map([[2026, 50000]]), {
    self: new Map([[2026, 50000]]),
  })!;
  const employee = estimateTaxes(new Map([[2026, 50000]]))!;
  assert.equal(self.ei, 0);
  assert.equal(self.cpp.toFixed(2), ((50000 - 3500) * 0.119).toFixed(2));
  // Above both limits: the maximum base and CPP2 amounts for the year.
  const high = estimateTaxes(new Map([[2026, 120000]]), {
    self: new Map([[2026, 120000]]),
  })!;
  assert.equal(
    high.cpp.toFixed(2),
    ((t.cppLimit - 3500) * 0.119 + (t.cpp2Limit - t.cppLimit) * 0.08).toFixed(2),
  );
  assert.equal(high.cpp.toFixed(2), '9292.90');
  // The employer half is deducted, so income tax is lower than an employee's,
  // but the extra CPP costs more overall at this income.
  assert(self.federal + self.provincial < employee.federal + employee.provincial);
  assert(self.totalTax > employee.totalTax);
});

test('employment fills the CPP limits before self-employment', () => {
  const t = tables['2026'];
  const mixed = estimateTaxes(new Map([[2026, 90000]]), {
    self: new Map([[2026, 20000]]),
  })!;
  // $70,000 of employment: base and enhancement on it, then the self-employed
  // part covers the rest of the base band and CPP2 at both halves.
  const empBase = 70000 - 3500;
  const selfBase = t.cppLimit - 70000;
  const expected = empBase * 0.0595 + selfBase * 0.119 + (t.cpp2Limit - t.cppLimit) * 0.08;
  assert.equal(mixed.cpp.toFixed(2), expected.toFixed(2));
  assert.equal(mixed.ei.toFixed(2), (t.eiLimit * t.eiRate).toFixed(2));
});

test('employment without EI still pays CPP', () => {
  const noEi = estimateTaxes(new Map([[2026, 40000]]), {
    noEi: new Map([[2026, 40000]]),
  })!;
  const employee = estimateTaxes(new Map([[2026, 40000]]))!;
  assert.equal(noEi.ei, 0);
  assert.equal(noEi.cpp.toFixed(2), employee.cpp.toFixed(2));
  assert(noEi.federal > employee.federal);
});

test('earnings split income by each workplace’s employment type', () => {
  const now = new Date(2026, 11, 18).getTime();
  const places = [
    {
      ...cafe,
      id: 'a',
      employment: 'self' as const,
      extraPay: [pay('t', '2026-12-01', 50)],
    },
    {
      ...cafe,
      id: 'b',
      employment: 'noEi' as const,
      extraPay: [pay('u', '2026-12-02', 30), pay('v', '2026-12-03', 20, 'bonus', false)],
    },
  ];
  const all = calcEarnings([], places, false, now);
  // Direct tips at a self-employed job are business income.
  assert.equal(all.self.get(2026), 50);
  assert.equal(all.directTips.get(2026), 30);
  assert.equal(all.noEi.get(2026), 20);
  const lines = ledger({ workplaces: places, tasks: [] }, now);
  const split = annual(lines);
  assert.deepEqual(split.self, all.self);
  assert.deepEqual(split.directTips, all.directTips);
  assert.deepEqual(split.noEi, all.noEi);
});

test('backups keep a valid employment type and reject others', () => {
  const ok = readBackup(
    JSON.stringify({ workplaces: [{ ...cafe, employment: 'self' }], tasks: [] }),
  );
  assert.equal(ok.workplaces[0].employment, 'self');
  assert.throws(
    () => readBackup(JSON.stringify({ workplaces: [{ ...cafe, employment: 'boss' }], tasks: [] })),
    /employment/,
  );
});

test('one workplace can have take-home paycheques and before-tax tips', () => {
  const place: Workplace = {
    ...cafe,
    takeHome: true,
    extraPay: [
      pay('cheque', '2026-03-06', 1500, 'salary'), // Follows the workplace: take-home
      { ...pay('cash', '2026-03-07', 200), takeHome: false }, // Cash tips, before tax
    ],
  };
  const lines = ledger({ workplaces: [place], tasks: [] }, 0);
  assert.deepEqual(
    lines.map((l) => [l.source, l.takeHome]),
    [
      ['salary', true],
      ['tips', false],
    ],
  );
  const year = annual(lines);
  assert.equal(year.income.get(2026), 1700);
  assert.equal(year.takeHome.get(2026), 1500);
  assert.equal(calcEarnings([], [place], false, 0).takeHome.get(2026), 1500);
  assert.equal(validExtra({ ...pay('x', '2026-03-07', 5), takeHome: 'yes' as never }), false);
});
