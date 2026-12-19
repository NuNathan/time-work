import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFiles } from '../src/export';
import { readBackup } from '../src/backup';
import type { Task, Workplace } from '../src/types';

test('export files hold a CSV per record list and a backup that reads back', () => {
  const place = (id: string, name: string): Workplace => ({
    id,
    name,
    color: '#6243D9',
    hourlyRate: 20,
    createdAt: 1,
    hoursEntries: [{ id: 'h1', period: 'day', day: '2026-03-02', hours: 7.5, hourlyRate: 20 }],
    extraPay: [{ id: 'x1', kind: 'tips', day: '2026-03-02', amount: 40, direct: true }],
  });
  const task: Task = {
    id: 't1',
    workplaceId: 'a',
    name: 'Shifts',
    kind: 'shift',
    hourlyRate: 20,
    createdAt: 2,
    endedAt: null,
    timeLogs: [{ startedAt: 0, stoppedAt: 3600000, hourlyRate: 20 }],
  };
  // Two workplaces with the same name get their own folders.
  const data = { workplaces: [place('a', 'Cafe'), place('b', 'cafe')], tasks: [task] };
  const files = new Map(exportFiles(data, 3600000));
  assert.deepEqual(
    [...files.keys()],
    [
      'Cafe/Logged hours.csv',
      'Cafe/Tips and extra pay.csv',
      'Cafe/Shifts.csv',
      'cafe (2)/Logged hours.csv',
      'cafe (2)/Tips and extra pay.csv',
      'overview.csv',
      'backup.json',
    ],
  );
  assert.match(files.get('Cafe/Logged hours.csv')!, /day,2026-03-02,2026-03-02,7.5,20,150.00/);
  assert.match(files.get('Cafe/Shifts.csv')!, /01:00:00,20,20.00/);
  assert.deepEqual(readBackup(files.get('backup.json')!), data);
});
