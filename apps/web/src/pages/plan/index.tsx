import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import { cleanCustom, sharedDuplicates } from '@timework/core/budget';
import {
  newId,
  shareItems,
  type BudgetDoc,
  type BudgetScope,
  type Category,
} from '../../budget-data';
import { moneyExact } from '../../format';
import { useSubmit } from '../../submit';
import { ErrorText, Icon } from '../../ui';
import { SplitEditor } from '../Split';

import {
  readAmount,
  listNames,
  toRows,
  bundle,
  type Draft,
  type Line,
  type Row,
  type State,
} from './rows';
import { PlanRow } from './row';
import { GroupDialog, PlanBundle } from './bundle';
import { HouseholdShare, MoveToHousehold } from './household';
import { HouseholdSummary, PersonalSummary } from './summary';
import { PlanStart } from './start';
import { IncomeEditor } from './income';
import { CountsDialog } from './counts';

export { bundle, toRows, type Draft } from './rows';

export function Plan({
  scope,
  state,
  draft,
  onChange,
  openHousehold,
  counting,
  onCounting,
}: {
  scope: BudgetScope;
  state: State;
  draft?: Draft;
  onChange: (value?: Draft) => void;
  /** Switches to the household budget, from a personal budget's household share. */
  openHousehold: () => void;
  /** The line whose counted categories are being chosen, if any. */
  counting: string | null;
  onCounting: (id: string | null) => void;
}) {
  const save = useMutation(api.budgets.save);
  // Accounts a personal saving line can go into: anything but a card or loan.
  const bankAccounts = useQuery(api.bank.accounts, scope === 'me' ? {} : 'skip');
  const savers = (bankAccounts ?? []).filter((a) => a.type !== 'credit' && a.type !== 'loan');
  const [editingIncome, setEditingIncome] = useState(false);
  const [splitting, setSplitting] = useState<string | null>(null);
  // Lines on their way to the household: one, or a whole group.
  const [moving, setMoving] = useState<{ ids: string[]; group?: string } | null>(null);
  const [openBundles, setOpenBundles] = useState<Set<string>>(new Set());
  // The group being made or changed, and the line it was started from.
  const [grouping, setGrouping] = useState<{
    name: string;
    kind: Category['kind'];
    start?: string;
  } | null>(null);
  const { busy, error, setError, run } = useSubmit();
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
  const countingRow = rows.find((r) => r.id === counting);
  const movingRows = moving ? rows.filter((r) => moving.ids.includes(r.id)) : [];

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
      categories: rows.map(({ id, name, kind, amount, split, group, account, matches }) => ({
        id,
        name: name.trim(),
        kind,
        amount: amount!,
        ...(matches ? { matches } : {}),
        ...(group?.trim() ? { group: group.trim() } : {}),
        ...(!isHousehold && kind === 'saving' && account ? { account } : {}),
        // Drop anyone who left the household since the split was set.
        ...(isHousehold && split
          ? { split: split.mode === 'custom' ? cleanCustom(split.shares, ids) : split }
          : {}),
      })) as Category[],
    };
    await run(async () => {
      await save({
        scope,
        budget,
        ...(isHousehold && draft?.version !== undefined ? { version: draft.version } : {}),
      });
      onChange();
      setSaved(true);
    });
  }

  // A line can sit in a group, like Netflix and Spotify in Streaming. A group
  // shows its total and opens to show its lines.
  const needsAttention = (c: Line) => !c.name.trim() || c.amount === null || repeats.has(c.id);
  const planRow = (c: Line) => (
    <PlanRow
      key={c.id}
      row={c}
      net={net}
      isHousehold={isHousehold}
      members={members}
      groups={groups}
      savers={savers}
      parts={isHousehold ? (parts.get(c.id) ?? new Map()) : undefined}
      repeated={repeats.has(c.id)}
      edit={(patch) =>
        replace(categories.map((row) => (row.id === c.id ? { ...row, ...patch } : row)))
      }
      onRemove={() => replace(categories.filter((row) => row.id !== c.id))}
      onSplit={() => setSplitting(c.id)}
      toHousehold={!isHousehold && shared ? () => setMoving({ ids: [c.id] }) : undefined}
      onGroup={() => setGrouping({ name: c.group?.trim() ?? '', kind: c.kind, start: c.id })}
      onCounts={() => onCounting(c.id)}
    />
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
          {!rows.length ? (
            <PlanStart
              isHousehold={isHousehold}
              shared={shared}
              net={net}
              householdShare={householdShare}
              onReplace={replace}
              onAdd={add}
            />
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
                {bundle(rows.filter((c) => c.kind === kind)).map((entry) =>
                  'row' in entry ? (
                    planRow(entry.row)
                  ) : (
                    <PlanBundle
                      key={'g:' + entry.name}
                      name={entry.name}
                      rows={entry.rows}
                      net={isHousehold ? 0 : net}
                      open={openBundles.has(entry.name) || entry.rows.some(needsAttention)}
                      toggle={() => {
                        const next = new Set(openBundles);
                        if (!next.delete(entry.name)) next.add(entry.name);
                        setOpenBundles(next);
                      }}
                      edit={() => setGrouping({ name: entry.name, kind })}
                      toHousehold={
                        !isHousehold && shared
                          ? () => setMoving({ ids: entry.rows.map((r) => r.id), group: entry.name })
                          : undefined
                      }
                      ungroup={() =>
                        replace(
                          categories.map((row) =>
                            entry.rows.some((r) => r.id === row.id)
                              ? { ...row, group: undefined }
                              : row,
                          ),
                        )
                      }
                    >
                      {entry.rows.map(planRow)}
                    </PlanBundle>
                  ),
                )}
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
            ))
          )}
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
            <PersonalSummary
              net={net}
              gross={gross}
              taxes={taxes}
              takenOff={income.source === 'tracked' ? state.tracked.takenOff : 0}
              income={income}
              basis={state.tracked.basis}
              shared={!!shared}
              householdShare={householdShare}
              totals={totals}
              groups={groups}
              left={left}
              busy={busy}
              onEditIncome={() => setEditingIncome(true)}
            />
          )}
          <div className="plan-actions">
            <ErrorText text={error} />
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
      {grouping && (
        <GroupDialog
          name={grouping.name}
          start={grouping.start}
          rows={rows.filter((r) => r.kind === grouping.kind)}
          others={[
            ...new Set(
              rows
                .filter((r) => r.kind === grouping.kind)
                .map((r) => r.group?.trim() ?? '')
                .filter((g) => g && g !== grouping.name),
            ),
          ]}
          onClose={() => setGrouping(null)}
          apply={(name, ids) => {
            replace(
              categories.map((row) =>
                ids.has(row.id)
                  ? { ...row, group: name }
                  : row.kind === grouping.kind &&
                      grouping.name &&
                      row.group?.trim() === grouping.name
                    ? { ...row, group: undefined }
                    : row,
              ),
            );
            setOpenBundles(new Set([...openBundles, name]));
            setGrouping(null);
          }}
        />
      )}
      {moving && movingRows.length > 0 && (
        <MoveToHousehold
          rows={movingRows}
          group={moving.group}
          repeats={repeats}
          onClose={() => setMoving(null)}
          onMoved={() => {
            setMoving(null);
            // The saved budget updates on its own; an open draft drops the rows too.
            if (draft) replace(categories.filter((row) => !moving.ids.includes(row.id)));
          }}
        />
      )}
      {countingRow && (
        <CountsDialog
          row={countingRow}
          rows={categories}
          isHousehold={isHousehold}
          onClose={() => onCounting(null)}
          apply={(matches) => {
            replace(
              categories.map((row) => (row.id === countingRow.id ? { ...row, matches } : row)),
            );
            onCounting(null);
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
