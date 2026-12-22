import { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import {
  budgetCategoryFor,
  coveredBy,
  matchSpending,
  monthFlow,
  sourceName,
  spendingAccount,
  type BankTxn,
  type FlowLine,
} from '@timework/core/bank';
import { type MemberPayment } from '@timework/core/budget';
import { isInterest } from '@timework/core/projection';
import { isSavings } from '../plans-data';
import { useBankOverview, useToday } from '../bank-data';
import { type BudgetScope, type Category } from '../budget-data';
import { dayLabel, money, moneyExact, monthLong } from '../format';
import { useSubmit } from '../submit';
import { PaceBar, paceScale } from '../charts';
import { ErrorText, Icon, Stat, Tabs } from '../ui';
import { useViewer } from '../viewer';
import { bundle } from './plan';
import { countsSummary } from './plan/counts';
import { CategoryChip, CategoryRules, useOwnCategories } from '../category-pick';

// Where the bank meets the budget: starting a budget from past spending,
// regular costs that aren't in the plan yet, shared bills found from
// transfers between household members, and logging bank transactions as
// spending. Nothing is saved until the person adds it and saves the plan.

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
  const { busy, error, run } = useSubmit();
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
    await run(async () => {
      for (const t of items)
        await add({
          scope,
          day: t.day,
          categoryId: categoryFor(t),
          amount: Math.round(t.amount * 100) / 100,
          note: sourceName(t).slice(0, 80),
          bankKey: t.id,
        });
    });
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
                  <span className="small block">
                    <CategoryChip txn={t} />
                  </span>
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
          <ErrorText text={error} />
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
  /** The budget line it shows, to change what counts toward it. */
  line?: { id: string; name: string; matches?: string[]; shared: boolean };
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
  accounts: {
    id: string;
    name: string;
    mask: string | null;
    type: string;
    subtype: string | null;
  }[],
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
  shared: SharedLine[],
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
      const own = (c: Category) => ({
        id: c.id,
        name: c.name,
        matches: c.matches,
        shared: false,
      });
      if ('row' in b)
        return {
          key: b.row.id,
          name: b.row.name,
          planned: b.row.amount,
          txns: match.byLine.get(b.row.id) ?? [],
          line: own(b.row),
        };
      const children: Row[] = b.rows.map((c) => ({
        key: c.id,
        name: c.name,
        planned: c.amount,
        txns: match.byLine.get(c.id) ?? [],
        line: own(c),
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
          line: { id: l.id, name: l.name, matches: l.matches, shared: true },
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
    return {
      month,
      today,
      pace,
      flow,
      match,
      rows,
      saved,
      planned,
      spent,
      extra,
      left: planned - spent,
    };
  }, [
    on,
    txns,
    accounts,
    mineLogged,
    ourLogged,
    payments,
    categories,
    shared,
    myShare,
    household,
    me.id,
    month,
    today,
  ]);
}

/**
 * This month so far, from the bank: what was spent on each budget line
 * against its plan, and everything that came in and went out. Moves between
 * the person's own accounts, like paying the credit card, cancel out.
 */
const times = (ratio: number) => (ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)) + '×';

/** A line's bank transactions, newest first, with each one's category to change. */
function TxnList({ txns: list, editable = false }: { txns: BankTxn[]; editable?: boolean }) {
  return (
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
            {editable && <CategoryChip txn={t} />}
            <span className={'num' + (t.amount < 0 ? ' good' : '')}>
              {t.amount < 0 ? '+' + moneyExact(-t.amount) : moneyExact(t.amount)}
            </span>
          </div>
        ))}
    </div>
  );
}

/** A budget line against this month's spending, opening to its transactions or lines. */
function BudgetLine({
  row: r,
  child = false,
  pace,
  scale,
  open,
  toggle,
  onCounts,
}: {
  row: Row;
  child?: boolean;
  pace: number;
  scale: number;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
  onCounts?: (id: string, shared: boolean) => void;
}) {
  const own = useOwnCategories();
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
    <div className={'vs-row' + (child ? ' child' : '') + (r.children ? ' group' : '')}>
      <button
        type="button"
        className="vs-line"
        aria-expanded={expanded}
        disabled={!r.txns.length && !r.children && !r.line}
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
          {!over && r.planned > 0 && <span className="block">{status.text}</span>}
          {over && r.planned > 0 && <span className="block">{times(ratio)} the plan</span>}
        </span>
      </button>
      {expanded &&
        (r.children ? (
          <div className="vs-children">
            {r.children.map((c) => (
              <BudgetLine
                key={c.key}
                row={c}
                child
                pace={pace}
                scale={scale}
                open={open}
                toggle={toggle}
                onCounts={onCounts}
              />
            ))}
          </div>
        ) : (
          <>
            {r.line && onCounts && (
              <p className="vs-counts small">
                <span className="muted">
                  Counts {countsSummary(r.line, own)} from the bank
                  {r.line.shared ? ', for everyone in the household' : ''}.
                </span>{' '}
                <button
                  type="button"
                  className="link-button"
                  onClick={() => onCounts(r.line!.id, r.line!.shared)}
                >
                  Change what counts
                </button>
              </p>
            )}
            <TxnList txns={r.txns} editable />
          </>
        ))}
    </div>
  );
}

/** A saving line and how much went into its account this month. */
function SavedLine({
  row: r,
  open,
  toggle,
}: {
  row: SavedRow;
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
}) {
  const done = r.saved >= r.planned - 0.005;
  const expanded = open.has(r.key);
  const css = done ? 'ok' : r.saved <= 0 ? 'idle' : 'ok';
  return (
    <div className="vs-row">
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
        <PaceBar used={Math.max(0, r.saved)} planned={r.planned} tone={css as 'ok' | 'idle'} />
        <span className="num vs-spent">
          {r.saved < 0 ? '−' : ''}
          {moneyExact(Math.abs(r.saved))}
          <span className="muted small block">of {money(r.planned)}</span>
        </span>
        <span className={'vs-status small ' + css}>
          {done ? 'Done' : `${money(r.planned - Math.max(0, r.saved))} to go`}
          <span className="block">
            {r.saved < 0
              ? 'More taken out than put in'
              : done
                ? 'Saved for the month'
                : r.saved > 0
                  ? 'On its way'
                  : 'Nothing in yet'}
          </span>
        </span>
      </button>
      {expanded && <TxnList txns={r.txns} />}
    </div>
  );
}

/** One side of the month's money, in or out, by kind. */
function FlowList({
  side,
  lines,
  open,
  toggle,
}: {
  side: 'in' | 'out';
  lines: FlowLine[];
  open: ReadonlySet<string>;
  toggle: (key: string) => void;
}) {
  return (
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
              {expanded && <TxnList txns={l.txns} editable={side === 'out'} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A household line, with the person's part of it. */
type SharedLine = { id: string; name: string; matches?: string[]; mine: number };

export function MonthSoFar({
  categories,
  shared,
  myShare,
  onCounts,
}: {
  categories: Category[];
  shared: SharedLine[];
  myShare: number;
  /** Opens the plan to choose what counts toward a line. */
  onCounts: (id: string, shared: boolean) => void;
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
    rows
      .flatMap((r) => [r, ...(r.children ?? [])])
      .map((r) => ({ used: spentOf(r.txns), planned: r.planned })),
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
                  {Number(today.slice(8, 10))} of {daysIn(month)}: spending past it means you’re
                  going faster than an even pace through the month.{' '}
                  <i className="vs-over-key" aria-hidden="true" /> Stripes past the plan show how
                  far over a line went, faded past {times(scale)}.
                </p>
              )}
              {!rows.length ? (
                <p className="muted small">
                  Save a budget to compare this month’s spending with it.
                </p>
              ) : (
                <div className="vs-table">
                  <div className="vs-head small muted" aria-hidden="true">
                    <span>Budget line</span>
                    <span>How much of the month’s plan is used</span>
                    <span className="r">Spent this month</span>
                    <span className="r">Left</span>
                  </div>
                  {rows.map((r) => (
                    <BudgetLine
                      key={r.key}
                      row={r}
                      pace={pace}
                      scale={scale}
                      open={open}
                      toggle={toggle}
                      onCounts={onCounts}
                    />
                  ))}
                </div>
              )}
              {saved.length > 0 && (
                <div className="vs-table vs-extra">
                  <h3 className="bank-group-title">Saved this month</h3>
                  {saved.map((r) => (
                    <SavedLine key={r.key} row={r} open={open} toggle={toggle} />
                  ))}
                </div>
              )}
              {match.unplanned.length > 0 && (
                <div className="vs-table vs-extra">
                  <h3 className="bank-group-title">Not in your budget</h3>
                  {match.unplanned.map((l) => (
                    <BudgetLine
                      key={'extra:' + l.label}
                      row={{ key: 'extra:' + l.label, name: l.label, planned: 0, txns: l.txns }}
                      pace={pace}
                      scale={scale}
                      open={open}
                      toggle={toggle}
                    />
                  ))}
                </div>
              )}
              <p className="muted small">
                Spending is matched to a line by what you logged from the bank, then by payee (a
                line named “Netflix”), then by category (“Groceries” or a similar name like
                “Food”), then by group. Refunds count against their line. Open a line and choose a
                transaction’s category to move it, like Costco to Groceries, or change what a line
                counts.
              </p>
              <CategoryRules />
            </>
          ) : (
            <>
              <div className="flow-columns">
                <FlowList side="in" lines={flow.in} open={open} toggle={toggle} />
                <FlowList side="out" lines={flow.out} open={open} toggle={toggle} />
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
