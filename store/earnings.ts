import type { Task, Workplace } from './types';
import { rateFor, sessionMs } from './time';

export function calcEarnings(
  tasks: Task[],
  workplaces: Workplace[],
  currentYearOnly: boolean,
  now: number,
) {
  const currentYear = new Date(now).getFullYear();
  const annual = new Map<number, number>();
  const amounts = new Map<string, { hours: number; earnings: number }>();
  const places = new Map(workplaces.map((w) => [w.id, w]));
  for (const task of tasks) {
    const row = amounts.get(task.workplaceId) ?? { hours: 0, earnings: 0 };
    for (const log of task.timeLogs) {
      const first = new Date(log.startedAt).getFullYear();
      const last = new Date(log.stoppedAt ?? now).getFullYear();
      for (
        let year = currentYearOnly ? currentYear : first;
        year <= (currentYearOnly ? currentYear : last);
        year++
      ) {
        const hours =
          sessionMs(log, now, new Date(year, 0, 1).getTime(), new Date(year + 1, 0, 1).getTime()) /
          3600000;
        if (!hours) continue;
        const pay = hours * (rateFor(task, log) ?? 0);
        row.earnings += pay;
        row.hours += hours;
        if (pay) annual.set(year, (annual.get(year) ?? 0) + pay);
      }
    }
    if (row.hours) amounts.set(task.workplaceId, row);
  }
  const byWorkplace = Array.from(amounts, ([id, row]) => {
    const place = places.get(id);
    return { ...row, name: place?.name ?? 'Unknown', color: place?.color ?? '#888' };
  }).sort((a, b) => b.earnings - a.earnings);
  return {
    byWorkplace,
    annual,
    totalEarnings: Array.from(annual.values()).reduce((a, b) => a + b, 0),
  };
}
