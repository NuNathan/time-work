import { useMemo, useState, type ReactNode } from 'react';
import { employmentLabel, employmentOf, employmentTypes } from '@timework/core/employment';
import { extraLabel, taxNote } from '@timework/core/extra';
import { dateLabel, lastDay } from '@timework/core/hours';
import { groupBy, ledger, total, type Line } from '@timework/core/ledger';
import { localFields, rateFor, sessionMs } from '@timework/core/time';
import type { ExtraPay, HoursEntry, Task, Workplace } from '@timework/core/types';
import { ScopeSelect } from '../scope-select';
import { ColumnChart } from '../charts';
import { usePersonData, type Person } from '../data';
import {
  ClockInDialog,
  DeleteDialog,
  ExtraDialog,
  HoursDialog,
  WorkplaceDialog,
  useSave,
} from '../dialogs';
import {
  dayLabel,
  hours,
  money,
  moneyExact,
  monthLong,
  monthOf,
  monthShort,
  shiftMonth,
} from '../format';
import { archiveChanges } from '../records';
import { TimerList } from '../timers';
import { Empty, ErrorText, Icon, PageHead, Panel, Stat } from '../ui';
import { countsAsPay } from '@timework/core/pay-source';
import { usePerson, useViewer } from '../viewer';

// Workplaces: every job, its settings, and all the work logged there. Your own
// workplaces can be changed here, and the phone app picks the changes up when
// it syncs. Other household members' workplaces are shown read-only.

const time = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
const rateText = (rate: number | null | undefined) =>
  rate == null ? 'No rate' : moneyExact(rate) + ' an hour';
const tipsText = (w: Workplace) =>
  w.tips === 'direct' ? 'Paid to you' : w.tips === 'payroll' ? 'On your paycheque' : 'No tips';

export function Workplaces({ id }: { id?: string }) {
  const viewer = useViewer();
  const person = usePerson();
  const state = usePersonData(person.isMe ? undefined : person.userId);
  const lines = useMemo(() => ledger(state.data, viewer.now), [state.data, viewer.now]);
  const workplace = id ? state.data.workplaces.find((w) => w.id === id) : undefined;
  if (id && state.loaded && !workplace)
    return (
      <div className="page">
        <a className="back" href="#/workplaces">
          <Icon name="left" />
          All workplaces
        </a>
        <Empty title="This workplace isn’t here">
          <p className="muted">It may have been deleted, or it belongs to someone else.</p>
        </Empty>
      </div>
    );
  if (workplace)
    return (
      <Detail
        workplace={workplace}
        tasks={state.data.tasks}
        lines={lines.filter((l) => l.workplaceId === workplace.id)}
        person={person}
      />
    );
  return <List person={person} loaded={state.loaded} data={state.data} lines={lines} />;
}

function List({
  person,
  loaded,
  data,
  lines,
}: {
  person: Person;
  loaded: boolean;
  data: { workplaces: Workplace[]; tasks: Task[] };
  lines: Line[];
}) {
  const { now } = useViewer();
  const [adding, setAdding] = useState(false);
  const year = String(new Date(now).getFullYear());
  const allTime = groupBy(lines, (l) => l.workplaceId);
  const thisYear = groupBy(
    lines.filter((l) => l.day.startsWith(year)),
    (l) => l.workplaceId,
  );
  const last = new Map<string, string>();
  for (const l of lines) last.set(l.workplaceId, l.day); // Lines are sorted by day
  const running = new Set(
    data.tasks
      .filter((t) => t.timeLogs.some((l) => l.stoppedAt === null))
      .map((t) => t.workplaceId),
  );
  const active = data.workplaces.filter((w) => !w.archived);
  const archived = data.workplaces.filter((w) => w.archived);
  const table = (list: Workplace[]) => (
    <div className="table-wrap">
      <table className="places">
        <thead>
          <tr>
            <th>Workplace</th>
            <th>How you’re paid</th>
            <th className="r">Rate</th>
            <th className="r">Earned in {year}</th>
            <th className="r">All time</th>
            <th className="r">Last worked</th>
          </tr>
        </thead>
        <tbody>
          {list.map((w) => {
            const all = allTime.get(w.id);
            const day = last.get(w.id);
            return (
              <tr
                key={w.id}
                className="click-row"
                onClick={() => (window.location.hash = `#/workplaces/${w.id}`)}
              >
                <td>
                  <a className="place-link" href={`#/workplaces/${w.id}`}>
                    <i className="dot" style={{ background: w.color }} />
                    {w.name}
                  </a>
                  {running.has(w.id) && <span className="pill live-pill">Clocked in</span>}
                </td>
                <td>
                  {employmentLabel(w)}
                  {w.takeHome && <span className="muted small block">Take-home pay</span>}
                  {w.payFrom === 'bank' && (
                    <span className="muted small block">Pay from bank deposits</span>
                  )}
                </td>
                <td className="r">{w.hourlyRate == null ? '—' : moneyExact(w.hourlyRate)}</td>
                <td className="r">{money(thisYear.get(w.id)?.earnings ?? 0)}</td>
                <td className="r">
                  {money(all?.earnings ?? 0)}
                  <span className="muted small block">{hours(all?.hours ?? 0)}</span>
                </td>
                <td className="r">
                  {day
                    ? day.startsWith(year)
                      ? dayLabel(day)
                      : dayLabel(day) + ', ' + day.slice(0, 4)
                    : '—'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
  return (
    <div className="page">
      <PageHead title="Workplaces">
        {person.isMe
          ? 'Each job you track, how it pays, and everything you’ve logged there.'
          : `${person.name}’s workplaces. Only ${person.name} can change them.`}
      </PageHead>
      <div className="filters">
        <ScopeSelect allowHousehold={false} />
        {person.isMe && loaded && (
          <button className="button" onClick={() => setAdding(true)}>
            <Icon name="plus" />
            New workplace
          </button>
        )}
      </div>
      {!loaded ? (
        <p className="muted">Loading workplaces…</p>
      ) : !data.workplaces.length ? (
        <Empty title="No workplaces yet">
          <p className="muted">
            {person.isMe
              ? 'Add the places you work, with their pay and how they’re taxed.'
              : `${person.name} hasn’t added any workplaces.`}
          </p>
        </Empty>
      ) : (
        <>
          {active.length > 0 && (
            <Panel
              title="Active"
              note={active.length === 1 ? '1 workplace' : `${active.length} workplaces`}
            >
              {table(active)}
            </Panel>
          )}
          {archived.length > 0 && (
            <Panel title="Archived" note="Kept for your history and taxes.">
              {table(archived)}
            </Panel>
          )}
        </>
      )}
      {adding && (
        <WorkplaceDialog
          onClose={() => setAdding(false)}
          onSaved={(w) => (window.location.hash = `#/workplaces/${w.id}`)}
        />
      )}
    </div>
  );
}

// One row of past work: logged hours, a timed session, or extra pay.
type Item = {
  key: string;
  day: string; // Where it's listed: the last day of a weekly total
  order: number;
  title: string;
  detail: string;
  hours: number;
  amount: number;
  running?: boolean;
  task?: Task;
  hoursEntry?: HoursEntry;
  extra?: ExtraPay;
};

function items(w: Workplace, tasks: Task[], now: number): Item[] {
  const out: Item[] = [];
  for (const e of w.hoursEntries ?? [])
    out.push({
      key: 'h' + e.id,
      day: lastDay(e),
      order: 0,
      title: e.period === 'week' ? 'Hours for the week' : 'Hours',
      detail:
        (e.period === 'week' ? dateLabel(e) + ' · ' : '') +
        (e.hourlyRate == null ? 'No rate' : moneyExact(e.hourlyRate) + ' an hour'),
      hours: e.hours,
      amount: e.hours * (e.hourlyRate ?? 0),
      hoursEntry: e,
    });
  for (const e of w.extraPay ?? [])
    out.push({
      key: 'x' + e.id,
      day: e.day,
      order: 2,
      title: extraLabel(e),
      detail:
        (e.kind !== 'tips'
          ? w.employment === 'self'
            ? 'Self-employment'
            : extraLabel({ kind: e.kind })
          : e.direct
            ? 'Paid to you'
            : 'On your paycheque') + (taxNote(w, e) ? ' · ' + taxNote(w, e) : ''),
      hours: 0,
      amount: e.amount,
      extra: e,
    });
  for (const task of tasks)
    if (task.workplaceId === w.id)
      for (const log of task.timeLogs) {
        const ms = sessionMs(log, now);
        const running = log.stoppedAt === null;
        const start = localFields(log.startedAt).day;
        const end = localFields(log.stoppedAt ?? now).day;
        const rate = rateFor(task, log);
        out.push({
          key: 't' + task.id + log.startedAt,
          task,
          day: start,
          order: 1 - log.startedAt / 1e15,
          title: task.kind === 'shift' ? 'Shift' : task.name,
          detail:
            (running
              ? `Clocked in at ${time(log.startedAt)}`
              : `${time(log.startedAt)} to ${time(log.stoppedAt!)}${end !== start ? ', ' + dayLabel(end) : ''}`) +
            (log.manual ? ' · Added by hand' : '') +
            (rate == null ? ' · No rate' : ''),
          hours: ms / 3600000,
          amount: (ms / 3600000) * (rate ?? 0),
          running,
        });
      }
  return out.sort((a, b) => b.day.localeCompare(a.day) || a.order - b.order);
}

type EditDialog = { kind: 'hours'; entry?: HoursEntry } | { kind: 'extra'; entry?: ExtraPay };

function Detail({
  workplace: w,
  tasks,
  lines,
  person,
}: {
  workplace: Workplace;
  tasks: Task[];
  lines: Line[];
  person: Person;
}) {
  const { now } = useViewer();
  const [dialog, setDialog] = useState<null | { kind: 'edit' | 'delete' | 'clock' } | EditDialog>(
    null,
  );
  const [months, setMonths] = useState(2);
  const archiving = useSave();
  const editable = person.isMe;
  const canLog = editable && !w.archived;
  const close = () => setDialog(null);
  const sum = total(lines);
  const year = String(new Date(now).getFullYear());
  const yearSum = total(lines.filter((l) => l.day.startsWith(year)));
  const list = useMemo(() => items(w, tasks, now), [w, tasks, now]);
  const byMonth = new Map<string, Item[]>();
  for (const item of list) {
    const key = item.day.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), item]);
  }
  const monthSums = groupBy(lines, (l) => l.day.slice(0, 7));
  const shown = [...byMonth.keys()].slice(0, months);
  const running = list.some((i) => i.running);
  // Shifts and tasks still in use here. Ended ones are listed under past work.
  const timers = w.archived
    ? []
    : tasks.filter((t) => t.workplaceId === w.id && t.endedAt === null);
  const thisMonth = monthOf(new Date(now));
  const chartMonths = Array.from({ length: 12 }, (_, i) => shiftMonth(thisMonth, i - 11));
  const columns = chartMonths.map((m) => ({
    key: m,
    label: monthShort(m),
    title: monthLong(m),
    values: { earned: monthSums.get(m)?.earnings ?? 0 },
  }));

  return (
    <div className="page">
      <a className="back" href="#/workplaces">
        <Icon name="left" />
        All workplaces
      </a>
      <header className="page-head place-head">
        <div className="row">
          <i className="dot big" style={{ background: w.color }} />
          <h1>{w.name}</h1>
          {w.archived && <span className="pill">Archived</span>}
          {running && <span className="pill live-pill">Clocked in</span>}
        </div>
        <p className="muted">
          {employmentLabel(w)}
          {w.takeHome && ' · take-home pay'}
          {w.payFrom === 'bank' && ' · pay from bank deposits'} · {rateText(w.hourlyRate)}
          {w.weeklyHours ? ` · ${w.weeklyHours} hours a week` : ''}
          {!person.isMe && ` · ${person.name}’s workplace`}
        </p>
        {editable && (
          <div className="row">
            <button className="button secondary small" onClick={() => setDialog({ kind: 'edit' })}>
              Edit settings
            </button>
            <button
              className="button secondary small"
              disabled={archiving.busy}
              onClick={() => void archiving.run(archiveChanges(w, tasks, !w.archived))}
            >
              {w.archived ? 'Restore' : 'Archive'}
            </button>
            <button className="button danger small" onClick={() => setDialog({ kind: 'delete' })}>
              Delete
            </button>
          </div>
        )}
        <ErrorText text={archiving.error} />
      </header>

      {w.archived && (
        <p className="note-box">
          Archived workplaces keep their history and still count toward your totals and taxes.
          {editable && ' Restore it to log hours or clock in here again.'}
        </p>
      )}

      <div className="stats">
        <Stat label="Earned, all time" value={money(sum.earnings)} />
        <Stat label="Hours, all time" value={hours(sum.hours)} />
        <Stat label={`Earned in ${year}`} value={money(yearSum.earnings)} />
        <Stat
          label="Average per hour"
          value={sum.hours ? money(sum.earnings / sum.hours) : '—'}
          note={
            sum.hours && sum.tips + sum.bonus + sum.other > 0
              ? 'Including tips and extra pay'
              : undefined
          }
        />
      </div>

      {(canLog || timers.length > 0) && (
        <Panel
          title="Shifts and tasks"
          action={
            canLog && (
              <button className="button small" onClick={() => setDialog({ kind: 'clock' })}>
                <Icon name="clock" />
                Clock in
              </button>
            )
          }
        >
          {timers.length ? (
            <TimerList tasks={timers} places={[w]} editable={canLog} showPlace={false} />
          ) : (
            <p className="muted">
              Clock in to time a shift as you work it, or a task you pause and resume.
            </p>
          )}
        </Panel>
      )}

      <Panel
        title="Past work"
        action={
          canLog && (
            <div className="row">
              <button
                className="button secondary small"
                onClick={() => setDialog({ kind: 'hours' })}
              >
                <Icon name="plus" />
                Log hours
              </button>
              <button
                className="button secondary small"
                onClick={() => setDialog({ kind: 'extra' })}
              >
                <Icon name="plus" />
                Add pay
              </button>
            </div>
          )
        }
      >
        {!list.length ? (
          <p className="muted">
            Nothing logged here yet.
            {canLog && ' Log hours for time you didn’t clock in for.'}
          </p>
        ) : (
          <>
            {shown.map((m) => {
              const s = monthSums.get(m);
              return (
                <div className="month" key={m}>
                  <div className="month-head">
                    <h3>{monthLong(m)}</h3>
                    <span className="muted small num">
                      {hours(s?.hours ?? 0)} · {money(s?.earnings ?? 0)}
                    </span>
                  </div>
                  <ul className="work-list">
                    {byMonth.get(m)!.map((item) => (
                      <WorkItem
                        key={item.key}
                        item={item}
                        w={w}
                        editable={canLog}
                        onEdit={(entry) => setDialog(entry)}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
            {byMonth.size > months && (
              <div>
                <button className="button secondary small" onClick={() => setMonths(months + 6)}>
                  Show earlier months
                </button>
              </div>
            )}
          </>
        )}
      </Panel>

      <Panel
        title="Earnings, last 12 months"
        note={money(chartMonths.reduce((a, m) => a + (monthSums.get(m)?.earnings ?? 0), 0))}
      >
        <ColumnChart
          columns={columns}
          series={[{ key: 'earned', label: 'Earned', color: w.color }]}
          format={money}
          height={220}
          caption={`Earnings at ${w.name} by month, last 12 months`}
        />
      </Panel>
      <WorkplaceSettings w={w} />

      {dialog?.kind === 'edit' && <WorkplaceDialog workplace={w} onClose={close} />}
      {dialog?.kind === 'delete' && <DeleteDialog workplace={w} tasks={tasks} onClose={close} />}
      {dialog?.kind === 'hours' && (
        <HoursDialog workplace={w} tasks={tasks} entry={dialog.entry} onClose={close} />
      )}
      {dialog?.kind === 'clock' && <ClockInDialog workplace={w} tasks={tasks} onClose={close} />}
      {dialog?.kind === 'extra' && (
        <ExtraDialog workplace={w} entry={dialog.entry} onClose={close} />
      )}
    </div>
  );
}

/** One day's work in the past-work list. */
function WorkItem({
  item,
  w,
  editable,
  onEdit,
}: {
  item: Item;
  w: Workplace;
  editable: boolean;
  onEdit: (dialog: EditDialog) => void;
}) {
  const edit = editable && (item.hoursEntry || item.extra);
  return (
    <li>
      <span className="work-day num">{dayLabel(item.day)}</span>
      <span className="grow">
        <span className="work-title">
          {item.title}
          {item.running && <span className="live-dot" aria-hidden="true" />}
        </span>
        <span className="muted small block">{item.detail}</span>
      </span>
      <span className="work-hours num muted">{item.hours ? hours(item.hours) : ''}</span>
      {(item.extra ? countsAsPay(w, item.extra) : countsAsPay(w)) ? (
        <span className="work-amount num">{moneyExact(item.amount)}</span>
      ) : (
        <span
          className="work-amount num not-counted"
          title="Not counted: this workplace’s pay comes from bank deposits"
        >
          {moneyExact(item.amount)}
          <span className="muted small block">not counted</span>
        </span>
      )}
      <span className="work-action">
        {item.task && (
          <a
            className="button quiet small"
            href={`#/tasks/${item.task.id}`}
            aria-label={`Open ${item.title}, ${dayLabel(item.day)}`}
          >
            Open
          </a>
        )}
        {edit && (
          <button
            className="button quiet small"
            aria-label={`Edit ${item.title}, ${dayLabel(item.day)}`}
            onClick={() =>
              onEdit(
                item.hoursEntry
                  ? { kind: 'hours', entry: item.hoursEntry }
                  : { kind: 'extra', entry: item.extra },
              )
            }
          >
            Edit
          </button>
        )}
      </span>
    </li>
  );
}

/** A term and its value, with an optional note under the value. */
function Fact({ term, note, children }: { term: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>
        {children}
        {note && <span className="muted small block">{note}</span>}
      </dd>
    </div>
  );
}

function WorkplaceSettings({ w }: { w: Workplace }) {
  const employment = employmentTypes.find((t) => t.value === employmentOf(w))!;
  return (
    <Panel title="Settings">
      <dl className="facts">
        <Fact term="How you’re paid" note={employment.note}>
          {employment.label}
        </Fact>
        <Fact
          term="Pay counted from"
          note={
            w.payFrom === 'bank'
              ? 'Hours and entries you log are a record. Only deposits matched in Banking, Pay count as income.'
              : 'Hours, shifts, tips and other pay you log count as income.'
          }
        >
          {w.payFrom === 'bank' ? 'Bank deposits only' : 'The work you log'}
        </Fact>
        <Fact
          term="Pay you record"
          note={
            w.takeHome
              ? 'Already taxed. The estimate counts its tax as taken off, not owed.'
              : 'Timework estimates the tax on it.'
          }
        >
          {w.takeHome ? 'Take-home, after tax' : 'Before tax'}
        </Fact>
        <Fact term="Hourly rate">
          {w.hourlyRate == null ? 'None set' : moneyExact(w.hourlyRate)}
        </Fact>
        <Fact term="Usual weekly hours">
          {w.weeklyHours ? `${w.weeklyHours} hours` : 'None set'}
        </Fact>
        <Fact term="Tips">{tipsText(w)}</Fact>
        <Fact term="Added">
          {new Date(w.createdAt).toLocaleDateString('en-CA', { dateStyle: 'medium' })}
        </Fact>
      </dl>
    </Panel>
  );
}
