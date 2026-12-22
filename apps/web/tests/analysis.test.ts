import assert from 'node:assert/strict';
import test from 'node:test';
import { inRange, ledger, total } from '@timework/core/ledger';
import { localTimestamp } from '@timework/core/time';
import { estimateTaxes } from '@timework/core/taxes';
import type { PersonLines } from '../src/data';
import { householdTax, periodRange, taxOn, type Period } from '../src/analysis';

function week(day: string) {
  return ledger(
    {
      tasks: [],
      workplaces: [
        {
          id: 'office',
          name: 'Studio',
          createdAt: 0,
          color: '#6243D9',
          hourlyRate: 30,
          hoursEntries: [{ id: 'week', day, period: 'week', hours: 37.5, hourlyRate: 30 }],
        },
      ],
    },
    localTimestamp(day, '12:00'),
  );
}

function hours(day: string, period: Period) {
  const lines = week(day);
  const range = periodRange(period, localTimestamp(day, '12:00'), lines);
  return total(inRange(lines, range.from, range.to)).hours;
}

test('a saved week appears on Overview before Sunday', () => {
  for (const period of ['this-year', '12-months', 'all'] as const)
    assert.equal(hours('2026-12-14', period), 37.5);
});

test('a week spanning New Year belongs to the year in which it ends', () => {
  assert.equal(hours('2025-12-29', 'this-year'), 0);
  assert.equal(hours('2025-12-29', '12-months'), 0);
  assert.equal(hours('2025-12-29', 'all'), 37.5);
});

test('all-time savings use each year’s own income, and years without tables borrow rates', () => {
  const lines = [...week('2025-12-15'), ...week('2026-12-14')];
  const estimate = taxOn(lines, null);
  assert.equal(estimate.gross, 2250);
  const { takenOff, owed, payBeforeTax, ...plain } = estimate.tax!;
  assert.deepEqual(
    plain,
    estimateTaxes(
      new Map([
        [2025, 1125],
        [2026, 1125],
      ]),
    ),
  );
  // Nothing was recorded after tax, so all of it is owed.
  assert.equal(takenOff, 0);
  assert.equal(owed, plain.totalTax);
  assert.equal(payBeforeTax, 2250);
  const withEarlier = taxOn([...lines, ...week('2024-12-16')], null).tax!;
  assert.deepEqual(withEarlier.borrowed, [{ year: 2024, rates: 2025 }]);
  assert.ok(withEarlier.totalTax >= estimate.tax!.totalTax);
});

test('household estimates apply each member’s residence separately', () => {
  function member(province: 'AB' | 'QC'): PersonLines {
    return {
      person: {
        province,
        userId: province as PersonLines['person']['userId'],
        name: province,
        isMe: province === 'AB',
      },
      data: { workplaces: [], tasks: [] },
      lines: [{ ...week('2026-12-14')[0], source: 'salary', hours: 0, amount: 60000 }],
    };
  }
  const income = new Map([[2026, 60000]]);
  const expected =
    estimateTaxes(income, {}, 'AB')!.totalTax + estimateTaxes(income, {}, 'QC')!.totalTax;
  assert.deepEqual(householdTax([member('AB'), member('QC')]), {
    total: expected,
    takenOff: 0,
    owed: expected,
  });
});
