import { useRef, useState, type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@backend/_generated/api';
import { cleanCustom, sharedDuplicates } from '@timework/core/budget';
import {
  newId,
  shareItems,
  typicalCategories,
  type BudgetDoc,
  type BudgetScope,
  type BudgetState,
  type Category,
  type Income,
  type MemberIncome,
} from '../budget-data';
import { Dialog } from '../dialogs';
import { money, moneyExact, parseMoney, percent } from '../format';
import { reason } from '../records';
import { Icon, Tabs } from '../ui';
import { PartsLine, SplitEditor, percentsFor, splitDescription, splitLabel } from './Split';

type State = BudgetState;
type Row = Omit<Category, 'amount'> & { text: string };
export type Draft = { income: Income; categories: Row[] };

const listNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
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
  openHousehold,
}: {
  scope: BudgetScope;
  state: State;
  draft?: Draft;
  onChange: (value?: Draft) => void;
  /** Switches to the household budget, from a personal budget's household share. */
  openHousehold: () => void;
}) {
  const save = useMutation(api.budgets.save);
  const [editingIncome, setEditingIncome] = useState(false);
  const [splitting, setSplitting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const shared = state.household;
  const members = shared?.members ?? [];
  const isHousehold = scope === 'household';
  const groups = isHousehold
    ? { spending: 'Shared spending', saving: 'Shared savings' }
    : shared
      ? { spending: 'My spending', saving: 'My savings' }
      : { spending: 'Spending', saving: 'Savings' };
  const { income, categories } = draft ?? {
    income: state.budget?.income ?? { source: 'tracked' },
    categories: toRows(state.budget?.categories ?? []),
  };
  // A household plans with everyone's take-home. A person plans with their own.
  const { gross, taxes } = isHousehold
    ? state
    : income.source === 'manual'
      ? income
      : state.tracked;
  const net = Math.max(0, gross - taxes);
  const householdShare = !isHousehold && shared ? shared.myShare : 0;
  const totals = { spending: 0, saving: 0 };
  const rows = categories.map((c) => {
    const amount = readAmount(c.text);
    totals[c.kind] += amount ?? 0;
    return { ...c, amount };
  });
  const parts = new Map(
    isHousehold
      ? shareItems(
          rows.map((r) => ({ ...r, amount: r.amount ?? 0 })),
          members,
        ).map((item) => [item.id, item.parts])
      : [],
  );
  const left = Math.round((net - householdShare - totals.spending - totals.saving) * 100) / 100;
  // A personal budget is only for costs outside the household. One that repeats
  // a shared cost would count that money twice.
  const repeats = new Set(
    !isHousehold && shared ? sharedDuplicates(rows, shared.items).map((r) => r.id) : [],
  );
  const repeatNames = rows.filter((r) => repeats.has(r.id)).map((r) => r.name.trim());
  const invalid = rows.some((c) => !c.name.trim() || c.amount === null) || repeats.size > 0;
  const splittingRow = rows.find((r) => r.id === splitting);

  function change(value?: Draft) {
    setSaved(false);
    setError('');
    onChange(value);
  }
  function replace(next: Row[]) {
    change({ income, categories: next });
  }
  function add(kind: Category['kind']) {
    // A new shared item starts with the split the last one uses.
    const split = isHousehold ? [...categories].reverse().find((c) => c.split)?.split : undefined;
    replace([
      ...categories,
      { id: newId(), name: '', kind, text: '', ...(split ? { split } : {}) },
    ]);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || invalid) return;
    const ids = members.map((m) => m.person.userId as string);
    const budget: BudgetDoc = {
      income: isHousehold ? { source: 'tracked' } : income,
      categories: rows.map(({ id, name, kind, amount, split }) => ({
        id,
        name: name.trim(),
        kind,
        amount: amount!,
        // Drop anyone who left the household since the split was set.
        ...(isHousehold && split
          ? { split: split.mode === 'custom' ? cleanCustom(split.shares, ids) : split }
          : {}),
      })) as Category[],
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

  const start = isHousehold ? (
    <section className="panel plan-start">
      <h2>List what you share</h2>
      <p className="muted">
        Add the costs everyone in the household pays toward, like rent, groceries and bills. Then
        choose how each one is split. Each person’s part shows in their own budget.
      </p>
      <div className="row">
        <button
          type="button"
          className="button"
          onClick={() => replace(toRows(typicalCategories(net, 'household')))}
        >
          Start with common shared costs
        </button>
        <button type="button" className="button secondary" onClick={() => add('spending')}>
          <Icon name="plus" size={16} /> Add a shared cost
        </button>
      </div>
    </section>
  ) : (
    <section className="panel plan-start">
      <h2>{shared ? 'Plan the rest of your pay' : 'Plan your take-home pay'}</h2>
      <p className="muted">
        {shared
          ? 'Add what you spend and save on your own, outside the household costs.'
          : 'Start with common expenses and savings goals, or build your own list.'}
        {!net && ' Set your monthly income to calculate suggested amounts.'}
      </p>
      <div className="row">
        <button
          type="button"
          className="button"
          onClick={() =>
            replace(
              toRows(
                // Leave out anything the household already shares.
                typicalCategories(
                  Math.max(0, net - householdShare),
                  shared ? 'member' : 'personal',
                ).filter((c) => !sharedDuplicates([c], shared?.items ?? []).length),
              ),
            )
          }
        >
          Start from a typical split
        </button>
        <button type="button" className="button secondary" onClick={() => add('spending')}>
          <Icon name="plus" size={16} /> Add a category
        </button>
      </div>
    </section>
  );

  return (
    <>
      <form className="plan" onSubmit={submit}>
        <fieldset className="plan-groups" disabled={busy}>
          {!isHousehold && shared && (
            <HouseholdShare state={state} net={net} openHousehold={openHousehold} />
          )}
          {repeats.size > 0 && (
            <div className="note-box plan-repeats" role="alert">
              <p>
                <b>{listNames(repeatNames)}</b> {repeatNames.length === 1 ? 'is' : 'are'} already in
                your household share, so {repeatNames.length === 1 ? 'it’s' : 'they’re'} counted
                twice. My spending is only for costs outside the household.
              </p>
              <div>
                <button
                  type="button"
                  className="button small"
                  onClick={() => replace(categories.filter((c) => !repeats.has(c.id)))}
                >
                  Remove {repeatNames.length === 1 ? 'it' : 'them'} from my spending
                </button>
              </div>
            </div>
          )}
          {!rows.length
            ? start
            : (['spending', 'saving'] as const).map((kind) => (
                <section
                  key={kind}
                  className={'panel plan-group ' + kind}
                  aria-label={groups[kind]}
                >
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
                            placeholder={isHousehold ? 'Shared cost' : 'Category name'}
                            autoFocus={!c.name && !c.text}
                            value={c.name}
                            onChange={(e) => edit({ name: e.target.value })}
                            aria-invalid={!c.name.trim() || repeats.has(c.id)}
                          />
                          {isHousehold ? (
                            <button
                              type="button"
                              className="split-button"
                              disabled={members.length < 2}
                              title={splitDescription(c.split, members)}
                              aria-label={`Split for ${c.name || 'this cost'}: ${splitDescription(c.split, members)}. Change split`}
                              onClick={() => setSplitting(c.id)}
                            >
                              {splitLabel(c.split, members)}
                            </button>
                          ) : (
                            <div className="plan-share num" title="Share of take-home pay">
                              <span className="sr-only">Share of take-home pay </span>
                              <span className="plan-track" aria-hidden="true">
                                <i style={{ width: percent(Math.min(1, share)) }} />
                              </span>
                              {net ? percent(share, 0) : '—'}
                            </div>
                          )}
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
                            groups={groups}
                            move={(kind) => edit({ kind })}
                            remove={() => replace(categories.filter((row) => row.id !== c.id))}
                          />
                          {repeats.has(c.id) && (
                            <span className="plan-row-error error small">
                              Already a household cost. Your part is in Household share.
                            </span>
                          )}
                          {isHousehold && (
                            <PartsLine parts={parts.get(c.id) ?? new Map()} members={members} />
                          )}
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
                      {isHousehold
                        ? kind === 'spending'
                          ? 'Add shared cost'
                          : 'Add shared savings goal'
                        : kind === 'spending'
                          ? 'Add spending category'
                          : 'Add savings goal'}
                    </button>
                  ) : (
                    <p className="muted small">40 category limit reached.</p>
                  )}
                </section>
              ))}
        </fieldset>
        <aside className="plan-side">
          {isHousehold ? (
            <HouseholdSummary
              net={net}
              totals={totals}
              left={left}
              members={members}
              parts={parts}
            />
          ) : (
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
                {shared && <span className="household" style={{ flexGrow: householdShare }} />}
                <span className="spending" style={{ flexGrow: totals.spending }} />
                <span className="saving" style={{ flexGrow: totals.saving }} />
                <span className="unassigned" style={{ flexGrow: Math.max(0, left) }} />
              </div>
              <dl className="plan-lines">
                {shared && (
                  <div className="household">
                    <dt>
                      <i />
                      Household share {net > 0 && <span>{percent(householdShare / net, 0)}</span>}
                    </dt>
                    <dd>{moneyExact(householdShare)}</dd>
                  </div>
                )}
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
          )}
          <div className="plan-actions">
            {error && (
              <p className="error small" role="alert">
                {error}
              </p>
            )}
            {invalid && (
              <p className="error small">
                {repeats.size
                  ? 'Remove household costs from your own spending to save.'
                  : 'Give each category a name and a valid monthly amount.'}
              </p>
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
                {busy ? 'Saving…' : isHousehold ? 'Save shared costs' : 'Save budget'}
              </button>
            </div>
            {saved && (
              <p className="muted small" role="status">
                {isHousehold ? 'Shared costs saved' : 'Budget saved'}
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
      {splittingRow && (
        <SplitEditor
          name={splittingRow.name.trim()}
          amount={splittingRow.amount ?? 0}
          split={splittingRow.split}
          members={members}
          onClose={() => setSplitting(null)}
          apply={(split, everywhere) => {
            replace(
              categories.map((row) =>
                everywhere || row.id === splittingRow.id ? { ...row, split } : row,
              ),
            );
            setSplitting(null);
          }}
        />
      )}
    </>
  );
}

/** A member's part of each shared cost, read-only in their own budget. */
function HouseholdShare({
  state,
  net,
  openHousehold,
}: {
  state: State;
  net: number;
  openHousehold: () => void;
}) {
  const shared = state.household!;
  const me = shared.members[0];
  const items = shared.items.filter((i) => i.amount > 0);
  return (
    <section className="panel plan-group household" aria-label="Household share">
      <div className="plan-heading">
        <h2>
          <span>
            <Icon name="household" size={20} />
          </span>
          Household share
        </h2>
        <b className="num">{moneyExact(shared.myShare)}</b>
      </div>
      {items.length ? (
        items.map((item) => {
          const mine = item.parts.get(me.person.userId) ?? 0;
          const pct = percentsFor(item.split, shared.members).get(me.person.userId) ?? 0;
          return (
            <div className="plan-row plan-shared" key={item.id}>
              <span className="plan-name">
                {item.name}
                {item.kind === 'saving' && <span className="muted small"> (saving)</span>}
              </span>
              <span className="plan-share num" title={splitDescription(item.split, shared.members)}>
                {shared.members.length > 1
                  ? `${pct}% of ${money(item.amount)}`
                  : money(item.amount)}
              </span>
              <span className="num plan-fixed">{moneyExact(mine)}</span>
              {net > 0 && (
                <span className="sr-only">{percent(mine / net, 0)} of your take-home pay</span>
              )}
            </div>
          );
        })
      ) : (
        <p className="muted small plan-note">
          No shared costs yet. Add rent, groceries and other shared bills to the household budget,
          and your part shows up here.
        </p>
      )}
      <button className="button quiet small plan-add" type="button" onClick={openHousehold}>
        <Icon name="edit" size={15} />{' '}
        {items.length ? 'Change shared costs or splits' : 'Add shared costs'}
      </button>
    </section>
  );
}

/** Combined take-home, and what each member pays toward shared costs. */
function HouseholdSummary({
  net,
  totals,
  left,
  members,
  parts,
}: {
  net: number;
  totals: { spending: number; saving: number };
  left: number;
  members: MemberIncome[];
  parts: Map<string, Map<string, number>>;
}) {
  const paysFor = (userId: string) =>
    [...parts.values()].reduce((a, p) => a + (p.get(userId) ?? 0), 0);
  return (
    <section className="panel plan-summary num" aria-label="Household breakdown">
      <div className="plan-heading">
        <h2>Combined take-home</h2>
      </div>
      <strong className="plan-net">{moneyExact(net)}</strong>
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
              {kind === 'spending' ? 'Shared spending' : 'Shared savings'}{' '}
              {net > 0 && <span>{percent(totals[kind] / net, 0)}</span>}
            </dt>
            <dd>{moneyExact(totals[kind])}</dd>
          </div>
        ))}
      </dl>
      <div className={'plan-balance' + (left < 0 ? ' error' : '')}>
        <span>{left < 0 ? 'More than take-home' : 'Left for personal budgets'}</span>
        <strong>{moneyExact(Math.abs(left))}</strong>
      </div>
      <div className="split-people">
        <h3>Each person</h3>
        {members.map((m) => {
          const pays = paysFor(m.person.userId);
          const after = m.net - pays;
          return (
            <div key={m.person.userId} className="split-person">
              <b>{m.person.isMe ? 'You' : m.person.name}</b>
              <dl className="plan-lines">
                <div>
                  <dt>Take-home</dt>
                  <dd>{moneyExact(m.net)}</dd>
                </div>
                <div>
                  <dt>Pays toward shared {m.net > 0 && <span>{percent(pays / m.net, 0)}</span>}</dt>
                  <dd>−{moneyExact(pays)}</dd>
                </div>
                <div className={after < 0 ? 'error' : undefined}>
                  <dt>Left for their own budget</dt>
                  <dd>{moneyExact(after)}</dd>
                </div>
              </dl>
            </div>
          );
        })}
        <p className="muted small">
          Take-home comes from each person’s own budget: their logged work, or the income they
          entered there.
        </p>
      </div>
    </section>
  );
}

function RowActions({
  name,
  kind,
  groups,
  move,
  remove,
}: {
  name: string;
  kind: Category['kind'];
  groups: Record<Category['kind'], string>;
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
