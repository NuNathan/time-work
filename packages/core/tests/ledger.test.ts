import assert from 'node:assert/strict';
import test from 'node:test';
import { calcEarnings } from '../src/earnings';
import { annual, groupBy, inRange, ledger, total } from '../src/ledger';
import { localTimestamp } from '../src/time';
import type { Task, Workplace } from '../src/types';

const at = (day: string, time: string) => localTimestamp(day, time);

const workplaces: Workplace[] = [
  {
    id: 'cafe',
    name: 'Cafe',
    color: '#6243D9',
    hourlyRate: 20,
    createdAt: 0,
    tips: 'direct',
    hoursEntries: [
      { id: 'h1', period: 'day', day: '2025-03-04', hours: 6, hourlyRate: 20 },
      // Monday Dec 29, 2025 to Sunday Jan 4, 2026: counts on the Sunday.
      {
        id: 'h2',
        period: 'week',
        day: '2025-12-29',
        hours: 30,
        hourlyRate: 20,
      },
    ],
    extraPay: [
      { id: 'x1', kind: 'tips', day: '2025-03-04', amount: 85.5, direct: true },
      {
        id: 'x2',
        kind: 'bonus',
        day: '2025-07-01',
        amount: 200,
        direct: false,
      },
    ],
  },
];
const tasks: Task[] = [
  {
    id: 't1',
    kind: 'shift',
    workplaceId: 'cafe',
    name: 'Shifts',
    hourlyRate: 24,
    createdAt: 0,
    endedAt: null,
    // 22:00 Dec 31 to 02:00 Jan 1: two hours in each year.
    timeLogs: [
      {
        startedAt: at('2025-12-31', '22:00'),
        stoppedAt: at('2026-01-01', '02:00'),
      },
    ],
  },
];

test('ledger matches calcEarnings for every year', () => {
  const now = at('2026-02-01', '12:00');
  const lines = ledger({ workplaces, tasks }, now);
  const expected = calcEarnings(tasks, workplaces, false, now);
  const got = annual(lines);
  for (const [year, amount] of expected.annual)
    assert.ok(Math.abs((got.income.get(year) ?? 0) - amount) < 1e-9, String(year));
  assert.deepEqual(got.directTips, expected.directTips);
});

test('timed work splits at midnight and totals by kind', () => {
  const lines = ledger({ workplaces, tasks }, at('2026-02-01', '12:00'));
  const timed = lines.filter((l) => l.source === 'timed');
  assert.deepEqual(
    timed.map((l) => [l.day, l.hours]),
    [
      ['2025-12-31', 2],
      ['2026-01-01', 2],
    ],
  );
  const t = total(inRange(lines, '2025-01-01', '2025-12-31'));
  assert.equal(t.hours, 8);
  assert.equal(t.wages, 6 * 20 + 2 * 24);
  assert.equal(t.tips, 85.5);
  assert.equal(t.directTips, 85.5);
  assert.equal(t.bonus, 200);
  const months = groupBy(lines, (l) => l.day.slice(0, 7));
  assert.equal(months.get('2026-01')?.hours, 32);
});

test('salary, hourly pay and freelance work stay distinct from employee tips', () => {
  const now = at('2026-02-01', '12:00');
  const day = '2025-03-04';
  const jobs: Workplace[] = [
    workplaces[0],
    {
      ...workplaces[0],
      id: 'office',
      hoursEntries: [],
      extraPay: [{ id: 'pay', kind: 'salary', amount: 1000, day, direct: false }],
    },
    {
      ...workplaces[0],
      id: 'design',
      employment: 'self',
      hoursEntries: [],
      extraPay: [
        { id: 'design-fee', kind: 'other', amount: 400, day, direct: false },
        { id: 'design-tip', kind: 'tips', amount: 10, day, direct: true },
      ],
    },
    { ...workplaces[0], id: 'contract', employment: 'self', extraPay: [] },
  ];
  const timed = [{ ...tasks[0], workplaceId: 'contract' }];
  const lines = ledger({ workplaces: jobs, tasks: timed }, now);
  const t = total(lines);
  assert.equal(t.salary, 1000);
  assert.equal(t.self, 410 + 720 + 96);
  assert.equal(t.wages, 720);
  assert.equal(t.tips, 85.5);
  assert.equal(t.bonus, 200);
  assert.equal(t.other, 0);
  assert.equal(t.earnings, t.wages + t.salary + t.self + t.tips + t.bonus);
  const app = calcEarnings(timed, jobs, false, now);
  assert.equal(app.byWorkplace.length, 4);
  assert.equal(
    app.byWorkplace.reduce((s, row) => s + row.earnings, 0),
    t.earnings,
  );
  assert.equal(app.totalExtra, t.tips + t.bonus);
  assert.deepEqual(annual(lines).self, app.self);
});

test('a workplace paid from bank deposits counts only deposits as pay', () => {
  const now = at('2026-02-01', '12:00');
  const place: Workplace = {
    ...workplaces[0],
    payFrom: 'bank',
    extraPay: [
      ...workplaces[0].extraPay!,
      { id: 'bank-abc123', kind: 'salary', day: '2025-07-15', amount: 900, direct: false },
    ],
  };
  const lines = ledger({ workplaces: [place], tasks }, now);
  const sum = total(lines);
  // Hours are still kept; only the deposit is pay.
  assert.equal(sum.hours, 6 + 30 + 4);
  assert.equal(sum.earnings, 900);
  const expected = calcEarnings(tasks, [place], false, now);
  assert.equal(expected.totalEarnings, 900);
});
