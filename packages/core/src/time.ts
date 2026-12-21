import type { Task, TimeLog } from './types';

// The UI clock can be one tick behind a newly written start. Clamp each
// interval independently, so a stale tick never subtracts previous sessions.
export function sessionMs(log: TimeLog, now: number, from = -Infinity, to = Infinity) {
  return Math.max(0, Math.min(log.stoppedAt ?? now, to) - Math.max(log.startedAt, from));
}
export function getElapsedMs(task: Task, now = Date.now()) {
  return task.timeLogs.reduce((ms, log) => ms + sessionMs(log, now), 0);
}

// The task total and its running session can cross whole seconds at
// different times. Recalculate after each tick so late callbacks don't drift.
export function nextTimerTickMs(tasks: Task[], now: number) {
  let delay = 1000;
  for (const task of tasks) {
    if (task.endedAt !== null) continue;
    const open = task.timeLogs.find((log) => log.stoppedAt === null);
    if (!open) continue;
    delay = Math.min(
      delay,
      1000 - (getElapsedMs(task, now) % 1000),
      1000 - (sessionMs(open, now) % 1000),
    );
  }
  return delay;
}

export function formatDuration(ms: number) {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
export function isRunning(task: Task) {
  return task.endedAt === null && task.timeLogs.some((log) => log.stoppedAt === null);
}
export function pause(task: Task, now: number) {
  for (const log of task.timeLogs) {
    if (log.stoppedAt === null) log.stoppedAt = Math.max(log.startedAt, now);
  }
}
export function toggle(task: Task, now: number) {
  if (task.endedAt !== null) return;
  if (isRunning(task)) pause(task, now);
  else
    task.timeLogs.push({
      startedAt: now,
      stoppedAt: null,
      hourlyRate: task.hourlyRate,
    });
}
export function rateFor(task: Task, log: TimeLog) {
  // Missing means a version-one log. An explicit null means unpaid.
  return log.hourlyRate === undefined ? task.hourlyRate : log.hourlyRate;
}
export function changeRate(task: Task, rate: number | null) {
  for (const log of task.timeLogs) log.hourlyRate = rateFor(task, log);
  task.hourlyRate = rate;
}
export function earned(task: Task, now: number) {
  return task.timeLogs.reduce(
    (sum, log) => sum + (sessionMs(log, now) * (rateFor(task, log) ?? 0)) / 3600000,
    0,
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
export function localFields(ms: number) {
  const d = new Date(ms);
  return {
    day: [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-'),
    time: [pad(d.getHours()), pad(d.getMinutes()), pad(d.getSeconds())].join(':'),
  };
}
export function localTimestamp(day: string, time: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !/^\d\d:\d\d(:\d\d)?$/.test(time)) return NaN;
  const [year, month, date] = day.split('-').map(Number);
  const [hours, minutes, seconds = 0] = time.split(':').map(Number);
  const ms = new Date(year, month - 1, date, hours, minutes, seconds).getTime();
  const roundTrip = localFields(ms);
  return roundTrip.day === day && roundTrip.time === (time.length === 5 ? time + ':00' : time)
    ? ms
    : NaN;
}
export function manualInterval(day: string, time: string, hours: string, minutes: string) {
  if (!/^\d*$/.test(hours) || !/^\d*$/.test(minutes)) return null;
  const length = (Number(hours) * 60 + Number(minutes)) * 60000;
  const stoppedAt = localTimestamp(day, time);
  const startedAt = stoppedAt - length;
  if (!Number.isSafeInteger(startedAt) || startedAt < 0 || length <= 0) return null;
  return { startedAt, stoppedAt };
}

// Older builds could miss an open timer when a manual entry followed it.
// A later tracked start or the task end is the latest it could have run.
export function closeStrandedSessions(task: Task) {
  let boundary = task.endedAt;
  for (let i = task.timeLogs.length - 1; i >= 0; i--) {
    const log = task.timeLogs[i];
    if (log.manual) continue;
    if (log.stoppedAt === null && boundary !== null && log.hourlyRate === undefined) {
      log.stoppedAt = Math.max(log.startedAt, boundary);
    }
    boundary = log.startedAt;
  }
}

// Sessions have no ids, so each is known by its start time. Deleting one, or
// moving its start, records the old start so another device's copy can't
// bring it back when the two are merged (see mergeTask in sync.ts).
const MAX_DELETED = 500;
function markDeleted(task: Task, startedAt: number) {
  const list = (task.deletedLogs ?? []).filter((s) => s !== startedAt);
  list.push(startedAt);
  task.deletedLogs = list.slice(-MAX_DELETED);
}
function unmarkDeleted(task: Task, startedAt: number) {
  if (!task.deletedLogs?.includes(startedAt)) return;
  const list = task.deletedLogs.filter((s) => s !== startedAt);
  if (list.length) task.deletedLogs = list;
  else delete task.deletedLogs;
}

/** Adds a session entered by hand. */
export function addSession(task: Task, session: TimeLog) {
  unmarkDeleted(task, session.startedAt);
  task.timeLogs.push({ ...session, manual: true });
}

/** Changes a session. Moving its start counts as deleting the old one. */
export function editSession(task: Task, index: number, session: TimeLog) {
  const old = task.timeLogs[index];
  const next = { ...old, ...session };
  if (old.startedAt !== next.startedAt) markDeleted(task, old.startedAt);
  unmarkDeleted(task, next.startedAt);
  task.timeLogs[index] = next;
}

export function removeSession(task: Task, index: number) {
  const [log] = task.timeLogs.splice(index, 1);
  if (log) markDeleted(task, log.startedAt);
}

/**
 * Sessions in one shift history. A workplace's history is closed when it
 * reaches this many and a new one starts, so no record grows without end.
 * Closed histories keep every shift and still count toward pay.
 */
export const SHIFT_HISTORY_LIMIT = 500;

/** True when a new shift must go into a fresh history instead of this one. */
export const historyFull = (task: Task) =>
  task.kind === 'shift' && task.timeLogs.length >= SHIFT_HISTORY_LIMIT;

/**
 * Closes a full shift history and returns the one that continues it, with the
 * same name and rate. A running shift is clocked out first.
 */
export function continueHistory(task: Task, id: string, now: number): Task {
  pause(task, now);
  task.endedAt = now;
  return {
    kind: 'shift',
    id,
    workplaceId: task.workplaceId,
    name: task.name,
    hourlyRate: task.hourlyRate,
    createdAt: now,
    endedAt: null,
    timeLogs: [],
  };
}
