import assert from 'node:assert/strict';
import test from 'node:test';
import { freshState, localChanges } from '@timework/core/sync';
import type { Backup } from '@timework/core/backup';
import { BrowserWork } from '../src/browser-work';

const backup: Backup = {
  workplaces: [
    {
      id: 'studio',
      name: 'Studio',
      createdAt: 0,
      color: '#6243D9',
      hourlyRate: 30,
      weeklyHours: 37.5,
      hoursEntries: [
        { id: 'week', day: '2026-12-14', period: 'week', hours: 37.5, hourlyRate: 30 },
      ],
    },
  ],
  tasks: [],
};
const changes = localChanges(backup, freshState(), 1);

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

test('browser work survives reopening without creating a shift or a task', () => {
  const storage = memory();
  new BrowserWork(storage).save(changes);
  assert.deepEqual(new BrowserWork(storage).snapshot.data, backup);
});

test('a stale browser tab refreshes before it can overwrite a changed record', () => {
  const storage = memory();
  const stale = new BrowserWork(storage);
  new BrowserWork(storage).save(changes);
  assert.throws(() => stale.save([]), /Another tab/);
  assert.deepEqual(stale.snapshot.data, backup);
});

test('failed browser writes do not change the displayed or saved records', () => {
  const storage = memory();
  const work = new BrowserWork(storage);
  storage.setItem = () => {
    throw new Error('Quota exceeded');
  };
  assert.throws(() => work.save(changes), /could not save/);
  assert.deepEqual(work.snapshot.data, { workplaces: [], tasks: [] });
  assert.deepEqual(new BrowserWork(storage).snapshot.data, work.snapshot.data);
});
