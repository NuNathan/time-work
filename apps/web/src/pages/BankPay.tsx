import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import {
  cadenceLabel,
  incomeSources,
  matchesRule,
  otherIncome,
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
import { useSubmit } from '../submit';
import { Empty, ErrorText, Field, Icon, Panel } from '../ui';
import { useViewer } from '../viewer';

type Rule = FunctionReturnType<typeof api.bank.payRules>[number];
type RuleData = Rule['rule'];
type Kind = RuleData['kind'];

// What the deposits are. Whether tax was already taken off is a separate choice.
const kinds: { value: Kind; label: string; note: string }[] = [
  {
    value: 'pay',
    label: 'Pay',
    note: 'Paycheques, or payments for contract, freelance or gig work.',
  },
  { value: 'tips', label: 'Tips', note: 'Cash or card tips, deposited by you or paid out to you.' },
  { value: 'bonus', label: 'Bonus', note: 'A one-time payment, such as a holiday bonus.' },
  {
    value: 'other',
    label: 'Other pay',
    note: 'Commission, an allowance or anything else from this job.',
  },
  {
    value: 'track',
    label: 'Just label them',
    note: 'Show these deposits as pay from this workplace without adding pay. Use this when your logged hours already cover it.',
  },
];
/** Like "Tips, before tax". */
const kindLabel = (r: Pick<RuleData, 'kind' | 'afterTax'>) =>
  r.kind === 'track'
    ? 'Labelled as pay'
    : (kinds.find((k) => k.value === r.kind)?.label ?? 'Pay') +
      (r.afterTax ? ', after tax' : ', before tax');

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

export function Pay({
  overview,
  openSettings,
}: {
  overview: BankOverview;
  openSettings: () => void;
}) {
  const on = overview.settings.pay;
  const rules = useQuery(api.bank.payRules, on ? {} : 'skip');
  const { txns, accounts, loading, today } = useSpendingTransactions(180, on);
  const { data } = usePersonData();
  const workplaces = data.workplaces.filter((w) => !w.archived);
  const [editing, setEditing] = useState<{
    source?: IncomeSource;
    // From the other money coming in, which is more often paid without tax.
    other?: boolean;
    rule?: Rule;
    // Just created here; it may not be in the synced list yet.
    workplace?: Workplace;
  } | null>(null);
  const [creating, setCreating] = useState<{ source?: IncomeSource; other?: boolean } | null>(
    null,
  );
  const [showOther, setShowOther] = useState(false);
  const [search, setSearch] = useState('');
  const [otherLimit, setOtherLimit] = useState(8);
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
  const others = otherIncome(txns, today).filter((s) => !ruled(s));
  const query = search.trim().toLowerCase();
  const shownOthers = query
    ? others.filter((s) => s.name.toLowerCase().includes(query) || s.key.includes(query))
    : others;
  const sourceRow = (s: IncomeSource, other = false) => (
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
      <button className="button quiet small" onClick={() => setCreating({ source: s, other })}>
        <Icon name="plus" size={15} /> Create a new workplace
      </button>
      {workplaces.length > 0 && (
        <button className="button small" onClick={() => setEditing({ source: s, other })}>
          Match to a workplace
        </button>
      )}
    </div>
  );
  // Grouped by workplace, so one with several sources reads together.
  const sortedRules = [...rules].sort((a, b) =>
    (places.get(a.rule.workplaceId)?.name ?? '').localeCompare(
      places.get(b.rule.workplaceId)?.name ?? '',
    ),
  );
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
      <Panel
        title="Pay rules"
        note="A workplace can have as many as it needs, like paycheques after tax and cash tips before tax."
      >
        {!rules.length ? (
          <p className="muted">
            No rules yet. Pick a deposit below to say which workplace it’s from and how to count it.
          </p>
        ) : (
          <div className="list">
            {sortedRules.map((r) => {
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
                      {kindLabel(r.rule)}, at {place?.name ?? 'a deleted workplace'}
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
      </Panel>
      <Panel title="Deposits found" note="Last six months">
        {!open.length ? (
          <p className="muted">
            {sources.length
              ? 'Every pay deposit found has a rule.'
              : 'No pay or cash deposits found yet. Right after connecting, the bank can take a few minutes to send transactions.'}
          </p>
        ) : (
          <div className="list">{open.map((s) => sourceRow(s))}</div>
        )}
        <p className="muted small">
          Timework looks for payroll and cash deposits. Paid through PayPal, e-transfer or another
          way? Find it under Other money in.
        </p>
      </Panel>
      <Panel title="Other money in" note="Last six months">
        {!showOther ? (
          <>
            <p className="muted">
              Payment apps like PayPal, e-transfers and other deposits that aren’t clearly pay. If
              some of them are from work, match them to a workplace like a paycheque.
            </p>
            <div>
              <button className="button secondary small" onClick={() => setShowOther(true)}>
                Show other money in{others.length ? ` (${others.length})` : ''}
              </button>
            </div>
          </>
        ) : !others.length ? (
          <p className="muted">No other money came in over the last six months.</p>
        ) : (
          <>
            <Field label="Search">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="e.g. PayPal"
              />
            </Field>
            {!shownOthers.length ? (
              <p className="muted small">Nothing matches “{search.trim()}”.</p>
            ) : (
              <div className="list">
                {shownOthers.slice(0, otherLimit).map((s) => sourceRow(s, true))}
              </div>
            )}
            {shownOthers.length > otherLimit && (
              <div>
                <button
                  className="button secondary small"
                  onClick={() => setOtherLimit(otherLimit + 20)}
                >
                  Show more
                </button>
              </div>
            )}
            <p className="muted small">
              A rule adds every deposit from that source, so if some aren’t pay, delete those
              entries under My work. Transfers from your own savings and loans, interest and store
              refunds aren’t listed.
            </p>
          </>
        )}
      </Panel>
      {creating && (
        <WorkplaceDialog
          initialName={creating.source?.kind === 'source' ? creating.source.name : undefined}
          onClose={() => setCreating(null)}
          onSaved={(workplace) => {
            // Straight on to matching the deposit to it.
            if (creating.source)
              setEditing({ source: creating.source, other: creating.other, workplace });
          }}
        />
      )}
      {editing && (editing.workplace || workplaces.length > 0) && (
        <RuleDialog
          source={editing.source}
          other={editing.other}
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
  other = false,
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
  /** The source is from the other money coming in, not a payroll deposit. */
  other?: boolean;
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
    // Payments through apps like PayPal usually have no tax taken off.
    afterTax: source!.kind !== 'cash' && !other,
    perYear: source!.cadence ? perYear[source!.cadence] : 26,
    from: `${today.slice(0, 4)}-01-01`,
  };
  const sourceAccount = rule?.rule.accountId ?? source?.accountId;
  const [workplaceId, setWorkplaceId] = useState(base.workplaceId);
  const [kindValue, setKind] = useState<Kind>(base.kind);
  const [taxTaken, setTaxTaken] = useState(base.afterTax);
  const [perYearValue, setPerYear] = useState(base.perYear);
  const [from, setFrom] = useState(base.from);
  const [onlyAccount, setOnlyAccount] = useState(!!base.accountId);
  const { busy, error, run } = useSubmit();
  const kind = kinds.find((k) => k.value === kindValue) ?? kinds[0];
  const place = workplaces.find((w) => w.id === workplaceId) ?? workplaces[0];
  const paysHourly =
    place.hourlyRate !== null || hourly.has(place.id) || (place.hoursEntries?.length ?? 0) > 0;
  const account = accounts.find((a) => a.id === sourceAccount);
  const selfEmployed = employmentOf(place) === 'self';
  // Self-employed work has nothing withheld, so its deposits are before tax.
  const afterTax = taxTaken && !selfEmployed && kind.value !== 'track';
  // After-tax paycheques and bonuses are worked back to pay before tax, unless
  // the workplace records take-home pay. Other after-tax deposits are kept as
  // take-home pay (see importPay in convex/bankStore.ts).
  const grossed =
    afterTax && !place.takeHome && (kind.value === 'pay' || kind.value === 'bonus');
  const { people } = useViewer();
  const province = people[0]?.province ?? 'AB';
  // A worked example from this source's usual deposit.
  const sample = typical;
  const sampleGross =
    sample && grossed
      ? grossUp(sample, perYearValue, province, employmentOf(place), Number(today.slice(0, 4)))
      : null;
  const next = {
    workplaceId: place.id,
    kind: kind.value,
    afterTax,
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
    await run(async () => {
      await save({
        ...(rule ? { id: rule.id } : {}),
        rule: {
          match: base.match,
          name: base.name,
          ...(onlyAccount && sourceAccount
            ? { accountId: sourceAccount as Id<'bankAccounts'> }
            : {}),
          workplaceId: place.id,
          kind: kind.value,
          afterTax,
          perYear: perYearValue,
          from,
        },
      });
      onClose();
    });
  }

  return (
    <Dialog title={`Match ${base.name}`} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <Field label="Workplace">
          <select value={place.id} onChange={(e) => setWorkplaceId(e.target.value)}>
            {workplaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </Field>
        <fieldset className="choices">
          <legend>These deposits are</legend>
          {kinds.map((k) => (
            <label key={k.value} className="choice">
              <input
                type="radio"
                name="kind"
                checked={kind.value === k.value}
                onChange={() => setKind(k.value)}
              />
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
        {kind.value !== 'track' &&
          (selfEmployed ? (
            <p className="muted small">
              {place.name} is self-employed work, so nothing is taken off before it reaches you.
              Deposits are added as they are, and Timework estimates the tax you owe on them.
            </p>
          ) : (
            <fieldset className="choices">
              <legend>When they reach your account</legend>
              <label className="choice">
                <input
                  type="radio"
                  name="tax"
                  checked={taxTaken}
                  onChange={() => setTaxTaken(true)}
                />
                <span>
                  <b>Tax was already taken off</b>
                  <span className="muted small block">
                    {grossed
                      ? 'Timework works out the pay before tax, so after the estimated tax your take-home matches the deposit.'
                      : 'Added as take-home pay: it counts as income, and its tax is estimated as already taken off, so it isn’t owed again.'}
                  </span>
                </span>
              </label>
              <label className="choice">
                <input
                  type="radio"
                  name="tax"
                  checked={!taxTaken}
                  onChange={() => setTaxTaken(false)}
                />
                <span>
                  <b>No tax was taken off</b>
                  <span className="muted small block">
                    Added before tax, as deposited, and Timework estimates the tax you owe on it
                    {place.takeHome ? `, even though ${place.name}’s other pay is take-home` : ''}.
                  </span>
                </span>
              </label>
            </fieldset>
          ))}
        {grossed && (
          <Field label="How often you’re paid">
            <select value={perYearValue} onChange={(e) => setPerYear(Number(e.target.value))}>
              {frequencies.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <span className="muted small">Used to estimate the tax taken off each paycheque.</span>
          </Field>
        )}
        {sampleGross !== null && (
          <p className="muted small">
            For example, a {moneyExact(sample)} deposit is added as {moneyExact(sampleGross)} of pay
            before tax. Your take-home from it stays {moneyExact(sample)}.
          </p>
        )}
        {kind.value !== 'track' && (
          <Field label="Add deposits from">
            <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
            <span className="muted small">
              Earlier deposits are left alone, so pay you entered yourself isn’t counted twice.
            </span>
          </Field>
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
        <ErrorText text={error} />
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
  const { busy, error, run } = useSubmit();
  const go = (removeEntries: boolean) =>
    run(async () => {
      await remove({ id: rule.id, removeEntries });
      onClose();
    });
  return (
    <Dialog title="Delete this rule?" onClose={onClose}>
      <div className="dialog-body">
        <p>
          New deposits from <b>{rule.rule.name}</b> won’t be added as pay.
          {rule.imported > 0 &&
            ` It has added ${rule.imported} pay entr${rule.imported === 1 ? 'y' : 'ies'}. Keep them, or delete them too?`}
        </p>
        <ErrorText text={error} />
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
