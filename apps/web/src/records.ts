import { useMutation } from 'convex/react';
import { api } from '@backend/_generated/api';
import type { SyncTable } from '@backend/schema';
import type { Backup } from '@timework/core/backup';
import { canon, flatten, order, type Change } from '@timework/core/sync';
import { conflict, validHours } from '@timework/core/hours';
import { validExtra } from '@timework/core/extra';
import {
  addSession,
  changeRate,
  continueHistory,
  editSession,
  historyFull,
  isRunning,
  localFields,
  pause,
  removeSession,
  toggle,
} from '@timework/core/time';
import type { ExtraPay, HoursEntry, Task, TimeLog, Workplace } from '@timework/core/types';

// The website edits records the same way the phone does: it sends changed
// records to sync.push, and the feed in data.ts shows them once saved. The
// phone app picks the changes up on its next sync. See docs/sync.md.

const MAX_PUSH = 100; // Matches convex/sync.ts

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Records as stored on the server, for a workplace and what's inside it. */
function records(workplaces: Workplace[], tasks: Task[] = []) {
  return [...flatten({ workplaces, tasks }).values()];
}

const changed = (
  list: { table: SyncTable; id: string; data: unknown }[],
  editedAt: number,
): Change[] => list.map((r) => ({ ...r, editedAt }) as Change);

const removed = (keys: { table: SyncTable; id: string }[], editedAt: number): Change[] =>
  keys.map((k) => ({ table: k.table, id: k.id, editedAt, data: null }) as Change);

/** The workplace's own settings, without its hours and extra pay. */
export function workplaceChange(w: Workplace, editedAt = Date.now()) {
  const own = { ...w, hoursEntries: undefined, extraPay: undefined };
  return changed(records([own]), editedAt);
}

export function hoursChange(w: Workplace, entry: HoursEntry, editedAt = Date.now()) {
  const list = records([{ ...w, hoursEntries: [entry], extraPay: [] }]);
  return changed(
    list.filter((r) => r.table === 'hours'),
    editedAt,
  );
}

export function extraChange(w: Workplace, entry: ExtraPay, editedAt = Date.now()) {
  const list = records([{ ...w, hoursEntries: [], extraPay: [entry] }]);
  return changed(
    list.filter((r) => r.table === 'extra'),
    editedAt,
  );
}

export const removal = (table: SyncTable, id: string, editedAt = Date.now()) =>
  removed([{ table, id }], editedAt);

/** Archiving stops any timer still running there, as the phone app does. */
export function archiveChanges(w: Workplace, tasks: Task[], archived: boolean) {
  const now = Date.now();
  const running = archived
    ? tasks
        .filter((t) => t.workplaceId === w.id && t.timeLogs.some((l) => l.stoppedAt === null))
        .map((t) => ({
          ...t,
          timeLogs: t.timeLogs.map((l) =>
            l.stoppedAt === null ? { ...l, stoppedAt: Math.max(l.startedAt, now) } : l,
          ),
        }))
    : [];
  return [
    ...workplaceChange({ ...w, archived }, now),
    ...changed(
      records([], running).filter((r) => r.table === 'tasks'),
      now,
    ),
  ];
}

/** Deleting a workplace deletes its shifts, tasks, hours and extra pay with it. */
export function deleteChanges(w: Workplace, tasks: Task[]) {
  const own = records(
    [w],
    tasks.filter((t) => t.workplaceId === w.id),
  );
  // The workplace goes last, so a partly finished delete leaves no orphans behind.
  return removed(
    own.sort((a, b) => Number(a.table === 'workplaces') - Number(b.table === 'workplaces')),
    Date.now(),
  );
}

/** Checks a new or changed hours entry like the phone app. Returns a problem, if any. */
export function hoursProblem(w: Workplace, entry: HoursEntry, editing?: string) {
  if (w.archived) return 'Restore this workplace to change its hours.';
  if (!validHours(entry)) return 'Check the date and hours.';
  if (entry.day > localFields(Date.now()).day) return 'Hours can’t be logged for a future date.';
  if (conflict(w.hoursEntries ?? [], entry, editing))
    return 'Hours already cover this period. Edit the existing entry instead.';
  return null;
}

export function extraProblem(w: Workplace, entry: ExtraPay) {
  if (w.archived) return 'Restore this workplace to change its pay.';
  if (!validExtra(entry)) return 'Check the date and amount.';
  if (entry.day > localFields(Date.now()).day) return 'Pay can’t be added for a future date.';
  return null;
}

export function taskChange(task: Task, editedAt = Date.now()) {
  return changed(
    records([], [task]).filter((r) => r.table === 'tasks'),
    editedAt,
  );
}

const copyTask = (task: Task): Task => ({
  ...task,
  timeLogs: task.timeLogs.map((l) => ({ ...l })),
  ...(task.deletedLogs ? { deletedLogs: [...task.deletedLogs] } : {}),
});

/**
 * Starts or stops a timer: clocks in or out of a shift, or resumes or pauses a
 * task. Clocking in to a full shift history closes it and starts the next one.
 */
export function toggleChange(task: Task, now = Date.now()) {
  const next = copyTask(task);
  if (!isRunning(next) && next.endedAt === null && historyFull(next)) {
    const fresh = continueHistory(next, newId(), now);
    toggle(fresh, now);
    return [...taskChange(next, now), ...taskChange(fresh, now)];
  }
  toggle(next, now);
  return taskChange(next, now);
}

/**
 * Clocking in creates the shift or task and starts it in one step. A workplace
 * keeps one shift history, so clocking in there again resumes it.
 */
export function clockInChanges(
  w: Workplace,
  tasks: Task[],
  kind: 'shift' | 'task',
  name: string,
  rate: number | null,
) {
  if (w.archived) throw new Error('Restore this workplace to clock in here.');
  const now = Date.now();
  const shift =
    kind === 'shift'
      ? tasks.find((t) => t.workplaceId === w.id && t.kind === 'shift' && t.endedAt === null)
      : undefined;
  if (shift && isRunning(shift)) throw new Error(`You’re already clocked in at ${w.name}.`);
  // A full shift history is closed, and the next one continues it.
  const closed = shift && historyFull(shift) ? copyTask(shift) : undefined;
  const task: Task = closed
    ? continueHistory(closed, newId(), now)
    : shift
      ? copyTask(shift)
      : {
        kind,
        id: newId(),
        workplaceId: w.id,
        name: kind === 'shift' ? 'Shifts' : name,
        hourlyRate: rate,
        createdAt: now,
        endedAt: null,
        timeLogs: [],
      };
  toggle(task, now);
  return {
    task,
    changes: [...(closed ? taskChange(closed, now) : []), ...taskChange(task, now)],
  };
}

export function rateChangeFor(task: Task, rate: number | null) {
  const next = copyTask(task);
  changeRate(next, rate);
  return taskChange(next);
}

/** Ends a task, or stops tracking shifts. Past sessions stay. */
export function endChange(task: Task) {
  const now = Date.now();
  const next = copyTask(task);
  pause(next, now);
  next.endedAt = now;
  return taskChange(next, now);
}

/** Checks a session added or changed by hand, like the phone app. */
export function sessionProblem(task: Task, session: TimeLog, index?: number) {
  if (
    session.stoppedAt == null ||
    !Number.isSafeInteger(session.startedAt) ||
    !Number.isSafeInteger(session.stoppedAt) ||
    session.startedAt < 0 ||
    session.stoppedAt <= session.startedAt
  )
    return 'The end has to be after the start.';
  if (session.stoppedAt > Date.now()) return 'The end can’t be in the future.';
  if (index === undefined && task.endedAt !== null) return 'This shift history or task has ended.';
  if (index !== undefined && task.timeLogs[index]?.stoppedAt == null)
    return 'Stop the timer before changing this session.';
  if (task.kind === 'shift' && overlaps(task, session, index))
    return 'This overlaps another shift here. Check the dates and times.';
  return null;
}

export const overlaps = (task: Task, session: TimeLog, index?: number) =>
  task.timeLogs.some(
    (log, i) =>
      i !== index &&
      log.startedAt < session.stoppedAt! &&
      (log.stoppedAt ?? Infinity) > session.startedAt,
  );

/** Adds or changes a session. A new one for a full shift history goes into the next history. */
export function sessionChange(task: Task, session: TimeLog, index?: number) {
  const now = Date.now();
  const next = copyTask(task);
  if (index === undefined && historyFull(next) && !isRunning(next)) {
    const fresh = continueHistory(next, newId(), now);
    addSession(fresh, session);
    return [...taskChange(next, now), ...taskChange(fresh, now)];
  }
  if (index === undefined) addSession(next, session);
  else editSession(next, index, session);
  next.timeLogs.sort((a, b) => a.startedAt - b.startedAt);
  return taskChange(next, now);
}

export function deleteSessionChange(task: Task, index: number) {
  const next = copyTask(task);
  removeSession(next, index);
  return taskChange(next);
}

/**
 * Changes that turn `before` into `after`: new and changed records first,
 * workplaces before what's inside them, then removals, workplaces last.
 */
export function diffChanges(before: Backup, after: Backup) {
  const now = Date.now();
  const old = flatten(before);
  const next = flatten(after);
  const puts = [...next.entries()]
    .filter(([key, r]) => old.get(key) === undefined || canon(old.get(key)!.data) !== canon(r.data))
    .map(([, r]) => r)
    .sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table));
  const gone = [...old.entries()]
    .filter(([key]) => !next.has(key))
    .map(([, r]) => r)
    .sort((a, b) => order.indexOf(b.table) - order.indexOf(a.table));
  return [...changed(puts, now), ...removed(gone, now)];
}

/**
 * Sends changes in batches the server accepts. Shift histories merged with
 * another device's copy need nothing more: the feed shows the result.
 */
export function usePush() {
  const push = useMutation(api.sync.push);
  return async (changes: Change[]) => {
    let rejected = 0;
    for (let i = 0; i < changes.length; i += MAX_PUSH) {
      const result = await push({ changes: changes.slice(i, i + MAX_PUSH) });
      rejected += result.rejected.length;
    }
    // The server kept a newer edit from another device. The page already shows it.
    if (rejected)
      throw new Error(
        'Changed on another device a moment ago. Check the latest version and try again.',
      );
  };
}
