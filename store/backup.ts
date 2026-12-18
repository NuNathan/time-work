import type { Workplace, Task } from './types';
import { isRunning, closeStrandedSessions } from './time';

export type Backup = { workplaces: Workplace[]; tasks: Task[] };
const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const timestamp = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;
const rate = (value: number | null) => value === null || (Number.isFinite(value) && value >= 0);
const optionalFlag = (value?: boolean) => value === undefined || typeof value === 'boolean';

export function readBackup(contents: string): Backup {
  const data: Backup = JSON.parse(contents);
  if (!Array.isArray(data?.workplaces) || !Array.isArray(data?.tasks))
    throw Error('Missing workplaces or tasks.');
  const places = new Map<string, Workplace>();
  for (const w of data.workplaces) {
    if (
      !text(w?.id) ||
      places.has(w.id) ||
      !text(w.name) ||
      !/^#[a-f\d]{6}$/i.test(w.color) ||
      !rate(w.hourlyRate) ||
      !timestamp(w.createdAt) ||
      !optionalFlag(w.archived)
    )
      throw Error('Invalid or duplicate workplace in backup.');
    places.set(w.id, w);
  }
  const ids = new Set<string>();
  for (const task of data.tasks) {
    if (
      !text(task?.id) ||
      ids.has(task.id) ||
      !text(task.name) ||
      !places.has(task.workplaceId) ||
      !rate(task.hourlyRate) ||
      !timestamp(task.createdAt) ||
      !(task.endedAt === null || timestamp(task.endedAt)) ||
      !Array.isArray(task.timeLogs)
    )
      throw Error('Invalid, duplicate or unassigned task in backup.');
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
      throw Error('Invalid running timer in backup. Pause it before exporting.');
  }
  return data;
}

// IDs are stable across backups. Never replace or append to a matching task
// during a merge, since older sessions have no stable IDs of their own.
export function mergeBackup(local: Backup, incoming: Backup): Backup {
  const places = new Map(local.workplaces.map((w) => [w.id, w]));
  const tasks = new Map(local.tasks.map((t) => [t.id, t]));
  for (const wp of incoming.workplaces) if (!places.has(wp.id)) places.set(wp.id, wp);
  for (const task of incoming.tasks) {
    if (tasks.has(task.id)) continue;
    if (places.get(task.workplaceId)?.archived && isRunning(task)) continue;
    tasks.set(task.id, task);
  }
  return { workplaces: [...places.values()], tasks: [...tasks.values()] };
}
