import { annualIncome } from './earnings';
import type { Backup } from './backup';
import { lastDay } from './hours';
import type { Employment } from './types';
import { countsAsPay } from './pay-source';
import { localFields, rateFor, sessionMs } from './time';

// Every amount earned, as one line per workplace per day, so any period can be
// totalled. It follows calcEarnings: a weekly hours total counts on the week's
// Sunday, and timed work is split at local midnight. See docs/calculations.md.

export type Source = 'hours' | 'timed' | 'tips' | 'bonus' | 'salary' | 'other';
export type Line = {
  day: string; // Local YYYY-MM-DD
  workplaceId: string;
  source: Source;
  hours: number;
  amount: number;
  direct: boolean; // Tips paid straight to the worker
  employment: Employment; // The workplace's employment type, for CPP and EI
  takeHome: boolean; // Recorded after tax, so not taxed again
};

function nextMidnight(ms: number) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

export function ledger({ workplaces, tasks }: Backup, now: number): Line[] {
  const lines: Line[] = [];
  const kinds = new Map(workplaces.map((w) => [w.id, w.employment ?? 'employee']));
  const afterTax = new Set(workplaces.filter((w) => w.takeHome).map((w) => w.id));
  const bankOnly = new Set(workplaces.filter((w) => w.payFrom === 'bank').map((w) => w.id));
  for (const wp of workplaces) {
    const employment = kinds.get(wp.id)!;
    const takeHome = afterTax.has(wp.id);
    for (const e of wp.hoursEntries ?? [])
      lines.push({
        day: lastDay(e),
        workplaceId: wp.id,
        source: 'hours',
        hours: e.hours,
        amount: countsAsPay(wp) ? e.hours * (e.hourlyRate ?? 0) : 0,
        direct: false,
        employment,
        takeHome,
      });
    for (const e of wp.extraPay ?? [])
      lines.push({
        day: e.day,
        workplaceId: wp.id,
        source: e.kind,
        hours: 0,
        amount: countsAsPay(wp, e) ? e.amount : 0,
        direct: e.direct,
        employment,
        takeHome: e.takeHome ?? takeHome,
      });
  }
  for (const task of tasks)
    for (const log of task.timeLogs) {
      const rate = rateFor(task, log) ?? 0;
      const end = log.stoppedAt ?? now;
      for (let from = log.startedAt; from < end; from = nextMidnight(from)) {
        const hours = sessionMs(log, now, from, nextMidnight(from)) / 3600000;
        if (!hours) continue;
        lines.push({
          day: localFields(from).day,
          workplaceId: task.workplaceId,
          source: 'timed',
          hours,
          amount: bankOnly.has(task.workplaceId) ? 0 : hours * rate,
          direct: false,
          employment: kinds.get(task.workplaceId) ?? 'employee',
          takeHome: afterTax.has(task.workplaceId),
        });
      }
    }
  return lines.sort((a, b) => a.day.localeCompare(b.day));
}

export type Totals = {
  earnings: number;
  hours: number;
  self: number;
  salary: number;
  wages: number; // Hourly pay, from logged hours and timed work
  tips: number;
  directTips: number;
  bonus: number;
  other: number;
};
export const emptyTotals = (): Totals => ({
  earnings: 0,
  hours: 0,
  self: 0,
  salary: 0,
  wages: 0,
  tips: 0,
  directTips: 0,
  bonus: 0,
  other: 0,
});

export function add(totals: Totals, line: Line) {
  totals.earnings += line.amount;
  totals.hours += line.hours;
  if (line.employment === 'self') totals.self += line.amount;
  else if (line.source === 'hours' || line.source === 'timed') totals.wages += line.amount;
  else if (line.source === 'tips') {
    totals.tips += line.amount;
    if (line.direct) totals.directTips += line.amount;
  } else totals[line.source] += line.amount;
  return totals;
}

export function total(lines: Line[]) {
  return lines.reduce(add, emptyTotals());
}

/** Groups lines by a key, for example the month or the workplace. */
export function groupBy(lines: Line[], key: (line: Line) => string) {
  const groups = new Map<string, Totals>();
  for (const line of lines) {
    const k = key(line);
    groups.set(k, add(groups.get(k) ?? emptyTotals(), line));
  }
  return groups;
}

export const inRange = (lines: Line[], from: string, to: string) =>
  lines.filter((l) => l.day >= from && l.day <= to);

/**
 * Income per year, with the parts estimateTaxes treats differently. Tips paid
 * directly at a self-employed job are business income, not employee tips.
 */
export function annual(lines: Line[]) {
  const { add, income, split } = annualIncome();
  for (const line of lines) {
    add(Number(line.day.slice(0, 4)), line.amount, line.employment, line.direct, line.takeHome);
  }
  return { income, ...split };
}
