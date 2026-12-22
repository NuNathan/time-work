import { useState, type ReactNode } from 'react';
import type { Person } from '../data';
import { groupBy, inRange, total } from '@timework/core/ledger';
import { ScopeSelect } from '../scope-select';
import { useLedgers } from '../data';
import { LiveWork } from '../live';
import { hours, money, monthLong, monthRange, monthShort } from '../format';
import { ColumnChart, SegmentedBar, type Series } from '../charts';
import { Empty, Icon, PageHead, Panel, Select } from '../ui';
import { OverviewMoney } from './OverviewMoney';
import { scoped, useViewer } from '../viewer';
import { householdTax, periodRange, periods, seriesColors, type Period } from '../analysis';

export function Overview({ local = false }: { local?: boolean }) {
  const viewer = useViewer();
  const people = scoped(viewer);
  const { loaded, people: ledgers } = useLedgers(people, viewer.now);
  const [period, setPeriod] = useState<Period>('this-year');
  const together = people.length > 1;
  const all = ledgers.flatMap((p) => p.lines);
  const range = periodRange(period, viewer.now, all);
  const selected = ledgers.map((p) => ({
    ...p,
    lines: inRange(p.lines, range.from, range.to),
  }));
  const tagged = selected.flatMap((p, i) => p.lines.map((line) => ({ line, person: i })));
  const lines = tagged.map((t) => t.line);
  const sum = total(lines);
  const tax = period === '12-months' ? null : householdTax(selected);

  // Series: workplaces for one person, people for a household.
  const key = (t: (typeof tagged)[number]) =>
    together ? ledgers[t.person].person.userId : t.line.workplaceId;
  const series: Series[] = together
    ? ledgers.map((p, i) => ({
        key: p.person.userId,
        label: p.person.name,
        color: seriesColors[i % seriesColors.length],
      }))
    : (ledgers[0]?.data.workplaces ?? [])
        .filter((w) => lines.some((l) => l.workplaceId === w.id))
        .map((w) => ({ key: w.id, label: w.name, color: w.color }));
  const months = monthRange(range.from.slice(0, 7), range.to.slice(0, 7));
  const byMonth = new Map<string, Record<string, number>>();
  const hoursByMonth = new Map<string, number>();
  for (const t of tagged) {
    const m = t.line.day.slice(0, 7);
    const row = byMonth.get(m) ?? {};
    row[key(t)] = (row[key(t)] ?? 0) + t.line.amount;
    byMonth.set(m, row);
    hoursByMonth.set(m, (hoursByMonth.get(m) ?? 0) + t.line.hours);
  }
  const spansYears = months.length > 12;
  const columns = months.map((m) => ({
    key: m,
    label: spansYears && m.endsWith('-01') ? m.slice(0, 4) : spansYears ? '' : monthShort(m),
    title: monthLong(m),
    values: byMonth.get(m) ?? {},
  }));

  const rows = selected
    .flatMap(({ person, data, lines }) =>
      [...groupBy(lines, (l) => l.workplaceId)].map(([id, t]) => {
        const wp = data.workplaces.find((w) => w.id === id);
        return {
          id,
          name: wp?.name ?? 'Removed workplace',
          color: wp?.color ?? '#9690AA',
          who: person,
          href: wp ? `#/workplaces/${id}` : undefined,
          t,
        };
      }),
    )
    .sort((a, b) => b.t.earnings - a.t.earnings);
  const sources = (
    [
      { key: 'wages', label: 'Hourly pay', color: '#6243D9', ink: '#fff' },
      { key: 'salary', label: 'Salary', color: '#257de0', ink: '#fff' },
      { key: 'self', label: 'Self-employment', color: '#168C83', ink: '#fff' },
      { key: 'tips', label: 'Tips', color: '#f47230', ink: '#241F3D' },
      { key: 'bonus', label: 'Bonuses', color: '#ee7fac', ink: '#241F3D' },
      { key: 'other', label: 'Other pay', color: '#f2a600', ink: '#241F3D' },
    ] as const
  ).filter((s) => sum[s.key] > 0);
  // A salary or fee without hours must not inflate another job’s hourly average.
  const payWithoutHours = rows.reduce((amount, { t }) => amount + (t.hours ? 0 : t.earnings), 0);
  const average = sum.hours ? money((sum.earnings - payWithoutHours) / sum.hours) : '—';

  return (
    <div className="page">
      <PageHead title="Overview">
        {local
          ? 'Your hours and earnings across all workplaces.'
          : 'Where you stand: your money, this month’s budget, your plans, and what you’ve earned.'}
      </PageHead>
      {!local && <OverviewMoney />}
      {!local && (
        <h2 className="overview-section">
          <Icon name="clock" size={18} /> Work and pay
          <span className="muted small">
            {together
              ? 'Everyone in your household, added together. Taxes are estimated for each person on their own income.'
              : 'Your hours and earnings across all workplaces.'}
          </span>
        </h2>
      )}
      <div className="filters">
        <ScopeSelect />
        <Select label="Period" value={period} options={periods} onChange={setPeriod} />
      </div>
      {!loaded && <p className="muted">Loading logged work…</p>}
      {loaded && <LiveWork people={ledgers} />}
      {loaded && !all.length ? (
        <Empty title="Nothing logged yet">
          <p className="muted">
            Clock in, log hours or add tips on the <a href="#/work">My work</a> page.
          </p>
        </Empty>
      ) : (
        loaded && (
          <>
            <PayStub
              title={range.label}
              who={together ? `${people.length} people` : people[0]?.name}
              sum={sum}
              tax={tax}
              average={average}
              hoursOnlySome={payWithoutHours > 0}
            />

            <Panel
              title="Pay and hours by month"
              note={`${money(sum.earnings)} · ${hours(sum.hours)}`}
            >
              <ColumnChart
                columns={columns}
                series={series}
                format={money}
                axisLabel="Pay"
                height={300}
                line={{
                  label: 'Hours',
                  values: months.map((m) => hoursByMonth.get(m) ?? 0),
                  format: hours,
                  tick: (v) => String(Math.round(v)),
                  color: '#27204B',
                }}
                caption={`Pay and hours worked by month, ${range.label.toLowerCase()}`}
              />
              {sum.hours === 0 && (
                <p className="muted small">
                  No hours logged in this period. Hours you log on My work show as the line.
                </p>
              )}
            </Panel>

            <WorkplaceTable
              rows={rows}
              sources={sources}
              sum={sum}
              average={average}
              together={together}
              onOpen={(r) => {
                viewer.setScope(r.who.userId);
                window.location.hash = r.href!;
              }}
            />

            {sources.length > 0 && (
              <Panel title="Where your pay comes from" note={`${money(sum.earnings)} gross`}>
                <SegmentedBar
                  parts={sources.map((s) => ({
                    label: s.label + ' ' + money(sum[s.key]),
                    value: sum[s.key],
                    color: s.color,
                    ink: s.ink,
                  }))}
                />
                {sum.directTips > 0 && (
                  <p className="muted small">
                    {money(sum.directTips)} in employee tips was paid directly. These tips count
                    toward income.
                  </p>
                )}
              </Panel>
            )}
          </>
        )
      )}
    </div>
  );
}

type Totals = ReturnType<typeof total>;
type Source = { key: keyof Totals; label: string; color: string; ink: string };
type WorkplaceRow = {
  id: string;
  name: string;
  color: string;
  who: Person;
  href?: string;
  t: Totals;
};

function StubLine({ label, op, children }: { label: string; op?: string; children: ReactNode }) {
  return (
    <div className="stub-line">
      <span className="label">{label}</span>
      <span className="value num">
        {op && <span className="op">{op}</span>}
        {children}
      </span>
    </div>
  );
}

/** Earnings for the period, laid out like a pay stub. */
function PayStub({
  title,
  who,
  sum,
  tax,
  average,
  hoursOnlySome,
}: {
  title: string;
  who?: string;
  sum: Totals;
  /** The whole estimate, the part likely taken off take-home pay, and the rest. */
  tax: { total: number; takenOff: number; owed: number } | null;
  average: string;
  /** Some pay has no hours, like a salary, so the average leaves it out. */
  hoursOnlySome: boolean;
}) {
  const extra = sum.tips + sum.bonus + sum.other;
  return (
    <section className="stub" aria-label="Pay summary">
      <div className="stub-head">
        <h2>{title}</h2>
        <span className="muted small">{who}</span>
      </div>
      <div className="stub-lines">
        <div className="stub-line lead">
          <span className="label">Earned</span>
          <span className="value">{money(sum.earnings)}</span>
        </div>
        {tax !== null && (
          <>
            <div className="stub-line">
              <span className="label">Estimated tax and deductions</span>
              <span className="value num">
                {!tax.takenOff && <span className="op">−</span>}
                {money(tax.total)}
              </span>
              {tax.takenOff > 0 && (
                <span className="muted small">
                  ≈ {money(tax.takenOff)} already taken off take-home pay
                  {tax.owed > 0 && <>, {money(tax.owed)} still owed</>}
                </span>
              )}
            </div>
            <div className="stub-line">
              <span className="label">Take-home</span>
              <span className="value num">
                {!tax.takenOff && <span className="op">=</span>}
                {money(sum.earnings - tax.owed)}
              </span>
              {tax.takenOff > 0 && (
                <span className="muted small">
                  {tax.owed > 0 ? 'After setting aside what’s still owed' : 'What reached you'}
                </span>
              )}
            </div>
          </>
        )}
        {sum.hours > 0 && <StubLine label="Hours worked">{hours(sum.hours)}</StubLine>}
        {sum.hours > 0 && (
          <div className="stub-line">
            <span className="label">Average per hour</span>
            <span className="value num">{average}</span>
            {hoursOnlySome ? (
              <span className="muted small">Only workplaces with logged hours</span>
            ) : (
              extra > 0 &&
              !sum.self &&
              !sum.salary && (
                <span className="muted small">
                  {money(sum.wages / sum.hours)} before tips and extra
                </span>
              )
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** Hours and pay by workplace, with each one's share of the total. */
function WorkplaceTable({
  rows,
  sources,
  sum,
  average,
  together,
  onOpen,
}: {
  rows: WorkplaceRow[];
  sources: readonly Source[];
  sum: Totals;
  average: string;
  together: boolean;
  onOpen: (row: WorkplaceRow) => void;
}) {
  const top = rows[0]?.t.earnings || 1;
  return (
    <Panel title="By workplace">
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Workplace</th>
              <th className="r">Hours</th>
              {sources.map((s) => (
                <th key={s.key} className="r">
                  {s.label}
                </th>
              ))}
              <th className="r">Earned</th>
              <th className="r">Per hour</th>
              <th className="bar-cell">
                <span className="sr-only">Share</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.who.userId + '/' + r.id}
                className={r.href ? 'click-row' : undefined}
                onClick={() => r.href && onOpen(r)}
              >
                <td>
                  <i className="dot" style={{ background: r.color }} />
                  {r.href ? (
                    <a className="place-link" href={r.href}>
                      {r.name}
                    </a>
                  ) : (
                    r.name
                  )}
                  {together && <span className="muted small"> ({r.who.name})</span>}
                </td>
                <td className="r">{hours(r.t.hours)}</td>
                {sources.map((s) => (
                  <td key={s.key} className="r">
                    {r.t[s.key] ? money(r.t[s.key]) : '—'}
                  </td>
                ))}
                <td className="r">
                  <b>{money(r.t.earnings)}</b>
                </td>
                <td className="r">{r.t.hours ? money(r.t.earnings / r.t.hours) : '—'}</td>
                <td className="bar-cell">
                  <div className="meter" aria-hidden="true">
                    <span
                      style={{
                        width: `${(r.t.earnings / top) * 100}%`,
                        background: r.color,
                      }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          {rows.length > 1 && (
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="r">{hours(sum.hours)}</td>
                {sources.map((s) => (
                  <td key={s.key} className="r">
                    {money(sum[s.key])}
                  </td>
                ))}
                <td className="r">{money(sum.earnings)}</td>
                <td className="r">{average}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Panel>
  );
}
