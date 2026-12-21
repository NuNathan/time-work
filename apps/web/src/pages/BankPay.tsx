import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import {
  cadenceLabel,
  incomeSources,
  matchesRule,
  perYear,
  type IncomeSource,
} from '@timework/core/bank';
import { grossUp } from '@timework/core/bank';
import { employmentOf } from '@timework/core/employment';
import type { Workplace } from '@timework/core/types';
import {
  accountLabel,
  shiftDay,
  useSpendingTransactions,
  type BankAccount,
  type BankOverview,
} from '../bank-data';
import { usePersonData } from '../data';
import { Dialog, WorkplaceDialog } from '../dialogs';
import { dayLabel, money, moneyExact } from '../format';
import { reason } from '../records';
import { Empty, Icon } from '../ui';
import { useViewer } from '../viewer';

type Rule = FunctionReturnType<typeof api.bank.payRules>[number];
type RuleData = Rule['rule'];
type Kind = RuleData['kind'];

const kinds: { value: Kind; afterTax: boolean; label: string; note: string }[] = [
  {
    value: 'pay',
    afterTax: true,
    label: 'Paycheques, after tax',
    note: 'Tax and deductions are already taken off what lands in your account. Timework works out the pay before tax, so after the estimated tax your take-home matches the deposit.',
  },
  {
    value: 'pay',
    afterTax: false,
    label: 'Pay with no tax taken off',
    note: 'Contract, freelance or gig payments. Added as pay as deposited, and you owe the tax on it.',
  },
  { value: 'tips', afterTax: false, label: 'Tips', note: 'Cash or card tips you deposit yourself.' },
  { value: 'bonus', afterTax: true, label: 'Bonus', note: 'A bonus paid after tax.' },
  { value: 'other', afterTax: false, label: 'Other pay', note: 'Added as other pay, as deposited.' },
  {
    value: 'track',
    afterTax: false,
    label: 'Just label them',
    note: 'Show these deposits as pay from this workplace without adding pay. Use this when your logged hours already cover it.',
  },
];
const kindLabel = (r: Pick<RuleData, 'kind' | 'afterTax'>) =>
  kinds.find((k) => k.value === r.kind && (k.value !== 'pay' || k.afterTax === r.afterTax))?.label ??
  'Pay';

/** The middle deposit, rounded to cents. */
function usual(amounts: number[]) {
  if (!amounts.length) return 0;
  const sorted = [...amounts].sort((a, b) => a - b);
  return Math.round(sorted[sorted.length >> 1] * 100) / 100;
}

const frequencies = [
  { value: 52, label: 'Weekly' },
  { value: 26, label: 'Every two weeks' },
  { value: 24, label: 'Twice a month' },
  { value: 12, label: 'Monthly' },
  { value: 4, label: 'Every three months' },
  { value: 1, label: 'Yearly' },
];

export function Pay({ overview, openSettings }: { overview: BankOverview; openSettings: () => void }) {
  const on = overview.settings.pay;
  const rules = useQuery(api.bank.payRules, on ? {} : 'skip');
  const { txns, accounts, loading, today } = useSpendingTransactions(180, on);
  const { data } = usePersonData();
  const workplaces = data.workplaces.filter((w) => !w.archived);
  const [editing, setEditing] = useState<{
    source?: IncomeSource;
    rule?: Rule;
    // Just created here; it may not be in the synced list yet.
    workplace?: Workplace;
  } | null>(null);
  const [creating, setCreating] = useState<{ source?: IncomeSource } | null>(null);
  const [removing, setRemoving] = useState<Rule | null>(null);

  if (!on)
    return (
      <Empty title="Pay from deposits is off">
        <p className="muted">
          Turn it on to have paycheques and cash deposits added as pay at your workplaces, so you
          don’t have to enter them.
        </p>
        <button className="button" onClick={openSettings}>
          Open settings
        </button>
      </Empty>
    );
  if (!rules || loading) return <p className="muted">Loading deposits…</p>;
  const names = new Map(accounts.map((a) => [a.id as string, a]));
  const places = new Map(workplaces.map((w) => [w.id, w]));
  const sources = incomeSources(txns, today);
  const ruled = (s: IncomeSource) =>
    rules.some(
      (r) =>
        (r.rule.match.kind === 'cash' ? s.kind === 'cash' : r.rule.match.key === s.key) &&
        (!r.rule.accountId || r.rule.accountId === s.accountId),
    );
  const open = sources.filter((s) => !ruled(s));
  const deposits = (r: RuleData) =>
    txns.filter((t) => matchesRule(t, { ...r, from: shiftDay(today, -90) }));

  return (
    <>
      {!workplaces.length && (
        <div className="note-box">
          <p>
            Pay rules add deposits as pay at one of your workplaces. Create a workplace for a
            deposit below, or add one here.
          </p>
          <div>
            <button className="button small" onClick={() => setCreating({})}>
              <Icon name="plus" size={15} /> Create a new workplace
            </button>
          </div>
        </div>
      )}
      <section className="panel">
        <div className="panel-head">
          <h2>Pay rules</h2>
        </div>
        {!rules.length ? (
          <p className="muted">
            No rules yet. Pick a deposit below to say which workplace it’s from and how to count it.
          </p>
        ) : (
          <div className="list">
            {rules.map((r) => {
              const place = places.get(r.rule.workplaceId);
              const account = r.rule.accountId ? names.get(r.rule.accountId) : undefined;
              const recent = deposits(r.rule);
              return (
                <div key={r.id}>
                  {place && <i className="dot" style={{ background: place.color }} />}
                  <span className="grow">
                    <b>{r.rule.name}</b>
                    {account && <span className="muted"> into {accountLabel(account)}</span>}
                    <span className="muted small block">
                      {kindLabel(r.rule)} at {place?.name ?? 'a deleted workplace'}
                      {' · '}
                      {r.rule.kind === 'track'
                        ? `${recent.length} in the last 90 days`
                        : `${r.imported} added since ${dayLabel(r.rule.from)}, ${r.rule.from.slice(0, 4)}`}
                    </span>
                  </span>
                  <button className="button quiet small" onClick={() => setEditing({ rule: r })}>
                    <Icon name="edit" size={15} /> Edit
                  </button>
                  <button className="button quiet small" onClick={() => setRemoving(r)}>
                    Delete
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Deposits found</h2>
          <span className="muted small">Last six months</span>
        </div>
        {!open.length ? (
          <p className="muted">
            {sources.length
              ? 'Every pay deposit found has a rule.'
              : 'No pay or cash deposits found yet. Right after connecting, the bank can take a few minutes to send transactions.'}
          </p>
        ) : (
          <div className="list">
            {open.map((s) => (
              <div key={s.key + s.accountId}>
                <span className="grow">
                  <b>{s.name}</b>
                  {names.get(s.accountId) && (
                    <span className="muted"> into {accountLabel(names.get(s.accountId)!)}</span>
                  )}
                  <span className="muted small block">
                    {s.cadence ? cadenceLabel[s.cadence] + ', usually ' : 'Usually '}
                    {money(s.typical)} · {s.count} deposit{s.count === 1 ? '' : 's'}, last on{' '}
                    {dayLabel(s.lastDay)}
                  </span>
                </span>
                <button className="button quiet small" onClick={() => setCreating({ source: s })}>
                  <Icon name="plus" size={15} /> Create a new workplace
                </button>
                {workplaces.length > 0 && (
                  <button className="button small" onClick={() => setEditing({ source: s })}>
                    Match to a workplace
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="muted small">
          Timework looks for payroll and cash deposits. Transfers, including money from household
          members, are left out.
        </p>
      </section>
      {creating && (
        <WorkplaceDialog
          initialName={creating.source?.kind === 'source' ? creating.source.name : undefined}
          onClose={() => setCreating(null)}
          onSaved={(workplace) => {
            // Straight on to matching the deposit to it.
            if (creating.source) setEditing({ source: creating.source, workplace });
          }}
        />
      )}
      {editing && (editing.workplace || workplaces.length > 0) && (
        <RuleDialog
          source={editing.source}
          rule={editing.rule}
          workplaceId={editing.workplace?.id}
          typical={
            editing.source?.typical ??
            (editing.rule ? usual(deposits(editing.rule.rule).map((t) => -t.amount)) : 0)
          }
          workplaces={
            editing.workplace && !places.has(editing.workplace.id)
              ? [...workplaces, editing.workplace]
              : workplaces
          }
          hourly={new Set(data.tasks.map((t) => t.workplaceId))}
          accounts={accounts}
          today={today}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && <RemoveRule rule={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

function RuleDialog({
  source,
  rule,
  workplaceId: preset,
  typical,
  workplaces,
  hourly,
  accounts,
  today,
  onClose,
}: {
  source?: IncomeSource;
  rule?: Rule;
  /** Chosen to start, like a workplace just created for this deposit. */
  workplaceId?: string;
  /** A usual deposit from this source, for a worked example. */
  typical: number;
  workplaces: Workplace[];
  hourly: Set<string>;
  accounts: BankAccount[];
  today: string;
  onClose: () => void;
}) {
  const save = useMutation(api.bank.savePayRule);
  const base: RuleData = rule?.rule ?? {
    match: source!.kind === 'cash' ? { kind: 'cash' } : { kind: 'source', key: source!.key },
    name: source!.name,
    accountId: source!.kind === 'cash' ? (source!.accountId as Id<'bankAccounts'>) : undefined,
    workplaceId: preset ?? workplaces[0].id,
    kind: source!.kind === 'cash' ? 'tips' : 'pay',
    afterTax: source!.kind !== 'cash',
    perYear: source!.cadence ? perYear[source!.cadence] : 26,
    from: `${today.slice(0, 4)}-01-01`,
  };
  const sourceAccount = rule?.rule.accountId ?? source?.accountId;
  const [workplaceId, setWorkplaceId] = useState(base.workplaceId);
  const [choice, setChoice] = useState(
    Math.max(0, kinds.findIndex((k) => k.value === base.kind && (k.value !== 'pay' || k.afterTax === base.afterTax))),
  );
  const [perYearValue, setPerYear] = useState(base.perYear);
  const [from, setFrom] = useState(base.from);
  const [onlyAccount, setOnlyAccount] = useState(!!base.accountId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const kind = kinds[choice];
  const place = workplaces.find((w) => w.id === workplaceId) ?? workplaces[0];
  const paysHourly = place.hourlyRate !== null || hourly.has(place.id) || (place.hoursEntries?.length ?? 0) > 0;
  const account = accounts.find((a) => a.id === sourceAccount);
  const selfEmployed = employmentOf(place) === 'self';
  // Deposits are added as they are: nothing was withheld, or the workplace
  // records take-home pay.
  const asDeposited = selfEmployed || !!place.takeHome;
  const { people } = useViewer();
  const province = people[0]?.province ?? 'AB';
  // A worked example from this source's usual deposit.
  const sample = typical;
  const sampleGross =
    sample && kind.afterTax && !asDeposited && (kind.value === 'pay' || kind.value === 'bonus')
      ? grossUp(sample, perYearValue, province, employmentOf(place), Number(today.slice(0, 4)))
      : null;
  const next = {
    workplaceId: place.id,
    kind: kind.value,
    afterTax: kind.afterTax && !selfEmployed,
    perYear: perYearValue,
    from,
    accountId: onlyAccount && sourceAccount ? sourceAccount : null,
  };
  const redo =
    !!rule &&
    rule.imported > 0 &&
    (rule.rule.workplaceId !== next.workplaceId ||
      rule.rule.kind !== next.kind ||
      rule.rule.afterTax !== next.afterTax ||
      rule.rule.perYear !== next.perYear ||
      rule.rule.from !== next.from ||
      (rule.rule.accountId ?? null) !== next.accountId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await save({
        ...(rule ? { id: rule.id } : {}),
        rule: {
          match: base.match,
          name: base.name,
          ...(onlyAccount && sourceAccount ? { accountId: sourceAccount as Id<'bankAccounts'> } : {}),
          workplaceId: place.id,
          kind: kind.value,
          afterTax: kind.afterTax && !selfEmployed,
          perYear: perYearValue,
          from,
        },
      });
      onClose();
    } catch (err) {
      setError(reason(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Match ${base.name}`} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <label className="field">
          Workplace
          <select value={place.id} onChange={(e) => setWorkplaceId(e.target.value)}>
            {workplaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="choices">
          <legend>These deposits are</legend>
          {kinds.map((k, i) => (
            <label key={i} className="choice">
              <input type="radio" checked={choice === i} onChange={() => setChoice(i)} />
              <span>
                <b>{k.label}</b>
                <span className="muted small block">{k.note}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {kind.value === 'pay' && paysHourly && (
          <p className="note-box">
            {place.name} pays by the hour, and your logged hours already count as pay there. Adding
            paycheques too would count that pay twice. Choose “Just label them” unless you’ve
            stopped logging hours.
          </p>
        )}
        {kind.afterTax && asDeposited && (
          <p className="muted small">
            {place.takeHome
              ? `${place.name} records take-home pay, so deposits are added as they are and left out of the tax estimate.`
              : `${place.name} is self-employed work, so deposits are added as they are, with no tax estimate.`}
          </p>
        )}
        {kind.afterTax && !asDeposited && (
          <label className="field">
            How often you’re paid
            <select value={perYearValue} onChange={(e) => setPerYear(Number(e.target.value))}>
              {frequencies.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <span className="muted small">Used to estimate the tax taken off each paycheque.</span>
          </label>
        )}
        {sampleGross !== null && (
          <p className="muted small">
            For example, a {moneyExact(sample)} deposit is added as {moneyExact(sampleGross)} of pay
            before tax. Your take-home from it stays {moneyExact(sample)}.
          </p>
        )}
        {kind.value !== 'track' && (
          <label className="field">
            Add deposits from
            <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
            <span className="muted small">
              Earlier deposits are left alone, so pay you entered yourself isn’t counted twice.
            </span>
          </label>
        )}
        {account && (
          <label className="choice">
            <input
              type="checkbox"
              checked={onlyAccount}
              onChange={(e) => setOnlyAccount(e.target.checked)}
            />
            <span>Only deposits into {accountLabel(account)}</span>
          </label>
        )}
        {redo && (
          <p className="note-box">
            Saving redoes the {rule!.imported} pay entr{rule!.imported === 1 ? 'y' : 'ies'} this
            rule added, using these settings. Changes you made to those entries are replaced, and
            entries you deleted stay deleted.
          </p>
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
          <button className="button" disabled={busy}>
            {busy ? 'Saving…' : 'Save rule'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveRule({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const remove = useMutation(api.bank.removePayRule);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(removeEntries: boolean) {
    setBusy(true);
    try {
      await remove({ id: rule.id, removeEntries });
      onClose();
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Delete this rule?" onClose={onClose}>
      <div className="dialog-body">
        <p>
          New deposits from <b>{rule.rule.name}</b> won’t be added as pay.
          {rule.imported > 0 &&
            ` It has added ${rule.imported} pay entr${rule.imported === 1 ? 'y' : 'ies'}. Keep them, or delete them too?`}
        </p>
        {error && <p className="error small">{error}</p>}
        <div className="dialog-actions">
          <span className="grow" />
          <button className="button quiet" onClick={onClose}>
            Cancel
          </button>
          {rule.imported > 0 && (
            <button className="button secondary" disabled={busy} onClick={() => void go(true)}>
              Delete rule and entries
            </button>
          )}
          <button className="button danger" disabled={busy} onClick={() => void go(false)}>
            {rule.imported > 0 ? 'Delete rule, keep entries' : 'Delete rule'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
