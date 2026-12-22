import { useQuery } from 'convex/react';
import type { Infer } from 'convex/values';
import { api } from '@backend/_generated/api';
import type { budgetCategory, budgetIncome, budgetSplit } from '@backend/schema';
import { divide, splitFractions } from '@timework/core/budget';
import { inRange } from '@timework/core/ledger';
import { useLedgers, type Person } from './data';
import { monthLong, monthOf, shiftMonth } from './format';
import { useViewer } from './viewer';
import { taxOn } from './analysis';

export type BudgetScope = 'me' | 'household';
export type Category = Infer<typeof budgetCategory>;
export type Income = Infer<typeof budgetIncome>;
export type Split = Infer<typeof budgetSplit>;
export type BudgetDoc = { income: Income; categories: Category[] };

/** Monthly pay one person plans with. */
export type MemberIncome = {
  person: Person;
  source: Income['source'];
  gross: number;
  /** Tax owed on pay recorded before tax. It comes out of gross. */
  taxes: number;
  /** Estimated tax already taken off take-home pay, before it was logged. */
  takenOff: number;
  net: number;
};

/** A household item with each member's part of it in dollars. */
export type SharedItem = Category & { parts: Map<string, number> };

const MONTHS = 3;

/**
 * Monthly gross pay and tax from each person's logged work: the average of the
 * last three full months, with tax estimated on their pace for a full year.
 */
function useTrackedIncomes(people: Person[]) {
  const viewer = useViewer();
  const { loaded, people: ledgers } = useLedgers(people, viewer.now);
  const thisMonth = monthOf(new Date(viewer.now));
  const first = shiftMonth(thisMonth, -MONTHS);
  const last = shiftMonth(thisMonth, -1);
  const year = new Date(viewer.now).getFullYear();
  // taxes is what's owed on pay recorded before tax, so it comes out of gross.
  // takenOff is the estimated tax already taken off take-home pay.
  const each = new Map<string, { gross: number; taxes: number; takenOff: number }>();
  for (const p of ledgers) {
    const lines = inRange(p.lines, first + '-01', last + '-31');
    const { gross: yearly, tax } = taxOn(lines, year, 12 / MONTHS, p.person.province);
    each.set(p.person.userId, {
      gross: yearly / 12,
      taxes: (tax?.owed ?? 0) / 12,
      takenOff: (tax?.takenOff ?? 0) / 12,
    });
  }
  return { loaded, each, basis: `Average of ${monthLong(first)} to ${monthLong(last)}` };
}

/** Each member's part of every shared item, following its split. */
export function shareItems(categories: Category[], members: MemberIncome[]): SharedItem[] {
  const ids = members.map((m) => m.person.userId as string);
  const incomes = Object.fromEntries(members.map((m) => [m.person.userId, m.net]));
  return categories.map((c) => ({
    ...c,
    parts: divide(c.amount, splitFractions(c.split, ids, incomes)),
  }));
}

/**
 * The saved budget for one scope and the monthly income it plans with. In a
 * household, also each member's income and the shared items with their parts,
 * so a personal budget can show its share of household costs.
 */
export function useBudget(scope: BudgetScope) {
  const { household, people, me } = useViewer();
  const inHousehold = !!household;
  const mine = useQuery(api.budgets.get, { scope: 'me' });
  const shared = useQuery(api.budgets.get, inHousehold ? { scope: 'household' } : 'skip');
  const saved = useQuery(api.budgets.memberIncomes, inHousehold ? {} : 'skip');
  const members = inHousehold ? people : people.slice(0, 1);
  const tracked = useTrackedIncomes(members);

  const incomes: MemberIncome[] = members.map((person) => {
    const income: Income =
      (person.isMe ? mine?.income : saved?.find((s) => s.userId === person.userId)?.income) ??
      ({ source: 'tracked' } as const);
    const t = tracked.each.get(person.userId) ?? { gross: 0, taxes: 0, takenOff: 0 };
    const { gross, taxes } = income.source === 'manual' ? income : t;
    const takenOff = income.source === 'manual' ? 0 : t.takenOff;
    return {
      person,
      source: income.source,
      gross,
      taxes,
      takenOff,
      net: Math.max(0, gross - taxes),
    };
  });
  const sum = (key: 'gross' | 'taxes' | 'takenOff') => incomes.reduce((a, m) => a + m[key], 0);
  const myIncome = incomes[0];

  const items = shareItems(shared?.categories ?? [], incomes);
  const myShare = items.reduce((a, i) => a + (i.parts.get(me.id) ?? 0), 0);
  const budget = scope === 'household' ? (shared ?? null) : (mine ?? null);
  const needsTracked = scope === 'household' || incomes.some((m) => m.source === 'tracked');

  const gross = scope === 'household' ? sum('gross') : myIncome.gross;
  const taxes = scope === 'household' ? sum('taxes') : myIncome.taxes;
  const takenOff = scope === 'household' ? sum('takenOff') : myIncome.takenOff;
  return {
    loading:
      mine === undefined ||
      (inHousehold && (shared === undefined || saved === undefined)) ||
      (needsTracked && !tracked.loaded),
    budget,
    /** This person's own logged income, for the income editor. */
    tracked: {
      loaded: tracked.loaded,
      basis: tracked.basis,
      ...(tracked.each.get(me.id) ?? { gross: 0, taxes: 0, takenOff: 0 }),
    },
    gross,
    taxes,
    takenOff,
    net: Math.max(0, gross - taxes),
    /** Null when the person isn't in a household. */
    household: inHousehold
      ? { members: incomes, items, myShare: Math.round(myShare * 100) / 100 }
      : null,
  };
}
export type BudgetState = ReturnType<typeof useBudget>;

// A starting split of take-home pay, adjusted to taste.
type Typical = [string, number, Category['kind']][];
const personal: Typical = [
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
// What people living together usually share, as a part of their combined take-home.
const household: Typical = [
  ['Rent or mortgage', 0.28, 'spending'],
  ['Groceries', 0.1, 'spending'],
  ['Utilities', 0.04, 'spending'],
  ['Internet and phone', 0.02, 'spending'],
  ['Home insurance', 0.01, 'spending'],
  ['Household supplies', 0.02, 'spending'],
  ['Shared emergency fund', 0.05, 'saving'],
];
// What's left for one person once the household costs are shared.
const member: Typical = [
  ['Transportation', 0.1, 'spending'],
  ['Eating out', 0.05, 'spending'],
  ['Health', 0.03, 'spending'],
  ['Entertainment', 0.06, 'spending'],
  ['Clothing', 0.03, 'spending'],
  ['Savings', 0.15, 'saving'],
];

export const newId = () => Math.random().toString(36).slice(2, 10);
/** Suggested categories for a budget, sized to its take-home pay. */
export function typicalCategories(net: number, kind: 'personal' | 'household' | 'member') {
  const list = kind === 'household' ? household : kind === 'member' ? member : personal;
  return list.map(([name, share, kind]) => ({
    id: newId(),
    name,
    kind,
    amount: Math.round((net * share) / 10) * 10,
    ...(list === household ? { split: { mode: 'equal' as const } } : {}),
  }));
}
