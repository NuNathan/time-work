import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import tables from '@timework/core/tax-brackets.json';
import { inRange } from '@timework/core/ledger';
import { estimateTaxes } from '@timework/core/taxes';
import { useLedgers } from './data';
import { money, monthLong, monthOf, shiftMonth } from './format';
import { reason } from './records';
import { useViewer } from './viewer';

// How household members are related for tax. Couples (married or common-law)
// file as a couple for credits and benefits; roommates and other family file
// on their own. Shown on the Household page, and used for notes on Taxes.

type Info = NonNullable<FunctionReturnType<typeof api.householdTax.get>>;
type Pair = Info['pairs'][number];
type Kind = Pair['kind'];

const kindLabels: Record<Kind, string> = {
  married: 'Married',
  commonLaw: 'Common-law partners',
  roommates: 'Roommates',
  family: 'Family',
};
const couple = (k: Kind) => k === 'married' || k === 'commonLaw';
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const pairKey = (a: string, b: string) => [a, b].sort().join(':');

const guidance: Record<Kind, string> = {
  married:
    'You each file your own return and report your spouse’s net income. The GST/HST credit, Canada child benefit and some provincial credits use your combined income. One of you can claim the spousal amount if the other earns little, you can put medical expenses and donations on one return, and you can contribute to a spousal RRSP.',
  commonLaw:
    'The CRA treats common-law partners like spouses: you report each other’s net income, benefits use your combined income, and you can claim the spousal amount, pool medical expenses and donations, and use a spousal RRSP. You’re common-law once you’ve lived together for 12 months in a row, or sooner if you have a child together.',
  roommates:
    'Roommates file on their own and don’t report each other’s income. Each person claims only the rent they paid where their province has a rent credit, like Ontario’s Trillium Benefit or Manitoba’s renters credit, so keep a record of who paid what.',
  family:
    'Family members file on their own. A parent may be able to claim credits for a child or relative who depends on them, such as the Canada caregiver amount.',
};

export function HouseholdTaxSection() {
  const { household } = useViewer();
  const info = useQuery(api.householdTax.get, household ? {} : 'skip');
  const save = useMutation(api.householdTax.save);
  const [draft, setDraft] = useState<Info | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  if (!household || !info) return null;
  const members = household.members;
  const value = draft ?? info;
  const pairs: [typeof members[number], typeof members[number]][] = [];
  for (let i = 0; i < members.length; i++)
    for (let j = i + 1; j < members.length; j++) pairs.push([members[i], members[j]]);
  const find = (a: string, b: string) => value.pairs.find((p) => pairKey(p.a, p.b) === pairKey(a, b));
  const set = (a: Id<'users'>, b: Id<'users'>, patch: Partial<Pair> | null) => {
    const rest = value.pairs.filter((p) => pairKey(p.a, p.b) !== pairKey(a, b));
    const current = find(a, b);
    const next = patch === null ? rest : [...rest, { a, b, kind: 'roommates' as Kind, ...current, ...patch }];
    setDraft({ ...value, pairs: next });
    setSaved(false);
  };
  const kinds = [...new Set(value.pairs.map((p) => p.kind))];
  const thisMonth = monthOf(new Date());

  return (
    <section className="panel">
      <h2>Tax filing</h2>
      <p className="muted">
        How you’re related changes how you file. It doesn’t change the tax estimates, which treat
        each person as a single filer, but the Taxes page notes what it means for you.
      </p>
      <div className="list tax-pairs">
        {pairs.map(([a, b]) => {
          const p = find(a.userId, b.userId);
          return (
            <div key={a.userId + b.userId}>
              <span className="grow">
                <b>
                  {firstName(a.fullName)} and {firstName(b.fullName)}
                </b>
              </span>
              <select
                aria-label={`How ${a.fullName} and ${b.fullName} are related`}
                value={p?.kind ?? ''}
                onChange={(e) =>
                  set(a.userId, b.userId, e.target.value ? { kind: e.target.value as Kind } : null)
                }
              >
                <option value="">Not set</option>
                {(Object.keys(kindLabels) as Kind[]).map((k) => (
                  <option key={k} value={k}>
                    {kindLabels[k]}
                  </option>
                ))}
              </select>
              {p && couple(p.kind) && (
                <label className="field tax-since">
                  <span className="sr-only">Together since</span>
                  <input
                    type="month"
                    aria-label="Together since"
                    value={p.since ?? ''}
                    max={thisMonth}
                    onChange={(e) => set(a.userId, b.userId, { since: e.target.value || undefined })}
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>
      <label className="field" style={{ maxWidth: 260 }}>
        Children under 18 living here
        <input
          type="number"
          min={0}
          max={20}
          value={value.children}
          onChange={(e) => {
            setDraft({ ...value, children: Math.max(0, Math.min(20, Math.floor(Number(e.target.value) || 0))) });
            setSaved(false);
          }}
        />
      </label>
      {value.pairs.some(
        (p) => p.kind === 'commonLaw' && p.since && shiftMonth(p.since, 12) > thisMonth,
      ) && (
        <p className="note-box">
          You’ve lived together for less than 12 months, so you file as single until{' '}
          {monthLong(shiftMonth(value.pairs.find((p) => p.kind === 'commonLaw')!.since!, 12))}, unless
          you have a child together.
        </p>
      )}
      {kinds.map((k) => (
        <p key={k} className="muted small">
          <b>{kindLabels[k]}:</b> {guidance[k]}
        </p>
      ))}
      {value.children > 0 && (
        <p className="muted small">
          <b>Children:</b> The Canada child benefit is paid to the parent the child mainly lives
          with, based on family net income. Couples share one family income for it.
        </p>
      )}
      {error && <p className="error small">{error}</p>}
      <div className="row">
        <button
          className="button"
          disabled={!draft || busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await save({ pairs: value.pairs, children: value.children });
              setDraft(null);
              setSaved(true);
            } catch (e) {
              setError(reason(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {saved && (
          <span className="muted small" role="status">
            Saved
          </span>
        )}
      </div>
    </section>
  );
}

type Table = { personal: number; firstRate: number };

/** Notes on the Taxes page for couples and roommates in the household. */
export function HouseholdFiling({ year }: { year: number | null }) {
  const viewer = useViewer();
  const info = useQuery(api.householdTax.get, viewer.household ? {} : 'skip');
  const { people: ledgers } = useLedgers(viewer.people, viewer.now);
  if (!viewer.household || !info || !info.pairs.length) return null;
  const name = (id: string) => firstName(viewer.people.find((p) => p.userId === id)?.name ?? 'Member');
  const yearKey = String(year ?? new Date(viewer.now).getFullYear()) as keyof typeof tables;
  const table = tables[yearKey] as Table | undefined;
  const income = (id: string) => {
    const p = ledgers.find((l) => l.person.userId === id);
    if (!p || year === null) return null;
    return inRange(p.lines, `${year}-01-01`, `${year}-12-31`).reduce((a, l) => a + l.amount, 0);
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Filing as a household</h2>
        <a className="small" href="#/household">
          Change
        </a>
      </div>
      <div className="list">
        {info.pairs.map((p) => {
          const a = income(p.a);
          const b = income(p.b);
          let spousal: { claimer: string; partner: string; worth: number } | null = null;
          if (couple(p.kind) && table && a !== null && b !== null) {
            const [high, low, highIncome, lowIncome] = a >= b ? [p.a, p.b, a, b] : [p.b, p.a, b, a];
            // A non-refundable credit can't take tax below zero.
            const province = viewer.people.find((x) => x.userId === high)?.province ?? 'AB';
            const federal =
              estimateTaxes(new Map([[year!, highIncome]]), {}, province)?.federal ?? 0;
            const worth = Math.min(federal, table.firstRate * Math.max(0, table.personal - lowIncome));
            if (worth >= 50) spousal = { claimer: name(high), partner: name(low), worth };
          }
          return (
            <div key={p.a + p.b} className="block">
              <span className="grow">
                <b>
                  {name(p.a)} and {name(p.b)}
                </b>{' '}
                <span className="pill">{kindLabels[p.kind]}</span>
                <span className="muted small block">
                  {couple(p.kind)
                    ? 'File as a couple: report each other’s net income. Benefits like the GST/HST credit use your combined income.'
                    : 'File separately. Each person claims only what they paid, like their own share of rent.'}
                </span>
                {spousal && (
                  <span className="small block">
                    {spousal.claimer} may be able to claim the spousal amount for {spousal.partner},
                    worth up to about <b className="num">{money(spousal.worth)}</b> in federal tax for{' '}
                    {year}, based on logged pay. Provincial spousal amounts can add to it.
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      <p className="muted small">
        The estimates above still treat everyone as a single filer. Check the CRA’s rules before
        filing.
      </p>
    </section>
  );
}
