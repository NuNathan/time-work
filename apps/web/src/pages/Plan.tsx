import { useRef, useState, type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@backend/_generated/api';
import {
  newId,
  typicalCategories,
  type BudgetDoc,
  type BudgetScope,
  type Category,
  type Income,
  type useBudget,
} from '../budget-data';
import { Dialog } from '../dialogs';
import { moneyExact, parseMoney, percent } from '../format';
import { reason } from '../records';
import { Icon, Tabs } from '../ui';

type State = ReturnType<typeof useBudget>;
type Row = Omit<Category, 'amount'> & { text: string };
export type Draft = { income: Income; categories: Row[] };

const groups = { spending: 'Spending', saving: 'Savings' } as const;
const toRows = (categories: Category[]) =>
  categories.map(({ amount, ...c }) => ({ ...c, text: String(amount) }));
const readAmount = (text: string) => {
  const amount = parseMoney(text);
  return amount !== null && amount <= 10_000_000 ? amount : null;
};

export function Plan({
  scope,
  state,
  draft,
  onChange,
}: {
  scope: BudgetScope;
  state: State;
  draft?: Draft;
  onChange: (value?: Draft) => void;
}) {
  const save = useMutation(api.budgets.save);
  const [editingIncome, setEditingIncome] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const { income, categories } = draft ?? {
    income: state.budget?.income ?? { source: 'tracked' },
    categories: toRows(state.budget?.categories ?? []),
  };
  const { gross, taxes } = income.source === 'manual' ? income : state.tracked;
  const net = Math.max(0, gross - taxes);
  const totals = { spending: 0, saving: 0 };
  const rows = categories.map((c) => {
    const amount = readAmount(c.text);
    totals[c.kind] += amount ?? 0;
    return { ...c, amount };
  });
  const left = Math.round((net - totals.spending - totals.saving) * 100) / 100;
  const invalid = rows.some((c) => !c.name.trim() || c.amount === null);

  function change(value?: Draft) {
    setSaved(false);
    setError('');
    onChange(value);
  }
  function replace(next: Row[]) {
    change({ income, categories: next });
  }
  function add(kind: Category['kind']) {
    replace([...categories, { id: newId(), name: '', kind, text: '' }]);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || invalid) return;
    const budget: BudgetDoc = {
      income,
      categories: rows.map(({ id, name, kind, amount }) => ({
        id,
        name: name.trim(),
        kind,
        amount: amount!,
      })),
    };
    setBusy(true);
    setError('');
    try {
      await save({ scope, budget });
      onChange();
      setSaved(true);
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="plan" onSubmit={submit}>
        <fieldset className="plan-groups" disabled={busy}>
          {!rows.length ? (
            <section className="panel plan-start">
              <h2>Plan your take-home pay</h2>
              <p className="muted">
                Start with common expenses and savings goals, or build your own list.
                {!net && ' Set your monthly income to calculate suggested amounts.'}
              </p>
              <div className="row">
                <button
                  type="button"
                  className="button"
                  onClick={() => replace(toRows(typicalCategories(net)))}
                >
                  Start from a typical split
                </button>
                <button type="button" className="button secondary" onClick={() => add('spending')}>
                  <Icon name="plus" size={16} /> Add a category
                </button>
              </div>
            </section>
          ) : (
            (['spending', 'saving'] as const).map((kind) => (
              <section key={kind} className={'panel plan-group ' + kind} aria-label={groups[kind]}>
                <div className="plan-heading">
                  <h2>
                    <span>
                      <Icon name={kind === 'saving' ? 'savings' : 'wallet'} size={20} />
                    </span>
                    {groups[kind]}
                  </h2>
                  <b className="num">{moneyExact(totals[kind])}</b>
                </div>
                {rows
                  .filter((c) => c.kind === kind)
                  .map((c) => {
                    const share = net && c.amount ? c.amount / net : 0;
                    const edit = (patch: Partial<Row>) =>
                      replace(
                        categories.map((row) => (row.id === c.id ? { ...row, ...patch } : row)),
                      );
                    return (
                      <div className="plan-row" key={c.id}>
                        <input
                          className="plan-name"
                          aria-label="Category name"
                          maxLength={40}
                          placeholder="Category name"
                          autoFocus={!c.name && !c.text}
                          value={c.name}
                          onChange={(e) => edit({ name: e.target.value })}
                          aria-invalid={!c.name.trim()}
                        />
                        <div className="plan-share num" title="Share of take-home pay">
                          <span className="sr-only">Share of take-home pay </span>
                          <span className="plan-track" aria-hidden="true">
                            <i style={{ width: percent(Math.min(1, share)) }} />
                          </span>
                          {net ? percent(share, 0) : '—'}
                        </div>
                        <label className="plan-amount">
                          <span aria-hidden="true">$</span>
                          <input
                            inputMode="decimal"
                            aria-label={`Monthly amount for ${c.name || 'category'}`}
                            placeholder="0.00"
                            value={c.text}
                            aria-invalid={c.amount === null}
                            onChange={(e) => edit({ text: e.target.value.replace(/\$/g, '') })}
                          />
                        </label>
                        <RowActions
                          name={c.name}
                          kind={kind}
                          move={(kind) => edit({ kind })}
                          remove={() => replace(categories.filter((row) => row.id !== c.id))}
                        />
                      </div>
                    );
                  })}
                {rows.length < 40 ? (
                  <button
                    className="button quiet small plan-add"
                    type="button"
                    onClick={() => add(kind)}
                  >
                    <Icon name="plus" size={16} />{' '}
                    {kind === 'spending' ? 'Add spending category' : 'Add savings goal'}
                  </button>
                ) : (
                  <p className="muted small">40 category limit reached.</p>
                )}
              </section>
            ))
          )}
        </fieldset>
        <aside className="plan-side">
          <section className="panel plan-summary num" aria-label="Monthly breakdown">
            <div className="plan-heading">
              <h2>Monthly take-home</h2>
              <button
                className="button quiet small"
                type="button"
                disabled={busy}
                onClick={() => setEditingIncome(true)}
              >
                <Icon name="edit" size={15} /> Edit income
              </button>
            </div>
            <strong className="plan-net">{moneyExact(net)}</strong>
            <dl className="plan-lines">
              <div>
                <dt>Gross pay</dt>
                <dd>{moneyExact(gross)}</dd>
              </div>
              <div>
                <dt>Tax and deductions</dt>
                <dd>−{moneyExact(taxes)}</dd>
              </div>
            </dl>
            {income.source === 'tracked' && (
              <p className="muted small">
                {gross ? state.tracked.basis : 'No logged income in the last three full months.'}
              </p>
            )}
            <div className="plan-allocation" aria-hidden="true">
              <span className="spending" style={{ flexGrow: totals.spending }} />
              <span className="saving" style={{ flexGrow: totals.saving }} />
              <span className="unassigned" style={{ flexGrow: Math.max(0, left) }} />
            </div>
            <dl className="plan-lines">
              {(['spending', 'saving'] as const).map((kind) => (
                <div key={kind} className={kind}>
                  <dt>
                    <i />
                    {groups[kind]} {net > 0 && <span>{percent(totals[kind] / net, 0)}</span>}
                  </dt>
                  <dd>{moneyExact(totals[kind])}</dd>
                </div>
              ))}
            </dl>
            <div className={'plan-balance' + (left < 0 ? ' error' : '')}>
              <span>{left < 0 ? 'Over budget' : 'Left to plan'}</span>
              <strong>{moneyExact(Math.abs(left))}</strong>
            </div>
          </section>
          <div className="plan-actions">
            {error && (
              <p className="error small" role="alert">
                {error}
              </p>
            )}
            {invalid && (
              <p className="error small">Give each category a name and a valid monthly amount.</p>
            )}
            {/* Nothing to save until something changes. Narrow screens hide the idle bar. */}
            <div className={draft ? 'row' : 'row plan-idle'} hidden={!draft && !state.budget}>
              {draft && (
                <button
                  type="button"
                  className="button secondary"
                  disabled={busy}
                  onClick={() => change()}
                >
                  Discard
                </button>
              )}
              <button className="button grow" disabled={busy || invalid || !draft}>
                {busy ? 'Saving…' : 'Save budget'}
              </button>
            </div>
            {saved && (
              <p className="muted small" role="status">
                Budget saved
              </p>
            )}
          </div>
        </aside>
      </form>
      {editingIncome && (
        <IncomeEditor
          income={income}
          tracked={state.tracked}
          onClose={() => setEditingIncome(false)}
          apply={(next) => {
            change({ income: next, categories });
            setEditingIncome(false);
          }}
        />
      )}
    </>
  );
}

function RowActions({
  name,
  kind,
  move,
  remove,
}: {
  name: string;
  kind: Category['kind'];
  move: (kind: Category['kind']) => void;
  remove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const target = kind === 'saving' ? 'spending' : 'saving';
  return (
    <div
      className="plan-options"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={`Options for ${name || 'category'}`}
        className="icon-button"
        aria-expanded={open}
        onClick={() => {
          button.current?.focus();
          setOpen(!open);
        }}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="plan-menu" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" onClick={() => move(target)}>
            Move to {groups[target].toLowerCase()}
          </button>
          <button type="button" className="error" onClick={remove}>
            Remove category
          </button>
        </div>
      )}
    </div>
  );
}

function IncomeEditor({
  income,
  tracked,
  onClose,
  apply,
}: {
  income: Income;
  tracked: State['tracked'];
  onClose: () => void;
  apply: (income: Income) => void;
}) {
  const [source, setSource] = useState(income.source);
  const [pay, setPay] = useState(income.source === 'manual' ? String(income.gross) : '');
  const [tax, setTax] = useState(income.source === 'manual' ? String(income.taxes) : '');
  const gross = source === 'manual' ? readAmount(pay) : tracked.gross;
  const taxes = source === 'manual' ? readAmount(tax) : tracked.taxes;
  const valid = gross !== null && taxes !== null;
  return (
    <Dialog title="Monthly income" onClose={onClose}>
      <form
        className="dialog-body plan-income"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) apply(source === 'manual' ? { source, gross, taxes } : { source });
        }}
      >
        <Tabs
          label="Income source"
          value={source}
          onChange={setSource}
          options={[
            { value: 'tracked', label: 'From logged work' },
            { value: 'manual', label: 'Enter amounts' },
          ]}
        />
        {source === 'tracked' ? (
          <p className="muted small">
            {!tracked.loaded
              ? 'Loading logged income…'
              : gross
                ? `${tracked.basis}. Tax is estimated at that pace for a full year.`
                : 'No work logged in the last three full months. Enter amounts here or log work on My work.'}
          </p>
        ) : (
          <div className="field-pair">
            <label className="field">
              Gross pay per month
              <input
                inputMode="decimal"
                value={pay}
                placeholder="$0.00"
                onChange={(e) => setPay(e.target.value)}
                aria-invalid={!!pay && gross === null}
              />
            </label>
            <label className="field">
              Tax and deductions per month
              <input
                inputMode="decimal"
                value={tax}
                placeholder="$0.00"
                onChange={(e) => setTax(e.target.value)}
                aria-invalid={!!tax && taxes === null}
              />
            </label>
          </div>
        )}
        {valid && (
          <div className="plan-balance num">
            <span>Monthly take-home</span>
            <strong>{moneyExact(Math.max(0, gross - taxes))}</strong>
          </div>
        )}
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={!valid || (source === 'tracked' && !tracked.loaded)}>
            Apply to plan
          </button>
        </div>
      </form>
    </Dialog>
  );
}
