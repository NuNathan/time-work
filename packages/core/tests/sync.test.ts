import assert from 'node:assert/strict';
import test from 'node:test';
import type { Backup } from '../src/backup';
import {
  acknowledge,
  applyRemote,
  build,
  canon,
  flatten,
  freshState,
  keyOf,
  localChanges,
  markDirty,
  mergeTask,
  type Change,
  type SyncState,
} from '../src/sync';

const sample = (): Backup => ({
  workplaces: [
    {
      id: 'cafe',
      name: 'Juniper Café',
      color: '#6243D9',
      hourlyRate: 20,
      tips: 'direct',
      createdAt: 1,
      hoursEntries: [
        {
          id: 'h1',
          period: 'day',
          day: '2026-12-18',
          hours: 6,
          hourlyRate: 20,
        },
      ],
      extraPay: [
        {
          id: 'x1',
          kind: 'tips',
          day: '2026-12-18',
          amount: 85.5,
          direct: true,
        },
      ],
    },
    {
      id: 'studio',
      name: 'Orchard Studio',
      color: '#2A7FC1',
      hourlyRate: null,
      createdAt: 2,
    },
  ],
  tasks: [
    {
      id: 't1',
      kind: 'shift',
      workplaceId: 'cafe',
      name: 'Shifts',
      hourlyRate: 20,
      createdAt: 3,
      endedAt: null,
      timeLogs: [{ startedAt: 100, stoppedAt: 200 }],
    },
  ],
});

test('records round-trip between app data and the server shape', () => {
  const data = sample();
  const records = flatten(data);
  assert.deepEqual([...records.keys()].sort(), [
    'extra:x1',
    'hours:h1',
    'tasks:t1',
    'workplaces:cafe',
    'workplaces:studio',
  ]);
  assert.deepEqual(records.get('hours:h1')?.data, {
    workplaceId: 'cafe',
    period: 'day',
    day: '2026-12-18',
    hours: 6,
    hourlyRate: 20,
  });
  assert.equal(canon(build(records.values())), canon(data));
  assert.equal(canon({ b: 1, a: undefined, c: { y: 2, x: 1 } }), '{"b":1,"c":{"x":1,"y":2}}');
});

test('unsynced changes include edits and deletions, and clear once acknowledged', () => {
  const data = sample();
  let state = freshState('me');
  const first = localChanges(data, state, 50);
  assert.equal(first.length, 5);
  assert.deepEqual(
    first.map((c) => c.table),
    ['workplaces', 'workplaces', 'tasks', 'hours', 'extra'],
  );
  state = acknowledge(markDirty(state, first), first);
  assert.deepEqual(localChanges(data, state, 60), []);
  assert.deepEqual(state.dirty, {});
  // Deleting a workplace deletes its logged hours and tips too.
  data.workplaces.shift();
  data.tasks = [];
  const removed = localChanges(data, state, 70);
  assert.deepEqual(
    removed.map((c) => [keyOf(c), c.data]),
    [
      ['workplaces:cafe', null],
      ['tasks:t1', null],
      ['hours:h1', null],
      ['extra:x1', null],
    ],
  );
  // The first time a change is seen is its edit time, even if pushing waits.
  state = markDirty(state, removed);
  assert.equal(localChanges(data, state, 999)[0].editedAt, 70);
});

test('timers edited on two devices keep every session', () => {
  const base = sample().tasks[0];
  const { id: _, ...task } = base;
  const local = {
    ...task,
    timeLogs: [...task.timeLogs, { startedAt: 300, stoppedAt: null }],
  };
  const remote = {
    ...task,
    timeLogs: [
      { startedAt: 100, stoppedAt: 200 },
      { startedAt: 250, stoppedAt: 280 },
    ],
  };
  assert.deepEqual(mergeTask(local, remote).timeLogs, [
    { startedAt: 100, stoppedAt: 200 },
    { startedAt: 250, stoppedAt: 280 },
    { startedAt: 300, stoppedAt: null },
  ]);
  // A session stopped on one device stays stopped.
  const stopped = { ...task, timeLogs: [{ startedAt: 100, stoppedAt: 400 }] };
  const open = { ...task, timeLogs: [{ startedAt: 100, stoppedAt: null }] };
  assert.equal(mergeTask(open, stopped).timeLogs[0].stoppedAt, 400);
  assert.equal(mergeTask(stopped, open).timeLogs[0].stoppedAt, 400);
});

// A server that follows convex/sync.ts: newer edits win, and each push gets a
// higher commit number that pulls page through.
class Server {
  rows = new Map<string, Change & { at: number }>();
  at = 0;
  push(changes: Change[]) {
    const rejected: Change[] = [];
    this.at++;
    for (const c of changes) {
      const row = this.rows.get(keyOf(c));
      if (row && row.editedAt > c.editedAt) {
        const { at: _, ...kept } = row;
        rejected.push(kept);
      } else if (!row || canon(row.data) !== canon(c.data))
        this.rows.set(keyOf(c), { ...c, at: this.at });
    }
    return { rejected };
  }
  pull(since: number) {
    const rows = [...this.rows.values()].filter((r) => r.at > since);
    return { changes: rows.map(({ at: _, ...c }) => c), cursor: this.at };
  }
}

class Device {
  data: Backup = { workplaces: [], tasks: [] };
  state: SyncState = freshState('me');
  cursor = 0;
  constructor(private server: Server) {}
  sync(now: number) {
    const page = this.server.pull(this.cursor);
    const pulled = applyRemote(this.data, this.state, page.changes, now);
    this.data = pulled.local;
    this.state = pulled.state;
    this.cursor = page.cursor;
    const changes = localChanges(this.data, this.state, now);
    this.state = markDirty(this.state, changes);
    if (!changes.length) return;
    const { rejected } = this.server.push(changes);
    const kept = new Set(rejected.map(keyOf));
    this.state = acknowledge(
      this.state,
      changes.filter((c) => !kept.has(keyOf(c))),
    );
    const adopted = applyRemote(this.data, this.state, rejected, now, true);
    this.data = adopted.local;
    this.state = adopted.state;
  }
}

test('two devices converge, with the newer edit winning a conflict', () => {
  const server = new Server();
  const phone = new Device(server);
  const laptop = new Device(server);
  phone.data = sample();
  phone.sync(10);
  laptop.sync(11);
  assert.equal(canon(laptop.data), canon(phone.data));

  // Both rename the same workplace while offline. The laptop's edit is newer.
  phone.data.workplaces[1].name = 'Orchard (phone)';
  phone.state = markDirty(phone.state, localChanges(phone.data, phone.state, 20));
  laptop.data.workplaces[1].name = 'Orchard (laptop)';
  laptop.state = markDirty(laptop.state, localChanges(laptop.data, laptop.state, 30));
  // Meanwhile each adds something different.
  laptop.data.workplaces[0].hoursEntries!.push({
    id: 'h2',
    period: 'day',
    day: '2026-12-19',
    hours: 5,
    hourlyRate: 20,
  });
  phone.data.tasks[0].timeLogs.push({ startedAt: 500, stoppedAt: 600 });
  laptop.sync(31);
  phone.sync(32); // Pushes its older rename, which the server rejects.
  laptop.sync(33);
  phone.sync(34);
  assert.equal(canon(phone.data), canon(laptop.data));
  assert.equal(phone.data.workplaces[1].name, 'Orchard (laptop)');
  assert.equal(phone.data.workplaces[0].hoursEntries!.length, 2);
  assert.equal(laptop.data.tasks[0].timeLogs.length, 2);

  // A deletion reaches the other device.
  laptop.data.workplaces[0].extraPay = [];
  laptop.sync(40);
  phone.sync(41);
  assert.equal(phone.data.workplaces[0].extraPay, undefined);
  assert.deepEqual(localChanges(phone.data, phone.state, 42), []);
});

test('clocking in and out on different devices merges the shift history', () => {
  const server = new Server();
  const phone = new Device(server);
  const tablet = new Device(server);
  phone.data = sample();
  phone.sync(1);
  tablet.sync(2);
  phone.data.tasks[0].timeLogs.push({ startedAt: 1000, stoppedAt: 2000 });
  tablet.data.tasks[0].timeLogs.push({ startedAt: 3000, stoppedAt: null });
  phone.sync(3);
  tablet.sync(4);
  phone.sync(5);
  assert.deepEqual(
    phone.data.tasks[0].timeLogs.map((l) => l.startedAt),
    [100, 1000, 3000],
  );
  assert.equal(canon(phone.data), canon(tablet.data));
});
