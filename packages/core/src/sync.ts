import type { SyncData, SyncTable } from '../../../convex/schema';
import type { Backup } from './backup';
import type { ExtraPay, HoursEntry, Task, TimeLog, Workplace } from './types';

// Pure sync logic, with no storage or network. See docs/sync.md.

export type Change = {
  [T in SyncTable]: {
    table: T;
    id: string;
    editedAt: number;
    data: SyncData[T] | null;
  };
}[SyncTable];
type Record = {
  [T in SyncTable]: { table: T; id: string; data: SyncData[T] };
}[SyncTable];
export type Cursor = { [T in SyncTable]: string }; // Commit timestamps, as decimal strings

export type SyncState = {
  owner: string | null; // The account this device's data belongs to
  cursor: Cursor;
  base: { [key: string]: string }; // The server's copy of each record, canonical JSON
  dirty: { [key: string]: number }; // When an unsynced change was first seen
};

export const order: SyncTable[] = ['workplaces', 'tasks', 'hours', 'extra'];
export const emptyCursor: Cursor = {
  workplaces: '0',
  tasks: '0',
  hours: '0',
  extra: '0',
};
export const freshState = (owner: string | null = null): SyncState => ({
  owner,
  cursor: { ...emptyCursor },
  base: {},
  dirty: {},
});

export const keyOf = (c: { table: SyncTable; id: string }) => c.table + ':' + c.id;

// JSON with sorted keys and without undefined values, so equal records compare
// equal no matter where they came from.
export function canon(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .filter((k) => v[k] !== undefined)
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}

const pick = <T extends object, K extends keyof T>(value: T, keys: K[]) =>
  Object.fromEntries(keys.filter((k) => value[k] !== undefined).map((k) => [k, value[k]])) as Pick<
    T,
    K
  >;

function logData(log: TimeLog): TimeLog {
  return pick(log, ['startedAt', 'stoppedAt', 'manual', 'hourlyRate']);
}

export function flatten({ workplaces, tasks }: Backup): Map<string, Record> {
  const records = new Map<string, Record>();
  const add = (record: Record) => records.set(keyOf(record), record);
  for (const w of workplaces) {
    add({
      table: 'workplaces',
      id: w.id,
      data: pick(w, [
        'name',
        'color',
        'hourlyRate',
        'weeklyHours',
        'tips',
        'employment',
        'takeHome',
        'payFrom',
        'archived',
        'createdAt',
      ]),
    });
    for (const e of w.hoursEntries ?? [])
      add({
        table: 'hours',
        id: e.id,
        data: {
          workplaceId: w.id,
          ...pick(e, ['period', 'day', 'hours', 'hourlyRate']),
        },
      });
    for (const e of w.extraPay ?? [])
      add({
        table: 'extra',
        id: e.id,
        data: {
          workplaceId: w.id,
          ...pick(e, ['kind', 'day', 'amount', 'direct', 'note']),
        },
      });
  }
  for (const t of tasks)
    add({
      table: 'tasks',
      id: t.id,
      data: {
        ...pick(t, ['workplaceId', 'kind', 'name', 'hourlyRate', 'createdAt', 'endedAt']),
        timeLogs: t.timeLogs.map(logData),
      },
    });
  return records;
}

// The inverse of flatten. Entries whose workplace is missing are dropped.
export function build(records: Iterable<Record>): Backup {
  const workplaces: Workplace[] = [];
  const tasks: Task[] = [];
  const hours: (HoursEntry & { workplaceId: string })[] = [];
  const extra: (ExtraPay & { workplaceId: string })[] = [];
  for (const r of records) {
    if (r.table === 'workplaces') workplaces.push({ id: r.id, ...r.data });
    else if (r.table === 'tasks') tasks.push({ id: r.id, ...r.data });
    else if (r.table === 'hours') hours.push({ id: r.id, ...r.data });
    else extra.push({ id: r.id, ...r.data });
  }
  workplaces.sort((a, b) => a.createdAt - b.createdAt);
  tasks.sort((a, b) => a.createdAt - b.createdAt);
  const byDay = (a: { day: string }, b: { day: string }) => a.day.localeCompare(b.day);
  for (const w of workplaces) {
    const own = <T extends { workplaceId: string; day: string }>(list: T[]) =>
      list
        .filter((e) => e.workplaceId === w.id)
        .sort(byDay)
        .map(({ workplaceId: _, ...rest }) => rest);
    const h = own(hours);
    const x = own(extra);
    if (h.length) w.hoursEntries = h;
    if (x.length) w.extraPay = x;
  }
  return { workplaces, tasks };
}

/** Local records that differ from the server's copy, oldest table first. */
export function localChanges(local: Backup, state: SyncState, now: number): Change[] {
  const records = flatten(local);
  const changes: Change[] = [];
  for (const [key, record] of records)
    if (state.base[key] !== canon(record.data))
      changes.push({ ...record, editedAt: state.dirty[key] ?? now } as Change);
  for (const key of Object.keys(state.base))
    if (!records.has(key)) {
      const split = key.indexOf(':');
      changes.push({
        table: key.slice(0, split) as SyncTable,
        id: key.slice(split + 1),
        editedAt: state.dirty[key] ?? now,
        data: null,
      });
    }
  return changes.sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table));
}

/** Remembers when each unsynced change was first seen, so the oldest edit time is sent. */
export function markDirty(state: SyncState, changes: Change[]) {
  const dirty: SyncState['dirty'] = {};
  for (const c of changes) dirty[keyOf(c)] = c.editedAt;
  return { ...state, dirty };
}

/** After a push, the server holds what was sent, except where it kept a newer edit. */
export function acknowledge(state: SyncState, sent: Change[]): SyncState {
  const base = { ...state.base };
  const dirty = { ...state.dirty };
  for (const c of sent) {
    const key = keyOf(c);
    if (c.data === null) delete base[key];
    else base[key] = canon(c.data);
    if (dirty[key] === c.editedAt) delete dirty[key];
  }
  return { ...state, base, dirty };
}

// Two devices changed the same timer. Keep every session either one recorded,
// preferring a stopped session over the same session still running.
export function mergeTask(local: SyncData['tasks'], remote: SyncData['tasks']): SyncData['tasks'] {
  const logs = new Map<number, TimeLog>();
  for (const log of [...remote.timeLogs, ...local.timeLogs]) {
    const known = logs.get(log.startedAt);
    if (!known || known.stoppedAt === null || log.stoppedAt !== null) logs.set(log.startedAt, log);
  }
  return {
    ...local,
    endedAt: local.endedAt ?? remote.endedAt,
    timeLogs: [...logs.values()].sort((a, b) => a.startedAt - b.startedAt),
  };
}

/**
 * Applies records from the server. A record with no unsynced local change is
 * replaced. When both sides changed it, the local edit is kept and pushed, and
 * the server decides by edit time, except that timers merge their sessions.
 * `force` adopts the server's copy regardless, after the server rejected an
 * older local edit.
 */
export function applyRemote(
  local: Backup,
  state: SyncState,
  incoming: Change[],
  now: number,
  force = false,
): { local: Backup; state: SyncState; changed: boolean } {
  const records = flatten(local);
  const base = { ...state.base };
  const dirty = { ...state.dirty };
  let changed = false;
  for (const c of incoming) {
    const key = keyOf(c);
    const mine = records.get(key);
    const mineText = mine ? canon(mine.data) : undefined;
    const theirs = c.data === null ? undefined : canon(c.data);
    const edited = mineText !== state.base[key];
    if (theirs === undefined) delete base[key];
    else base[key] = theirs;
    if (mineText === theirs) {
      delete dirty[key];
      continue;
    }
    if (!edited || force) {
      changed = true;
      delete dirty[key];
      if (c.data === null) records.delete(key);
      else records.set(key, { table: c.table, id: c.id, data: c.data } as Record);
    } else if (c.table === 'tasks' && mine?.table === 'tasks' && c.data) {
      const merged = mergeTask(mine.data, c.data);
      if (canon(merged) !== mineText) {
        changed = true;
        records.set(key, { table: 'tasks', id: c.id, data: merged });
      }
      dirty[key] = now; // The merge is a new edit, so it wins over both.
    }
  }
  return {
    local: changed ? build(records.values()) : local,
    state: { ...state, base, dirty },
    changed,
  };
}

export const isEmpty = (data: Backup) => !data.workplaces.length && !data.tasks.length;
