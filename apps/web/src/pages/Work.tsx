import { useEffect, useMemo, useState } from 'react';
import { extraLabel } from '@timework/core/extra';
import { dateLabel, moveDay, weekHours, weekStart } from '@timework/core/hours';
import { inRange, ledger, total } from '@timework/core/ledger';
import { localFields } from '@timework/core/time';
import type { ExtraPay, HoursEntry, Task, Workplace } from '@timework/core/types';
import { usePersonData } from '../data';
import { ClockInDialog, ExtraDialog, HoursDialog, WorkplaceDialog } from '../dialogs';
import { dayLabel, hours, money, moneyExact } from '../format';
import { TimerList } from '../timers';
import { Empty, Icon, PageHead } from '../ui';
import { countsAsPay } from '@timework/core/pay-source';
import { useViewer } from '../viewer';

// My work: the phone app's home screen. Clock in and out, log hours and tips,
// and fix recent entries. It always shows your own work.

type Dialog =
  | { kind: 'clock' | 'place' }
  | { kind: 'hours'; workplace?: Workplace; entry?: HoursEntry }
  | { kind: 'extra'; workplace?: Workplace; entry?: ExtraPay };

export function Work() {
  const { now, me, setScope } = useViewer();
  // Task and workplace links from My work always belong to the signed-in person.
  useEffect(() => setScope(me.id), [me.id, setScope]);
  const { loaded, data } = usePersonData();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = () => setDialog(null);
  const lines = useMemo(() => ledger(data, now), [data, now]);
  const places = data.workplaces.filter((w) => !w.archived);
  const timers = data.tasks.filter(
    (t) => t.endedAt === null && places.some((w) => w.id === t.workplaceId),
  );
  const week = weekStart(localFields(now).day);
  const weekSum = total(inRange(lines, week, moveDay(week, 6)));

  if (!loaded)
    return (
      <div className="page">
        <PageHead title="My work" />
        <p className="muted">Loading your work…</p>
      </div>
    );
  return (
    <div className="page">
      <PageHead title="My work">
        Enter hours for a day or week, or clock in to track time as you work.
      </PageHead>

      <section className="week" aria-label="This week">
        <div className="week-figures">
          <span className="week-label">This week</span>
          <span className="week-hours">{hours(weekHours(data.workplaces, data.tasks, now))}</span>
          <span className="week-note">
            {dateLabel({ day: week, period: 'week' })} · {money(weekSum.earnings)} earned
          </span>
        </div>
        {timers.length > 0 && <DayRuler tasks={timers} now={now} />}
      </section>

      {places.length ? (
        <>
          <div className="row">
            <button className="button" onClick={() => setDialog({ kind: 'hours' })}>
              <Icon name="plus" />
              Log hours
            </button>
            <button className="button secondary" onClick={() => setDialog({ kind: 'clock' })}>
              <Icon name="clock" />
              Clock in
            </button>
            <button className="button secondary" onClick={() => setDialog({ kind: 'extra' })}>
              <Icon name="plus" />
              Tips or extra pay
            </button>
          </div>
          {timers.length > 0 && (
            <section className="panel">
              <div className="panel-head">
                <h2>Shifts and tasks</h2>
                <span className="muted small">Open one to see its history or fix a time.</span>
              </div>
              <TimerList tasks={timers} places={places} editable />
            </section>
          )}
          <div className="split">
            <Recent
              title="Logged hours"
              empty="Hours you log for a day or a week appear here."
              rows={places
                .flatMap((w) => (w.hoursEntries ?? []).map((e) => ({ w, e })))
                .sort((a, b) => b.e.day.localeCompare(a.e.day))
                .map(({ w, e }) => ({
                  key: e.id,
                  place: w,
                  when: e.period === 'week' ? dateLabel(e) : dayLabel(e.day),
                  what: hours(e.hours),
                  amount: e.hours * (e.hourlyRate ?? 0),
                  counted: countsAsPay(w),
                  edit: () => setDialog({ kind: 'hours', workplace: w, entry: e }),
                }))}
            />
            <Recent
              title="Tips and extra pay"
              empty="Tips, bonuses and other pay appear here."
              rows={places
                .flatMap((w) => (w.extraPay ?? []).map((e) => ({ w, e })))
                .sort((a, b) => b.e.day.localeCompare(a.e.day))
                .map(({ w, e }) => ({
                  key: e.id,
                  place: w,
                  when: dayLabel(e.day),
                  what: extraLabel(e),
                  amount: e.amount,
                  counted: countsAsPay(w, e),
                  edit: () => setDialog({ kind: 'extra', workplace: w, entry: e }),
                }))}
            />
          </div>
        </>
      ) : (
        <Empty title="Where do you work?">
          <p className="muted">Add a workplace to log your hours and track what you earn.</p>
          <div>
            <button className="button" onClick={() => setDialog({ kind: 'place' })}>
              <Icon name="plus" />
              Add a workplace
            </button>
          </div>
        </Empty>
      )}

      {dialog?.kind === 'place' && <WorkplaceDialog onClose={close} />}
      {dialog?.kind === 'clock' && (
        <ClockInDialog workplace={places[0]} places={places} tasks={data.tasks} onClose={close} />
      )}
      {dialog?.kind === 'hours' && (
        <HoursDialog
          workplace={dialog.workplace ?? places[0]}
          places={places}
          tasks={data.tasks}
          entry={dialog.entry}
          onClose={close}
        />
      )}
      {dialog?.kind === 'extra' && (
        <ExtraDialog
          workplace={dialog.workplace ?? places[0]}
          places={places}
          entry={dialog.entry}
          onClose={close}
        />
      )}
    </div>
  );
}

function Recent({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: {
    key: string;
    place: Workplace;
    when: string;
    what: string;
    amount: number;
    /** False at a workplace paid from bank deposits: a record, not income. */
    counted: boolean;
    edit: () => void;
  }[];
}) {
  const [limit, setLimit] = useState(6);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{title}</h2>
      </div>
      {!rows.length ? (
        <p className="muted small">{empty}</p>
      ) : (
        <ul className="work-list recent-list">
          {rows.slice(0, limit).map((r) => (
            <li key={r.key} className="click-row" onClick={r.edit}>
              <i className="dot" style={{ background: r.place.color }} />
              <span className="grow">
                <span className="work-title">{r.place.name}</span>
                <span className="muted small block">
                  {r.when} · {r.what}
                </span>
              </span>
              <span
                className={'work-amount num' + (r.counted ? '' : ' not-counted')}
                title={r.counted ? undefined : 'Not counted: this workplace’s pay comes from bank deposits'}
              >
                {moneyExact(r.amount)}
                {!r.counted && <span className="muted small block">not counted</span>}
              </span>
              <span className="work-action">
                <button
                  className="button quiet small"
                  aria-label={`Edit ${r.place.name}, ${r.when}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    r.edit();
                  }}
                >
                  Edit
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > limit && (
        <div>
          <button className="button secondary small" onClick={() => setLimit(limit + 12)}>
            Show more
          </button>
        </div>
      )}
    </section>
  );
}

/** Today from midnight to midnight, with the time worked so far and a marker for now. */
function DayRuler({ tasks, now }: { tasks: Task[]; now: number }) {
  const start = new Date(now).setHours(0, 0, 0, 0);
  const end = new Date(now).setHours(24, 0, 0, 0);
  // Local clock positions keep noon in the middle on daylight-saving days.
  const at = (ms: number) => {
    if (ms <= start) return 0;
    if (ms >= end) return 1;
    const d = new Date(ms);
    return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
  };
  const spans = tasks.flatMap((t) =>
    t.timeLogs
      .map((log) => ({ left: at(log.startedAt), right: at(log.stoppedAt ?? now) }))
      .filter((s) => s.right > s.left)
      .map((s, i) => ({ ...s, key: t.id + i })),
  );
  const position = at(now);
  return (
    <div className="ruler" aria-hidden="true">
      <div className="ruler-track">
        {spans.map((s) => (
          <span
            key={s.key}
            className="ruler-span"
            style={{ left: `${s.left * 100}%`, width: `${(s.right - s.left) * 100}%` }}
          />
        ))}
        <span className="ruler-now" style={{ left: `${position * 100}%` }} />
      </div>
      <div className="ruler-labels">
        <span>12 am</span>
        <span>6 am</span>
        <span>Noon</span>
        <span>6 pm</span>
        <span>12 am</span>
      </div>
    </div>
  );
}
