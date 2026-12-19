import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeBackup, readBackup } from '../src/backup';
import { calcEarnings } from '../src/earnings';
import {
  conflict,
  dateLabel,
  hoursDrafts,
  hoursLabel,
  lastDay,
  moveDay,
  parseHours,
  timedHours,
  validHours,
  weekHours,
  weekStart,
} from '../src/hours';
import { localTimestamp } from '../src/time';
import type { HoursEntry, Task, Workplace } from '../src/types';

const office: Workplace = {
  id: 'office',
  name: 'Orchard Studio',
  color: '#6243D9',
  hourlyRate: 30,
  weeklyHours: 37.5,
  createdAt: 0,
};
const entry = (id: string, period: HoursEntry['period'], day: string, hours: number) => ({
  id,
  period,
  day,
  hours,
  hourlyRate: 30,
});

test('weeks run Monday to Sunday in local time', () => {
  assert.equal(weekStart('2026-12-18'), '2026-12-14'); // Friday
  assert.equal(weekStart('2026-12-14'), '2026-12-14'); // Monday
  assert.equal(weekStart('2026-12-20'), '2026-12-14'); // Sunday
  assert.equal(weekStart('2027-01-01'), '2026-12-28');
  assert.equal(lastDay({ period: 'week', day: '2026-12-28' }), '2027-01-03');
  // Daylight-saving weeks still move by whole calendar days.
  assert.equal(moveDay('2026-03-08', 1), '2026-03-09');
  assert.equal(moveDay('2026-11-01', -1), '2026-10-31');
  assert.equal(dateLabel({ period: 'day', day: '2026-12-18' }), 'Dec 18, 2026');
  assert.equal(dateLabel({ period: 'week', day: '2026-12-14' }), 'Dec 14 – Dec 20, 2026');
});

test('hours accept decimals within the period', () => {
  assert.equal(parseHours('7.5', 'day'), 7.5);
  assert.equal(parseHours(' 7,25 ', 'day'), 7.25);
  assert.equal(parseHours('.5', 'day'), 0.5);
  assert.equal(parseHours('37.5', 'week'), 37.5);
  assert.equal(parseHours('25', 'day'), null);
  assert.equal(parseHours('169', 'week'), null);
  assert.equal(parseHours('0', 'day'), null);
  assert.equal(parseHours('7.125', 'day'), null);
  assert.equal(parseHours('7h', 'day'), null);
});

test('a day or week can only be logged once per workplace', () => {
  const week = entry('w', 'week', '2026-12-14', 37.5);
  assert.equal(conflict([week], { period: 'day', day: '2026-12-18' }), week);
  assert.equal(conflict([week], { period: 'day', day: '2026-12-21' }), undefined);
  assert.equal(conflict([week], { period: 'week', day: '2026-12-14' }, 'w'), undefined);
  const day = entry('d', 'day', '2026-12-20', 6);
  assert.equal(conflict([day], { period: 'week', day: '2026-12-14' }), day);
  assert.equal(validHours(entry('x', 'week', '2026-12-15', 8)), false); // not a Monday
  assert.equal(validHours(entry('y', 'day', '2026-12-15', 8)), true);
});

test('logged hours add to the week total alongside timers', () => {
  const now = localTimestamp('2026-12-18', '15:00');
  const timer: Task = {
    id: 't',
    workplaceId: office.id,
    name: 'Illustrations',
    hourlyRate: 40,
    createdAt: 0,
    endedAt: null,
    timeLogs: [
      {
        startedAt: localTimestamp('2026-12-18', '13:00'),
        stoppedAt: localTimestamp('2026-12-18', '14:30'),
      },
      // Last week's session does not count.
      {
        startedAt: localTimestamp('2026-12-11', '09:00'),
        stoppedAt: localTimestamp('2026-12-11', '17:00'),
      },
    ],
  };
  const places = [
    { ...office, hoursEntries: [entry('w', 'week', '2026-12-14', 36.5)] },
    {
      ...office,
      id: 'cafe',
      hoursEntries: [entry('d', 'day', '2026-12-18', 6.25), entry('o', 'day', '2026-12-13', 5)],
    },
  ];
  assert.equal(weekHours(places, [timer], now), 36.5 + 6.25 + 1.5);
  assert.equal(timedHours([timer], { period: 'day', day: '2026-12-18' }, now), 1.5);
});

test('earnings count a weekly total in the year the week ends', () => {
  const now = localTimestamp('2027-01-05', '12:00');
  const places = [
    {
      ...office,
      hoursEntries: [
        entry('a', 'week', '2026-12-21', 40),
        entry('b', 'week', '2026-12-28', 32),
        { ...entry('c', 'day', '2027-01-04', 4), hourlyRate: null },
      ],
    },
  ];
  const all = calcEarnings([], places, false, now);
  assert.equal(all.annual.get(2026), 1200);
  assert.equal(all.annual.get(2027), 960);
  assert.deepEqual(
    all.byWorkplace.map((w) => [w.hours, w.earnings]),
    [[76, 2160]],
  );
  const current = calcEarnings([], places, true, now);
  assert.equal(current.totalEarnings, 960);
  assert.equal(current.byWorkplace[0].hours, 36);
});

test('backups validate hours and merge without double-counting', () => {
  const local = {
    workplaces: [{ ...office, hoursEntries: [entry('w', 'week', '2026-12-14', 37.5)] }],
    tasks: [],
  };
  const incoming = readBackup(
    JSON.stringify({
      workplaces: [
        {
          ...office,
          hoursEntries: [
            entry('d', 'day', '2026-12-16', 8), // covered by the local week
            entry('n', 'day', '2026-12-21', 7.5),
          ],
        },
      ],
      tasks: [],
    }),
  );
  const merged = mergeBackup(local, incoming);
  assert.deepEqual(
    merged.workplaces[0].hoursEntries?.map((e) => e.id),
    ['w', 'n'],
  );
  const bad = (entries: unknown[]) =>
    JSON.stringify({
      workplaces: [{ ...office, hoursEntries: entries }],
      tasks: [],
    });
  assert.throws(() => readBackup(bad([entry('x', 'day', '2026-12-16', 30)])), /Invalid hours/);
  assert.throws(
    () =>
      readBackup(bad([entry('x', 'week', '2026-12-14', 30), entry('y', 'day', '2026-12-16', 8)])),
    /Overlapping hours/,
  );
});

test('weekly defaults stay separate from daily hours and saved values', () => {
  assert.deepEqual(hoursDrafts(office), { day: '', week: '37.5' });
  assert.deepEqual(hoursDrafts({ ...office, weeklyHours: null }), { day: '', week: '' });
  assert.deepEqual(hoursDrafts(office, entry('h', 'day', '2026-12-16', 6.25)), {
    day: '6.25',
    week: '37.5',
  });
  assert.deepEqual(hoursDrafts(office, entry('h', 'week', '2026-12-14', 36)), {
    day: '',
    week: '36',
  });
  assert.equal(hoursLabel(6.25), '6.25 hrs');
  assert.equal(hoursLabel(137.75), '137.75 hrs');
});
