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
  recordProblem,
  resolvePush,
  type Change,
  type SyncState,
} from '../src/sync';
import {
  addSession,
  continueHistory,
  editSession,
  historyFull,
  removeSession,
  SHIFT_HISTORY_LIMIT,
} from '../src/time';
import type { Task } from '../src/types';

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
  // A change keeps its edit time while it waits to be pushed...
  state = markDirty(state, removed);
  assert.equal(localChanges(data, state, 999)[0].editedAt, 70);
  // ...and an edit made after that takes the newer time.
  const again = sample();
  again.workplaces[1].name = 'Orchard, renamed';
  state = acknowledge(markDirty(freshState('me'), localChanges(sample(), freshState('me'), 1)), localChanges(sample(), freshState('me'), 1));
  state = markDirty(state, localChanges(again, state, 80));
  again.workplaces[1].name = 'Orchard, renamed twice';
  assert.equal(localChanges(again, state, 90)[0].editedAt, 90);
  assert.equal(localChanges(again, markDirty(state, localChanges(again, state, 90)), 120)[0].editedAt, 90);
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

test('a merge keeps deletions made on purpose and never drops other sessions', () => {
  const { id: _, ...task } = sample().tasks[0];
  const a = { startedAt: 100, stoppedAt: 200 };
  const b = { startedAt: 300, stoppedAt: 400 };
  const c = { startedAt: 500, stoppedAt: 600 };
  // The newer copy deleted a session the older one still has.
  const newer = { ...task, timeLogs: [b], deletedLogs: [100] };
  const older = { ...task, timeLogs: [a, b, c] };
  assert.deepEqual(
    mergeTask(older, newer).timeLogs.map((l) => l.startedAt),
    [300, 500],
  );
  // The older copy's deletion doesn't remove a session the newer one has,
  // since it may have been added back on purpose.
  const readded = { ...task, timeLogs: [a, b] };
  const deletedEarlier = { ...task, timeLogs: [b], deletedLogs: [100] };
  assert.deepEqual(
    mergeTask(deletedEarlier, readded).timeLogs.map((l) => l.startedAt),
    [100, 300],
  );
});

test('a merge leaves at most the latest session running', () => {
  const { id: _, ...task } = sample().tasks[0];
  // Clocked in on a phone offline at 100, then on the website at 300.
  const phone = { ...task, timeLogs: [{ startedAt: 100, stoppedAt: null }] };
  const web = { ...task, timeLogs: [{ startedAt: 300, stoppedAt: null }] };
  assert.deepEqual(mergeTask(phone, web).timeLogs, [
    { startedAt: 100, stoppedAt: 300 },
    { startedAt: 300, stoppedAt: null },
  ]);
  // An ended history runs nothing.
  const ended = { ...task, endedAt: 250, timeLogs: [] };
  assert.equal(mergeTask(phone, ended).timeLogs[0].stoppedAt, 250);
});

test('session edits and deletions record what was removed', () => {
  const task: Task = structuredClone(sample().tasks[0]);
  addSession(task, { startedAt: 1000, stoppedAt: 2000 });
  editSession(task, 1, { startedAt: 1500, stoppedAt: 2000 });
  assert.deepEqual(task.deletedLogs, [1000]);
  removeSession(task, 0);
  assert.deepEqual(task.deletedLogs, [1000, 100]);
  // Adding a session back at a deleted start clears that mark.
  addSession(task, { startedAt: 100, stoppedAt: 150 });
  assert.deepEqual(task.deletedLogs, [1000]);
  // The marks survive a round trip through sync records.
  assert.deepEqual(build(flatten({ workplaces: sample().workplaces, tasks: [task] }).values()).tasks[0].deletedLogs, [1000]);
});

test('a full shift history closes and the next one continues it', () => {
  const task: Task = structuredClone(sample().tasks[0]);
  task.timeLogs = Array.from({ length: SHIFT_HISTORY_LIMIT }, (_, i) => ({
    startedAt: i * 10,
    stoppedAt: i * 10 + 5,
  }));
  assert.equal(historyFull(task), true);
  const next = continueHistory(task, 'next', 99999);
  assert.equal(task.endedAt, 99999);
  assert.equal(task.timeLogs.length, SHIFT_HISTORY_LIMIT); // Nothing is dropped
  assert.deepEqual(
    { ...next, timeLogs: next.timeLogs.length },
    { kind: 'shift', id: 'next', workplaceId: 'cafe', name: 'Shifts', hourlyRate: 20, createdAt: 99999, endedAt: null, timeLogs: 0 },
  );
});

test('the server merges timers, keeps newer edits and refuses broken records', () => {
  const { id: _, ...task } = sample().tasks[0];
  const stored = { editedAt: 200, data: { ...task, timeLogs: [{ startedAt: 100, stoppedAt: 200 }] } };
  // An older copy with a new session is merged, not rejected.
  const older: Change = {
    table: 'tasks',
    id: 't1',
    editedAt: 150,
    data: { ...task, timeLogs: [{ startedAt: 900, stoppedAt: 950 }] },
  };
  const merged = resolvePush(stored, older);
  assert.equal(merged.kind, 'store');
  if (merged.kind === 'store') {
    assert.equal(merged.reply, true);
    assert.equal(merged.editedAt, 200);
    assert.deepEqual(
      (merged.data as typeof task).timeLogs.map((l) => l.startedAt),
      [100, 900],
    );
  }
  // An older copy that adds nothing is rejected, so the device adopts the server's.
  assert.equal(resolvePush(stored, { ...older, data: stored.data }).kind, 'skip');
  assert.equal(
    resolvePush(stored, { ...older, data: { ...task, timeLogs: [] } }).kind,
    'reject',
  );
  // Other records: the newer edit wins.
  const place = { table: 'workplaces', id: 'cafe', editedAt: 100, data: { name: 'A', color: '#000000', hourlyRate: null, createdAt: 1 } } as Change;
  assert.equal(resolvePush({ editedAt: 200, data: { ...place.data!, name: 'B' } as never }, place).kind, 'reject');
  assert.equal(resolvePush({ editedAt: 50, data: { ...place.data!, name: 'B' } as never }, place).kind, 'store');
  // Broken records are refused.
  assert.equal(recordProblem(place), null);
  assert.ok(recordProblem({ ...place, data: { ...place.data!, color: 'red' } } as Change));
  assert.ok(
    recordProblem({
      table: 'tasks',
      id: 't1',
      editedAt: 1,
      data: { ...task, timeLogs: [{ startedAt: 500, stoppedAt: 100 }] },
    }),
  );
  assert.ok(
    recordProblem({
      table: 'hours',
      id: 'h1',
      editedAt: 1,
      data: { workplaceId: 'cafe', period: 'day', day: '2026-12-18', hours: -3, hourlyRate: 20 },
    }),
  );
});

// A server that follows convex/sync.ts: it resolves each change with
// resolvePush, and each push gets a higher commit number that pulls page through.
class Server {
  rows = new Map<string, Change & { at: number }>();
  at = 0;
  push(changes: Change[]) {
    const rejected: Change[] = [];
    const merged: Change[] = [];
    this.at++;
    for (const c of changes) {
      const row = this.rows.get(keyOf(c));
      const outcome = resolvePush(row ?? null, c);
      if (outcome.kind === 'reject') {
        const { at: _, ...kept } = row!;
        rejected.push(kept);
      } else if (outcome.kind === 'store') {
        const stored = { ...c, editedAt: outcome.editedAt, data: outcome.data } as Change;
        this.rows.set(keyOf(c), { ...stored, at: this.at });
        if (outcome.reply) merged.push(stored);
      }
    }
    return { rejected, merged };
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
    // As the phone's sync engine does: the server holds what was sent, except
    // what comes back, which is adopted.
    const { rejected, merged } = this.server.push(changes);
    this.state = acknowledge(this.state, changes);
    const adopted = applyRemote(this.data, this.state, [...rejected, ...merged], now);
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

test('a shift history edited on the website while a phone was offline keeps both', () => {
  const server = new Server();
  const phone = new Device(server);
  const web = new Device(server);
  phone.data = sample();
  phone.sync(1);
  web.sync(2);
  // The phone, offline, clocks in and out at 1000. Its change waits.
  phone.data.tasks[0].timeLogs.push({ startedAt: 1000, stoppedAt: 2000 });
  phone.state = markDirty(phone.state, localChanges(phone.data, phone.state, 2000));
  // Later the website adds a session and deletes the first one.
  web.data.tasks[0].timeLogs.push({ startedAt: 5000, stoppedAt: 6000, manual: true });
  removeSession(web.data.tasks[0], 0);
  web.sync(7000);
  // The phone comes back with its older edit: nothing is lost, and the
  // deletion sticks.
  phone.sync(8000);
  web.sync(8001);
  phone.sync(8002);
  assert.deepEqual(
    phone.data.tasks[0].timeLogs.map((l) => l.startedAt),
    [1000, 5000],
  );
  assert.equal(canon(phone.data), canon(web.data));
});
