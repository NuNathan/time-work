import type { Task, TimeLog } from './types';
import { getElapsedMs, localFields, localTimestamp, sessionMs } from './time';

// A task accumulates across sessions. A shift timer starts fresh on each
// clock-in, including when the shift spans midnight.
export function timerDisplay(task: Task, now: number) {
  const open = task.timeLogs.find((log) => log.stoppedAt === null);
  if (task.kind !== 'shift') {
    return {
      label: open ? 'Pause' : task.timeLogs.length ? 'Resume' : 'Start',
      elapsed: getElapsedMs(task, now),
    };
  }
  if (open)
    return {
      label: 'Clock out',
      caption: 'Current shift',
      elapsed: sessionMs(open, now),
    };
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  // A saved clock-out can be newer than the last screen tick.
  const tomorrow = new Date(now).setHours(24, 0, 0, 0);
  return {
    label: 'Clock in',
    caption: 'Today',
    elapsed: task.timeLogs.reduce((sum, log) => sum + sessionMs(log, now, midnight, tomorrow), 0),
  };
}

export function lastShift(logs: TimeLog[]) {
  return logs.reduce<TimeLog | undefined>(
    (latest, log) =>
      log.stoppedAt !== null &&
      log.stoppedAt > log.startedAt &&
      (!latest || log.stoppedAt > latest.stoppedAt!)
        ? log
        : latest,
    undefined,
  );
}

// Repeat local clock times on another date. Calendar days may not be 24 hours.
export function shiftOnDay(log: TimeLog, day: string) {
  if (log.stoppedAt === null) return null;
  const start = localFields(log.startedAt);
  const end = localFields(log.stoppedAt);
  const target = new Date(localTimestamp(day, '12:00'));
  if (!Number.isFinite(target.getTime())) return null;
  const days = (Date.parse(end.day) - Date.parse(start.day)) / 86400000;
  target.setDate(target.getDate() + days);
  return {
    start: { day, time: start.time },
    end: { day: localFields(target.getTime()).day, time: end.time },
  };
}
