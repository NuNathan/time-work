import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task, Workplace } from '../src/types';
import {
  changeRate,
  earned,
  formatDuration,
  getElapsedMs,
  isRunning,
  localFields,
  manualInterval,
  nextTimerTickMs,
  pause,
  rateFor,
  sessionMs,
  toggle,
} from '../src/time';
import { calcEarnings } from '../src/earnings';
import { estimateTaxes } from '../src/taxes';
import { mergeBackup, readBackup } from '../src/backup';

const hour = 3600000;
const workplace: Workplace = {
  id: 'w',
  name: 'Studio',
  color: '#abcdef',
  createdAt: 0,
  hourlyRate: 20,
};
function newTask(): Task {
  return {
    id: 'a',
    workplaceId: 'w',
    name: 'Design',
    hourlyRate: 20,
    createdAt: 0,
    endedAt: null,
    timeLogs: [],
  };
}

test('starting after the most recent screen tick shows zero everywhere', () => {
  const task = newTask();
  toggle(task, 1999);
  assert.equal(sessionMs(task.timeLogs[0], 1000), 0);
  assert.equal(getElapsedMs(task, 1000), 0);
  assert.equal(earned(task, 1000), 0);
  assert.equal(formatDuration(-999), '00:00:00');
  assert.equal(formatDuration(getElapsedMs(task, 2999)), '00:00:01');
});

test('resume carries the fractional second into the next display tick', () => {
  const task = newTask();
  toggle(task, 1000);
  toggle(task, 6800);
  assert.equal(formatDuration(getElapsedMs(task, 8000)), '00:00:05');
  toggle(task, 10000);
  assert.equal(nextTimerTickMs([task], 10000), 200);
  assert.equal(formatDuration(getElapsedMs(task, 10199)), '00:00:05');
  assert.equal(nextTimerTickMs([task], 10199), 1);
  assert.equal(formatDuration(getElapsedMs(task, 10200)), '00:00:06');
  // The running session will reach one second before the total reaches seven.
  assert.equal(nextTimerTickMs([task], 10237), 763);
  toggle(task, 10463);
  assert.equal(getElapsedMs(task, 20000), 6263);
  assert.equal(formatDuration(getElapsedMs(task, 20000)), '00:00:06');
});

test('multiple timers refresh at the earliest boundary and floor only after summing', () => {
  const first = newTask();
  const second = newTask();
  toggle(first, 0);
  toggle(first, 600);
  toggle(first, 1000);
  toggle(second, 451);
  assert.equal(nextTimerTickMs([first, second], 1300), 100);
  assert.equal(nextTimerTickMs([first, second], 1400), 51);
  toggle(first, 1400);
  assert.equal(formatDuration(getElapsedMs(first, 1400)), '00:00:01');
  assert.equal(formatDuration(59999), '00:00:59');
  assert.equal(formatDuration(60000), '00:01:00');
  assert.equal(nextTimerTickMs([first, second], 1451), 1000);
});

test('resume cannot take a second off paused time, even across many cycles', () => {
  const task = newTask();
  for (let i = 0; i < 20; i++) {
    const start = (i + 1) * 10000;
    toggle(task, start);
    const previous = 5025 * i;
    for (const tick of [start - 999, start - 1, start]) {
      assert.equal(getElapsedMs(task, tick), previous);
      assert.equal(formatDuration(getElapsedMs(task, tick)), formatDuration(previous));
    }
    toggle(task, start + 5025);
    assert.equal(getElapsedMs(task, start + 9999), previous + 5025);
  }
  assert.equal(formatDuration(getElapsedMs(task, 300000)), '00:01:40');
});

test('an appended manual entry cannot hide a running timer from Pause or End', () => {
  const task = newTask();
  toggle(task, 2 * hour);
  task.timeLogs.push({ startedAt: 0, stoppedAt: hour, manual: true });
  assert(isRunning(task));
  toggle(task, 3 * hour);
  assert(!isRunning(task));
  assert.equal(task.timeLogs.length, 2);
  assert.equal(getElapsedMs(task, 5 * hour), 2 * hour);
  toggle(task, 6 * hour);
  pause(task, 6 * hour - 1);
  assert.equal(getElapsedMs(task, 7 * hour), 2 * hour);
  task.endedAt = 7 * hour;
  toggle(task, 8 * hour);
  assert.equal(task.timeLogs.length, 3);
});

test('backdated manual sessions cross midnight and reject invalid dates or durations', () => {
  const log = manualInterval('2026-01-01', '00:30', '1', '15')!;
  assert.deepEqual(localFields(log.startedAt), {
    day: '2025-12-31',
    time: '23:15:00',
  });
  assert.equal(manualInterval('2025-02-29', '10:00', '1', ''), null);
  assert.equal(manualInterval('2025-02-28', '24:00', '1', ''), null);
  assert.equal(manualInterval('2025-02-28', '10:00', '', '0'), null);
  assert.equal(manualInterval('2025-02-28', '10:00', '-1', ''), null);
});

test('changing the default preserves existing, unpaid, zero-rate and running sessions', () => {
  const task = newTask();
  task.timeLogs.push(
    { startedAt: 0, stoppedAt: hour },
    { startedAt: hour, stoppedAt: 2 * hour, hourlyRate: null },
    { startedAt: 2 * hour, stoppedAt: 3 * hour, hourlyRate: 0 },
  );
  toggle(task, 3 * hour);
  changeRate(task, 30);
  toggle(task, 4 * hour);
  toggle(task, 5 * hour);
  assert.deepEqual(
    task.timeLogs.map((log) => rateFor(task, log)),
    [20, null, 0, 20, 30],
  );
  assert.equal(earned(task, 6 * hour), 70);
  changeRate(task, null);
  assert.equal(earned(task, 6 * hour), 70);
});

test('annual totals split at local New Year and include archived workplaces', () => {
  const task = newTask();
  const midnight = new Date(2026, 0, 1).getTime();
  toggle(task, midnight - hour);
  const places = [{ ...workplace, archived: true }];
  const all = calcEarnings([task], places, false, midnight + 2 * hour);
  assert.deepEqual(
    [...all.annual],
    [
      [2025, 20],
      [2026, 40],
    ],
  );
  assert.equal(all.byWorkplace[0].hours, 3);
  assert.equal(all.totalEarnings, 60);
  assert.equal(calcEarnings([task], places, true, midnight + 2 * hour).totalEarnings, 40);
});

test('employee estimates use annual caps, and years without tables use the closest rates', () => {
  const y25 = estimateTaxes(new Map([[2025, 100000]]))!;
  const y26 = estimateTaxes(new Map([[2026, 100000]]))!;
  assert.equal(y25.cpp.toFixed(2), '4430.10');
  assert.equal(y26.cpp.toFixed(2), '4646.45');
  assert.equal(y25.ei.toFixed(2), '1077.48');
  assert.equal(y26.ei.toFixed(2), '1123.07');
  assert.notEqual(y25.federal, y26.federal);
  const both = estimateTaxes(
    new Map([
      [2025, 100000],
      [2026, 100000],
    ]),
  )!;
  assert.equal(both.netIncome.toFixed(2), (y25.netIncome + y26.netIncome).toFixed(2));
  const early = estimateTaxes(
    new Map([
      [2024, 500],
      [2025, 500],
    ]),
  )!;
  assert.deepEqual(early.borrowed, [{ year: 2024, rates: 2025 }]);
});

test('legacy open sessions stop at the next tracked start or end, skipping manual entries', () => {
  const task = newTask();
  task.timeLogs = [
    { startedAt: 0, stoppedAt: null },
    { startedAt: 1, stoppedAt: 2, manual: true },
    { startedAt: 10, stoppedAt: null },
  ];
  task.endedAt = 20;
  const backup = readBackup(JSON.stringify({ workplaces: [workplace], tasks: [task] }));
  assert.deepEqual(
    backup.tasks[0].timeLogs.map((l) => l.stoppedAt),
    [10, 2, 20],
  );
});

test('invalid backups cannot overwrite local data', () => {
  const task = newTask();
  for (const tasks of [
    [task, task],
    [{ ...task, workplaceId: 'missing' }],
    [{ ...task, timeLogs: [{ startedAt: 5, stoppedAt: 2 }] }],
    [{ ...task, hourlyRate: -10 }],
  ]) {
    assert.throws(() => readBackup(JSON.stringify({ workplaces: [workplace], tasks })));
  }
  assert.throws(() => readBackup('null'));
});

test('merging keeps local sessions and adds new tasks only once', () => {
  const task = newTask();
  toggle(task, 0);
  const local = { workplaces: [workplace], tasks: [task] };
  const incoming = {
    workplaces: [{ ...workplace, name: 'Old name' }],
    tasks: [newTask(), { ...newTask(), id: 'b' }],
  };
  const merged = mergeBackup(local, incoming);
  assert.equal(merged.tasks.length, 2);
  assert.equal(merged.workplaces[0].name, workplace.name);
  assert(isRunning(merged.tasks[0]));
  assert.deepEqual(mergeBackup(merged, incoming), merged);
  assert.equal(local.tasks.length, 1);
});
