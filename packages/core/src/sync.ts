import type { SyncData, SyncTable } from '../../../convex/schema';
import type { Backup } from './backup';
import { validExtra } from './extra';
import { parseHours, validHours } from './hours';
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
  dirty: { [key: string]: number }; // When each unsynced change was last edited
  seen?: { [key: string]: string }; // The unsynced record as it was at that time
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
          ...pick(e, ['kind', 'day', 'amount', 'direct', 'takeHome', 'note']),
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
        ...(t.deletedLogs?.length ? { deletedLogs: [...t.deletedLogs] } : {}),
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

// A deleted record's text, for comparing with what was last seen.
const GONE = 'null';

/** When a local record was last edited: the recorded time, unless it has changed since. */
const editedAt = (state: SyncState, key: string, text: string, now: number) =>
  state.seen?.[key] === text ? (state.dirty[key] ?? now) : now;

/** Local records that differ from the server's copy, oldest table first. */
export function localChanges(local: Backup, state: SyncState, now: number): Change[] {
  const records = flatten(local);
  const changes: Change[] = [];
  for (const [key, record] of records) {
    const text = canon(record.data);
    if (state.base[key] !== text)
      changes.push({ ...record, editedAt: editedAt(state, key, text, now) } as Change);
  }
  for (const key of Object.keys(state.base))
    if (!records.has(key)) {
      const split = key.indexOf(':');
      changes.push({
        table: key.slice(0, split) as SyncTable,
        id: key.slice(split + 1),
        editedAt: editedAt(state, key, GONE, now),
        data: null,
      });
    }
  return changes.sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table));
}

/**
 * Remembers when each unsynced change was made. A record edited again before
 * it's sent takes the newer time, so the server compares the latest edits.
 */
export function markDirty(state: SyncState, changes: Change[]) {
  const dirty: SyncState['dirty'] = {};
  const seen: NonNullable<SyncState['seen']> = {};
  for (const c of changes) {
    dirty[keyOf(c)] = c.editedAt;
    seen[keyOf(c)] = c.data === null ? GONE : canon(c.data);
  }
  return { ...state, dirty, seen };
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

type TaskData = SyncData['tasks'];

/**
 * Two devices changed the same shift history or task. Every session either
 * one recorded is kept, except ones deleted on purpose. The newer copy's
 * name, rate and other settings win. For the same session, a stopped copy
 * beats one still running, and otherwise the newer copy wins.
 *
 * Deletions: the newer copy's deleted sessions stay deleted. The older copy's
 * deletions apply only to sessions the newer copy doesn't have, since the
 * newer one may have added the session back on purpose. When in doubt a
 * session is kept, so a merge never loses a shift.
 */
export function mergeTask(older: TaskData, newer: TaskData): TaskData {
  const newerStarts = new Set(newer.timeLogs.map((l) => l.startedAt));
  const deleted = new Set([
    ...(newer.deletedLogs ?? []),
    ...(older.deletedLogs ?? []).filter((s) => !newerStarts.has(s)),
  ]);
  const logs = new Map<number, TimeLog>();
  for (const log of [...older.timeLogs, ...newer.timeLogs]) {
    if (deleted.has(log.startedAt)) continue;
    const known = logs.get(log.startedAt);
    if (!known || known.stoppedAt === null || log.stoppedAt !== null) logs.set(log.startedAt, log);
  }
  const endedAt = newer.endedAt ?? older.endedAt;
  const timeLogs = [...logs.values()].sort((a, b) => a.startedAt - b.startedAt);
  // Only the latest session can still run: one left running before a later
  // timed session stops when that one started, and an ended task runs none.
  let boundary = endedAt;
  for (let i = timeLogs.length - 1; i >= 0; i--) {
    const log = timeLogs[i];
    if (log.stoppedAt === null && boundary !== null)
      timeLogs[i] = { ...log, stoppedAt: Math.max(log.startedAt, boundary) };
    if (!log.manual) boundary = log.startedAt;
  }
  const { deletedLogs: _, ...rest } = newer;
  return {
    ...rest,
    endedAt,
    timeLogs,
    ...(deleted.size ? { deletedLogs: [...deleted].sort((a, b) => a - b).slice(-500) } : {}),
  };
}

/** A record as the server stores it. */
export type Stored = { editedAt: number; data: Change['data'] };

/**
 * What the server does with a pushed change (see convex/sync.ts):
 * - `skip`: it already has this.
 * - `store`: save `data` with `editedAt`. With `reply`, two copies of a shift
 *   history or task were combined, so send the result back for the device to
 *   adopt.
 * - `reject`: the server has a newer edit. Send it back for the device to adopt.
 */
export type Resolution =
  | { kind: 'skip' }
  | { kind: 'store'; editedAt: number; data: Change['data']; reply: boolean }
  | { kind: 'reject' };

export function resolvePush(existing: Stored | null, c: Change): Resolution {
  const sent = { kind: 'store' as const, editedAt: c.editedAt, data: c.data, reply: false };
  if (!existing) return c.data === null ? { kind: 'skip' } : sent;
  if (canon(existing.data) === canon(c.data)) return { kind: 'skip' };
  if (c.table === 'tasks' && existing.data && c.data) {
    const mine = existing.data as TaskData;
    const merged =
      existing.editedAt > c.editedAt ? mergeTask(c.data, mine) : mergeTask(mine, c.data);
    const text = canon(merged);
    const editedAt = Math.max(existing.editedAt, c.editedAt);
    if (text === canon(mine) && existing.editedAt >= editedAt)
      return { kind: 'reject' }; // Nothing new here; the device adopts the server's copy.
    return { kind: 'store', editedAt, data: merged, reply: text !== canon(c.data) };
  }
  return existing.editedAt > c.editedAt ? { kind: 'reject' } : sent;
}

/**
 * Applies records from the server. A record with no unsynced local change is
 * replaced. When both sides changed it, the local edit is kept and pushed, and
 * the server decides by edit time, except that timers merge their sessions.
 * `force` adopts the server's copy regardless.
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
      // The newer copy wins settings; both keep their sessions.
      const localAt = editedAt(state, key, mineText!, now);
      const merged =
        localAt >= c.editedAt ? mergeTask(c.data, mine.data) : mergeTask(mine.data, c.data);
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

// Limits on synced records. They're loose: the apps check more closely, and
// these keep broken or hostile data out of the account. A shift history holds
// at most SHIFT_HISTORY_LIMIT sessions from the apps; merges can add more.
const MAX_NAME = 200;
const MAX_LOGS = 4000;
const MAX_DELETED_LOGS = 500;
const time = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const rateOk = (n: unknown) => n === null || (typeof n === 'number' && Number.isFinite(n) && n >= 0);
const nameOk = (s: unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_NAME;
const idOk = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 100;

/** Why a pushed record can't be stored, or null when it's fine. */
export function recordProblem(c: Change): string | null {
  if (!idOk(c.id) || !time(c.editedAt)) return 'Invalid record.';
  if (c.data === null) return null;
  switch (c.table) {
    case 'workplaces': {
      const w = c.data;
      if (!nameOk(w.name) || !/^#[a-f\d]{6}$/i.test(w.color) || !rateOk(w.hourlyRate))
        return 'Invalid workplace.';
      if (!time(w.createdAt)) return 'Invalid workplace.';
      if (
        w.weeklyHours != null &&
        parseHours(String(w.weeklyHours), 'week') !== w.weeklyHours
      )
        return 'Invalid weekly hours.';
      return null;
    }
    case 'hours':
      return idOk(c.data.workplaceId) && validHours({ id: c.id, ...c.data })
        ? null
        : 'Invalid hours.';
    case 'extra':
      return idOk(c.data.workplaceId) && validExtra({ id: c.id, ...c.data })
        ? null
        : 'Invalid pay entry.';
    case 'tasks': {
      const t = c.data;
      if (!idOk(t.workplaceId) || !nameOk(t.name) || !rateOk(t.hourlyRate)) return 'Invalid task.';
      if (!time(t.createdAt) || !(t.endedAt === null || time(t.endedAt))) return 'Invalid task.';
      if (t.timeLogs.length > MAX_LOGS || (t.deletedLogs?.length ?? 0) > MAX_DELETED_LOGS)
        return 'Too many sessions in one record.';
      for (const log of t.timeLogs) {
        if (!time(log.startedAt)) return 'Invalid session.';
        if (log.stoppedAt !== null && (!time(log.stoppedAt) || log.stoppedAt < log.startedAt))
          return 'A session ends before it starts.';
        if (log.hourlyRate !== undefined && !rateOk(log.hourlyRate)) return 'Invalid session rate.';
      }
      if (t.deletedLogs?.some((s) => !time(s))) return 'Invalid task.';
      return null;
    }
  }
}
