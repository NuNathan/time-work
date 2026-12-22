import type { Province } from '@timework/core/profile';
import { annual, type Line } from '@timework/core/ledger';
import { taxWithTakeHome } from '@timework/core/taxes';
import type { PersonLines } from './data';
import { dayOf, monthOf, shiftMonth } from './format';

// Categorical series colors, in the validated order (see the dataviz notes in
// docs/design.md). People in a household take these in list order.
export const seriesColors = [
  '#257de0',
  '#f47230',
  '#00b894',
  '#f2a600',
  '#ee7fac',
  '#008a17',
  '#6a4ce2',
  '#ec4647',
];

export type Period = 'this-year' | 'last-year' | '12-months' | 'all';
export const periods: { value: Period; label: string }[] = [
  { value: 'this-year', label: 'This year' },
  { value: 'last-year', label: 'Last year' },
  { value: '12-months', label: 'Last 12 months' },
  { value: 'all', label: 'All time' },
];

/** First and last day of a period, and the calendar year when it is one. */
export function periodRange(period: Period, now: number, lines: Line[]) {
  const today = new Date(now);
  const year = today.getFullYear();
  // A week is booked to Sunday even when it was entered earlier in the week.
  // Include it immediately, within the selected calendar boundaries.
  const through = lines.reduce((max, l) => (l.day > max ? l.day : max), dayOf(today));
  if (period === 'this-year')
    return {
      from: `${year}-01-01`,
      to: through.startsWith(String(year)) ? through : `${year}-12-31`,
      year,
      label: String(year) + ' so far',
    };
  if (period === 'last-year')
    return {
      from: `${year - 1}-01-01`,
      to: `${year - 1}-12-31`,
      year: year - 1,
      label: String(year - 1),
    };
  if (period === '12-months') {
    const from = shiftMonth(monthOf(today), -11) + '-01';
    const to = through.startsWith(monthOf(today))
      ? through
      : dayOf(new Date(year, today.getMonth() + 1, 0));
    return { from, to, year: null, label: 'The last 12 months' };
  }
  const first = lines.reduce((min, l) => (l.day < min ? l.day : min), dayOf(today));
  return {
    from: first,
    to: through,
    year: null,
    label: 'Everything logged',
  };
}

/**
 * Keep each year's income separate for all-time estimates. For projections,
 * a target year and factor turn the selected lines into one annual estimate.
 */
export function taxOn(lines: Line[], year: number | null, factor = 1, province: Province = 'AB') {
  const a = annual(lines);
  const all = (m: Map<number, number>) => [...m.values()].reduce((x, y) => x + y, 0) * factor;
  const amounts = (m: Map<number, number>) => (year === null ? m : new Map([[year, all(m)]]));
  const gross = all(a.income);
  return {
    gross,
    direct: all(a.directTips),
    self: all(a.self),
    noEi: all(a.noEi) + all(a.noEiTips),
    takeHome: all(a.takeHome),
    // The full estimate, with what likely came off take-home pay and what's owed.
    tax: gross
      ? taxWithTakeHome(
          amounts(a.income),
          {
            directTips: amounts(a.directTips),
            self: amounts(a.self),
            noEi: amounts(a.noEi),
            noEiTips: amounts(a.noEiTips),
            takeHome: amounts(a.takeHome),
            takeHomeNoEi: amounts(a.takeHomeNoEi),
            takeHomeSelf: amounts(a.takeHomeSelf),
          },
          province,
        )
      : null,
  };
}

// Each person's selected lines are taxed separately. An unsupported year
// should leave the estimate unavailable for the whole selection.
export function householdTax(people: PersonLines[]) {
  const sum = { total: 0, takenOff: 0, owed: 0 };
  for (const p of people) {
    const estimate = taxOn(p.lines, null, 1, p.person.province);
    if (estimate.gross && !estimate.tax) return null;
    sum.total += estimate.tax?.totalTax ?? 0;
    sum.takenOff += estimate.tax?.takenOff ?? 0;
    sum.owed += estimate.tax?.owed ?? 0;
  }
  return sum;
}

/** Share of a calendar year that has passed. */
export function yearElapsed(year: number, now: number) {
  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();
  return Math.min(1, Math.max(0, (now - start) / (end - start)));
}
