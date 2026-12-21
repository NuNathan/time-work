import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import { goalPlan } from '@timework/core/bank';
import { accountLabel, useToday } from '../bank-data';
import { Dialog } from '../dialogs';
import { dayLabel, money, moneyExact, parseMoney, percent } from '../format';
import { reason } from '../records';
import { Empty, Icon, Tabs } from '../ui';
import { useViewer } from '../viewer';

type Goal = FunctionReturnType<typeof api.goals.list>[number];

const monthYear = (day: string) =>
  new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, 1).toLocaleDateString('en-CA', {
    month: 'long',
    year: 'numeric',
  });

export function Goals({ balancesOn }: { balancesOn: boolean }) {
  const goals = useQuery(api.goals.list, {});
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  if (!goals) return <p className="muted">Loading goals…</p>;
  return (
    <>
      {!goals.length ? (
        <Empty title="Set a savings goal">
          <p className="muted">
            Pick a target, like an emergency fund or a trip, and a date or a monthly amount. Link the
            account you’re saving in and Timework follows its balance.
          </p>
          <button className="button" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> New goal
          </button>
        </Empty>
      ) : (
        <>
          <div className="goal-grid">
            {goals.map((g) => (
              <GoalCard key={g.id} goal={g} onEdit={() => setEditing(g)} />
            ))}
          </div>
          <div>
            <button className="button secondary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={16} /> New goal
            </button>
          </div>
        </>
      )}
      {editing && (
        <GoalDialog
          goal={editing === 'new' ? null : editing}
          balancesOn={balancesOn}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function GoalCard({ goal, onEdit }: { goal: Goal; onEdit: () => void }) {
  const today = useToday();
  const { household } = useViewer();
  const addToBudget = useMutation(api.goals.addToBudget);
  const remove = useMutation(api.goals.remove);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const plan = goalPlan(goal, today);
  // Once added, the button only comes back if the goal now needs a different amount.
  const inBudget = goal.inBudget;
  const wanted = Math.ceil(plan.monthly);
  // The amount needed drifts as days pass, so small gaps aren't worth a change.
  const behind =
    inBudget !== null && !plan.done && wanted - inBudget > Math.max(5, wanted * 0.05);
  return (
    <section className="panel goal">
      <div className="panel-head">
        <h2>{goal.name}</h2>
        <span className="pill">{goal.scope === 'household' ? (household?.name ?? 'Household') : 'Mine'}</span>
      </div>
      <div className="goal-figures num">
        <strong>{money(goal.saved)}</strong>
        <span className="muted">of {money(goal.target)}</span>
      </div>
      <div className="meter goal-meter" aria-label={`${percent(plan.progress, 0)} saved`}>
        <span style={{ width: percent(plan.progress) }} />
      </div>
      {plan.done ? (
        <p className="good">Reached. Nice work.</p>
      ) : plan.monthly > 0 ? (
        <p>
          Save <b className="num">{moneyExact(plan.monthly)}</b> a month
          {goal.targetDay
            ? ` to reach it by ${dayLabel(goal.targetDay)}, ${goal.targetDay.slice(0, 4)}.`
            : plan.finishDay
              ? ` to reach it in ${monthYear(plan.finishDay)}.`
              : '.'}
          {goal.targetDay && plan.monthsLeft !== null && plan.monthsLeft < 1 && ' The date is close, so the rest is due now.'}
        </p>
      ) : (
        <p className="muted">Add a target date or a monthly amount to plan it.</p>
      )}
      {!plan.done && plan.pace !== null && (
        <p className={'small ' + (plan.onTrack ? 'good' : 'muted')}>
          {plan.pace > 0
            ? `You’ve saved about ${money(plan.pace)} a month since setting it`
            : 'Nothing added since setting it'}
          {plan.onTrack === true ? ', which is on track.' : plan.onTrack === false ? ', behind the plan.' : '.'}
        </p>
      )}
      {goal.accounts.length > 0 ? (
        <ul className="goal-accounts muted small">
          {goal.accounts.map((a) => (
            <li key={a.id}>
              {accountLabel(a)}
              {!a.mine && ` (${a.owner})`}
              {': '}
              {a.balance === null ? 'balance not shared' : money(a.balance)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Amount entered by hand.</p>
      )}
      {inBudget !== null && (
        <p className="goal-budgeted small" role="status">
          <Icon name="check" size={15} /> In {goal.scope === 'household' ? 'the shared' : 'your'}{' '}
          budget as {money(inBudget)} a month of savings
          {behind && `, ${money(wanted - inBudget)} short of what the goal needs now`}
        </p>
      )}
      {error && <p className="error small">{error}</p>}
      <div className="row">
        {!plan.done && plan.monthly > 0 && (inBudget === null || behind) && (
          <button
            className="button small"
            disabled={busy}
            onClick={async () => {
              setError('');
              setBusy(true);
              try {
                await addToBudget({ id: goal.id, today });
              } catch (e) {
                setError(reason(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Adding…' : inBudget === null ? 'Add to budget' : `Change budget to ${money(wanted)} a month`}
          </button>
        )}
        <button className="button quiet small" onClick={onEdit}>
          <Icon name="edit" size={15} /> Edit
        </button>
        <button
          className="button quiet small"
          onClick={() => {
            if (confirm(`Delete the goal “${goal.name}”?`)) void remove({ id: goal.id });
          }}
        >
          Delete
        </button>
      </div>
    </section>
  );
}

function GoalDialog({
  goal,
  balancesOn,
  onClose,
}: {
  goal: Goal | null;
  balancesOn: boolean;
  onClose: () => void;
}) {
  const { household } = useViewer();
  const today = useToday();
  const save = useMutation(api.goals.save);
  const accounts = useQuery(api.bank.accounts, {}) ?? [];
  const savings = accounts.filter((a) => a.type === 'depository' || a.type === 'investment');
  const [scope, setScope] = useState<'me' | 'household'>(goal?.scope ?? 'me');
  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal ? String(goal.target) : '');
  const [by, setBy] = useState<'date' | 'monthly'>(goal?.monthly != null && !goal.targetDay ? 'monthly' : 'date');
  const [targetDay, setTargetDay] = useState(goal?.targetDay ?? '');
  const [monthly, setMonthly] = useState(goal?.monthly != null ? String(goal.monthly) : '');
  const [linked, setLinked] = useState<Set<Id<'bankAccounts'>>>(
    new Set(goal?.accounts.filter((a) => a.mine).map((a) => a.id) ?? []),
  );
  const [saved, setSaved] = useState(goal && !goal.accounts.length ? String(goal.saved) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const othersLinked = goal?.accounts.filter((a) => !a.mine) ?? [];
  const useAccounts = linked.size > 0 || othersLinked.length > 0;
  const targetValue = parseMoney(target);
  const monthlyValue = parseMoney(monthly);
  const savedValue = saved.trim() ? parseMoney(saved) : 0;
  const valid =
    name.trim() &&
    targetValue &&
    (by === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(targetDay) : monthlyValue !== null) &&
    (useAccounts || savedValue !== null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError('');
    try {
      await save({
        ...(goal ? { id: goal.id } : {}),
        scope,
        name,
        target: targetValue!,
        targetDay: by === 'date' ? targetDay : null,
        monthly: by === 'monthly' ? monthlyValue : null,
        saved: useAccounts ? 0 : (savedValue ?? 0),
        accounts: [...linked],
        today,
      });
      onClose();
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={goal ? 'Edit goal' : 'New savings goal'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {household && !goal && (
          <Tabs
            label="Whose goal"
            value={scope}
            onChange={setScope}
            options={[
              { value: 'me', label: 'Just me' },
              { value: 'household', label: `${household.name}, together` },
            ]}
          />
        )}
        <label className="field">
          Name
          <input
            value={name}
            maxLength={40}
            placeholder="Emergency fund"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>
        <label className="field">
          Target
          <input
            inputMode="decimal"
            value={target}
            placeholder="$10,000"
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
        <fieldset className="choices compact">
          <legend>Plan it by</legend>
          <label className="choice">
            <input type="radio" checked={by === 'date'} onChange={() => setBy('date')} />
            <span>A date to reach it</span>
          </label>
          <label className="choice">
            <input type="radio" checked={by === 'monthly'} onChange={() => setBy('monthly')} />
            <span>An amount to save each month</span>
          </label>
        </fieldset>
        {by === 'date' ? (
          <label className="field">
            Reach it by
            <input
              type="date"
              value={targetDay}
              min={today}
              onChange={(e) => setTargetDay(e.target.value)}
            />
          </label>
        ) : (
          <label className="field">
            Each month
            <input
              inputMode="decimal"
              value={monthly}
              placeholder="$250"
              onChange={(e) => setMonthly(e.target.value)}
            />
          </label>
        )}
        {balancesOn && savings.length > 0 && (
          <fieldset className="choices compact">
            <legend>Where you’re saving it</legend>
            {savings.map((a) => (
              <label key={a.id} className="choice">
                <input
                  type="checkbox"
                  checked={linked.has(a.id)}
                  onChange={(e) => {
                    const next = new Set(linked);
                    if (e.target.checked) next.add(a.id);
                    else next.delete(a.id);
                    setLinked(next);
                  }}
                />
                <span>
                  {accountLabel(a)} <span className="muted small">{a.bank}</span>
                  {a.balance?.current != null && (
                    <span className="muted small block">{money(a.balance.current)} now</span>
                  )}
                </span>
              </label>
            ))}
            {scope === 'household' && linked.size > 0 && (
              <p className="muted small">
                Everyone in {household?.name ?? 'the household'} will see the balance of the
                accounts you link.
              </p>
            )}
          </fieldset>
        )}
        {othersLinked.length > 0 && (
          <p className="muted small">
            Also counting {othersLinked.map((a) => `${a.owner}’s ${accountLabel(a)}`).join(', ')}.
          </p>
        )}
        {!useAccounts && (
          <label className="field">
            Saved so far
            <input
              inputMode="decimal"
              value={saved}
              placeholder="$0"
              onChange={(e) => setSaved(e.target.value)}
            />
            {!balancesOn && (
              <span className="muted small">Turn on balances in Settings to follow an account instead.</span>
            )}
          </label>
        )}
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy || !valid}>
            {busy ? 'Saving…' : goal ? 'Save goal' : 'Create goal'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
