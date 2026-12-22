import { lastDay } from './hours';
import type { Employment, Task, Workplace } from './types';
import { rateFor, sessionMs } from './time';
import { countsAsPay } from './pay-source';

// Keep enough detail for both pensionable and insurable pay. Quebec's
// declared tips can be pensionable even at jobs exempt from EI.
export function annualIncome() {
  const income = new Map<number, number>();
  const self = new Map<number, number>();
  const noEi = new Map<number, number>();
  const directTips = new Map<number, number>();
  const noEiTips = new Map<number, number>();
  // Pay already after tax: counted as income, left out of the tax estimate.
  const takeHome = new Map<number, number>();
  const takeHomeNoEi = new Map<number, number>();
  const takeHomeSelf = new Map<number, number>();
  function add(
    year: number,
    amount: number,
    employment: Employment = 'employee',
    direct = false,
    afterTax = false,
  ) {
    if (!amount) return;
    const increase = (m: Map<number, number>) => m.set(year, (m.get(year) ?? 0) + amount);
    increase(income);
    if (afterTax) {
      increase(takeHome);
      if (employment === 'self') increase(takeHomeSelf);
      else if (employment === 'noEi') increase(takeHomeNoEi);
    } else if (employment === 'self') increase(self);
    else if (direct) {
      increase(directTips);
      if (employment === 'noEi') increase(noEiTips);
    } else if (employment === 'noEi') increase(noEi);
  }
  return {
    add,
    income,
    split: { self, directTips, noEi, noEiTips, takeHome, takeHomeNoEi, takeHomeSelf },
  };
}

export function calcEarnings(
  tasks: Task[],
  workplaces: Workplace[],
  currentYearOnly: boolean,
  now: number,
) {
  const currentYear = new Date(now).getFullYear();
  const { add, income: annual, split } = annualIncome();
  const amounts = new Map<string, { hours: number; earnings: number; extra: number }>();
  const places = new Map(workplaces.map((w) => [w.id, w]));
  // A weekly total has no daily breakdown. Report it in the year the week ends.
  for (const wp of workplaces) {
    const row = { hours: 0, earnings: 0, extra: 0 };
    for (const entry of wp.extraPay ?? []) {
      const year = Number(entry.day.slice(0, 4));
      if (currentYearOnly && year !== currentYear) continue;
      if (!countsAsPay(wp, entry)) continue;
      if (entry.kind !== 'salary' && wp.employment !== 'self') row.extra += entry.amount;
      row.earnings += entry.amount;
      add(year, entry.amount, wp.employment, entry.direct, entry.takeHome ?? wp.takeHome);
    }
    for (const entry of wp.hoursEntries ?? []) {
      const year = Number(lastDay(entry).slice(0, 4));
      if (currentYearOnly && year !== currentYear) continue;
      const pay = countsAsPay(wp) ? entry.hours * (entry.hourlyRate ?? 0) : 0;
      row.hours += entry.hours;
      row.earnings += pay;
      add(year, pay, wp.employment, false, wp.takeHome);
    }
    if (row.hours || row.earnings) amounts.set(wp.id, row);
  }
  for (const task of tasks) {
    const row = amounts.get(task.workplaceId) ?? {
      hours: 0,
      earnings: 0,
      extra: 0,
    };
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
        const place = places.get(task.workplaceId);
        const pay = countsAsPay(place) ? hours * (rateFor(task, log) ?? 0) : 0;
        row.earnings += pay;
        row.hours += hours;
        add(year, pay, place?.employment, false, place?.takeHome);
      }
    }
    if (row.hours) amounts.set(task.workplaceId, row);
  }
  const byWorkplace = Array.from(amounts, ([id, row]) => {
    const place = places.get(id);
    return {
      ...row,
      id: place?.id,
      name: place?.name ?? 'Unknown',
      color: place?.color ?? '#888',
    };
  }).sort((a, b) => b.earnings - a.earnings);
  return {
    byWorkplace,
    annual,
    ...split,
    totalExtra: Array.from(amounts.values()).reduce((a, b) => a + b.extra, 0),
    totalEarnings: Array.from(annual.values()).reduce((a, b) => a + b, 0),
  };
}
