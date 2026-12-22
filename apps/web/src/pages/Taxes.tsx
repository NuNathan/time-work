import { regions } from '@timework/core/profile';
import { useState } from 'react';
import { inRange } from '@timework/core/ledger';
import { taxWithTakeHome } from '@timework/core/taxes';
import { ScopeSelect } from '../scope-select';
import { useLedgers, type PersonLines } from '../data';
import { money, percent } from '../format';
import { SegmentedBar } from '../charts';
import { Empty, Field, PageHead, Panel, Select, Stat, Tabs } from '../ui';
import { scoped, useViewer } from '../viewer';
import { taxOn, yearElapsed } from '../analysis';
import { firstTaxYear } from '@timework/core/taxes';
import { HouseholdFiling } from '../household-tax';

type Estimate = Omit<NonNullable<ReturnType<typeof taxWithTakeHome>>, 'borrowed'>;

const yearLines = (p: PersonLines, year: number) =>
  inRange(p.lines, `${year}-01-01`, `${year}-12-31`);

type TaxPlans = { cpp: boolean; qpp: boolean };
const parts = (gross: number, t: Estimate, plans: TaxPlans) =>
  [
    { label: 'Take-home', value: t.netIncome, color: '#6243D9', ink: '#fff' },
    {
      label: 'Federal tax',
      value: t.federal,
      color: '#f47230',
      ink: '#241F3D',
    },
    {
      label: 'Provincial or territorial tax',
      value: t.provincial,
      color: '#257de0',
      ink: '#fff',
    },
    ...(plans.cpp ? [{ label: 'CPP', value: t.cpp, color: '#00b894', ink: '#241F3D' }] : []),
    ...(plans.qpp ? [{ label: 'QPP', value: t.qpp, color: '#168C83', ink: '#fff' }] : []),
    ...(plans.qpp ? [{ label: 'QPIP', value: t.qpip, color: '#D34C84', ink: '#fff' }] : []),
    { label: 'EI', value: t.ei, color: '#f2a600', ink: '#241F3D' },
  ].map((p) => ({ ...p, share: gross ? p.value / gross : 0 }));

function Breakdown({ gross, tax, plans }: { gross: number; tax: Estimate; plans: TaxPlans }) {
  const rows = parts(tax.payBeforeTax, tax, plans);
  return (
    <>
      <SegmentedBar parts={rows} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="r">Amount</th>
              <th className="r">Share of income</th>
            </tr>
          </thead>
          <tbody>
            {tax.takenOff > 0 ? (
              <>
                <tr>
                  <td>Income</td>
                  <td className="r">{money(gross)}</td>
                  <td className="r">{percent(gross / tax.payBeforeTax)}</td>
                </tr>
                <tr>
                  <td>Tax already taken off take-home pay (estimate)</td>
                  <td className="r">+{money(tax.takenOff)}</td>
                  <td className="r">{percent(tax.takenOff / tax.payBeforeTax)}</td>
                </tr>
                <tr className="strong">
                  <td>Pay before tax</td>
                  <td className="r">{money(tax.payBeforeTax)}</td>
                  <td className="r">100%</td>
                </tr>
              </>
            ) : (
              <tr>
                <td>Income</td>
                <td className="r">{money(gross)}</td>
                <td className="r">100%</td>
              </tr>
            )}
            {rows.slice(1).map((r) => (
              <tr key={r.label}>
                <td>
                  <i className="dot" style={{ background: r.color }} />
                  {r.label}
                </td>
                <td className="r">−{money(r.value)}</td>
                <td className="r">{percent(r.share)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Take-home</td>
              <td className="r">{money(tax.netIncome)}</td>
              <td className="r">{percent(rows[0].share)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

export function Taxes() {
  const viewer = useViewer();
  const people = scoped(viewer);
  const { loaded, people: ledgers } = useLedgers(people, viewer.now);
  const thisYear = new Date(viewer.now).getFullYear();
  // Every year from the first with tax tables. Newer years use the last known rates.
  const years = Array.from(
    { length: Math.max(1, thisYear - firstTaxYear + 1) },
    (_, i) => thisYear - i,
  );
  const [year, setYear] = useState<number | null>(years[0] ?? thisYear);
  const each = ledgers.map((p) => ({
    p,
    ...taxOn(year === null ? p.lines : yearLines(p, year), year, 1, p.person.province),
  }));
  const gross = each.reduce((a, e) => a + e.gross, 0);
  const totals = each.reduce(
    (a, e) => {
      if (!e.tax) return a;
      a.federal += e.tax.federal;
      a.provincial += e.tax.provincial;
      a.cpp += e.tax.cpp;
      a.qpp += e.tax.qpp;
      a.qpip += e.tax.qpip;
      a.ei += e.tax.ei;
      a.totalTax += e.tax.totalTax;
      a.netIncome += e.tax.netIncome;
      a.takenOff += e.tax.takenOff;
      a.owed += e.tax.owed;
      a.payBeforeTax += e.tax.payBeforeTax;
      return a;
    },
    {
      federal: 0,
      provincial: 0,
      cpp: 0,
      qpp: 0,
      qpip: 0,
      ei: 0,
      totalTax: 0,
      netIncome: 0,
      effectiveRate: 0,
      takenOff: 0,
      owed: 0,
      payBeforeTax: 0,
    },
  );
  totals.effectiveRate = totals.payBeforeTax ? totals.totalTax / totals.payBeforeTax : 0;
  const borrowed = new Map(
    each.flatMap((e) => e.tax?.borrowed ?? []).map((b) => [b.year, b.rates]),
  );
  const takeHome = each.reduce((a, e) => a + e.takeHome, 0);
  const direct = each.reduce((a, e) => a + e.direct, 0);
  const self = each.reduce((a, e) => a + e.self, 0);
  const noEi = each.reduce((a, e) => a + e.noEi, 0);
  const current = year === thisYear;
  const locations = [...new Set(people.map((p) => regions[p.province]))].join(', ');
  const elapsed = yearElapsed(thisYear, viewer.now);
  // Each person's pace, projected to the full year and estimated on its own.
  const projected = current
    ? each.reduce(
        (a, e) => {
          if (!e.gross || elapsed < 0.02) return a;
          const pace = taxOn(yearLines(e.p, thisYear), thisYear, 1 / elapsed, e.p.person.province);
          return {
            income: a.income + pace.gross,
            tax: a.tax + (pace.tax?.totalTax ?? 0),
            owed: a.owed + (pace.tax?.owed ?? 0),
          };
        },
        { income: 0, tax: 0, owed: 0 },
      )
    : null;

  return (
    <div className="page">
      <PageHead title="Taxes">
        {locations} · Estimated income tax and contributions on logged earnings. Each person’s
        current province or territory applies to all years. Estimates assume a single filer with
        basic credits who lives and works in the same province or territory.
      </PageHead>
      <div className="filters">
        <ScopeSelect />
        <Select
          label="Tax year"
          value={year === null ? 'all' : String(year)}
          options={[
            ...years.map((y) => ({ value: String(y), label: String(y) })),
            { value: 'all', label: 'All time' },
          ]}
          onChange={(v) => setYear(v === 'all' ? null : Number(v))}
        />
      </div>
      {!loaded ? (
        <p className="muted">Loading logged work…</p>
      ) : !gross ? (
        <Empty title={year === null ? 'No income logged yet' : `No income logged in ${year}`}>
          <p className="muted">Choose another year, or log work on the My work page.</p>
        </Empty>
      ) : each.some((e) => e.gross > 0 && !e.tax) ? (
        <>
          <Stat label="Income" value={money(gross)} />
          <p className="note-box">
            Tax can’t be estimated for this province or territory. Savings are based on income
            before tax.
          </p>
          <Savings gross={gross} net={null} />
        </>
      ) : (
        <>
          <div className="stats">
            <Stat
              label="Income"
              value={money(gross)}
              note={current ? 'So far this year' : undefined}
            />
            <Stat
              label="Estimated tax and deductions"
              value={money(totals.totalTax)}
              note={
                takeHome
                  ? `≈ ${money(totals.takenOff)} already taken off take-home pay`
                  : 'All of it on pay recorded before tax'
              }
            />
            <Stat
              className="stat owed"
              label="Estimated tax owed"
              value={money(totals.owed)}
              note="On pay recorded before tax"
            />
            <Stat
              label="Take-home"
              value={money(totals.netIncome)}
              note={takeHome ? 'After what’s owed' : undefined}
            />
            <Stat
              label="Effective rate"
              value={percent(totals.effectiveRate)}
              note={takeHome ? 'Of pay before tax' : undefined}
            />
          </div>
          {borrowed.size > 0 && (
            <p className="note-box">
              {[...borrowed]
                .sort((a, b) => a[0] - b[0])
                .map(([y, rates]) => `${y} is estimated with ${rates} rates`)
                .join('; ')}
              . Timework doesn’t have tax tables for{' '}
              {borrowed.size > 1 ? 'those years' : 'that year'} yet.
            </p>
          )}
          {takeHome > 0 && (
            <p className="note-box">
              {money(takeHome)} of your income is take-home pay, recorded after tax. The estimate
              includes ≈ {money(totals.takenOff)} that was likely taken off it before it reached
              you, worked out the way payroll withholds. Only what’s owed is still to pay. Your pay
              stubs or T4 show what was actually taken off. If it was much less, you’ll owe more
              when you file.
            </p>
          )}

          <Panel title="Where each dollar goes">
            <Breakdown
              gross={gross}
              tax={totals}
              plans={{
                cpp: each.some((e) => e.gross && e.p.person.province !== 'QC'),
                qpp: each.some((e) => e.gross && e.p.person.province === 'QC'),
              }}
            />
          </Panel>

          <Savings gross={totals.payBeforeTax} net={totals.netIncome} />

          {each.length > 1 && (
            <Panel title="By person" note="Each person is taxed on their own income.">
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th className="r">Income</th>
                      <th className="r">Tax and deductions</th>
                      <th className="r">Owed</th>
                      <th className="r">Take-home</th>
                      <th className="r">Effective rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {each.map((e) => (
                      <tr key={e.p.person.userId}>
                        <td>
                          {e.p.person.name} · {e.p.person.province}
                        </td>
                        <td className="r">{money(e.gross)}</td>
                        <td className="r">{money(e.tax?.totalTax ?? 0)}</td>
                        <td className="r owed">{money(e.tax?.owed ?? 0)}</td>
                        <td className="r">{money(e.tax?.netIncome ?? 0)}</td>
                        <td className="r">{percent(e.tax?.effectiveRate ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Household</td>
                      <td className="r">{money(gross)}</td>
                      <td className="r">{money(totals.totalTax)}</td>
                      <td className="r owed">{money(totals.owed)}</td>
                      <td className="r">{money(totals.netIncome)}</td>
                      <td className="r">{percent(totals.effectiveRate)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Panel>
          )}

          {projected && projected.income > 0 && (
            <Panel
              title="If you keep this pace"
              note={
                <>
                  {percent(elapsed, 0)} of {year} has passed
                </>
              }
            >
              <div className="stats">
                <Stat label={`Income for ${year}`} value={money(projected.income)} />
                <Stat label="Tax and deductions" value={money(projected.tax)} />
                <Stat
                  className="stat owed"
                  label="Set aside each month"
                  value={money(projected.owed / 12)}
                  note="For the tax owed on pay recorded before tax"
                />
              </div>
              <p className="muted small">
                This projection assumes the same pace for the rest of the year. Setting aside leaves
                out tax likely taken off take-home pay, but not tax payments you’ve made.
              </p>
            </Panel>
          )}
          {self > 0 && (
            <p className="note-box">
              {money(self)} in self-employment income is treated as net profit. This includes both
              portions of CPP or QPP where applicable. Business expenses, optional EI coverage and
              GST/HST are excluded.
            </p>
          )}
          {noEi > 0 && (
            <p className="note-box">
              {money(noEi)} came from jobs marked as exempt from EI. Check insurability with your
              employer.
            </p>
          )}
          {direct > 0 && (
            <p className="note-box">
              {money(direct)} in employee tips was paid directly. Direct tips are taxable. We assume
              Quebec tips are declared in a regulated establishment. Elsewhere we exclude direct
              tips from CPP and EI.
            </p>
          )}
          <HouseholdFiling year={year} />
          <p className="muted small">
            For planning only. Family benefits, personal deductions and some provincial credits and
            premiums are excluded.
          </p>
        </>
      )}
    </div>
  );
}

/** How much to set aside: a share of income before or after tax. */
function Savings({ gross, net }: { gross: number; net: number | null }) {
  const [text, setText] = useState('10');
  const [base, setBase] = useState<'gross' | 'net'>('net');
  const share = Number(text);
  const valid = /^\d{1,3}(\.\d{0,2})?$/.test(text.trim()) && share <= 100;
  const from = base === 'gross' || net === null ? gross : net;
  return (
    <Panel title="Savings" note="How much to put away from this period’s pay.">
      <div className="row savings">
        <Field label="Save (%)">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            inputMode="decimal"
            aria-invalid={!valid}
            style={{ width: 110 }}
          />
        </Field>
        {net !== null && (
          <div className="field">
            <span>Of</span>
            <Tabs
              label="Save from"
              value={base}
              onChange={setBase}
              options={[
                { value: 'net', label: 'Take-home' },
                { value: 'gross', label: 'Income before tax' },
              ]}
            />
          </div>
        )}
        <Stat
          label="To set aside"
          value={valid ? money((from * share) / 100) : '—'}
          note={`${valid ? text.trim() : '?'}% of ${money(from)}`}
        />
      </div>
      {!valid && <p className="error small">Enter a percentage from 0 to 100.</p>}
    </Panel>
  );
}
