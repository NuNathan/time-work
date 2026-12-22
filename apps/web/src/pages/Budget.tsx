import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery } from 'convex/react';
import type { Id } from '@backend/_generated/dataModel';
import { balances, settleUp, type Split } from '@timework/core/budget';
import { useSubmit } from '../submit';
import { Plan, bundle, type Draft } from './plan';
import { api } from '@backend/_generated/api';
import { useBudget, type BudgetScope, type BudgetState, type Category } from '../budget-data';
import { dayLabel, dayOf, money, monthLong, monthOf, parseMoney, shiftMonth } from '../format';
import { Empty, ErrorText, Field, Icon, PageHead, Panel, Tabs } from '../ui';
import { BankSpending, MonthSoFar, useMonthTransfers } from './BankBudget';
import { PlanFromBank } from './BankPlan';
import { useViewer } from '../viewer';
import { firstName } from '@timework/core/profile';

export function BudgetScopeTabs({
  scope,
  onChange,
}: {
  scope: BudgetScope;
  onChange: (s: BudgetScope) => void;
}) {
  const { household } = useViewer();
  if (!household) return null;
  return (
    <Tabs
      label="Whose budget"
      value={scope}
      onChange={onChange}
      options={[
        { value: 'me', label: 'My budget' },
        { value: 'household', label: `${household.name} shared costs` },
      ]}
    />
  );
}

// The lock on a household's shared costs is renewed this often while an edit
// is open. It lasts LOCK_MS (two minutes) in convex/budgets.ts, so a tab the
// browser slows down in the background still keeps it.
const RENEW_MS = 30_000;

/** The current time, every few seconds, to notice a lock that ran out. */
function useTick(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * One person at a time edits a household's shared costs. While this person
 * has edits open, the lock is kept; `other` names whoever else holds it.
 */
function useSharedLock(inHousehold: boolean, editing: boolean) {
  const editor = useQuery(api.budgets.editor, inHousehold ? {} : 'skip');
  const start = useMutation(api.budgets.startEditing);
  const stop = useMutation(api.budgets.stopEditing);
  const now = useTick(5000);
  useEffect(() => {
    if (!inHousehold || !editing) return;
    const id = setInterval(() => void start({}).catch(() => {}), RENEW_MS);
    return () => {
      clearInterval(id);
      void stop({}).catch(() => {});
    };
  }, [inHousehold, editing, start, stop]);
  const other = editor && !editor.mine && editor.until > now ? editor.name : null;
  /** Takes the lock. False when someone else holds it. */
  async function claim() {
    try {
      return (await start({})).ok;
    } catch {
      return true; // Offline for now. Saving checks the lock again.
    }
  }
  return { other, claim };
}

export function Budget() {
  const { household, me } = useViewer();
  const [chosen, setScope] = useState<BudgetScope>('me');
  const [log, setLog] = useState(false);
  // A line whose counted categories are being chosen, and whose budget it's in.
  const [counting, setCounting] = useState<{ scope: BudgetScope; id: string } | null>(null);
  const scope = household ? chosen : 'me';
  const state = useBudget(scope);
  // Keep each owner's unfinished edits while looking at the spending log or another plan.
  const owner = scope === 'household' && household ? household.id : me.id;
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const draft = drafts[owner];
  const lock = useSharedLock(!!household, !!(household && drafts[household.id]));
  const locked = scope === 'household' ? lock.other : null;
  function setDraft(value?: Draft) {
    const existing = drafts[owner];
    const next = value && {
      ...value,
      version: existing?.version ?? state.budget?.version ?? 0,
    };
    // Starting an edit of the shared costs takes the lock. If someone else
    // got there first, the edit is dropped and their name shows instead.
    if (scope === 'household' && next && !existing)
      void lock.claim().then((ok) => {
        if (!ok) setDrafts((current) => ({ ...current, [owner]: undefined }));
      });
    setDrafts((current) => ({ ...current, [owner]: next }));
  }
  const categories = state.budget?.categories ?? [];
  const sharedItems = scope === 'me' ? (state.household?.items ?? []) : [];

  return (
    <div className="page budget-page">
      <div className="budget-head">
        <PageHead title="Budget">
          Plan where your take-home pay goes each month, then log what you spend.
        </PageHead>
        <BudgetScopeTabs scope={scope} onChange={setScope} />
      </div>
      <div className="budget-views" role="group" aria-label="Budget view">
        <button aria-pressed={!log} onClick={() => setLog(false)}>
          Monthly plan
        </button>
        <button aria-pressed={log} onClick={() => setLog(true)}>
          Spending log
        </button>
        {scope === 'household' && (
          <span className="muted small">
            Everyone in this household can edit shared costs, one person at a time.
          </span>
        )}
      </div>
      {state.loading ? (
        <p className="muted">Loading budget…</p>
      ) : (
        <>
          {scope === 'me' && (
            <MonthSoFar
              categories={categories}
              shared={sharedItems.map((i) => ({
                id: i.id,
                name: i.name,
                matches: i.matches,
                mine: i.parts.get(me.id) ?? 0,
              }))}
              myShare={state.household?.myShare ?? 0}
              onCounts={(id, shared) => {
                const where = shared ? 'household' : 'me';
                setScope(where);
                setLog(false);
                setCounting({ scope: where, id });
              }}
            />
          )}
          <div hidden={log}>
            {locked && (
              <div className="note-box" role="status">
                <p>
                  {locked} is editing the shared costs. You can change them once they save or close
                  their edits.
                </p>
                {draft && (
                  <p>
                    Your unsaved edits can’t be saved now.{' '}
                    <button className="link-button" type="button" onClick={() => setDraft()}>
                      Discard my edits
                    </button>
                  </p>
                )}
              </div>
            )}
            <fieldset className="lock-fieldset" disabled={!!locked}>
              <PlanFromBank scope={scope} state={state} draft={draft} onChange={setDraft} />
              <Plan
                key={owner}
                scope={scope}
                state={state}
                draft={draft}
                onChange={setDraft}
                openHousehold={() => setScope('household')}
                counting={counting?.scope === scope ? counting.id : null}
                onCounting={(id) => setCounting(id ? { scope, id } : null)}
              />
            </fieldset>
          </div>
          {log &&
            (categories.length || sharedItems.length ? (
              <>
                {draft && (
                  <p className="note-box">
                    The log uses your saved plan. Your edits are still in Monthly plan.
                  </p>
                )}
                <Spending key={owner} scope={scope} categories={categories} state={state} />
              </>
            ) : (
              <Empty
                title={scope === 'household' ? 'Add a shared cost first' : 'Save a category first'}
              >
                <p className="muted">
                  {scope === 'household'
                    ? 'Add shared costs to the monthly plan to start recording what the household spends.'
                    : 'Add categories to your monthly plan to start recording spending.'}
                </p>
                <button className="button" onClick={() => setLog(false)}>
                  Go to monthly plan
                </button>
              </Empty>
            ))}
        </>
      )}
    </div>
  );
}

function Spending({
  scope,
  categories,
  state,
}: {
  scope: BudgetScope;
  categories: Category[];
  state: BudgetState;
}) {
  const { now, people, me } = useViewer();
  const [month, setMonth] = useState(() => monthOf(new Date(now)));
  const isHousehold = scope === 'household';
  const shared = state.household;
  const expenses = useQuery(api.budgets.expenses, { scope, month });
  // A personal log also shows this person's part of what the household spent.
  const sharedExpenses = useQuery(
    api.budgets.expenses,
    !isHousehold && shared ? { scope: 'household', month } : 'skip',
  );
  const remove = useMutation(api.budgets.removeExpense);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const names = new Map(categories.map((c) => [c.id, c.name]));
  // Lines moved to the household keep their id, so older personal spending is still named.
  if (!isHousehold)
    for (const item of shared?.items ?? [])
      if (!names.has(item.id)) names.set(item.id, `${item.name} (now shared)`);
  const who = new Map(people.map((p) => [p.userId as string, p.isMe ? 'you' : firstName(p.name)]));
  const spent = new Map<string, number>();
  for (const e of expenses ?? [])
    spent.set(e.categoryId, (spent.get(e.categoryId) ?? 0) + e.amount);
  const total = [...spent.values()].reduce((a, b) => a + b, 0);
  const plannedTotal = categories.reduce((a, c) => a + c.amount, 0);

  // Each member's part of shared spending, following each item's split.
  const members = shared?.members ?? [];
  const ids = members.map((m) => m.person.userId as string);
  const incomes = Object.fromEntries(members.map((m) => [m.person.userId, m.net]));
  const splits = new Map<string, Split | undefined>(
    (shared?.items ?? []).map((i) => [i.id, i.split]),
  );
  // Money members sent each other this month, matched from their banks.
  const transfers = useMonthTransfers(month, isHousehold && members.length > 1);
  const [countTransfers, setCountTransfers] = useState(true);
  const owedBalances = (list: typeof expenses, payments: typeof transfers.payments = []) =>
    balances(
      (list ?? []).map((e) => ({ categoryId: e.categoryId, amount: e.amount, paidBy: e.paidBy })),
      splits,
      ids,
      incomes,
      payments,
    );
  const householdBalances =
    isHousehold && shared ? owedBalances(expenses, countTransfers ? transfers.payments : []) : [];
  const logged = new Set(
    [...(expenses ?? []), ...(sharedExpenses ?? [])].flatMap((e) => (e.bankKey ? [e.bankKey] : [])),
  );
  const myHouseholdSpent =
    !isHousehold && shared
      ? (owedBalances(sharedExpenses).find((b) => b.userId === me.id)?.owed ?? 0)
      : 0;
  const showShare = !isHousehold && !!shared && shared.myShare + myHouseholdSpent > 0;
  const planned = plannedTotal + (showShare ? shared!.myShare : 0);
  const spentAll = total + (showShare ? myHouseholdSpent : 0);

  return (
    <>
      <Panel
        title={
          <>
            {isHousehold ? 'Shared spending' : 'Spending'} in {monthLong(month)}
          </>
        }
        action={
          <div className="row">
            <button
              className="icon-button"
              aria-label="Previous month"
              onClick={() => setMonth(shiftMonth(month, -1))}
            >
              <Icon name="left" />
            </button>
            <button
              className="icon-button"
              aria-label="Next month"
              disabled={month >= monthOf(new Date(now))}
              onClick={() => setMonth(shiftMonth(month, 1))}
            >
              <Icon name="right" />
            </button>
          </div>
        }
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th className="r">Planned</th>
                <th className="r">Spent</th>
                <th className="r">Left</th>
                <th className="bar-cell">
                  <span className="sr-only">Progress</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {showShare && (
                <SpendRow
                  name={
                    <>
                      Household share{' '}
                      <span className="muted small">(your part of shared spending)</span>
                    </>
                  }
                  planned={shared!.myShare}
                  spent={myHouseholdSpent}
                  className="household-row"
                />
              )}
              {bundle(categories).flatMap((entry) => {
                const line = (c: Category, child?: boolean) => (
                  <SpendRow
                    key={c.id}
                    className={child ? 'spend-child' : undefined}
                    name={
                      <>
                        {c.name}
                        {c.kind === 'saving' && <span className="muted small"> (saving)</span>}
                      </>
                    }
                    planned={c.amount}
                    spent={spent.get(c.id) ?? 0}
                  />
                );
                if ('row' in entry) return [line(entry.row)];
                // A group: its total, and its lines when opened.
                const open = openGroups.has(entry.name);
                return [
                  <SpendRow
                    key={'g:' + entry.name}
                    className="spend-group"
                    name={
                      <button
                        type="button"
                        className="spend-toggle"
                        aria-expanded={open}
                        onClick={() => {
                          const next = new Set(openGroups);
                          if (!next.delete(entry.name)) next.add(entry.name);
                          setOpenGroups(next);
                        }}
                      >
                        <Icon name={open ? 'down' : 'right'} size={14} />
                        {entry.name}{' '}
                        <span className="muted small">
                          {entry.rows.length} item{entry.rows.length === 1 ? '' : 's'}
                        </span>
                      </button>
                    }
                    planned={entry.rows.reduce((a, c) => a + c.amount, 0)}
                    spent={entry.rows.reduce((a, c) => a + (spent.get(c.id) ?? 0), 0)}
                  />,
                  ...(open ? entry.rows.map((c) => line(c, true)) : []),
                ];
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="r">{money(planned)}</td>
                <td className="r">{money(spentAll)}</td>
                <td className={'r' + (spentAll > planned ? ' error' : '')}>
                  {spentAll > planned ? '−' + money(spentAll - planned) : money(planned - spentAll)}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        {showShare && (
          <p className="muted small">
            Record shared spending in the household’s spending log. Your part follows each item’s
            split.
          </p>
        )}

        {categories.length > 0 ? (
          <AddSpending scope={scope} categories={categories} month={month} onMonth={setMonth} />
        ) : (
          <p className="muted small">
            Add your own categories to the monthly plan to record personal spending.
          </p>
        )}
        <BankSpending
          key={month}
          scope={scope}
          month={month}
          categories={categories}
          logged={logged}
        />

        {expenses && expenses.length > 0 && (
          <div className="list">
            {expenses.map((e) => (
              <div key={e.id}>
                <span className="muted small num" style={{ width: 56 }}>
                  {dayLabel(e.day)}
                </span>
                <span className="grow">
                  <b>{names.get(e.categoryId) ?? 'Removed category'}</b>
                  {e.note && <span className="muted"> {e.note}</span>}
                  {isHousehold && (
                    <span className="muted small">
                      {' '}
                      paid by {who.get(e.paidBy) ?? 'a former member'}
                      {e.addedBy !== e.paidBy &&
                        `, added by ${who.get(e.addedBy) ?? 'a former member'}`}
                    </span>
                  )}
                </span>
                <span className="num">{money(e.amount)}</span>
                <button
                  className="icon-button"
                  aria-label={`Delete ${money(e.amount)} ${names.get(e.categoryId) ?? ''} spending`}
                  onClick={() => void remove({ scope, id: e.id })}
                >
                  <Icon name="x" />
                </button>
              </div>
            ))}
          </div>
        )}
        {expenses && expenses.length === 0 && categories.length > 0 && (
          <p className="muted small">No spending recorded in {monthLong(month)}.</p>
        )}
      </Panel>
      {isHousehold && members.length > 1 && expenses && (
        <SettleUp
          month={month}
          list={householdBalances}
          who={who}
          transfers={transfers.payments}
          countTransfers={countTransfers}
          setCountTransfers={setCountTransfers}
        />
      )}
    </>
  );
}

/** Records one spending amount against a plan line. */
function AddSpending({
  scope,
  categories,
  month,
  onMonth,
}: {
  scope: BudgetScope;
  categories: Category[];
  month: string;
  /** Shows another month, when the amount is for a day outside this one. */
  onMonth: (month: string) => void;
}) {
  const { now, people, me } = useViewer();
  const add = useMutation(api.budgets.addExpense);
  const isHousehold = scope === 'household';
  const today = dayOf(new Date(now));
  const [day, setDay] = useState(today);
  const [selected, setCategoryId] = useState('');
  const categoryId = categories.find((c) => c.id === selected)?.id ?? categories[0]?.id;
  const [payer, setPayer] = useState<string>(me.id);
  const paidBy = people.find((p) => p.userId === payer)?.userId ?? me.id;
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const { busy, error, run } = useSubmit();
  const value = parseMoney(amount);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value || !categoryId) return;
    await run(async () => {
      await add({
        scope,
        day,
        categoryId,
        amount: value,
        note: note.trim() || undefined,
        ...(isHousehold ? { paidBy: paidBy as Id<'users'> } : {}),
      });
      setAmount('');
      setNote('');
      if (day.slice(0, 7) !== month) onMonth(day.slice(0, 7));
    });
  }
  return (
    <>
      <form onSubmit={submit} className="row" style={{ alignItems: 'end' }}>
        <Field label="Date">
          <input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Category">
          <select
            aria-label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            {bundle(categories).map((entry) =>
              'row' in entry ? (
                <option key={entry.row.id} value={entry.row.id}>
                  {entry.row.name}
                </option>
              ) : (
                <optgroup key={'g:' + entry.name} label={entry.name}>
                  {entry.rows.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </select>
        </Field>
        {isHousehold && people.length > 1 && (
          <Field label="Paid by">
            <select aria-label="Paid by" value={paidBy} onChange={(e) => setPayer(e.target.value)}>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.isMe ? 'Me' : p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Amount" style={{ width: 120 }}>
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="$0.00"
          />
        </Field>
        <Field label="Note (optional)" className="grow" style={{ minWidth: 160 }}>
          <input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <button className="button" disabled={busy || !value}>
          Add spending
        </button>
      </form>
      <ErrorText text={error} />
    </>
  );
}

function SpendRow({
  name,
  planned,
  spent,
  className,
}: {
  name: ReactNode;
  planned: number;
  spent: number;
  className?: string;
}) {
  const over = spent > planned;
  return (
    <tr className={className}>
      <td>{name}</td>
      <td className="r">{money(planned)}</td>
      <td className="r">{money(spent)}</td>
      <td className={'r' + (over ? ' error' : '')}>
        {over ? '−' + money(spent - planned) : money(planned - spent)}
      </td>
      <td className="bar-cell">
        <div className={'meter' + (over ? ' over' : '')} aria-hidden="true">
          <span
            style={{
              width: `${Math.min(100, planned ? (spent / planned) * 100 : spent ? 100 : 0)}%`,
            }}
          />
        </div>
      </td>
    </tr>
  );
}

/** Who paid for shared spending, each person's part of it, and who owes whom. */
function SettleUp({
  month,
  list,
  who,
  transfers,
  countTransfers,
  setCountTransfers,
}: {
  month: string;
  list: ReturnType<typeof balances>;
  who: Map<string, string>;
  transfers: { from: string; to: string; amount: number; day: string }[];
  countTransfers: boolean;
  setCountTransfers: (on: boolean) => void;
}) {
  const payments = settleUp(list);
  const name = (id: string) => who.get(id) ?? 'a former member';
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const showSent = countTransfers && transfers.length > 0;
  const paid = list.reduce((a, b) => a + b.paid, 0);
  return (
    <Panel title={<>Settle up for {monthLong(month)}</>} className="settle">
      {transfers.length > 0 && (
        <div className="settle-transfers">
          <label className="row small">
            <input
              type="checkbox"
              checked={countTransfers}
              onChange={(e) => setCountTransfers(e.target.checked)}
            />
            Count transfers between members, matched from your banks
          </label>
          <ul className="muted small">
            {transfers.map((t, i) => (
              <li key={i}>
                {dayLabel(t.day)}: {cap(name(t.from))} sent {name(t.to)}{' '}
                <span className="num">{money(t.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {paid === 0 && !(countTransfers && transfers.length) ? (
        <p className="muted small">Nothing shared has been recorded this month.</p>
      ) : (
        <>
          <div className="settle-result" role="status">
            {payments.length === 0
              ? 'Everyone has paid their part.'
              : payments.map((p) => (
                  <div key={p.from + p.to}>
                    <b>{cap(name(p.from))}</b> {name(p.from) === 'you' ? 'owe' : 'owes'}{' '}
                    <b>{name(p.to)}</b> <strong className="num">{money(p.amount)}</strong>
                  </div>
                ))}
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="r">Paid</th>
                  <th className="r">Their part</th>
                  {showSent && <th className="r">Sent to others</th>}
                  <th className="r">Balance</th>
                </tr>
              </thead>
              <tbody>
                {list.map((b) => (
                  <tr key={b.userId}>
                    <td>{cap(name(b.userId))}</td>
                    <td className="r">{money(b.paid)}</td>
                    <td className="r">{money(b.owed)}</td>
                    {showSent && (
                      <td className="r">{b.sent < 0 ? '−' + money(-b.sent) : money(b.sent)}</td>
                    )}
                    <td className={'r' + (b.balance < 0 ? ' error' : '')}>
                      {b.balance < 0 ? '−' + money(-b.balance) : money(b.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Each part follows the item’s split in the monthly plan. Spending on removed items is
            shared evenly.
          </p>
        </>
      )}
    </Panel>
  );
}
