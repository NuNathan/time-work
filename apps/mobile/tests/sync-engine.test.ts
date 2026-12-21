import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Change } from '@timework/core/sync';
import { SHIFT_HISTORY_LIMIT } from '@timework/core/time';
import type { Task, Workplace } from '@timework/core/types';
import { applyPage, startSync, stopSync, syncStatus } from '../store/sync-engine';
import {
  getTasks,
  saveSession,
  setDeviceStorage,
  toggleTimer,
  updateWorkplace,
} from '../store/storage';

// The phone's sync engine (store/sync-engine.ts) with an in-memory
// AsyncStorage and a stand-in for the server's push.

const place: Omit<Workplace, 'id'> = {
  name: 'Juniper Café',
  color: '#6243d9',
  hourlyRate: 20,
  createdAt: 1,
};
const { id: _, ...placeData } = { id: 'cafe', ...place };
const shiftData = (timeLogs: Task['timeLogs']) => ({
  workplaceId: 'cafe',
  kind: 'shift' as const,
  name: 'Shifts',
  hourlyRate: 20,
  createdAt: 1,
  endedAt: null,
  timeLogs,
});
const cursor = { workplaces: '1', tasks: '1', hours: '0', extra: '0' };

type Reply = { rejected: Change[]; merged?: Change[] };
let pushed: Change[][] = [];
let reply: (changes: Change[]) => Reply | Promise<Reply> = () => ({ rejected: [] });
const push = async (changes: Change[]) => {
  pushed.push(changes);
  return reply(changes);
};

/** Signs in and finishes the download with a workplace and its shift history. */
async function signIn(timeLogs: Task['timeLogs'] = [{ startedAt: 100, stoppedAt: 200 }]) {
  startSync('ana', push);
  await vi.advanceTimersByTimeAsync(0);
  await applyPage(
    'ana',
    [
      { table: 'workplaces', id: 'cafe', editedAt: 1, data: placeData },
      { table: 'tasks', id: 't1', editedAt: 1, data: shiftData(timeLogs) },
    ],
    cursor,
    false,
  );
  await vi.advanceTimersByTimeAsync(0);
  pushed = [];
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
  pushed = [];
  reply = () => ({ rejected: [] });
  await setDeviceStorage(false);
});
afterEach(() => {
  stopSync();
  vi.useRealTimers();
});

describe('sync engine', () => {
  test('a shift history the server merged is adopted, keeping the other device’s shifts', async () => {
    await signIn();
    // The server combines this clock-in with a shift from the website.
    reply = (changes) => {
      const mine = changes[0].data as ReturnType<typeof shiftData>;
      return {
        rejected: [],
        merged: [
          {
            table: 'tasks',
            id: 't1',
            editedAt: Date.now() + 5,
            data: { ...mine, timeLogs: [mine.timeLogs[0], { startedAt: 300, stoppedAt: 400 }, mine.timeLogs[1]] },
          },
        ],
      };
    };
    await toggleTimer('t1', false, Date.now());
    await vi.advanceTimersByTimeAsync(500);
    expect(pushed).toHaveLength(1);
    const [task] = await getTasks();
    expect(task.timeLogs.map((l) => l.startedAt)).toEqual([100, 300, Date.now() - 500]);
    // Nothing is left to send: the merged copy is what the server holds.
    await vi.advanceTimersByTimeAsync(1000);
    expect(pushed).toHaveLength(1);
    expect(syncStatus.get()).toMatchObject({ phase: 'synced', pending: 0 });
  });

  test('a refused edit gives way to the server’s copy', async () => {
    await signIn();
    reply = (changes) => ({
      rejected: [{ ...changes[0], editedAt: Date.now() + 1000, data: { ...placeData, name: 'Renamed elsewhere' } } as Change],
    });
    await updateWorkplace('cafe', { name: 'Renamed here' });
    await vi.advanceTimersByTimeAsync(500);
    reply = () => ({ rejected: [] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(pushed).toHaveLength(1);
  });

  test('an edit made while offline is sent with its latest time', async () => {
    await signIn();
    reply = () => {
      throw new Error('Offline');
    };
    await updateWorkplace('cafe', { name: 'First' });
    await vi.advanceTimersByTimeAsync(500);
    vi.setSystemTime(Date.now() + 60_000);
    await updateWorkplace('cafe', { name: 'Second' });
    const second = Date.now();
    reply = () => ({ rejected: [] });
    await vi.advanceTimersByTimeAsync(20_000);
    const last = pushed.at(-1)!;
    // The engine notices an edit when it next looks, within a second of it.
    expect(last[0].editedAt).toBeGreaterThanOrEqual(second);
    expect(last[0].editedAt).toBeLessThan(second + 1000);
    expect((last[0].data as typeof placeData).name).toBe('Second');
  });

  test('clocking in to a full shift history starts the next one and keeps every shift', async () => {
    const full = Array.from({ length: SHIFT_HISTORY_LIMIT }, (_, i) => ({
      startedAt: 1000 + i * 10,
      stoppedAt: 1005 + i * 10,
    }));
    await signIn(full);
    const next = await toggleTimer('t1', false, Date.now());
    expect(next?.id).not.toBe('t1');
    const tasks = await getTasks();
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({ id: 't1', endedAt: Date.now() });
    expect(tasks[0].timeLogs).toHaveLength(SHIFT_HISTORY_LIMIT);
    expect(tasks[1]).toMatchObject({ kind: 'shift', endedAt: null, timeLogs: [{ stoppedAt: null }] });
    // A shift entered by hand goes into the open history, not the full one.
    await toggleTimer(next!.id, true, Date.now() + 1000);
    await saveSession(next!.id, { startedAt: 500, stoppedAt: 900 });
    expect((await getTasks())[1].timeLogs).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(pushed.flat().map((c) => c.table)).toEqual(['tasks', 'tasks']);
  });
});
