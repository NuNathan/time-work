import { localFields, localTimestamp, sessionMs } from './time';
import type { HoursEntry, Task, Workplace } from './types';

export type Period = Pick<HoursEntry, 'day' | 'period'>;

// Calendar dates stay local, including when a week has a daylight-saving change.
export function moveDay(day: string, offset: number) {
  const date = new Date(localTimestamp(day, '12:00'));
  date.setDate(date.getDate() + offset);
  return localFields(date.getTime()).day;
}

export function weekStart(day: string) {
  const weekday = new Date(localTimestamp(day, '12:00')).getDay();
  return moveDay(day, -((weekday + 6) % 7));
}

export function lastDay({ day, period }: Period) {
  return period === 'week' ? moveDay(day, 6) : day;
}

export function dateLabel(entry: Period) {
  const format = (day: string, year: boolean) =>
    new Date(localTimestamp(day, '12:00')).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: year ? 'numeric' : undefined,
    });
  return entry.period === 'week'
    ? format(entry.day, false) + ' – ' + format(lastDay(entry), true)
    : format(entry.day, true);
}

// A weekly default belongs only to the week field. Keep edits in each
// period separate when someone switches between day and week.
export function hoursDrafts(w: Workplace, entry?: HoursEntry) {
  return {
    day: entry?.period === 'day' ? String(entry.hours) : '',
    week: entry?.period === 'week' ? String(entry.hours) : (w.weeklyHours?.toString() ?? ''),
  };
}

export function parseHours(input: string, period: HoursEntry['period']) {
  const value = input.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const hours = Number(value);
  return hours > 0 && hours <= (period === 'day' ? 24 : 168) ? hours : null;
}

export function validHours(entry: HoursEntry) {
  return (
    (entry?.period === 'day' || entry?.period === 'week') &&
    typeof entry.day === 'string' &&
    localTimestamp(entry.day, '12:00') >= 0 &&
    (entry.period === 'day' || weekStart(entry.day) === entry.day) &&
    typeof entry.hours === 'number' &&
    parseHours(String(entry.hours), entry.period) === entry.hours &&
    (entry.hourlyRate === null || (Number.isFinite(entry.hourlyRate) && entry.hourlyRate >= 0))
  );
}

// Only one manual total covers a given day at the same workplace.
export function conflict(entries: HoursEntry[], period: Period, exceptId?: string) {
  const end = lastDay(period);
  return entries.find((e) => e.id !== exceptId && e.day <= end && lastDay(e) >= period.day);
}

export function timedHours(tasks: Task[], period: Period, now: number) {
  const from = localTimestamp(period.day, '00:00');
  const to = localTimestamp(moveDay(lastDay(period), 1), '00:00');
  return (
    tasks.reduce(
      (sum, task) => sum + task.timeLogs.reduce((ms, log) => ms + sessionMs(log, now, from, to), 0),
      0,
    ) / 3600000
  );
}

export function weekHours(workplaces: Workplace[], tasks: Task[], now: number) {
  const day = weekStart(localFields(now).day);
  const end = moveDay(day, 7);
  let total = timedHours(tasks, { period: 'week', day }, now);
  for (const wp of workplaces)
    for (const entry of wp.hoursEntries ?? []) {
      if (entry.day >= day && entry.day < end) total += entry.hours;
    }
  return total;
}

export function countHoursEntries(workplaces: Workplace[]) {
  return workplaces.reduce((sum, w) => sum + (w.hoursEntries?.length ?? 0), 0);
}

export const hoursLabel = (value: number) =>
  value > 0 && value < 0.005 ? 'less than 0.01 hrs' : Number(value.toFixed(2)) + ' hrs';
