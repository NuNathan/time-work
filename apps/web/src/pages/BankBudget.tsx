import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import {
  budgetCategoryFor,
  cadenceLabel,
  coveredBy,
  detectRecurring,
  estimateBudget,
  matchSpending,
  monthFlow,
  sourceName,
  spendingAccount,
  type BankTxn,
  type FlowLine,
} from '@timework/core/bank';
import { sharedDuplicates, type MemberPayment } from '@timework/core/budget';
import { isInterest } from '@timework/core/projection';
import { isSavings } from '../plans-data';
import { shiftDay, useBankOverview, useSpendingTransactions, useToday } from '../bank-data';
import { newId, type BudgetScope, type BudgetState, type Category } from '../budget-data';
import { dayLabel, money, moneyExact, monthLong } from '../format';
import { reason } from '../records';
import { PaceBar, paceScale } from '../charts';
import { Icon, Stat, Tabs } from '../ui';
import { useViewer } from '../viewer';
import { bundle, toRows, type Draft } from './Plan';

// Where the bank meets the budget: starting a budget from past spending,
// regular costs that aren't in the plan yet, shared bills found from
// transfers between household members, and logging bank transactions as
// spending. Nothing is saved until the person adds it and saves the plan.

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const SHARED_BILLS = ['Rent', 'Mortgage', 'Utilities', 'Internet and phone'];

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
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState(false);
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

  if (scope === 'household') {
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
      <section className="panel bank-suggest">
        <div className="panel-head">
          <h2>
            <Icon name="bank" size={18} /> Shared bills from your bank
          </h2>
        </div>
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
      </section>
    );
  }

  // No budget yet: offer to start from what was spent. Regular payments get
  // their own lines and are left out of their category's average, so ticking
  // or unticking one moves its cost between the two.
  if (!current.categories.length) {
    const sharedNames = shared.map((c) => c.name);
    // Same rule as the later suggestions: only a shared line with this name
    // hides it. A shared line for its category, like Entertainment, might
    // already cover it, so it starts unticked with a note.
    const byName = (r: { name: string }) =>
      coveredBy({ name: r.name, category: r.name }, sharedNames);
    const regular = recurring
      .filter((r) => !hidden.has('cost:' + r.key) && !byName(r))
      .slice(0, 20);
    const sharedAs = new Map(
      regular.map((r) => [
        r.key,
        coveredBy({ name: r.category, category: r.category }, sharedNames),
      ]),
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
    return (
      <section className="panel bank-suggest">
        <div className="panel-head">
          <h2>
            <Icon name="bank" size={18} /> Start from your bank
          </h2>
        </div>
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
              {rows.map((c) => (
                <label key={c.name} className="bank-pick">
                  <input
                    type="checkbox"
                    checked={isPicked('c:' + c.name)}
                    onChange={pick('c:' + c.name)}
                  />
                  <span className="grow">{c.name}</span>
                  <span className="num">{money(c.amount)}</span>
                </label>
              ))}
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
      </section>
    );
  }

  // Only a line with the same name hides a cost; a matching category gets a note instead.
  const fresh = recurring.filter(
    (r) => !hidden.has('cost:' + r.key) && !coveredBy({ name: r.name, category: r.name }, names),
  );
  if (!fresh.length) return null;
  const shown = showAll ? fresh : fresh.slice(0, 8);
  return (
    <section className="panel bank-suggest">
      <div className="panel-head">
        <h2>
          <Icon name="bank" size={18} /> Regular costs from your bank
        </h2>
        <span className="muted small">Not in your plan yet</span>
      </div>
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
                    ...(current.categories.some((c) => c.group?.trim() === r.category)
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
    </section>
  );
}

const monthEnd = (month: string) =>
  `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, '0')}`;

/** Bank transactions in a month that aren't in the spending log yet. */
export function BankSpending({
  scope,
  month,
  categories,
  logged,
}: {
  scope: BudgetScope;
  month: string;
  categories: Category[];
  logged: Set<string>;
}) {
  const overview = useBankOverview();
  const on = !!overview?.settings.transactions;
  const txns = useQuery(
    api.bank.transactions,
    on ? { from: month + '-01', to: monthEnd(month) } : 'skip',
  );
  const accounts = useQuery(api.bank.accounts, on ? {} : 'skip');
  const add = useMutation(api.budgets.addExpense);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!on || !txns || !accounts || !categories.length) return null;
  const keep = new Set(accounts.filter((a) => spendingAccount(a.type)).map((a) => a.id as string));
  const list = txns.filter(
    (t) =>
      keep.has(t.accountId) &&
      !t.pending &&
      t.amount > 0 &&
      budgetCategoryFor(t) &&
      !logged.has(t.id),
  );
  if (!list.length) return null;
  const guess = (t: BankTxn) => {
    const match = coveredBy(
      { name: sourceName(t), category: budgetCategoryFor(t)! },
      categories.map((c) => c.name),
    );
    return categories.find((c) => c.name === match)?.id ?? '';
  };
  const categoryFor = (t: BankTxn) => chosen[t.id] ?? guess(t);
  const ready = list.filter((t) => categoryFor(t));

  async function record(items: BankTxn[]) {
    setBusy(true);
    setError('');
    try {
      for (const t of items)
        await add({
          scope,
          day: t.day,
          categoryId: categoryFor(t),
          amount: Math.round(t.amount * 100) / 100,
          note: sourceName(t).slice(0, 80),
          bankKey: t.id,
        });
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bank-log">
      <button className="button quiet small" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bank" size={15} /> {list.length} bank transaction
        {list.length === 1 ? '' : 's'} not in this log
      </button>
      {open && (
        <>
          <div className="list">
            {list.slice(0, 60).map((t) => (
              <div key={t.id}>
                <span className="muted small num bank-day">{dayLabel(t.day)}</span>
                <span className="grow">
                  <b>{sourceName(t)}</b>
                  <span className="muted small block">{budgetCategoryFor(t)}</span>
                </span>
                <span className="num">{moneyExact(t.amount)}</span>
                <select
                  aria-label={`Category for ${sourceName(t)}`}
                  value={categoryFor(t)}
                  onChange={(e) => setChosen({ ...chosen, [t.id]: e.target.value })}
                >
                  <option value="">Choose…</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  className="button small"
                  disabled={busy || !categoryFor(t)}
                  onClick={() => void record([t])}
                >
                  Add
                </button>
              </div>
            ))}
          </div>
          {error && <p className="error small">{error}</p>}
          {ready.length > 1 && (
            <button
              className="button secondary small"
              disabled={busy}
              onClick={() => void record(ready)}
            >
              Add all {ready.length} with a category
            </button>
          )}
        </>
      )}
    </div>
  );
}

/** Transfers between household members in a month, for settling up. */
export function useMonthTransfers(month: string, on: boolean) {
  const result = useQuery(
    api.bank.householdTransfers,
    on ? { from: month + '-01', to: monthEnd(month) } : 'skip',
  );
  const payments: (MemberPayment & { day: string })[] =
    result?.transfers.map((t) => ({
      from: t.from,
      to: t.to,
      amount: t.amount,
      day: t.day,
    })) ?? [];
  return { sharing: result?.sharing ?? false, payments };
}

const FOLD_KEY = 'timework.monthSoFar';
const VIEW_KEY = 'timework.monthSoFarView';
const daysIn = (month: string) =>
  new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();

type Row = {
  key: string;
  name: string;
  planned: number;
  txns: BankTxn[];
  children?: Row[];
  note?: string;
};
const spentOf = (txns: BankTxn[]) => Math.round(txns.reduce((a, t) => a + t.amount, 0) * 100) / 100;

export type MonthRow = Row;
export const rowSpent = spentOf;

/** Transfers the bank marks as coming from the person's own other accounts. */
const OWN_TRANSFER = new Set(['TRANSFER_IN_ACCOUNT_TRANSFER', 'TRANSFER_IN_SAVINGS']);

/** Saving lines that go into one account, against what moved into it. */
export type SavedRow = {
  key: string;
  name: string;
  account: string;
  planned: number;
  /** Transfers in this month, and moves back out to the person's own accounts. */
  txns: BankTxn[];
  /** Net money moved in. */
  saved: number;
};

function savedRows(
  categories: Category[],
  txns: BankTxn[],
  accounts: { id: string; name: string; mask: string | null; type: string; subtype: string | null }[],
  /** Moves between the person's own accounts. */
  moved: Set<string>,
): SavedRow[] {
  const byAccount = new Map<string, Category[]>();
  for (const c of categories)
    if (c.kind === 'saving' && c.account && accounts.some((a) => a.id === c.account))
      byAccount.set(c.account, [...(byAccount.get(c.account) ?? []), c]);
  return [...byAccount].map(([id, lines]) => {
    const account = accounts.find((a) => a.id === id)!;
    // Everything in and out of a savings account counts, but interest. Pay
    // and refunds landing in chequing aren't savings: there only moves from
    // the person's own accounts count, less what moved back out to them.
    const saving = isSavings(account);
    const moves = txns.filter(
      (t) =>
        t.accountId === id &&
        !isInterest(t) &&
        (saving || moved.has(t.id) || OWN_TRANSFER.has(t.detailed ?? '')),
    );
    return {
      key: 'saved:' + id,
      name: lines.map((l) => l.name).join(', '),
      account: account.mask ? `${account.name} ••${account.mask}` : account.name,
      planned: lines.reduce((a, l) => a + l.amount, 0),
      txns: moves,
      saved: -spentOf(moves),
    };
  });
}

/**
 * This month so far from the bank, sorted into the budget: each line's
 * spending against its plan, the household share, and what no line covers.
 * Null while loading or when transactions are off.
 */
export function useMonthVsBudget(
  categories: Category[],
  shared: { id: string; name: string; mine: number }[],
  myShare: number,
) {
  const overview = useBankOverview();
  const { household, me } = useViewer();
  const on = !!overview?.settings.transactions;
  const today = useToday();
  const month = today.slice(0, 7);
  const txns = useQuery(api.bank.transactions, on ? { from: month + '-01', to: today } : 'skip');
  const accounts = useQuery(api.bank.accounts, on ? {} : 'skip');
  const mineLogged = useQuery(api.budgets.expenses, on ? { scope: 'me', month } : 'skip');
  const ourLogged = useQuery(
    api.budgets.expenses,
    on && household ? { scope: 'household', month } : 'skip',
  );
  const { payments } = useMonthTransfers(month, on && !!household);
  return useMemo(() => {
    if (!on || !txns || !accounts) return null;
    const keep = new Set(
      accounts.filter((a) => spendingAccount(a.type)).map((a) => a.id as string),
    );
    const flow = monthFlow(txns.filter((t) => keep.has(t.accountId)));
    const spending = categories.filter((c) => c.kind === 'spending');
    const logged = new Map<string, string>();
    for (const e of [...(mineLogged ?? []), ...(ourLogged ?? [])])
      if (e.bankKey) logged.set(e.bankKey, e.categoryId);
    const sent = payments.filter((p) => p.from === me.id);
    const match = matchSpending(flow, spending, logged, shared, sent);

    // How far through the month today is, for the pace marker.
    const pace = Math.min(1, Number(today.slice(8, 10)) / daysIn(month));
    const rows: Row[] = bundle(spending).map((b) => {
      if ('row' in b)
        return {
          key: b.row.id,
          name: b.row.name,
          planned: b.row.amount,
          txns: match.byLine.get(b.row.id) ?? [],
        };
      const children: Row[] = b.rows.map((c) => ({
        key: c.id,
        name: c.name,
        planned: c.amount,
        txns: match.byLine.get(c.id) ?? [],
      }));
      const loose = match.byGroup.get(b.name) ?? [];
      if (loose.length)
        children.push({ key: 'loose:' + b.name, name: 'Not on a line', planned: 0, txns: loose });
      return {
        key: 'group:' + b.name,
        name: b.name,
        planned: children.reduce((a, c) => a + c.planned, 0),
        txns: children.flatMap((c) => c.txns),
        children,
      };
    });
    if (household && (myShare > 0 || match.household.size)) {
      // Your part of each shared line, against what you paid toward it.
      const children: Row[] = shared
        .map((l) => ({
          key: 'shared:' + l.id,
          name: l.name,
          planned: l.mine,
          txns: match.household.get(l.id) ?? [],
        }))
        .filter((c) => c.planned > 0 || c.txns.length);
      const sentTxns = match.household.get('sent') ?? [];
      if (sentTxns.length)
        children.push({
          key: 'shared:sent',
          name: 'Sent to members',
          planned: 0,
          txns: sentTxns,
          note: 'Transfers to members, like rent or settling up',
        });
      rows.push({
        key: 'household',
        name: `Your share of ${household.name}`,
        planned: myShare,
        txns: children.flatMap((c) => c.txns),
        children,
        note: 'What you paid toward shared costs, against your part of them',
      });
    }
    const planned = rows.reduce((a, r) => a + r.planned, 0);
    const spent = rows.reduce((a, r) => a + spentOf(r.txns), 0);
    const extra = match.unplanned.reduce((a, l) => a + l.amount, 0);
    const saved = savedRows(categories, txns, accounts, new Set(flow.moved.map((t) => t.id)));
    return { month, today, pace, flow, match, rows, saved, planned, spent, extra, left: planned - spent };
  }, [on, txns, accounts, mineLogged, ourLogged, payments, categories, shared, myShare, household, me.id, month, today]);
}

/**
 * This month so far, from the bank: what was spent on each budget line
 * against its plan, and everything that came in and went out. Moves between
 * the person's own accounts, like paying the credit card, cancel out.
 */
export function MonthSoFar({
  categories,
  shared,
  myShare,
}: {
  categories: Category[];
  shared: { id: string; name: string; mine: number }[];
  myShare: number;
}) {
  const data = useMonthVsBudget(categories, shared, myShare);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  // Folded or not, and which view, remembered on this device.
  const [shown, setShown] = useState(() => localStorage.getItem(FOLD_KEY) !== 'closed');
  const [view, setView] = useState<'budget' | 'flow'>(() =>
    localStorage.getItem(VIEW_KEY) === 'flow' ? 'flow' : 'budget',
  );
  const fold = (next: boolean) => {
    setShown(next);
    localStorage.setItem(FOLD_KEY, next ? 'open' : 'closed');
  };
  const choose = (next: 'budget' | 'flow') => {
    setView(next);
    localStorage.setItem(VIEW_KEY, next);
  };
  if (!data) return null;
  const { flow, match, rows, saved, planned, spent, extra, left, pace, month, today } = data;
  if (!flow.in.length && !flow.out.length)
    return (
      <p className="muted small bank-plan-hint">
        <Icon name="bank" size={15} /> No bank transactions yet in {monthLong(month)}.
      </p>
    );

  // Every line shares one scale, so overruns can be compared down the table.
  const scale = paceScale(
    rows.flatMap((r) => [r, ...(r.children ?? [])]).map((r) => ({ used: spentOf(r.txns), planned: r.planned })),
  );
  const times = (ratio: number) => (ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)) + '×';

  const txnList = (list: BankTxn[]) => (
    <div className="flow-txns">
      {[...list]
        .sort((a, b) => b.day.localeCompare(a.day))
        .map((t) => (
          <div key={t.id}>
            <span className="muted small num bank-day">{dayLabel(t.day)}</span>
            <span className="grow">
              {sourceName(t)}
              {t.pending && <span className="muted small"> · pending</span>}
            </span>
            <span className={'num' + (t.amount < 0 ? ' good' : '')}>
              {t.amount < 0 ? '+' + moneyExact(-t.amount) : moneyExact(t.amount)}
            </span>
          </div>
        ))}
    </div>
  );

  const budgetRow = (r: Row, child = false): ReactNode => {
    const used = spentOf(r.txns);
    const rest = r.planned - used;
    const over = rest < -0.005;
    const ahead = !over && r.planned > 0 && used > r.planned * pace + 0.5;
    const ratio = r.planned > 0 ? used / r.planned : used > 0 ? 1 : 0;
    const expanded = open.has(r.key);
    const status = over
      ? { text: `${money(-rest)} over`, css: 'over' }
      : r.planned === 0
        ? { text: 'Not planned', css: 'over' }
        : ahead
          ? { text: 'Ahead of pace', css: 'ahead' }
          : used === 0
            ? { text: 'Nothing yet', css: 'idle' }
            : { text: 'On track', css: 'ok' };
    return (
      <div key={r.key} className={'vs-row' + (child ? ' child' : '') + (r.children ? ' group' : '')}>
        <button
          type="button"
          className="vs-line"
          aria-expanded={expanded}
          disabled={!r.txns.length && !r.children}
          onClick={() => toggle(r.key)}
        >
          <span className="vs-name">
            <Icon name={expanded ? 'down' : 'right'} size={14} />
            <span>
              {r.name}
              <span className="muted small block">
                {r.note ??
                  (r.children
                    ? `${r.children.length} line${r.children.length === 1 ? '' : 's'}`
                    : `${r.txns.length} transaction${r.txns.length === 1 ? '' : 's'}`)}
              </span>
            </span>
          </span>
          <PaceBar
            used={used}
            planned={r.planned}
            pace={pace}
            scale={scale}
            tone={status.css as 'ok' | 'ahead' | 'over' | 'idle'}
          />
          <span className="num vs-spent">
            {moneyExact(used)}
            <span className="muted small block">of {money(r.planned)}</span>
          </span>
          <span className={'vs-status small ' + status.css}>
            {over || r.planned === 0 ? status.text : `${money(rest)} left`}
            {!over && r.planned > 0 && (
              <span className="block">{status.text}</span>
            )}
            {over && r.planned > 0 && (
              <span className="block">{times(ratio)} the plan</span>
            )}
          </span>
        </button>
        {expanded &&
          (r.children ? (
            <div className="vs-children">{r.children.map((c) => budgetRow(c, true))}</div>
          ) : (
            txnList(r.txns)
          ))}
      </div>
    );
  };

  const flowList = (side: 'in' | 'out', lines: FlowLine[]) => (
    <div className="flow-side">
      <h3 className="bank-group-title">{side === 'in' ? 'Money in' : 'Money out'}</h3>
      {!lines.length && <p className="muted small">Nothing yet.</p>}
      <div className="list compact">
        {lines.map((l) => {
          const key = side + ':' + l.label;
          const expanded = open.has(key);
          return (
            <div key={key} className="flow-line">
              <button
                type="button"
                className="flow-toggle"
                aria-expanded={expanded}
                onClick={() => toggle(key)}
              >
                <Icon name={expanded ? 'down' : 'right'} size={14} />
                <span className="grow">
                  {l.label}{' '}
                  <span className="muted small">
                    {l.txns.length} transaction{l.txns.length === 1 ? '' : 's'}
                  </span>
                </span>
                <span className={'num' + (side === 'in' ? ' good' : '')}>
                  {side === 'in' ? '+' : '−'}
                  {moneyExact(Math.abs(l.amount))}
                </span>
              </button>
              {expanded && txnList(l.txns)}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <section className={'panel month-flow' + (shown ? '' : ' folded')}>
      <button
        type="button"
        className="month-flow-head"
        aria-expanded={shown}
        onClick={() => fold(!shown)}
      >
        <Icon name={shown ? 'down' : 'right'} size={16} />
        <h2>
          <Icon name="bank" size={18} /> {monthLong(month)} so far
        </h2>
        {shown ? (
          <span className="muted small">From your bank, through {dayLabel(today)}</span>
        ) : (
          <span className="month-flow-sum num">
            <span>
              {money(spent)} of {money(planned)} spent
            </span>
            <b className={left < 0 ? 'bad' : ''}>
              {money(Math.abs(left))} {left >= 0 ? 'left' : 'over'}
            </b>
          </span>
        )}
      </button>
      {shown && (
        <>
          <div className="stats">
            <Stat
              label="Spent on your budget"
              value={money(spent)}
              note={`of ${money(planned)} planned · ${Math.round(pace * 100)}% of the month gone`}
            />
            <Stat
              label={left >= 0 ? 'Left in your budget' : 'Over your budget'}
              value={money(Math.abs(left))}
            />
            <Stat
              label="Not in your budget"
              value={money(extra)}
              note={extra > 0 ? 'Spending no line covers' : undefined}
            />
            <Stat
              label="Money in"
              value={'+' + money(flow.moneyIn)}
              note={`${flow.net >= 0 ? '+' : '−'}${money(Math.abs(flow.net))} after everything out`}
            />
          </div>
          <div className="row">
            <Tabs
              label="Month so far view"
              value={view}
              onChange={choose}
              options={[
                { value: 'budget', label: 'Against your budget' },
                { value: 'flow', label: 'All money in and out' },
              ]}
            />
          </div>
          {view === 'budget' ? (
            <>
              {rows.length > 0 && (
                <p className="vs-key small muted">
                  Each bar fills up as you spend that line’s plan for {monthLong(month)}.{' '}
                  <i className="vs-pace-key" aria-hidden="true" /> The mark is day{' '}
                  {Number(today.slice(8, 10))} of {daysIn(month)}: spending past it means
                  you’re going faster than an even pace through the month.{' '}
                  <i className="vs-over-key" aria-hidden="true" /> Stripes past the plan show how
                  far over a line went, faded past {times(scale)}.
                </p>
              )}
              {!rows.length ? (
                <p className="muted small">Save a budget to compare this month’s spending with it.</p>
              ) : (
                <div className="vs-table">
                  <div className="vs-head small muted" aria-hidden="true">
                    <span>Budget line</span>
                    <span>How much of the month’s plan is used</span>
                    <span className="r">Spent this month</span>
                    <span className="r">Left</span>
                  </div>
                  {rows.map((r) => budgetRow(r))}
                </div>
              )}
              {saved.length > 0 && (
                <div className="vs-table vs-extra">
                  <h3 className="bank-group-title">Saved this month</h3>
                  {saved.map((r) => {
                    const done = r.saved >= r.planned - 0.005;
                    const expanded = open.has(r.key);
                    const css = done ? 'ok' : r.saved <= 0 ? 'idle' : 'ok';
                    return (
                      <div key={r.key} className="vs-row">
                        <button
                          type="button"
                          className="vs-line"
                          aria-expanded={expanded}
                          disabled={!r.txns.length}
                          onClick={() => toggle(r.key)}
                        >
                          <span className="vs-name">
                            <Icon name={expanded ? 'down' : 'right'} size={14} />
                            <span>
                              {r.name}
                              <span className="muted small block">Into {r.account}</span>
                            </span>
                          </span>
                          <PaceBar
                            used={Math.max(0, r.saved)}
                            planned={r.planned}
                            tone={css as 'ok' | 'idle'}
                          />
                          <span className="num vs-spent">
                            {r.saved < 0 ? '−' : ''}
                            {moneyExact(Math.abs(r.saved))}
                            <span className="muted small block">of {money(r.planned)}</span>
                          </span>
                          <span className={'vs-status small ' + css}>
                            {done
                              ? 'Done'
                              : `${money(r.planned - Math.max(0, r.saved))} to go`}
                            <span className="block">
                              {r.saved < 0 ? 'More taken out than put in' : done ? 'Saved for the month' : r.saved > 0 ? 'On its way' : 'Nothing in yet'}
                            </span>
                          </span>
                        </button>
                        {expanded && txnList(r.txns)}
                      </div>
                    );
                  })}
                </div>
              )}
              {match.unplanned.length > 0 && (
                <div className="vs-table vs-extra">
                  <h3 className="bank-group-title">Not in your budget</h3>
                  {match.unplanned.map((l) =>
                    budgetRow({ key: 'extra:' + l.label, name: l.label, planned: 0, txns: l.txns }),
                  )}
                </div>
              )}
              <p className="muted small">
                Spending is matched to a line by what you logged from the bank, then by payee
                (a line named “Netflix”), then by kind of spending (“Groceries” or a similar name like
                “Food”), then by group. Refunds count against their line.
              </p>
            </>
          ) : (
            <>
              <div className="flow-columns">
                {flowList('in', flow.in)}
                {flowList('out', flow.out)}
              </div>
              <p className="muted small">
                Chequing, savings and credit cards.
                {flow.moved.length > 0 &&
                  ` ${flow.moved.length / 2} move${flow.moved.length === 2 ? '' : 's'} between your own accounts, like paying a card or saving, ${flow.moved.length === 2 ? 'isn’t' : 'aren’t'} counted.`}
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}
