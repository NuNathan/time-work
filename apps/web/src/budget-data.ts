import { useQuery } from 'convex/react';
import type { Infer } from 'convex/values';
import { api } from '@backend/_generated/api';
import type { budgetCategory, budgetIncome } from '@backend/schema';
import { inRange } from '@timework/core/ledger';
import { useLedgers } from './data';
import { monthLong, monthOf, shiftMonth } from './format';
import { useViewer } from './viewer';
import { taxOn, taxYears } from './analysis';

export type BudgetScope = 'me' | 'household';
export type Category = Infer<typeof budgetCategory>;
export type Income = Infer<typeof budgetIncome>;
export type BudgetDoc = { income: Income; categories: Category[] };

const MONTHS = 3;

/**
 * Monthly gross pay and tax from logged work: the average of the last three
 * full months, with tax estimated on each person's pace for a full year.
 */
export function useTrackedIncome(scope: BudgetScope) {
  const viewer = useViewer();
  const people = scope === 'household' ? viewer.people : viewer.people.slice(0, 1);
  const { loaded, people: ledgers } = useLedgers(people, viewer.now);
  const thisMonth = monthOf(new Date(viewer.now));
  const first = shiftMonth(thisMonth, -MONTHS);
  const last = shiftMonth(thisMonth, -1);
  const year = new Date(viewer.now).getFullYear();
  const taxYear = taxYears.includes(year) ? year : taxYears[taxYears.length - 1];
  let gross = 0;
  let taxes = 0;
  for (const p of ledgers) {
    const lines = inRange(p.lines, first + '-01', last + '-31');
    const { gross: yearly, tax } = taxOn(lines, taxYear, 12 / MONTHS, p.person.province);
    gross += yearly / 12;
    taxes += (tax?.totalTax ?? 0) / 12;
  }
  return {
    loaded,
    gross,
    taxes,
    basis: `Average of ${monthLong(first)} to ${monthLong(last)}`,
  };
}

/** The saved budget and the monthly income it plans with. */
export function useBudget(scope: BudgetScope) {
  const budget = useQuery(api.budgets.get, { scope });
  const tracked = useTrackedIncome(scope);
  const income = budget?.income ?? { source: 'tracked' as const };
  const gross = income.source === 'manual' ? income.gross : tracked.gross;
  const taxes = income.source === 'manual' ? income.taxes : tracked.taxes;
  return {
    loading: budget === undefined || (income.source === 'tracked' && !tracked.loaded),
    budget: budget ?? null,
    tracked,
    gross,
    taxes,
    net: Math.max(0, gross - taxes),
  };
}

// A starting split of take-home pay, adjusted to taste.
const typical: [string, number, Category['kind']][] = [
  ['Housing', 0.3, 'spending'],
  ['Food', 0.12, 'spending'],
  ['Transportation', 0.1, 'spending'],
  ['Utilities', 0.05, 'spending'],
  ['Insurance', 0.04, 'spending'],
  ['Health', 0.03, 'spending'],
  ['Entertainment', 0.06, 'spending'],
  ['Savings', 0.15, 'saving'],
  ['Emergency fund', 0.05, 'saving'],
];
export const newId = () => Math.random().toString(36).slice(2, 10);
export function typicalCategories(net: number): Category[] {
  return typical.map(([name, share, kind]) => ({
    id: newId(),
    name,
    kind,
    amount: Math.round((net * share) / 10) * 10,
  }));
}
