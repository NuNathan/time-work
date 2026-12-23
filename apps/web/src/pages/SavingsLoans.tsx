import { useState, type CSSProperties } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import { transactionName, type BankTxn } from '@timework/core/bank';
import { grow, monthAfter, monthsUntil, owedAfter, paidFrom } from '@timework/core/projection';
import { accountLabel, accountType, type BankAccount } from '../bank-data';
import { dayLabel, duration, money, moneyExact, monthLong, parseMoney } from '../format';
import {
  INFLATION,
  WITHDRAW,
  debtOutlook,
  payoffOf,
  retirementOutlook,
  usePlanModels,
  type Model,
} from '../plans-data';
import { EditPlan, pct, rateLabel, rateNote, termsLine } from '../plan-edit';
import { reason, useSubmit } from '../submit';
import { Empty, ErrorText, Field, Icon, type IconName, PageHead, Stat } from '../ui';
import { Goals } from './BankGoals';

export function SavingsLoans() {
  const data = usePlanModels();
  const [editing, setEditing] = useState<Model | null>(null);
  const { overview, models, today, retireOn, txns, accounts } = data;
  const goals = useQuery(api.goals.list, {});

  const head = (
    <PageHead title="Savings & loans">
      Plan ahead: when you’ll retire, your savings goals, how long your debts will take to pay off,
      and how your savings could grow.
    </PageHead>
  );
  if (data.loading) return <div className="page muted">Loading…</div>;
  const connected = !!overview?.configured && !!overview.items.length;
  const debts = models.filter((m) => m.kind === 'debt' && m.balance > 0);
  const savings = models.filter((m) => m.kind === 'savings');
  const names = new Map(accounts.map((a) => [a.id as string, a]));
  const goalsSection = (
    <section className="sl-section kind-cash">
      <SectionHead
        icon="savings"
        title="Savings goals"
        figure={goals ? String(goals.length) : ''}
        figureLabel={goals?.length === 1 ? 'goal' : 'goals'}
      >
        Targets like an emergency fund or a trip. Link the account you save in, or enter what you’ve
        saved.
      </SectionHead>
      <div className="sl-goals">
        <Goals balancesOn={data.balances} />
      </div>
    </section>
  );

  if (!connected || !data.balances)
    return (
      <div className="page sl-page">
        {head}
        <Retirement models={models} today={today} retireOn={retireOn} />
        {goalsSection}
        <Empty
          title={
            connected
              ? 'Turn on balances to see your loans and savings'
              : 'Connect a bank to see your loans and savings'
          }
        >
          <p className="muted">
            Payoff dates, interest and how your savings could grow all work from the balances of
            your loans, credit cards, savings and investments.
          </p>
          <a className="button" href="#/bank">
            Go to Banking
          </a>
        </Empty>
      </div>
    );

  return (
    <div className="page sl-page">
      {head}
      {!data.transactions && (
        <p className="note-box">
          Transactions are off, so payments, contributions and interest can’t be found for you. Set
          them on each account, or turn on transactions in Banking, Settings.
        </p>
      )}
      <Retirement models={models} today={today} retireOn={retireOn} />
      <section className="sl-section kind-loan">
        <SectionHead
          icon="loan"
          title="Loans and credit cards"
          figure={money(debts.reduce((a, m) => a + m.balance, 0))}
          figureLabel="owed"
        >
          <DebtSummary debts={debts} />
        </SectionHead>
        {!debts.length ? (
          <p className="muted sl-none">Nothing owed on your connected loans and cards.</p>
        ) : (
          <>
            {debts.length > 1 && <DebtStack debts={debts} />}
            <div className="sl-grid">
              {debts.map((m) => (
                <LoanCard
                  key={m.account.id}
                  m={m}
                  txns={txns}
                  names={names}
                  retireOn={retireOn}
                  today={today}
                  onEdit={() => setEditing(m)}
                />
              ))}
            </div>
          </>
        )}
        {data.transactions && <OutsidePayments models={models} txns={txns} names={names} />}
      </section>
      <section className="sl-section kind-invest">
        <SectionHead
          icon="trend"
          title="Savings and investments"
          figure={money(savings.reduce((a, m) => a + m.balance, 0))}
          figureLabel="saved"
        >
          {savings.length > 0 && (
            <span>Adding {money(savings.reduce((a, m) => a + m.monthly, 0))} a month</span>
          )}
        </SectionHead>
        {!savings.length ? (
          <p className="muted sl-none">
            No savings or investment accounts are connected. To count a chequing account here, set
            its interest rate or mark it as a retirement account on Banking.
          </p>
        ) : (
          <div className="sl-grid">
            {savings.map((m) => (
              <SavingsCard
                key={m.account.id}
                m={m}
                retireOn={retireOn}
                today={today}
                onEdit={() => setEditing(m)}
              />
            ))}
          </div>
        )}
      </section>
      {goalsSection}
      <p className="muted small">
        Projections compound interest monthly and assume the rate and monthly amount stay the same.
        What goes into savings each month comes from transfers into the account over the last four
        months; when there are none, from budget lines saving into it, then from your savings goals.
        Credit cards with no payment set are counted as paid off in full each month. Rates marked
        “from your bank” are what your bank reports for a loan or card; “estimated” rates come from
        the interest your bank charged or paid lately; “typical” rates are a rough guess for that
        kind of account until you set the real one. Retirement figures in today’s dollars assume{' '}
        {INFLATION}% inflation a year.
      </p>
      {editing && <EditPlan m={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SectionHead({
  icon,
  title,
  figure,
  figureLabel,
  children,
}: {
  icon: IconName;
  title: string;
  figure: string;
  figureLabel: string;
  children?: React.ReactNode;
}) {
  return (
    <header className="sl-section-head">
      <span className="kind-badge">
        <Icon name={icon} size={20} />
      </span>
      <div className="grow">
        <h2>{title}</h2>
        <div className="muted small">{children}</div>
      </div>
      <div className="kind-total">
        <span className="num">{figure}</span>
        <span className="small muted">{figureLabel}</span>
      </div>
    </header>
  );
}

/** Mix two hex colours: t = 0 gives a, 1 gives b. */
function mix(a: string, b: string, t: number) {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return (
    '#' +
    [0, 1, 2]
      .map((i) =>
        Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

/**
 * Every debt in one bar: each part as wide as what's owed on it and as dark
 * as its interest rate, so the biggest and the most expensive debts both
 * stand out before reading the cards.
 */
function DebtStack({ debts }: { debts: Model[] }) {
  const total = debts.reduce((a, m) => a + m.balance, 0) || 1;
  const sorted = [...debts].sort((a, b) => b.balance - a.balance);
  const tone = (rate: number) => mix('#f3d3a6', '#9b2c47', Math.min(1, rate / 25));
  return (
    <div className="debt-stack">
      <div
        className="debt-bar"
        role="img"
        aria-label={sorted
          .map((m) => `${accountLabel(m.account)}: ${money(m.balance)} at ${pct(m.rate)}`)
          .join(', ')}
      >
        {sorted.map((m) => {
          const share = m.balance / total;
          return (
            <span
              key={m.account.id}
              style={{
                flex: `${share} 1 0`,
                background: tone(m.rate),
                color: m.rate > 11 ? '#fff' : '#5a3410',
              }}
              title={`${accountLabel(m.account)}: ${money(m.balance)} at ${pct(m.rate)}`}
            >
              {share > 0.18 && (
                <>
                  <b>{m.account.name}</b> {money(m.balance)}
                </>
              )}
            </span>
          );
        })}
      </div>
      <ul className="debt-key">
        {sorted.map((m) => (
          <li key={m.account.id}>
            <i style={{ background: tone(m.rate) }} />
            <span className="grow">{m.account.name}</span>
            <span className="num">{money(m.balance)}</span>
            <span className="num muted">{pct(m.rate)}</span>
          </li>
        ))}
      </ul>
      <p className="muted small debt-legend">
        Width is what you owe. <span className="debt-scale" aria-hidden="true" /> Darker means a
        higher interest rate.
      </p>
    </div>
  );
}

function DebtSummary({ debts }: { debts: Model[] }) {
  if (!debts.length) return null;
  const d = debtOutlook(debts);
  return (
    <span>
      Paying {money(d.paying)} a month
      {d.unknown > 0
        ? ` · set the payment on ${d.unknown} account${d.unknown === 1 ? '' : 's'} to see when you’ll be debt-free`
        : d.never
          ? ' · some debts aren’t on track to be paid off'
          : d.last > 0
            ? ` · debt-free in ${duration(d.last)}`
            : ''}
    </span>
  );
}

/** Where a debt's monthly payment comes from, in a few words. */
function payingNote(m: Model) {
  if (m.monthlyFrom === 'set') return 'you set';
  if (m.monthlyFrom === 'minimum')
    return m.account.type === 'credit'
      ? 'your bank’s minimum payment'
      : 'the payment your bank lists';
  const a = m.activity;
  if (m.account.type === 'credit')
    return a.found.length
      ? `average of ${a.found.length} payment${a.found.length === 1 ? '' : 's'}`
      : 'none found';
  switch (a.pattern) {
    case 'once':
      return 'from 1 payment';
    case 'monthly':
    case 'weekly':
    case 'every 2 weeks':
    case 'twice a month':
      return `${a.pattern}, from ${a.found.length} payments`;
    case 'regular':
      return `from ${a.found.length} payments`;
    case 'irregular':
      return 'payments too irregular';
    default:
      return 'none found';
  }
}

function LoanCard({
  m,
  txns,
  names,
  retireOn,
  today,
  onEdit,
}: {
  m: Model;
  txns: BankTxn[];
  names: Map<string, BankAccount>;
  retireOn: string | null;
  today: string;
  onEdit: () => void;
}) {
  const [extra, setExtra] = useState('');
  const [showPayments, setShowPayments] = useState(false);
  const card = m.account.type === 'credit';
  const base = payoffOf(m);
  const more = parseMoney(extra) ?? 0;
  const faster = more > 0 ? payoffOf(m, more) : null;
  const atRetirement = retireOn
    ? owedAfter(m.balance, m.rate, m.monthly, monthsUntil(today, retireOn))
    : null;
  const payments = m.activity.found.slice(0, 6);
  const known = m.monthly > 0;

  return (
    <article className="sl-card">
      <div className="sl-card-head">
        <div className="grow">
          <h3>{accountLabel(m.account)}</h3>
          <span className="muted small">
            {m.account.bank} · {accountType(m.account)}
          </span>
        </div>
        <button className="button quiet small" onClick={onEdit}>
          <Icon name="edit" size={15} /> Edit
        </button>
      </div>
      <div className="sl-big">
        <span className="num">{moneyExact(m.balance)}</span>
        <span className="muted small">owed</span>
      </div>
      {termsLine(m) && <p className="sl-terms small">{termsLine(m)}, as your bank reports it.</p>}
      {m.paidInFull ? (
        <>
          <div className="sl-facts">
            <Stat
              className="sl-fact"
              label="Interest rate"
              value={pct(m.rate)}
              note={rateNote[m.rateFrom]}
            />
            <Stat
              className="sl-fact"
              label="You pay off"
              value={m.monthly > 0 ? `${money(m.monthly)}/mo` : 'In full'}
              note={
                m.monthly > 0 && m.activity.purchases > 0
                  ? `for about ${money(m.activity.purchases)} of purchases`
                  : 'each month'
              }
            />
          </div>
          <p className="sl-ok small">
            {m.activity.paidInFull
              ? 'You pay this card off in full each month, so it isn’t costing you interest. The balance is just this month’s purchases.'
              : 'Counted as paid off in full each month, so it isn’t costing you interest.'}{' '}
            If you carry a balance,{' '}
            <button className="link-button" onClick={onEdit}>
              set your monthly payment
            </button>{' '}
            to see when it’s paid off.
          </p>
        </>
      ) : (
        <>
          <div className="sl-facts">
            <Stat
              className="sl-fact"
              label="Interest rate"
              value={pct(m.rate)}
              note={rateNote[m.rateFrom]}
            />
            <Stat
              className="sl-fact"
              label="Paying"
              value={known ? `${money(m.monthly)}/mo` : '—'}
              note={payingNote(m)}
            />
            <Stat
              className="sl-fact"
              label="Paid off"
              value={
                !known
                  ? '—'
                  : base.months === null
                    ? 'Not on track'
                    : monthLong(monthAfter(today, base.months))
              }
              note={known && base.months !== null ? `in ${duration(base.months)}` : undefined}
            />
            <Stat
              className="sl-fact"
              label="Interest to go"
              value={known && base.interest !== null ? money(base.interest) : '—'}
            />
          </div>
          {!known ? (
            <p className="sl-warn small">
              {m.activity.pattern === 'irregular'
                ? `${m.activity.found.length} payments came in the last four months, too close together or too different to tell your usual payment.`
                : 'No payments were found in the last four months.'}{' '}
              <button className="link-button" onClick={onEdit}>
                Set your monthly payment
              </button>{' '}
              to see when it’s paid off.
            </p>
          ) : base.months === null ? (
            <p className="sl-warn small">
              At {money(m.monthly)} a month, interest of about {money((m.balance * m.rate) / 1200)}{' '}
              a month keeps up with what you pay, so this never gets paid off.
            </p>
          ) : null}
          {card && known && (
            <p className="muted small">Assumes you stop adding new purchases to this card.</p>
          )}
          {known && atRetirement !== null && atRetirement > 0 && (
            <p className="muted small">
              {moneyExact(atRetirement)} still owed when you retire in {monthLong(retireOn!)}.
            </p>
          )}
          {known && (
            <div className="sl-whatif">
              <Field label={<span className="small">Pay extra each month</span>}>
                <input
                  inputMode="decimal"
                  placeholder="$100"
                  value={extra}
                  onChange={(e) => setExtra(e.target.value)}
                  aria-label={`Extra monthly payment toward ${m.account.name}`}
                />
              </Field>
              {faster &&
                (faster.months === null ? (
                  <p className="small muted">Still not enough to get ahead of the interest.</p>
                ) : (
                  <p className="small">
                    Paid off in <b>{monthLong(monthAfter(today, faster.months))}</b>
                    {base.months !== null && base.months > faster.months && (
                      <>
                        , <b>{duration(base.months - faster.months)}</b> sooner, saving{' '}
                        <b className="good">
                          {money((base.interest ?? 0) - (faster.interest ?? 0))}
                        </b>{' '}
                        in interest
                      </>
                    )}
                    .
                  </p>
                ))}
            </div>
          )}
        </>
      )}
      {payments.length > 0 && (
        <div className="sl-payments">
          <button
            className="link-button small"
            aria-expanded={showPayments}
            onClick={() => setShowPayments(!showPayments)}
          >
            <Icon name={showPayments ? 'down' : 'right'} size={14} /> Recent payments (
            {m.activity.found.length})
          </button>
          {showPayments && (
            <ul>
              {payments.map((p) => {
                const from = paidFrom(p, txns);
                const account = from ? names.get(from.accountId) : null;
                return (
                  <li key={p.id}>
                    <span className="muted num">{dayLabel(p.day)}</span>
                    <span className="grow">
                      {account
                        ? `From ${accountLabel(account)}`
                        : 'From an account not connected here'}
                    </span>
                    <span className="num">{moneyExact(-p.amount)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * Loan payments leaving your accounts that don't land in a connected loan:
 * lenders and buy-now-pay-later apps Timework can't see into.
 */
function OutsidePayments({
  models,
  txns,
  names,
}: {
  models: Model[];
  txns: BankTxn[];
  names: Map<string, BankAccount>;
}) {
  const matched = new Set<string>();
  for (const m of models)
    if (m.kind === 'debt')
      for (const p of m.activity.found) {
        const from = paidFrom(p, txns);
        if (from) matched.add(from.id);
      }
  const groups = new Map<string, BankTxn[]>();
  for (const t of txns) {
    const account = names.get(t.accountId);
    if (!account || t.amount <= 0 || t.pending || matched.has(t.id)) continue;
    if (account.type !== 'depository') continue;
    if (!(t.category ?? '').startsWith('LOAN_PAYMENTS')) continue;
    const who = transactionName(t);
    groups.set(who, [...(groups.get(who) ?? []), t]);
  }
  if (!groups.size) return null;
  const rows = [...groups.entries()]
    .map(([who, list]) => ({
      who,
      count: list.length,
      total: list.reduce((a, t) => a + t.amount, 0),
      last: list.reduce((a, t) => (t.day > a ? t.day : a), ''),
    }))
    .sort((a, b) => b.total - a.total);
  return (
    <div className="sl-outside">
      <h3>Loan payments to accounts not connected here</h3>
      <p className="muted small">
        These left your bank accounts in the last four months as loan or card payments, but didn’t
        land in any loan or card you’ve connected. Connect that lender to track its payoff.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Paid to</th>
              <th className="r">Payments</th>
              <th className="r">Total</th>
              <th className="r">Last paid</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.who}>
                <td>{r.who}</td>
                <td className="r">{r.count}</td>
                <td className="r">{moneyExact(r.total)}</td>
                <td className="r">{dayLabel(r.last)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SavingsCard({
  m,
  retireOn,
  today,
  onEdit,
}: {
  m: Model;
  retireOn: string | null;
  today: string;
  onEdit: () => void;
}) {
  const save = useMutation(api.plans.savePlan);
  const [monthly, setMonthly] = useState('');
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const whatMonthly = parseMoney(monthly);
  const whatRate = rate.trim() === '' ? null : Number(rate.replace('%', ''));
  const trying = whatMonthly !== null || (whatRate !== null && Number.isFinite(whatRate));
  const altMonthly = whatMonthly ?? m.monthly;
  const altRate =
    whatRate !== null && Number.isFinite(whatRate) ? Math.min(50, Math.max(0, whatRate)) : m.rate;
  const horizons: { label: string; months: number }[] = [
    { label: 'In 1 year', months: 12 },
    { label: 'In 5 years', months: 60 },
  ];
  if (retireOn) {
    const months = monthsUntil(today, retireOn);
    if (months > 0) horizons.push({ label: `At retirement (${monthLong(retireOn)})`, months });
  }
  const investment = m.account.type === 'investment';

  async function toggleRetirement(on: boolean) {
    setError('');
    try {
      await save({ account: m.account.id, plan: { ...m.plan, retirement: on } });
    } catch (e) {
      setError(reason(e));
    }
  }

  return (
    <article className="sl-card">
      <div className="sl-card-head">
        <div className="grow">
          <h3>{accountLabel(m.account)}</h3>
          <span className="muted small">
            {m.account.bank} · {accountType(m.account)}
          </span>
          {m.retirement && <span className="retire-pill">Retirement</span>}
        </div>
        <button className="button quiet small" onClick={onEdit}>
          <Icon name="edit" size={15} /> Edit
        </button>
      </div>
      <div className="sl-big">
        <span className="num">{moneyExact(m.balance)}</span>
        <span className="muted small">{investment ? 'value' : 'saved'}</span>
      </div>
      <div className="sl-facts">
        <Stat
          className="sl-fact"
          label={rateLabel(m)}
          value={pct(m.rate)}
          note={rateNote[m.rateFrom]}
        />
        <Stat
          className="sl-fact"
          label="Adding"
          value={m.monthly > 0 ? `${money(m.monthly)}/mo` : '—'}
          note={
            m.monthlyFrom === 'found'
              ? 'transfers in, last 4 months'
              : m.monthlyFrom === 'budget'
                ? 'planned in your budget'
                : m.monthlyFrom === 'goals'
                  ? 'planned by your savings goals'
                  : 'no transfers in lately'
          }
        />
      </div>
      <table className="sl-project">
        <thead>
          <tr>
            <th />
            <th className="r">At this pace</th>
            {trying && <th className="r">What if</th>}
          </tr>
        </thead>
        <tbody>
          {horizons.map((h) => (
            <tr key={h.label}>
              <td className="muted">{h.label}</td>
              <td className="r num">{money(grow(m.balance, m.rate, m.monthly, h.months))}</td>
              {trying && (
                <td className="r num what">
                  {money(grow(m.balance, altRate, altMonthly, h.months))}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="sl-whatif two">
        <Field label={<span className="small">What if I added a month</span>}>
          <input
            inputMode="decimal"
            placeholder={money(m.monthly)}
            value={monthly}
            onChange={(e) => setMonthly(e.target.value)}
          />
        </Field>
        <Field label={<span className="small">at a rate of</span>}>
          <input
            inputMode="decimal"
            placeholder={pct(m.rate)}
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </Field>
      </div>
      <label className="choice sl-retire-toggle">
        <input
          type="checkbox"
          checked={m.retirement}
          onChange={(e) => void toggleRetirement(e.target.checked)}
        />
        <span>Count toward retirement</span>
      </label>
      <ErrorText text={error} />
    </article>
  );
}

function Retirement({
  models,
  today,
  retireOn,
}: {
  models: Model[];
  today: string;
  retireOn: string | null;
}) {
  const setRetirement = useMutation(api.plans.setRetirement);
  const [editing, setEditing] = useState(false);
  const [month, setMonth] = useState(retireOn ?? '');
  const { busy, error, run } = useSubmit();
  const outlook = retirementOutlook(models, today, retireOn);
  const included = models.filter((m) => m.kind === 'savings' && m.retirement);

  async function submit(value: string | null) {
    await run(async () => {
      await setRetirement({ retireOn: value });
      setEditing(false);
    });
  }

  const form = (
    <form
      className="row sl-retire-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (month) void submit(month);
      }}
    >
      <label className="field inline">
        <span>I plan to retire in</span>
        <input
          type="month"
          value={month}
          min={today.slice(0, 7)}
          onChange={(e) => setMonth(e.target.value)}
          required
        />
      </label>
      <button className="button small" disabled={busy || !month}>
        Save
      </button>
      {retireOn && (
        <>
          <button type="button" className="button quiet small" onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button type="button" className="button quiet small" onClick={() => void submit(null)}>
            Clear
          </button>
        </>
      )}
    </form>
  );

  if (!retireOn)
    return (
      <section className="sl-retire">
        <div className="sl-retire-intro">
          <span className="kind-badge">
            <Icon name="retire" size={22} />
          </span>
          <div className="grow">
            <h2>When do you want to retire?</h2>
            <p className="small">
              Set a month and every projection here shows where you’ll be by then: your savings,
              what they’d pay you each month, and any debt left.
            </p>
          </div>
        </div>
        {form}
        <ErrorText text={error} />
      </section>
    );

  const { months, total, real, income, owed, now, adding, debts, unknownDebts } = outlook!;

  return (
    <section className="sl-retire">
      <div className="sl-retire-intro">
        <span className="kind-badge">
          <Icon name="retire" size={22} />
        </span>
        <div className="grow">
          <span className="small sl-eyebrow">Retirement</span>
          <h2>
            {monthLong(retireOn)}
            <span className="sl-retire-in"> · {months > 0 ? `in ${duration(months)}` : 'now'}</span>
          </h2>
        </div>
        {!editing && (
          <button
            className="button small sl-on-dark"
            onClick={() => {
              setMonth(retireOn);
              setEditing(true);
            }}
          >
            Change
          </button>
        )}
      </div>
      {editing && form}
      <ErrorText text={error} />
      <div className="sl-retire-stats">
        <div>
          <span className="small">Projected savings</span>
          <b className="num">{money(total)}</b>
          <span className="small">
            from {money(now)} now, adding {money(adding)} a month
          </span>
        </div>
        <div>
          <span className="small">In today’s dollars</span>
          <b className="num">{money(real)}</b>
          <span className="small">what it would buy now</span>
        </div>
        <div>
          <span className="small">Monthly income</span>
          <b className="num">{money(income)}</b>
          <span className="small">drawing {WITHDRAW * 100}% a year, in today’s dollars</span>
        </div>
        <div>
          <span className="small">Debt left</span>
          <b className="num">{owed > 0.5 ? money(owed) : 'None'}</b>
          <span className="small">
            {owed > 0.5 ? 'at your current payments' : 'paid off by then'}
            {unknownDebts > 0 && `, leaving out ${unknownDebts} with no payment set`}
          </span>
        </div>
      </div>
      <Projection included={included} debts={debts} months={months} today={today} />
      <p className="small sl-retire-foot">
        {included.length
          ? `Counting ${included.map((m) => m.account.name).join(', ')}. Choose which accounts count on each one below.`
          : 'No accounts count toward retirement yet. Turn on “Count toward retirement” on your savings below, or mark any account as a retirement account on Banking.'}
      </p>
    </section>
  );
}

/** Savings and debt, year by year, until retirement. */
function Projection({
  included,
  debts,
  months,
  today,
}: {
  included: Model[];
  debts: Model[];
  months: number;
  today: string;
}) {
  if (months < 12 || (!included.length && !debts.length)) return null;
  const years = Math.ceil(months / 12);
  const points = Array.from({ length: years + 1 }, (_, y) => {
    const at = Math.min(months, y * 12);
    return {
      year: Number(today.slice(0, 4)) + y,
      saved: included.reduce((a, m) => a + grow(m.balance, m.rate, m.monthly, at), 0),
      owed: debts.reduce((a, m) => a + owedAfter(m.balance, m.rate, m.monthly, at), 0),
    };
  });
  const top = Math.max(1, ...points.map((p) => Math.max(p.saved, p.owed)));
  const W = 640;
  const H = 150;
  const x = (i: number) => (i / years) * W;
  const y = (v: number) => H - (v / top) * (H - 10);
  const line = (pick: (p: (typeof points)[number]) => number) =>
    points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(pick(p)).toFixed(1)}`).join('');
  const area = `${line((p) => p.saved)}L${W},${H}L0,${H}Z`;
  const label = `Savings grow from ${money(points[0].saved)} to ${money(points[years].saved)} by ${points[years].year}; debt goes from ${money(points[0].owed)} to ${money(points[years].owed)}.`;
  return (
    <figure className="sl-chart" style={{ '--h': `${H}px` } as CSSProperties}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label}>
        <path d={area} className="saved-area" />
        <path d={line((p) => p.saved)} className="saved-line" />
        {debts.length > 0 && <path d={line((p) => p.owed)} className="owed-line" />}
      </svg>
      <figcaption className="small">
        <span>{points[0].year}</span>
        <span className="sl-key">
          <i className="saved" /> Savings
          {debts.length > 0 && (
            <>
              <i className="owed" /> Debt
            </>
          )}
        </span>
        <span>{points[years].year}</span>
      </figcaption>
    </figure>
  );
}
