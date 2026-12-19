import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@backend/_generated/api';
import {
  newId,
  typicalCategories,
  useBudget,
  type BudgetDoc,
  type BudgetScope,
  type Category,
} from '../budget-data';
import { dayLabel, dayOf, money, monthLong, monthOf, parseMoney, shiftMonth } from '../format';
import { Empty, Icon, PageHead, Stat, Tabs } from '../ui';
import { useViewer } from '../viewer';

const reason = (e: unknown) =>
  e instanceof ConvexError
    ? String(e.data)
    : 'Couldn’t reach the server. Check your connection and try again.';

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
  const { household } = useViewer();
  const [chosen, setScope] = useState<BudgetScope>('me');
  const scope = household ? chosen : 'me';
  const state = useBudget(scope);
  return (
    <div className="page">
      <PageHead title="Budget">
        Plan each month’s take-home pay, then record spending to see how the month is going.
        {scope === 'household' && ' Everyone in the household can see and change this budget.'}
      </PageHead>
      <div className="filters">
        <BudgetScopeTabs scope={scope} onChange={setScope} />
      </div>
      {state.loading ? (
        <p className="muted">Loading budget…</p>
      ) : (
        <>
          <Plan key={scope} scope={scope} state={state} />
          {state.budget && state.budget.categories.length > 0 && (
            <Spending scope={scope} categories={state.budget.categories} />
          )}
        </>
      )}
    </div>
  );
}

type State = ReturnType<typeof useBudget>;

function Plan({ scope, state }: { scope: BudgetScope; state: State }) {
  const save = useMutation(api.budgets.save);
  const initial: BudgetDoc = state.budget ?? {
    income: { source: 'tracked' },
    categories: [],
  };
  const [source, setSource] = useState(initial.income.source);
  const [gross, setGross] = useState(
    initial.income.source === 'manual' ? String(initial.income.gross) : '',
  );
  const [taxes, setTaxes] = useState(
    initial.income.source === 'manual' ? String(initial.income.taxes) : '',
  );
  const [cats, setCats] = useState<(Category & { text: string })[]>(
    initial.categories.map((c) => ({ ...c, text: String(c.amount) })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const manualGross = parseMoney(gross);
  const manualTaxes = parseMoney(taxes);
  const g = source === 'manual' ? (manualGross ?? 0) : state.tracked.gross;
  const t = source === 'manual' ? (manualTaxes ?? 0) : state.tracked.taxes;
  const net = Math.max(0, g - t);
  const amounts = cats.map((c) => parseMoney(c.text));
  const planned = amounts.reduce<number>((a, v) => a + (v ?? 0), 0);
  const saving = cats.reduce((a, c, i) => a + (c.kind === 'saving' ? (amounts[i] ?? 0) : 0), 0);
  const left = net - planned;
  const invalid =
    amounts.some((v) => v === null) ||
    cats.some((c) => !c.name.trim()) ||
    (source === 'manual' && (manualGross === null || manualTaxes === null));

  function edit(i: number, change: Partial<Category & { text: string }>) {
    setSaved(false);
    setCats(cats.map((c, j) => (j === i ? { ...c, ...change } : c)));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError('');
    try {
      await save({
        scope,
        budget: {
          income:
            source === 'manual'
              ? { source: 'manual', gross: manualGross!, taxes: manualTaxes! }
              : { source: 'tracked' },
          categories: cats.map((c, i) => ({
            id: c.id,
            name: c.name.trim(),
            kind: c.kind,
            amount: amounts[i]!,
          })),
        },
      });
      setSaved(true);
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 20 }}>
      <section className="panel">
        <div className="panel-head">
          <h2>Monthly income</h2>
          <Tabs
            label="Income source"
            value={source}
            onChange={(v) => {
              setSaved(false);
              setSource(v);
            }}
            options={[
              { value: 'tracked', label: 'From logged work' },
              { value: 'manual', label: 'Enter amounts' },
            ]}
          />
        </div>
        {source === 'tracked' ? (
          <p className="muted small">
            {state.tracked.gross
              ? `${state.tracked.basis}${scope === 'household' ? ', for everyone in the household' : ''}. Tax is estimated on that pace for a full year.`
              : 'No work logged in the last three full months. Enter amounts instead, or log work on the My work page.'}
          </p>
        ) : (
          <div className="row" style={{ alignItems: 'end' }}>
            <label className="field">
              Gross pay per month
              <input
                inputMode="decimal"
                value={gross}
                onChange={(e) => {
                  setSaved(false);
                  setGross(e.target.value);
                }}
                placeholder="$0"
              />
            </label>
            <label className="field">
              Tax and deductions per month
              <input
                inputMode="decimal"
                value={taxes}
                onChange={(e) => {
                  setSaved(false);
                  setTaxes(e.target.value);
                }}
                placeholder="$0"
              />
            </label>
          </div>
        )}
        <div className="stats">
          <Stat label="Gross pay" value={money(g)} />
          <Stat label="Tax and deductions" value={money(t)} />
          <Stat label="Take-home" value={money(net)} />
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Plan</h2>
          <span className={left < 0 ? 'error small' : 'muted small'}>
            {left < 0
              ? `${money(-left)} over your take-home pay`
              : `${money(left)} of take-home pay not yet planned`}
          </span>
        </div>
        {cats.length === 0 ? (
          <Empty title="No categories yet">
            <p className="muted">
              Start from a typical split of {money(net)} take-home pay and adjust it, or add your
              own categories.
            </p>
            <div className="row">
              <button
                type="button"
                className="button"
                onClick={() =>
                  setCats(
                    typicalCategories(net).map((c) => ({
                      ...c,
                      text: String(c.amount),
                    })),
                  )
                }
              >
                Start from a typical split
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() =>
                  setCats([
                    {
                      id: newId(),
                      name: '',
                      kind: 'spending',
                      amount: 0,
                      text: '',
                    },
                  ])
                }
              >
                Add a category
              </button>
            </div>
          </Empty>
        ) : (
          <>
            <div className="cat-row muted small" aria-hidden="true">
              <span>Category</span>
              <span>Type</span>
              <span style={{ textAlign: 'right' }}>Per month</span>
              <span />
            </div>
            {cats.map((c, i) => (
              <div className="cat-row" key={c.id}>
                <input
                  aria-label="Category name"
                  value={c.name}
                  maxLength={40}
                  onChange={(e) => edit(i, { name: e.target.value })}
                  placeholder="Category name"
                />
                <select
                  aria-label={`Type of ${c.name || 'category'}`}
                  value={c.kind}
                  onChange={(e) => edit(i, { kind: e.target.value as Category['kind'] })}
                >
                  <option value="spending">Spending</option>
                  <option value="saving">Saving</option>
                </select>
                <input
                  className="amount"
                  aria-label={`Monthly amount for ${c.name || 'category'}`}
                  inputMode="decimal"
                  value={c.text}
                  onChange={(e) => edit(i, { text: e.target.value })}
                  aria-invalid={amounts[i] === null}
                  style={amounts[i] === null ? { borderColor: 'var(--danger)' } : undefined}
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove ${c.name || 'category'}`}
                  onClick={() => {
                    setSaved(false);
                    setCats(cats.filter((_, j) => j !== i));
                  }}
                >
                  <Icon name="x" />
                </button>
              </div>
            ))}
            <div className="row">
              <button
                type="button"
                className="button quiet small"
                onClick={() =>
                  setCats([
                    ...cats,
                    {
                      id: newId(),
                      name: '',
                      kind: 'spending',
                      amount: 0,
                      text: '',
                    },
                  ])
                }
              >
                <Icon name="plus" size={16} /> Add a category
              </button>
            </div>
            <div className="stats">
              <Stat label="Planned spending" value={money(planned - saving)} />
              <Stat
                label="Planned saving"
                value={money(saving)}
                note={net ? `${Math.round((saving / net) * 100)}% of take-home` : undefined}
              />
              <Stat label="Not yet planned" value={money(Math.max(0, left))} />
            </div>
          </>
        )}
        {error && <p className="error small">{error}</p>}
        <div className="row">
          <button className="button" disabled={busy || invalid}>
            {busy ? 'Saving…' : 'Save budget'}
          </button>
          {saved && (
            <span className="muted small" role="status">
              Budget saved
            </span>
          )}
          {invalid && cats.length > 0 && (
            <span className="muted small">
              Give each category a name and an amount like 250 or 99.50.
            </span>
          )}
        </div>
      </section>
    </form>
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
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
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
