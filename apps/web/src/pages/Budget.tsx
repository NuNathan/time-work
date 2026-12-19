import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { reason } from '../records';
import { Plan, type Draft } from './Plan';
import { api } from '@backend/_generated/api';
import { useBudget, type BudgetScope, type Category } from '../budget-data';
import { dayLabel, dayOf, money, monthLong, monthOf, parseMoney, shiftMonth } from '../format';
import { Empty, Icon, PageHead, Tabs } from '../ui';
import { useViewer } from '../viewer';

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
        { value: 'household', label: `${household.name} budget` },
      ]}
    />
  );
}

export function Budget() {
  const { household, me } = useViewer();
  const [chosen, setScope] = useState<BudgetScope>('me');
  const [log, setLog] = useState(false);
  const scope = household ? chosen : 'me';
  const state = useBudget(scope);
  // Keep each owner's unfinished edits while looking at the spending log or another plan.
  const owner = scope === 'household' && household ? household.id : me.id;
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const draft = drafts[owner];
  const categories = state.budget?.categories ?? [];

  return (
    <div className="page budget-page">
      <div className="budget-head">
        <PageHead title="Budget" />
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
          <span className="muted small">Everyone in this household can edit the budget.</span>
        )}
      </div>
      {state.loading ? (
        <p className="muted">Loading budget…</p>
      ) : (
        <>
          <div hidden={log}>
            <Plan
              key={owner}
              scope={scope}
              state={state}
              draft={draft}
              onChange={(value) => setDrafts((current) => ({ ...current, [owner]: value }))}
            />
          </div>
          {log &&
            (categories.length ? (
              <>
                {draft && (
                  <p className="note-box">
                    The log uses your saved plan. Your edits are still in Monthly plan.
                  </p>
                )}
                <Spending key={owner} scope={scope} categories={categories} />
              </>
            ) : (
              <Empty title="Save a category first">
                <p className="muted">
                  Add categories to your monthly plan to start recording spending.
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

function Spending({ scope, categories }: { scope: BudgetScope; categories: Category[] }) {
  const { now, people } = useViewer();
  const [month, setMonth] = useState(() => monthOf(new Date(now)));
  const expenses = useQuery(api.budgets.expenses, { scope, month });
  const add = useMutation(api.budgets.addExpense);
  const remove = useMutation(api.budgets.removeExpense);
  const today = dayOf(new Date(now));
  const [day, setDay] = useState(today);
  const [selected, setCategoryId] = useState('');
  const categoryId = categories.find((c) => c.id === selected)?.id ?? categories[0].id;
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const value = parseMoney(amount);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const who = new Map(people.map((p) => [p.userId as string, p.name]));
  const spent = new Map<string, number>();
  for (const e of expenses ?? [])
    spent.set(e.categoryId, (spent.get(e.categoryId) ?? 0) + e.amount);
  const total = [...spent.values()].reduce((a, b) => a + b, 0);
  const plannedTotal = categories.reduce((a, c) => a + c.amount, 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value || !categoryId) return;
    setBusy(true);
    setError('');
    try {
      await add({
        scope,
        day,
        categoryId,
        amount: value,
        note: note.trim() || undefined,
      });
      setAmount('');
      setNote('');
      if (day.slice(0, 7) !== month) setMonth(day.slice(0, 7));
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Spending in {monthLong(month)}</h2>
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
      </div>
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
            {categories.map((c) => {
              const s = spent.get(c.id) ?? 0;
              const over = s > c.amount;
              return (
                <tr key={c.id}>
                  <td>
                    {c.name}
                    {c.kind === 'saving' && <span className="muted small"> (saving)</span>}
                  </td>
                  <td className="r">{money(c.amount)}</td>
                  <td className="r">{money(s)}</td>
                  <td className={'r' + (over ? ' error' : '')}>
                    {over ? '−' + money(s - c.amount) : money(c.amount - s)}
                  </td>
                  <td className="bar-cell">
                    <div className={'meter' + (over ? ' over' : '')} aria-hidden="true">
                      <span
                        style={{
                          width: `${Math.min(100, c.amount ? (s / c.amount) * 100 : s ? 100 : 0)}%`,
                        }}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td className="r">{money(plannedTotal)}</td>
              <td className="r">{money(total)}</td>
              <td className={'r' + (total > plannedTotal ? ' error' : '')}>
                {total > plannedTotal
                  ? '−' + money(total - plannedTotal)
                  : money(plannedTotal - total)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <form onSubmit={submit} className="row" style={{ alignItems: 'end' }}>
        <label className="field">
          Date
          <input type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="field">
          Category
          <select
            aria-label="Category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ width: 120 }}>
          Amount
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="$0.00"
          />
        </label>
        <label className="field grow" style={{ minWidth: 160 }}>
          Note (optional)
          <input value={note} maxLength={80} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button className="button" disabled={busy || !value}>
          Add spending
        </button>
      </form>
      {error && <p className="error small">{error}</p>}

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
                {scope === 'household' && (
                  <span className="muted small">
                    {' '}
                    added by {who.get(e.addedBy) ?? 'a former member'}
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
      {expenses && expenses.length === 0 && (
        <p className="muted small">No spending recorded in {monthLong(month)}.</p>
      )}
    </section>
  );
}
