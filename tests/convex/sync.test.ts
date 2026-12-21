import { describe, expect, test } from 'vitest';
import { api } from '../../convex/_generated/api';
import { noCursor, setup } from './setup';

// convex/sync.ts: pushing changes from devices and pulling them back.

const shifts = (timeLogs: { startedAt: number; stoppedAt: number | null }[], extra = {}) => ({
  workplaceId: 'cafe',
  kind: 'shift' as const,
  name: 'Shifts',
  hourlyRate: 20,
  createdAt: 1,
  endedAt: null,
  timeLogs,
  ...extra,
});
const cafe = (name = 'Juniper Café') => ({
  name,
  color: '#6243d9',
  hourlyRate: 20,
  createdAt: 1,
});

describe('push', () => {
  test('a shift history from a phone that was offline merges with the newer copy', async () => {
    const { as, person } = setup();
    const ana = as(await person('Ana Lee'));
    await ana.mutation(api.sync.push, {
      changes: [
        { table: 'tasks', id: 't1', editedAt: 1000, data: shifts([{ startedAt: 100, stoppedAt: 200 }]) },
      ],
    });
    // The website deletes the first shift and adds one by hand.
    await ana.mutation(api.sync.push, {
      changes: [
        {
          table: 'tasks',
          id: 't1',
          editedAt: 3000,
          data: shifts([{ startedAt: 500, stoppedAt: 600 }], { deletedLogs: [100] }),
        },
      ],
    });
    // The phone, offline since before both, sends its copy with a new shift.
    const reply = await ana.mutation(api.sync.push, {
      changes: [
        {
          table: 'tasks',
          id: 't1',
          editedAt: 2000,
          data: shifts([
            { startedAt: 100, stoppedAt: 200 },
            { startedAt: 1000, stoppedAt: 2000 },
          ]),
        },
      ],
    });
    expect(reply.rejected).toEqual([]);
    expect(reply.merged).toHaveLength(1);
    const pulled = await ana.query(api.sync.pull, { since: noCursor });
    const task = pulled!.changes.find((c) => c.table === 'tasks')!;
    expect(task.editedAt).toBe(3000);
    expect((task.data as ReturnType<typeof shifts>).timeLogs.map((l) => l.startedAt)).toEqual([
      500, 1000,
    ]);
  });

  test('the newer edit of a workplace wins, and the older comes back rejected', async () => {
    const { as, person } = setup();
    const ana = as(await person('Ana Lee'));
    await ana.mutation(api.sync.push, {
      changes: [{ table: 'workplaces', id: 'cafe', editedAt: 200, data: cafe('Newer') }],
    });
    const reply = await ana.mutation(api.sync.push, {
      changes: [{ table: 'workplaces', id: 'cafe', editedAt: 100, data: cafe('Older') }],
    });
    expect(reply.rejected).toEqual([
      { table: 'workplaces', id: 'cafe', editedAt: 200, data: cafe('Newer') },
    ]);
  });

  test('broken records are refused and not stored', async () => {
    const { as, person } = setup();
    const ana = as(await person('Ana Lee'));
    const reply = await ana.mutation(api.sync.push, {
      changes: [
        { table: 'workplaces', id: 'cafe', editedAt: 1, data: cafe('') },
        {
          table: 'hours',
          id: 'h1',
          editedAt: 1,
          data: { workplaceId: 'cafe', period: 'day', day: '2026-12-01', hours: -4, hourlyRate: 20 },
        },
        { table: 'tasks', id: 't1', editedAt: 1, data: shifts([{ startedAt: 500, stoppedAt: 100 }]) },
      ],
    });
    expect(reply.rejected.map((c) => [c.table, c.data])).toEqual([
      ['workplaces', null],
      ['hours', null],
      ['tasks', null],
    ]);
    expect((await ana.query(api.sync.pull, { since: noCursor }))!.changes).toEqual([]);
  });
});

describe('pull', () => {
  test('only the person and their household can read their records', async () => {
    const { as, person } = setup();
    const anaId = await person('Ana Lee');
    const ana = as(anaId);
    const benId = await person('Ben Roy');
    const ben = as(benId);
    const cam = as(await person('Cam Diaz'));
    await ana.mutation(api.sync.push, {
      changes: [{ table: 'workplaces', id: 'cafe', editedAt: 1, data: cafe() }],
    });
    expect(await ben.query(api.sync.pull, { since: noCursor, userId: anaId })).toBeNull();
    await ana.mutation(api.households.create, { name: 'Home' });
    const { code } = (await ana.query(api.households.mine, {}))!;
    await ben.mutation(api.households.join, { code });
    // Nothing is shared until the owner approves.
    expect(await ben.query(api.sync.pull, { since: noCursor, userId: anaId })).toBeNull();
    await ana.mutation(api.households.approve, { userId: benId });
    const seen = await ben.query(api.sync.pull, { since: noCursor, userId: anaId });
    expect(seen!.changes.map((c) => c.id)).toEqual(['cafe']);
    expect(await cam.query(api.sync.pull, { since: noCursor, userId: anaId })).toBeNull();
  });
});
