import { useMemo, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import {
  budgetCategoryFor,
  cadenceLabel,
  coveredBy,
  detectRecurring,
  estimateBudget,
  sourceKey,
  sourceName,
  type BankTxn,
} from '@timework/core/bank';
import { CategoryChip } from '../category-pick';
import { sharedDuplicates } from '@timework/core/budget';
import { shiftDay, useBankOverview, useSpendingTransactions } from '../bank-data';
import { newId, type BudgetScope, type BudgetState, type Category } from '../budget-data';
import { dayLabel, money, moneyExact } from '../format';
import { Icon, Panel } from '../ui';
import { useViewer } from '../viewer';
import { toRows, type Draft } from './plan';
import { firstName } from '@timework/core/profile';

import type { FunctionReturnType } from 'convex/server';
import type { RecurringCost } from '@timework/core/bank';
import type { Person } from '../data';
import type { Row } from './plan/rows';

// Starting or filling in a budget from bank history. Nothing is saved until
// the person adds a suggestion and saves the plan.

// Phone plans are usually each person's own, so they aren't suggested here.
const SHARED_BILLS = ['Rent', 'Mortgage', 'Utilities', 'Internet'];

export function PlanFromBank({
  scope,
  state,
  draft,
  onChange,
}: {
  scope: BudgetScope;
  state: BudgetState;
  draft?: Draft;
  onChange: (value: Draft) => void;
}) {
  const overview = useBankOverview();
  const on = !!overview?.settings.transactions;
  const { txns, loading, today } = useSpendingTransactions(180, on);
  const transfers = useQuery(
    api.bank.householdTransfers,
    scope === 'household' && on ? { from: shiftDay(today, -100), to: today } : 'skip',
  );
  const dismiss = useMutation(api.bank.dismiss);
  const { people } = useViewer();
  const current: Draft = draft ?? {
    income: state.budget?.income ?? { source: 'tracked' },
    categories: toRows(state.budget?.categories ?? []),
  };
  const shared = scope === 'me' ? (state.household?.items ?? []) : [];
  const names = [...current.categories.map((c) => c.name), ...shared.map((c) => c.name)];
  const recurring = useMemo(() => detectRecurring(txns, today), [txns, today]);

  if (!overview) return null;
  if (!overview.items.length || !on) {
    if (current.categories.length) return null;
    return (
      <p className="muted small bank-plan-hint">
        <Icon name="bank" size={15} />{' '}
        {overview.items.length
          ? 'Turn on transactions in Banking to start this budget from what you actually spend.'
          : 'Connect your bank in Banking to start this budget from what you actually spend.'}{' '}
        <a href="#/bank">Open Banking</a>
      </p>
    );
  }
  if (loading) return null;
  const hidden = new Set(overview.dismissed);
  const add = (cats: Omit<Category, 'id'>[]) =>
    onChange({
      income: current.income,
      categories: [
        ...current.categories,
        ...toRows(
          cats
            .slice(0, Math.max(0, 40 - current.categories.length))
            .map((c) => ({ ...c, id: newId() })),
        ),
      ],
    });
  const hide = (key: string) => void dismiss({ key, hidden: true });

  const suggest = { recurring, hidden, names, add, hide };
  if (scope === 'household')
    return <SharedBills {...suggest} transfers={transfers} people={people} />;
  if (!current.categories.length)
    return <StartFromBank {...suggest} txns={txns} today={today} shared={shared} />;
  return <RegularCosts {...suggest} categories={current.categories} />;
}

/** What every suggestion panel gets: regular costs found, and how to add or hide one. */
type Suggest = {
  recurring: RecurringCost[];
  /** Suggestions the person hid. */
  hidden: Set<string>;
  /** Names already in the plan or the household's. */
  names: string[];
  add: (cats: Omit<Category, 'id'>[]) => void;
  hide: (key: string) => void;
};

/** Bills household members pay each other for, found from their transfers. */
function SharedBills({
  recurring,
  hidden,
  names,
  add,
  hide,
  transfers,
  people,
}: Suggest & {
  transfers: FunctionReturnType<typeof api.bank.householdTransfers> | undefined;
  people: Person[];
}) {
  const name = (id: string) => firstName(people.find((p) => p.userId === id)?.name ?? 'Someone');
  const matched = (transfers?.regular ?? []).filter(
    (r) =>
      r.bill &&
      !hidden.has(`shared:${r.from}:${r.to}:${r.bill.category}`) &&
      !coveredBy({ name: r.bill.category, category: r.bill.category }, names),
  );
  const mine = recurring.filter(
    (r) =>
      SHARED_BILLS.includes(r.category) && !hidden.has('cost:' + r.key) && !coveredBy(r, names),
  );
  if (!matched.length && !mine.length && transfers?.sharing !== false) return null;
  return (
    <Panel title="Shared bills from your bank" icon="bank" className="bank-suggest">
      {transfers && !transfers.sharing && (
        <p className="muted small">
          Turn on household transfers in <a href="#/bank">Banking</a> to match e-transfers between
          members, like rent, to the bills they pay.
        </p>
      )}
      <div className="list">
        {matched.map((r) => {
          const bill = r.bill!;
          const percent = Math.min(100, Math.max(0, Math.round((r.amount / bill.monthly) * 100)));
          return (
            <div key={r.from + r.to + bill.category}>
              <span className="grow">
                <b>{bill.category}</b> <span className="num">{money(bill.monthly)}</span> a month
                <span className="muted small block">
                  {name(r.from)} sends {name(r.to)} {money(r.amount)} most months, which lines up
                  with {name(r.to)}’s {bill.category.toLowerCase()} payment. Split {name(r.from)}{' '}
                  {percent}%, {name(r.to)} {100 - percent}%.
                </span>
              </span>
              <button
                className="button small"
                onClick={() =>
                  add([
                    {
                      name: bill.category,
                      amount: Math.ceil(bill.monthly),
                      kind: 'spending',
                      split: {
                        mode: 'custom',
                        shares: [
                          { userId: r.from, percent },
                          { userId: r.to, percent: 100 - percent },
                        ],
                      },
                    },
                  ])
                }
              >
                Add
              </button>
              <button
                className="button quiet small"
                onClick={() => hide(`shared:${r.from}:${r.to}:${bill.category}`)}
              >
                Hide
              </button>
            </div>
          );
        })}
        {mine.map((r) => (
          <div key={r.key}>
            <span className="grow">
              <b>{r.name}</b> <span className="num">{money(r.monthly)}</span> a month
              <span className="muted small block">
                {cadenceLabel[r.cadence]} {r.category.toLowerCase()} payment from your bank
              </span>
            </span>
            <button
              className="button small"
              onClick={() =>
                add([
                  {
                    name: r.name.slice(0, 40),
                    amount: Math.ceil(r.monthly),
                    kind: 'spending',
                    split: { mode: 'equal' },
                  },
                ])
              }
            >
              Add as shared
            </button>
            <button className="button quiet small" onClick={() => hide('cost:' + r.key)}>
              Hide
            </button>
          </div>
        ))}
      </div>
      <p className="muted small">Adding puts it in the plan below. Save the plan to keep it.</p>
    </Panel>
  );
}

/**
 * No budget yet: offer to start from what was spent. Regular payments get
 * their own lines and are left out of their category's average, so ticking
 * or unticking one moves its cost between the two.
 */
function StartFromBank({
  recurring,
  hidden,
  add,
  hide,
  txns,
  today,
  shared,
}: Suggest & { txns: BankTxn[]; today: string; shared: Omit<Category, 'id'>[] }) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<string | null>(null);
  const sharedNames = shared.map((c) => c.name);
  // Same rule as the later suggestions: only a shared line with this name
  // hides it. A shared line for its category, like Entertainment, might
  // already cover it, so it starts unticked with a note.
  const byName = (r: { name: string }) =>
    coveredBy({ name: r.name, category: r.name }, sharedNames);
  const regular = recurring.filter((r) => !hidden.has('cost:' + r.key) && !byName(r)).slice(0, 20);
  const sharedAs = new Map(
    regular.map((r) => [r.key, coveredBy({ name: r.category, category: r.category }, sharedNames)]),
  );
  const isPicked = (key: string) =>
    picked[key] ?? !(key.startsWith('r:') && sharedAs.get(key.slice(2)));
  const own = new Set(regular.filter((r) => isPicked('r:' + r.key)).map((r) => r.key));
  const rows = estimateBudget(txns, today, own).filter(
    (c) => !sharedDuplicates([c], shared).length,
  );
  if (!rows.length && !regular.length) return null;
  // Regular payments in the same category become a group, like Netflix and
  // Spotify in Entertainment, along with the rest of that category's spending.
  const picks = regular.filter((r) => own.has(r.key));
  const pickedRows = rows.filter((c) => isPicked('c:' + c.name));
  const grouped = new Set(
    [...new Set(picks.map((r) => r.category))].filter(
      (category) =>
        picks.filter((r) => r.category === category).length +
          (pickedRows.some((c) => c.name === category) ? 1 : 0) >=
        2,
    ),
  );
  const lines: { name: string; amount: number; group?: string }[] = [
    ...picks.map((r) => ({
      name: r.name.slice(0, 40),
      amount: Math.ceil(r.monthly),
      ...(grouped.has(r.category) ? { group: r.category } : {}),
    })),
    ...pickedRows.map((c) =>
      grouped.has(c.name)
        ? {
            name: `Other ${c.name.toLowerCase()}`.slice(0, 40),
            amount: c.amount,
            group: c.name,
          }
        : c,
    ),
  ];
  // A regular payment can share a name with a category, like Rent: one line.
  const merged = new Map<string, { name: string; amount: number; group?: string }>();
  for (const l of lines) {
    const k = l.name.trim().toLowerCase();
    const seen = merged.get(k);
    merged.set(k, seen ? { ...seen, amount: seen.amount + l.amount } : l);
  }
  const chosen = [...merged.values()];
  const total = chosen.reduce((sum, c) => sum + c.amount, 0);
  const pick = (key: string) => (e: ChangeEvent<HTMLInputElement>) =>
    setPicked({ ...picked, [key]: e.target.checked });
  const payees = payeesByCategory(txns, today, own);
  return (
    <Panel title="Start from your bank" icon="bank" className="bank-suggest">
      <p className="muted">
        Here’s what you spent in an average month lately. Regular payments get their own line, and
        everything else is grouped by category. Untick anything you don’t want, then adjust the
        amounts in your plan.
      </p>
      {regular.length > 0 && (
        <>
          <h3 className="bank-group-title">Regular payments</h3>
          <div className="list compact">
            {regular.map((r) => (
              <label key={r.key} className="bank-pick">
                <input
                  type="checkbox"
                  checked={isPicked('r:' + r.key)}
                  onChange={pick('r:' + r.key)}
                />
                <span className="grow">
                  {r.name}
                  <span className="muted small block">
                    {cadenceLabel[r.cadence]}, usually {moneyExact(r.typical)} · {r.category}
                    {sharedAs.get(r.key) &&
                      ` · may already be in the household’s ${sharedAs.get(r.key)}`}
                  </span>
                </span>
                <span className="num">{money(Math.ceil(r.monthly))}</span>
              </label>
            ))}
          </div>
        </>
      )}
      {rows.length > 0 && (
        <>
          <h3 className="bank-group-title">
            {regular.length ? 'Everything else, by category' : 'By category'}
          </h3>
          <div className="list compact">
            {rows.map((c) => {
              const list = payees.get(c.name) ?? [];
              const shown = opened === c.name;
              return (
                <div key={c.name} className="bank-pick-row">
                  <div className="bank-pick-head">
                    <label className="bank-pick grow">
                      <input
                        type="checkbox"
                        checked={isPicked('c:' + c.name)}
                        onChange={pick('c:' + c.name)}
                      />
                      <span className="grow">
                        {c.name}
                        {list.length > 0 && (
                          <span className="muted small block">
                            {list
                              .slice(0, 3)
                              .map((p) => p.name)
                              .join(', ')}
                            {list.length > 3 && ` and ${list.length - 3} more`}
                          </span>
                        )}
                      </span>
                    </label>
                    {list.length > 0 && (
                      <button
                        type="button"
                        className="link-button small"
                        aria-expanded={shown}
                        onClick={() => setOpened(shown ? null : c.name)}
                      >
                        {shown ? 'Hide payees' : 'Wrong category?'}
                      </button>
                    )}
                    <span className="num">{money(c.amount)}</span>
                  </div>
                  {shown && (
                    <div className="flow-txns bank-payees">
                      {list.map((p) => (
                        <div key={p.key}>
                          <span className="grow">{p.name}</span>
                          <span className="muted small num">{money(p.total)} in 90 days</span>
                          <CategoryChip txn={p.txn} payeeOnly />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
      <div className="row">
        <button
          className="button"
          disabled={!chosen.length}
          onClick={() => add(chosen.map((c) => ({ ...c, kind: 'spending' })))}
        >
          Add {chosen.length} to my plan
        </button>
        <span className="muted small">
          {money(total)} a month. Averages from the last 90 days; transfers and pay are left out,
          and regular payments aren’t counted again in their category.
          {grouped.size > 0 &&
            ` Payments in the same category are grouped, like ${[...grouped][0]}; you can change groups in your plan.`}
        </span>
      </div>
    </Panel>
  );
}

/**
 * Who the spending in each category went to over the last 90 days, biggest
 * first, leaving out the regular payments that get their own line. Each comes
 * with its latest payment, to change the payee's category from.
 */
function payeesByCategory(txns: BankTxn[], today: string, except: ReadonlySet<string>) {
  const from = shiftDay(today, -90);
  const by = new Map<string, Map<string, { key: string; name: string; total: number; txn: BankTxn }>>();
  for (const t of txns) {
    if (t.pending || t.day < from || t.day > today || t.amount <= 0) continue;
    const category = budgetCategoryFor(t);
    const key = sourceKey(t);
    if (!category || except.has(key)) continue;
    const payees = by.get(category) ?? new Map();
    const seen = payees.get(key);
    payees.set(key, {
      key,
      name: seen?.name ?? sourceName(t),
      total: (seen?.total ?? 0) + t.amount,
      txn: !seen || t.day > seen.txn.day ? t : seen.txn,
    });
    by.set(category, payees);
  }
  return new Map([...by].map(([c, list]) => [c, [...list.values()].sort((a, b) => b.total - a.total)]));
}

/** Regular payments from the bank that aren't in the plan yet. */
function RegularCosts({
  recurring,
  hidden,
  names,
  add,
  hide,
  categories,
}: Suggest & { categories: Row[] }) {
  const [showAll, setShowAll] = useState(false);
  // Only a line with the same name hides a cost; a matching category gets a note instead.
  const fresh = recurring.filter(
    (r) => !hidden.has('cost:' + r.key) && !coveredBy({ name: r.name, category: r.name }, names),
  );
  if (!fresh.length) return null;
  const shown = showAll ? fresh : fresh.slice(0, 8);
  return (
    <Panel
      title="Regular costs from your bank"
      icon="bank"
      note="Not in your plan yet"
      className="bank-suggest"
    >
      <div className="list">
        {shown.map((r) => (
          <div key={r.key}>
            <span className="grow">
              <b>{r.name}</b> <span className="num">{money(r.monthly)}</span> a month
              <span className="muted small block">
                {cadenceLabel[r.cadence]}, usually {moneyExact(r.typical)} · last paid{' '}
                {dayLabel(r.lastDay)}
                {coveredBy({ name: r.category, category: r.category }, names) &&
                  ` · may already be in ${r.category}`}
              </span>
            </span>
            <button
              className="button small"
              onClick={() =>
                add([
                  {
                    name: r.name.slice(0, 40),
                    amount: Math.ceil(r.monthly),
                    kind: 'spending',
                    // Joins a group named after its category, if the plan has one.
                    ...(categories.some((c) => c.group?.trim() === r.category)
                      ? { group: r.category }
                      : {}),
                  },
                ])
              }
            >
              Add
            </button>
            <button className="button quiet small" onClick={() => hide('cost:' + r.key)}>
              Hide
            </button>
          </div>
        ))}
      </div>
      {fresh.length > shown.length && (
        <button className="button quiet small" onClick={() => setShowAll(true)}>
          Show {fresh.length - shown.length} more
        </button>
      )}
      <p className="muted small">Adding puts it in the plan below. Save the plan to keep it.</p>
    </Panel>
  );
}
