import assert from 'node:assert/strict';
import test from 'node:test';
import { readBackup } from '../src/backup';
import { calcEarnings } from '../src/earnings';
import { lastShift, shiftOnDay, timerDisplay } from '../src/shifts';
import { getElapsedMs, localTimestamp, toggle } from '../src/time';
import type { Task, Workplace } from '../src/types';

const hour = 3600000;
const midnight = new Date(2026, 0, 13).getTime();
const job: Workplace = {
  id: 'cafe',
  name: 'Juniper',
  color: '#6243D9',
  hourlyRate: 22,
  createdAt: 0,
};
function timer(): Task {
  return {
    id: 'a',
    kind: 'shift',
    name: 'Shifts',
    workplaceId: job.id,
    hourlyRate: job.hourlyRate,
    createdAt: 0,
    endedAt: null,
    timeLogs: [],
  };
}

test('clocking out leaves the same timer ready for a new shift', () => {
  const work = timer();
  toggle(work, midnight + 9 * hour);
  toggle(work, midnight + 12 * hour);
  assert.equal(timerDisplay(work, midnight + 12 * hour - 1).elapsed, 3 * hour);
  assert.deepEqual(timerDisplay(work, midnight + 13 * hour), {
    label: 'Clock in',
    caption: 'Today',
    elapsed: 3 * hour,
  });
  toggle(work, midnight + 13 * hour);
  assert.deepEqual(timerDisplay(work, midnight + 14 * hour), {
    label: 'Clock out',
    caption: 'Current shift',
    elapsed: hour,
  });
  toggle(work, midnight + 18 * hour);
  assert.equal(timerDisplay(work, midnight + 19 * hour).elapsed, 8 * hour);
  assert.equal(timerDisplay(work, midnight + 25 * hour).elapsed, 0);
  assert.equal(work.endedAt, null);
  assert.equal(work.timeLogs.length, 2);
  assert.equal(calcEarnings([work], [job], true, midnight + 25 * hour).totalEarnings, 176);
});

test('a shift across midnight counts the full interval while running and preserves its earnings', () => {
  const work = timer();
  toggle(work, midnight - 3 * hour);
  assert.equal(timerDisplay(work, midnight + hour).elapsed, 4 * hour);
  toggle(work, midnight + 2 * hour);
  assert.equal(timerDisplay(work, midnight + 2 * hour).elapsed, 2 * hour);
  assert.equal(getElapsedMs(work, midnight + 2 * hour), 5 * hour);
  assert.equal(calcEarnings([work], [job], false, midnight + 3 * hour).totalEarnings, 110);
});

test('repeating shifts keeps local times, including overnight shifts across a calendar change', () => {
  const night = {
    startedAt: localTimestamp('2026-01-06', '22:00'),
    stoppedAt: localTimestamp('2026-01-07', '04:00'),
  };
  const day = {
    startedAt: localTimestamp('2026-01-05', '09:00'),
    stoppedAt: localTimestamp('2026-01-05', '17:00'),
  };
  assert.equal(lastShift([night, day, { startedAt: midnight, stoppedAt: null }]), night);
  assert.deepEqual(shiftOnDay(night, '2026-12-31'), {
    start: { day: '2026-12-31', time: '22:00:00' },
    end: { day: '2027-01-01', time: '04:00:00' },
  });
  assert.deepEqual(shiftOnDay(day, '2026-03-09'), {
    start: { day: '2026-03-09', time: '09:00:00' },
    end: { day: '2026-03-09', time: '17:00:00' },
  });
  assert.equal(shiftOnDay(day, '2026-02-30'), null);
});

test('backups preserve shifts and old tasks retain cumulative time and controls', () => {
  const work = timer();
  const task = { ...timer(), id: 'b', name: 'Menu', kind: undefined };
  toggle(task, midnight - hour);
  toggle(task, midnight);
  const data = { workplaces: [job], tasks: [work, task] };
  const [shift, legacy] = readBackup(JSON.stringify(data)).tasks;
  assert.equal(timerDisplay(shift, midnight).label, 'Clock in');
  assert.equal(timerDisplay(legacy, midnight).label, 'Resume');
  toggle(legacy, midnight + hour);
  assert.deepEqual(timerDisplay(legacy, midnight + 2 * hour), {
    label: 'Pause',
    elapsed: 2 * hour,
  });
  assert.throws(() =>
    readBackup(JSON.stringify({ ...data, tasks: [{ ...work, kind: 'invalid' }] })),
  );
});
