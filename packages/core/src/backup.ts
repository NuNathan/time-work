import { validExtra } from './extra';
import { conflict, parseHours, validHours } from './hours';
import type { Employment, Workplace, Task } from './types';
import { isRunning, closeStrandedSessions } from './time';

const employments: Employment[] = ['employee', 'self', 'noEi'];

export type Backup = { workplaces: Workplace[]; tasks: Task[] };
const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const timestamp = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const rate = (value: number | null) => value === null || (Number.isFinite(value) && value >= 0);
const optionalFlag = (value?: boolean) => value === undefined || typeof value === 'boolean';

export function readBackup(contents: string): Backup {
  const data: Backup = JSON.parse(contents);
  if (!Array.isArray(data?.workplaces) || !Array.isArray(data?.tasks))
    throw Error('Missing workplaces or shifts and tasks.');
  const places = new Map<string, Workplace>();
  for (const w of data.workplaces) {
    if (
      !text(w?.id) ||
      places.has(w.id) ||
      !text(w.name) ||
      !/^#[a-f\d]{6}$/i.test(w.color) ||
      !rate(w.hourlyRate) ||
      !timestamp(w.createdAt) ||
      !optionalFlag(w.archived) ||
      !optionalFlag(w.takeHome) ||
      (w.payFrom !== undefined && w.payFrom !== 'bank')
    )
      throw Error('Invalid or duplicate workplace in backup.');
    if (
      w.weeklyHours != null &&
      (typeof w.weeklyHours !== 'number' || parseHours(String(w.weeklyHours), 'week') === null)
    )
      throw Error('Invalid weekly hours in backup.');
    if (w.tips != null && w.tips !== 'direct' && w.tips !== 'payroll')
      throw Error('Invalid tips setting in backup.');
    if (w.employment !== undefined && !employments.includes(w.employment))
      throw Error('Invalid employment type in backup.');
    if (w.extraPay !== undefined) {
      if (!Array.isArray(w.extraPay)) throw Error('Invalid extra pay list in backup.');
      const ids = new Set<string>();
      for (const entry of w.extraPay) {
        if (!text(entry?.id) || ids.has(entry.id) || !validExtra(entry))
          throw Error('Invalid tips or extra pay in backup.');
        ids.add(entry.id);
      }
    }
    if (w.hoursEntries !== undefined) {
      if (!Array.isArray(w.hoursEntries)) throw Error('Invalid hours list in backup.');
      const ids = new Set<string>();
      const entries = [...w.hoursEntries];
      for (const entry of entries) {
        if (!text(entry?.id) || ids.has(entry.id) || !validHours(entry))
          throw Error('Invalid hours entry in backup.');
        ids.add(entry.id);
      }
      entries.sort((a, b) => a.day.localeCompare(b.day));
      if (entries.some((e, i) => i > 0 && conflict([entries[i - 1]], e)))
        throw Error('Overlapping hours in backup.');
    }
    places.set(w.id, w);
  }
  const ids = new Set<string>();
  for (const task of data.tasks) {
    if (
      !text(task?.id) ||
      ids.has(task.id) ||
      !text(task.name) ||
      (task.kind !== undefined && task.kind !== 'shift' && task.kind !== 'task') ||
      !places.has(task.workplaceId) ||
      !rate(task.hourlyRate) ||
      !timestamp(task.createdAt) ||
      !(task.endedAt === null || timestamp(task.endedAt)) ||
      !Array.isArray(task.timeLogs) ||
      (task.deletedLogs !== undefined &&
        (!Array.isArray(task.deletedLogs) || !task.deletedLogs.every(timestamp)))
    )
      throw Error('Invalid, duplicate or unassigned shift or task in backup.');
    ids.add(task.id);

    for (const log of task.timeLogs) {
      if (
        !timestamp(log?.startedAt) ||
        !optionalFlag(log.manual) ||
        (log.hourlyRate !== undefined && !rate(log.hourlyRate))
      )
        throw Error('Invalid time entry in backup.');
      if (log.stoppedAt === null) {
        if (log.manual) throw Error('Manual entries must have an end time.');
      } else if (!timestamp(log.stoppedAt) || log.stoppedAt < log.startedAt)
        throw Error('Invalid session duration in backup.');
    }
    closeStrandedSessions(task);
    const open = task.timeLogs.filter((log) => log.stoppedAt === null).length;
    if (open > 1 || (open && (task.endedAt !== null || places.get(task.workplaceId)?.archived)))
      throw Error('Invalid running shift or task in backup. Clock out before exporting.');
  }
  return data;
}

// IDs are stable across backups. Never replace or append to a matching task
// during a merge, since older sessions have no stable IDs of their own.
export function mergeBackup(local: Backup, incoming: Backup): Backup {
  const places = new Map(local.workplaces.map((w) => [w.id, w]));
  const tasks = new Map(local.tasks.map((t) => [t.id, t]));
  for (const wp of incoming.workplaces) {
    const existing = places.get(wp.id);
    if (!existing) places.set(wp.id, wp);
    else {
      // Hours can't overlap. Extra pay has no period, so only matching IDs are skipped.
      const entries = existing.hoursEntries ?? [];
      const hours = (wp.hoursEntries ?? []).filter(
        (entry) => !entries.some((e) => e.id === entry.id) && !conflict(entries, entry),
      );
      const extras = existing.extraPay ?? [];
      const extra = (wp.extraPay ?? []).filter((entry) => !extras.some((e) => e.id === entry.id));
      if (hours.length || extra.length)
        places.set(wp.id, {
          ...existing,
          hoursEntries: hours.length ? [...entries, ...hours] : existing.hoursEntries,
          extraPay: extra.length ? [...extras, ...extra] : existing.extraPay,
        });
    }
  }
  for (const task of incoming.tasks) {
    if (tasks.has(task.id)) continue;
    if (places.get(task.workplaceId)?.archived && isRunning(task)) continue;
    tasks.set(task.id, task);
  }
  return { workplaces: [...places.values()], tasks: [...tasks.values()] };
}
