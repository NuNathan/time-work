import { useState, type ReactNode } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import {
  budgetCategoryFor,
  canRecategorize,
  spendingAccount,
  transactionName,
} from '@timework/core/bank';
import { CategoryChip, CategoryRules } from '../category-pick';
import {
  accountLabel,
  accountType,
  categoryLabel,
  shiftDay,
  useBankOverview,
  useToday,
  type BankAccount,
  type BankOverview,
  type BankSettings,
} from '../bank-data';
import { Dialog } from '../dialogs';
import { EditPlan, pct, rateLabel, rateNote, termsLine } from '../plan-edit';
import { usePlanModels, type Model } from '../plans-data';
import { dayLabel, money, moneyExact, percent } from '../format';
import { usePlaidLink } from '../plaid';
import { useSubmit } from '../submit';
import { Empty, ErrorText, Icon, type IconName, PageHead, Panel, Tabs } from '../ui';
import { useViewer } from '../viewer';
import { Pay } from './BankPay';

type View = 'accounts' | 'pay' | 'transactions' | 'settings';

export function Bank() {
  const overview = useBankOverview();
  const [view, setView] = useState<View>('accounts');
  const [connecting, setConnecting] = useState(false);

  if (overview === undefined) return <div className="page muted">Loading…</div>;
  return (
    <div className="page bank-page">
      <PageHead title="Banking">
        Your connected banks: balances, pay found in your deposits, and transactions. Plan with them
        on <a href="#/savings">Savings &amp; loans</a> and <a href="#/budget">Budget</a>.
      </PageHead>
      {!overview.configured ? (
        <p className="note-box">
          Bank connections aren’t set up on this server yet. Add Plaid keys to the backend to turn
          them on.
        </p>
      ) : !overview.items.length && !overview.allowed ? (
        <p className="note-box">Bank connections aren’t turned on for your account.</p>
      ) : !overview.items.length ? (
        <Intro onConnect={() => setConnecting(true)} sandbox={overview.sandbox} />
      ) : (
        <>
          <NeedsSignIn overview={overview} />
          <div className="bank-head">
            <Tabs
              label="Banking view"
              value={view}
              onChange={setView}
              options={[
                { value: 'accounts', label: 'Accounts' },
                { value: 'pay', label: 'Pay' },
                { value: 'transactions', label: 'Transactions' },
                { value: 'settings', label: 'Settings' },
              ]}
            />
            {overview.allowed && (
              <button className="button secondary small" onClick={() => setConnecting(true)}>
                <Icon name="plus" size={16} /> Connect a bank
              </button>
            )}
          </div>
          {view === 'accounts' && (
            <Accounts overview={overview} openSettings={() => setView('settings')} />
          )}
          {view === 'pay' && <Pay overview={overview} openSettings={() => setView('settings')} />}
          {view === 'transactions' && (
            <Transactions overview={overview} openSettings={() => setView('settings')} />
          )}
          {view === 'settings' && <Settings overview={overview} />}
        </>
      )}
      {connecting && overview.configured && overview.allowed && (
        <ConnectDialog
          initial={overview.chosen ? overview.settings : undefined}
          sandbox={overview.sandbox}
          onClose={() => setConnecting(false)}
        />
      )}
    </div>
  );
}

function Intro({ onConnect, sandbox }: { onConnect: () => void; sandbox: boolean }) {
  return (
    <section className="panel bank-intro">
      <div>
        <h2>Connect your bank</h2>
        <p className="muted">
          Timework uses Plaid to read your accounts. You sign in to your bank in Plaid’s window, so
          your bank password never reaches Timework. You choose what Timework can use, and you can
          change it or disconnect at any time.
        </p>
        <ul className="bank-points">
          <li>
            <b>Balances</b> for each account, and savings goals that track them
          </li>
          <li>
            <b>Transactions</b> to find your regular costs and fill in your budget
          </li>
          <li>
            <b>Pay</b> from your deposits, matched to your workplaces
          </li>
          <li>
            <b>Household transfers</b>, like rent sent to a roommate, to settle up shared costs
          </li>
        </ul>
        <button className="button" onClick={onConnect}>
          Connect a bank
        </button>
      </div>
      <Protection />
      {sandbox && <SandboxHint />}
    </section>
  );
}

function Protection() {
  return (
    <div className="bank-protect">
      <h3>How your bank data is protected</h3>
      <ul className="muted small">
        <li>
          Bank data is encrypted (AES-256) before it’s saved, with a key only the server holds.
        </li>
        <li>Timework only reads your accounts. It can’t move money.</li>
        <li>Turning something off deletes what was saved for it.</li>
        <li>Disconnecting a bank revokes Timework’s access at Plaid and deletes its data.</li>
      </ul>
    </div>
  );
}

function SandboxHint() {
  return (
    <div className="note-box bank-sandbox">
      <p>
        <b>Test mode (Plaid sandbox).</b> No real banks. In Plaid’s window, pick any bank and sign
        in with username <code>user_transactions_dynamic</code> and any password for realistic pay,
        bills and subscriptions. <code>user_good</code> / <code>pass_good</code> gives simpler data.
        If asked for a code, use <code>1234</code>.
      </p>
    </div>
  );
}

function NeedsSignIn({ overview }: { overview: BankOverview }) {
  const link = usePlaidLink();
  const stale = overview.items.filter((i) => i.status === 'relink');
  if (!stale.length) return null;
  return (
    <div className="note-box bank-alert" role="alert">
      {stale.map((item) => (
        <p key={item.id}>
          <b>{item.name}</b> needs you to sign in again to keep updating.{' '}
          <button
            className="button small"
            disabled={link.busy}
            onClick={() => void link.open({ item: item.id })}
          >
            Sign in again
          </button>
        </p>
      ))}
      <ErrorText text={link.error} />
    </div>
  );
}

type Feature = {
  key: keyof BankSettings;
  label: string;
  note: string;
  needs?: 'transactions';
  household?: boolean;
};
const features: Feature[] = [
  {
    key: 'balances',
    label: 'Balances',
    note: 'How much is in each account. Used for your accounts list and savings goals.',
  },
  {
    key: 'transactions',
    label: 'Transactions',
    note: 'What you spend and receive. Used to find regular costs and fill in your budget.',
  },
  {
    key: 'pay',
    label: 'Pay from deposits',
    note: 'Turns paycheques and cash deposits into pay at your workplaces, by rules you set.',
    needs: 'transactions',
  },
  {
    key: 'household',
    label: 'Household transfers',
    note: 'Matches money you send to or get from household members, like rent, to settle up. Members see only the matched transfers, not your other transactions.',
    needs: 'transactions',
    household: true,
  },
];

function FeatureChoices({
  value,
  onChange,
  hideLegend,
}: {
  value: BankSettings;
  onChange: (value: BankSettings) => void;
  hideLegend?: boolean;
}) {
  const { household } = useViewer();
  return (
    <fieldset className="choices">
      <legend className={hideLegend ? 'sr-only' : undefined}>What Timework can use</legend>
      {features
        .filter((f) => !f.household || household || value.household)
        .map((f) => {
          const blocked = f.needs === 'transactions' && !value.transactions;
          return (
            <label key={f.key} className={'choice' + (blocked ? ' disabled' : '')}>
              <input
                type="checkbox"
                checked={value[f.key] && !blocked}
                disabled={blocked}
                onChange={(e) => {
                  const next = { ...value, [f.key]: e.target.checked };
                  if (f.key === 'transactions' && !e.target.checked) {
                    next.pay = false;
                    next.household = false;
                  }
                  onChange(next);
                }}
              />
              <span>
                <b>{f.label}</b>
                <span className="muted small block">
                  {f.note}
                  {blocked && ' Needs transactions.'}
                </span>
              </span>
            </label>
          );
        })}
    </fieldset>
  );
}

function ConnectDialog({
  initial,
  sandbox,
  onClose,
}: {
  initial?: BankSettings;
  sandbox: boolean;
  onClose: () => void;
}) {
  const { household } = useViewer();
  const [settings, setSettings] = useState<BankSettings>(
    initial ?? { balances: true, transactions: true, pay: true, household: !!household },
  );
  const [step, setStep] = useState<'choose' | 'link' | 'done'>('choose');
  const link = usePlaidLink();
  const none = !settings.balances && !settings.transactions;

  async function go() {
    // Plaid's window can't be used while this dialog is open.
    setStep('link');
    const ok = await link.open({ settings });
    setStep(ok ? 'done' : 'choose');
  }

  if (step === 'link')
    return (
      <div className="bank-linking" role="status">
        {link.busy ? 'Waiting for your bank…' : 'Finishing up…'}
      </div>
    );
  return (
    <Dialog title={step === 'done' ? 'Bank connected' : 'Connect a bank'} onClose={onClose}>
      <div className="dialog-body">
        {step === 'done' ? (
          <>
            <p>
              Your bank is connected. Timework is fetching your accounts now
              {settings.transactions ? ', and your transactions over the next minute or two' : ''}.
            </p>
            <div className="dialog-actions">
              <span className="grow" />
              <button className="button" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Choose what Timework can use from this bank. You can change it later in Banking,
              Settings. It applies to all your connected banks.
            </p>
            <FeatureChoices value={settings} onChange={setSettings} />
            {household && settings.household && (
              <p className="muted small">
                Household transfers only work when the other members turn them on too.
              </p>
            )}
            {sandbox && <SandboxHint />}
            <ErrorText text={link.error} />
            <div className="dialog-actions">
              <span className="muted small">Next, sign in to your bank in Plaid’s window.</span>
              <span className="grow" />
              <button type="button" className="button quiet" onClick={onClose}>
                Cancel
              </button>
              <button className="button" disabled={none || link.busy} onClick={() => void go()}>
                Continue
              </button>
            </div>
            {none && <p className="error small">Choose balances, transactions or both.</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Off({
  title,
  children,
  openSettings,
}: {
  title: string;
  children: ReactNode;
  openSettings: () => void;
}) {
  return (
    <Empty title={title}>
      <p className="muted">{children}</p>
      <button className="button" onClick={openSettings}>
        Open settings
      </button>
    </Empty>
  );
}

const sum = (list: BankAccount[], pick: (a: BankAccount) => number | null) =>
  list.reduce((a, x) => a + (pick(x) ?? 0), 0);

// Each kind of account gets its own color, icon and numbers. Plaid's
// "current" balance is money you have in a bank account but money you owe on
// a card or loan, and "available" is what you can spend or still borrow.
type KindKey = 'depository' | 'credit' | 'loan' | 'investment' | 'other';
type Kind = {
  key: KindKey;
  title: string;
  icon: IconName;
  css: string;
  owe?: boolean;
  note?: string;
};
const kinds: Kind[] = [
  {
    key: 'depository',
    title: 'Bank accounts',
    icon: 'wallet',
    css: 'kind-cash',
    note: 'Available to spend leaves out pending purchases and holds.',
  },
  {
    key: 'credit',
    title: 'Credit cards',
    icon: 'card',
    css: 'kind-credit',
    owe: true,
    note: 'Owed is the card’s balance. Available is how much more you can put on it.',
  },
  {
    key: 'loan',
    title: 'Loans and lines of credit',
    icon: 'loan',
    css: 'kind-loan',
    owe: true,
    note: 'Owed is what’s left to pay back.',
  },
  { key: 'investment', title: 'Investments', icon: 'trend', css: 'kind-invest' },
  { key: 'other', title: 'Other accounts', icon: 'bank', css: 'kind-other' },
];
const kindOf = (type: string): KindKey =>
  type === 'depository' || type === 'credit' || type === 'loan' || type === 'investment'
    ? type
    : 'other';
const amount = (n: number | null | undefined) => (n == null ? '—' : moneyExact(n));
// A line of credit can be drawn on again; other loans only go down.
const revolving = (a: BankAccount) => /line of credit|heloc/i.test(a.subtype ?? '');

function AccountTile({
  kind,
  a,
  model,
  onEdit,
}: {
  kind: Kind;
  a: BankAccount;
  model: Model | undefined;
  onEdit: () => void;
}) {
  const b = a.balance;
  const used =
    kind.key === 'credit' && b?.limit ? Math.min(1, Math.max(0, (b.current ?? 0) / b.limit)) : null;
  const creditLeft =
    b?.available ?? (b?.limit != null && b.current != null ? b.limit - b.current : null);
  return (
    <article className="account-tile">
      <div className="account-tile-head">
        <b>{a.name}</b>
        <span className="muted small">
          {a.mask ? `••${a.mask} · ` : ''}
          {accountType(a)}
        </span>
        {model?.retirement && <span className="retire-pill">Retirement</span>}
      </div>
      <div className="account-tile-figure">
        <span className="num">{amount(b?.current)}</span>
        <span className="muted small">
          {kind.owe ? 'owed' : kind.key === 'investment' ? 'value' : 'balance'}
        </span>
      </div>
      {kind.key === 'depository' && b?.available != null && b.available !== b.current && (
        <p className="small muted">{moneyExact(b.available)} available to spend</p>
      )}
      {kind.key === 'credit' && (
        <div className="account-tile-use">
          {used !== null && (
            <div
              className={'meter' + (used > 0.7 ? ' over' : '')}
              role="img"
              aria-label={`${percent(used, 0)} of the limit used`}
            >
              <span style={{ width: `${Math.max(2, used * 100)}%` }} />
            </div>
          )}
          <p className="small muted">
            {used !== null && `${percent(used, 0)} of ${money(b!.limit!)} used · `}
            {creditLeft != null ? `${money(creditLeft)} available` : ''}
          </p>
        </div>
      )}
      {kind.key === 'loan' && revolving(a) && b?.available != null && (
        <p className="small muted">{money(b.available)} you can still borrow</p>
      )}
      {model && (
        <div className="account-tile-rate">
          <span className="small">
            <span className="muted">{rateLabel(model)} </span>
            <b className="num">{pct(model.rate)}</b>
            <span className="muted"> · {rateNote[model.rateFrom]}</span>
          </span>
          <button
            className="link-button small"
            onClick={onEdit}
            aria-label={`${model.rateFrom === 'set' ? 'Change' : 'Set'} the rate for ${a.name}`}
          >
            {model.rateFrom === 'set' ? 'Change' : 'Set'}
          </button>
        </div>
      )}
      {model && termsLine(model) && <p className="small muted">{termsLine(model)}</p>}
      {(kind.key === 'loan' || kind.key === 'credit' || model?.tracked) && (
        <a className="account-tile-link small" href="#/savings">
          {kind.owe ? 'See when it’s paid off' : 'See how it could grow'}
          <Icon name="right" size={14} />
        </a>
      )}
    </article>
  );
}

function Accounts({
  overview,
  openSettings,
}: {
  overview: BankOverview;
  openSettings: () => void;
}) {
  const accounts = useQuery(api.bank.accounts, {});
  const { byAccount } = usePlanModels();
  const [editing, setEditing] = useState<string | null>(null);
  const editModel = editing ? byAccount.get(editing) : undefined;
  if (!overview.settings.balances)
    return (
      <Off title="Balances are off" openSettings={openSettings}>
        Turn on balances to see how much is in each account and to track savings goals with them.
      </Off>
    );
  if (!accounts) return <p className="muted">Loading accounts…</p>;
  if (!accounts.length)
    return <p className="muted">Fetching your accounts… This takes a moment.</p>;
  const groups = kinds
    .map((kind) => {
      const rows = accounts.filter((a) => kindOf(a.type) === kind.key);
      return { kind, rows, total: sum(rows, (a) => a.balance?.current ?? null) };
    })
    .filter((g) => g.rows.length);
  const updated = Math.min(...accounts.map((a) => a.balanceAt ?? Infinity));
  const banks = new Set(accounts.map((a) => a.item)).size;

  return (
    <>
      {groups.map(({ kind, rows, total }) => (
        <section key={kind.key} className={'kind-panel ' + kind.css}>
          <header className="kind-head">
            <span className="kind-badge">
              <Icon name={kind.icon} size={20} />
            </span>
            <div className="grow">
              <h2>{kind.title}</h2>
              <span className="muted small">
                {rows.length} account{rows.length === 1 ? '' : 's'}
                {banks > 1 && ` at ${[...new Set(rows.map((a) => a.bank))].join(', ')}`}
              </span>
            </div>
            <div className="kind-total">
              <span className="num">{money(total)}</span>
              <span className="small muted">{kind.owe ? 'owed' : 'total'}</span>
            </div>
          </header>
          <div className="kind-tiles">
            {rows.map((a) => (
              <AccountTile
                key={a.id}
                kind={kind}
                a={a}
                model={byAccount.get(a.id)}
                onEdit={() => setEditing(a.id)}
              />
            ))}
          </div>
          {kind.note && <p className="muted small kind-note">{kind.note}</p>}
        </section>
      ))}
      <p className="muted small">
        {Number.isFinite(updated)
          ? `Updated ${new Date(updated).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}`
          : 'Not updated yet'}
        {' · '}Balances update every few hours. Banks report rates for loans and credit cards; for
        savings and investments, set the rate yourself.
      </p>
      {editModel && <EditPlan m={editModel} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Transactions grouped by day, newest day first, keeping each day's order. */
function byDay<T extends { day: string }>(list: T[]) {
  const days = new Map<string, T[]>();
  for (const t of list) days.set(t.day, [...(days.get(t.day) ?? []), t]);
  return [...days.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}

// A soft tint per spending category, so a list of payees can be scanned by kind.
const badgeTints = [
  ['#ece8ff', '#4b2fc0'],
  ['#dff1ef', '#16706a'],
  ['#fdeedd', '#a6580f'],
  ['#fbe3ea', '#a8324f'],
  ['#e2eefa', '#225f93'],
  ['#e9f2df', '#4c7a24'],
  ['#f3e6f8', '#7c3596'],
];
function badgeColor(category: string | null | undefined) {
  let h = 0;
  for (const c of category ?? '') h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [background, color] = badgeTints[h % badgeTints.length];
  return { background, color };
}

function Transactions({
  overview,
  openSettings,
}: {
  overview: BankOverview;
  openSettings: () => void;
}) {
  const today = useToday();
  const [days, setDays] = useState(30);
  const on = overview.settings.transactions;
  const txns = useQuery(
    api.bank.transactions,
    on ? { from: shiftDay(today, -days), to: today } : 'skip',
  );
  const accounts = useQuery(api.bank.accounts, on ? {} : 'skip');
  if (!on)
    return (
      <Off title="Transactions are off" openSettings={openSettings}>
        Turn on transactions to see them here, find your regular costs and fill in your budget.
      </Off>
    );
  if (!txns || !accounts) return <p className="muted">Loading transactions…</p>;
  const names = new Map(accounts.map((a) => [a.id as string, a]));
  const shown = txns.filter((t) => {
    const a = names.get(t.accountId);
    return !a || spendingAccount(a.type);
  });
  return (
    <>
      <CategoryRules />
      <Panel title={<>Last {days} days</>} note="Bank and credit card accounts">
        {!shown.length ? (
          <p className="muted">
            No transactions yet. Right after connecting, the bank can take a few minutes to send them.
          </p>
        ) : (
          <div className="txn-days">
            {byDay(shown).map(([day, list]) => {
              const out = list.reduce((a, t) => a + Math.max(0, t.amount), 0);
              return (
                <section key={day} className="txn-day" aria-label={dayLabel(day)}>
                  <h3 className="txn-day-head">
                    <span>
                      {day === today
                        ? 'Today'
                        : day === shiftDay(today, -1)
                          ? 'Yesterday'
                          : dayLabel(day)}
                    </span>
                    {out > 0 && <span className="num">{moneyExact(out)} out</span>}
                  </h3>
                  <div className="list bank-txns">
                    {list.map((t) => {
                      const name = transactionName(t);
                      return (
                        <div key={t.id}>
                          <span
                            className="txn-badge"
                            style={badgeColor(budgetCategoryFor(t) ?? t.category)}
                            aria-hidden="true"
                          >
                            {name.trim().charAt(0).toUpperCase()}
                          </span>
                          <span className="grow">
                            <b>{name}</b>
                            {t.pending && <span className="pill">Pending</span>}
                            <span className="muted small block">
                              {canRecategorize(t) ? (
                                <CategoryChip txn={t} />
                              ) : (
                                categoryLabel(t.category)
                              )}{' '}
                              ·{' '}
                              {names.get(t.accountId)
                                ? accountLabel(names.get(t.accountId)!)
                                : 'Account'}
                            </span>
                          </span>
                          <span className={'num txn-amount' + (t.amount < 0 ? ' in' : '')}>
                            {t.amount < 0 ? '+' + moneyExact(-t.amount) : moneyExact(t.amount)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
        {days < 360 && (
          <button className="button quiet small" onClick={() => setDays(days < 90 ? 90 : 365)}>
            Show {days < 90 ? '90 days' : 'the past year'}
          </button>
        )}
      </Panel>
    </>
  );
}

function Settings({ overview }: { overview: BankOverview }) {
  const update = useMutation(api.bank.updateSettings);
  const remove = useAction(api.plaid.removeBank);
  const link = usePlaidLink();
  const [draft, setDraft] = useState<BankSettings | null>(null);
  const { busy, error, run } = useSubmit();
  const [saved, setSaved] = useState(false);
  const [removing, setRemoving] = useState<Id<'plaidItems'> | null>(null);
  const value = draft ?? overview.settings;
  const turnsOff = (Object.keys(value) as (keyof BankSettings)[]).filter(
    (k) => overview.settings[k] && !value[k] && (k === 'balances' || k === 'transactions'),
  );

  async function save() {
    await run(async () => {
      await update({ settings: value });
      setDraft(null);
      setSaved(true);
    });
  }

  return (
    <div className="split bank-settings">
      <section className="panel">
        <h2>What Timework can use</h2>
        <FeatureChoices
          hideLegend
          value={value}
          onChange={(next) => {
            setDraft(next);
            setSaved(false);
          }}
        />
        {turnsOff.length > 0 && (
          <p className="note-box">
            Saving deletes the {turnsOff.join(' and ')} Timework stored. Pay entries already made
            from deposits stay.
          </p>
        )}
        <ErrorText text={error} />
        <div className="row">
          <button className="button" disabled={!draft || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          {draft && (
            <button className="button quiet" onClick={() => setDraft(null)}>
              Cancel
            </button>
          )}
          {saved && (
            <span className="muted small" role="status">
              Saved
            </span>
          )}
        </div>
      </section>
      <section className="panel">
        <h2>Connected banks</h2>
        <div className="list">
          {overview.items.map((item) => (
            <div key={item.id}>
              <span className="grow">
                <b>{item.name}</b>
                <span className="muted small block">
                  {item.accounts} account{item.accounts === 1 ? '' : 's'}
                  {item.syncedAt &&
                    ` · Updated ${new Date(item.syncedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' })}`}
                </span>
              </span>
              {item.status === 'relink' && (
                <button
                  className="button small"
                  disabled={link.busy}
                  onClick={() => void link.open({ item: item.id })}
                >
                  Sign in again
                </button>
              )}
              {item.status === 'error' && <span className="pill warn">Couldn’t update</span>}
              <button className="button quiet small" onClick={() => setRemoving(item.id)}>
                Disconnect
              </button>
            </div>
          ))}
        </div>
        <ErrorText text={link.error} />
        <Protection />
      </section>
      {removing && (
        <Dialog title="Disconnect this bank?" onClose={() => setRemoving(null)}>
          <form
            className="dialog-body"
            onSubmit={async (e) => {
              e.preventDefault();
              await run(() => remove({ item: removing }));
              setRemoving(null);
            }}
          >
            <p>
              Timework’s access is revoked at Plaid, and the accounts, balances and transactions
              saved from {overview.items.find((i) => i.id === removing)?.name ?? 'this bank'} are
              deleted. Pay entries made from its deposits stay.
            </p>
            <div className="dialog-actions">
              <span className="grow" />
              <button type="button" className="button quiet" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button className="button danger" disabled={busy}>
                {busy ? 'Disconnecting…' : 'Disconnect'}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
