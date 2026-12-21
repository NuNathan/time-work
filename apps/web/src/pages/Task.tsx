import { useState } from 'react';
import { timerDisplay } from '@timework/core/shifts';
import {
  earned,
  formatDuration,
  getElapsedMs,
  isRunning,
  rateFor,
  sessionMs,
} from '@timework/core/time';
import type { Task as TaskRecord, Workplace } from '@timework/core/types';
import { usePersonData } from '../data';
import { ConfirmDialog, RateDialog, SessionDialog, useApply, useSave } from '../dialogs';
import { moneyExact } from '../format';
import { useSecond } from '../live';
import { deleteSessionChange, endChange } from '../records';
import { TimerButton } from '../timers';
import { Empty, ErrorText, Icon, Panel } from '../ui';
import { usePerson } from '../viewer';

// One shift history or task: its clock, its rate, and every session, which
// can be added, corrected or deleted, like the phone's task screen.

const when = (ms: number) =>
  new Date(ms).toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });

export function Task({ id }: { id: string }) {
  const person = usePerson();
  const { loaded, data } = usePersonData(person.isMe ? undefined : person.userId);
  const task = data.tasks.find((t) => t.id === id);
  const place = data.workplaces.find((w) => w.id === task?.workplaceId);
  if (!loaded) return <p className="muted">Loading…</p>;
  if (!task)
    return (
      <div className="page">
        <a className="back" href="#/work">
          <Icon name="left" />
          My work
        </a>
        <Empty title="This shift or task isn’t here">
          <p className="muted">It may have been deleted, or it belongs to someone else.</p>
        </Empty>
      </div>
    );
  return <Detail task={task} place={place} editable={person.isMe} />;
}

function Detail({
  task,
  place,
  editable,
}: {
  task: TaskRecord;
  place?: Workplace;
  editable: boolean;
}) {
  const now = useSecond();
  const [dialog, setDialog] = useState<
    null | { kind: 'rate' | 'end' } | { kind: 'session'; index?: number }
  >(null);
  const remove = useSave();
  const { apply, describe } = useApply();
  const [deleting, setDeleting] = useState<number | null>(null);
  const close = () => setDialog(null);
  const shift = task.kind === 'shift';
  const running = isRunning(task);
  const active = task.endedAt === null && !place?.archived;
  const canEdit = editable && active;
  const { elapsed, caption } = timerDisplay(task, now);
  const total = getElapsedMs(task, now);
  const pay = earned(task, now);
  const sessions = task.timeLogs
    .map((log, index) => ({ log, index }))
    .sort((a, b) => b.log.startedAt - a.log.startedAt);

  return (
    <div className="page">
      <a className="back" href={place ? `#/workplaces/${place.id}` : '#/work'}>
        <Icon name="left" />
        {place?.name ?? 'My work'}
      </a>
      <header className="page-head place-head">
        <div className="row">
          <i className="dot big" style={{ background: place?.color }} />
          <h1>{shift ? `Shifts at ${place?.name ?? 'a removed workplace'}` : task.name}</h1>
          {running && <span className="pill live-pill">{shift ? 'Clocked in' : 'Running'}</span>}
          {task.endedAt !== null && <span className="pill">{shift ? 'Stopped' : 'Ended'}</span>}
        </div>
        <p className="muted">
          {shift ? 'Shift history' : `Task at ${place?.name ?? 'a removed workplace'}`}
          {task.endedAt !== null && ` · Ended ${when(task.endedAt)}`}
          {place?.archived && ' · The workplace is archived'}
        </p>
      </header>

      <section className={running ? 'clock-panel running' : 'clock-panel'}>
        <div className="clock-figures">
          <span className="clock-label">
            {!active ? 'All time' : shift ? (running ? 'This shift' : caption) : 'Total time'}
          </span>
          <span className="clock-time num">{formatDuration(active ? elapsed : total)}</span>
          <span className="clock-note">
            {shift && active ? `All time ${formatDuration(total)} · ` : ''}
            {moneyExact(pay)} earned in all
          </span>
        </div>
        <div className="clock-actions">
          {canEdit && (
            <>
              <TimerButton task={task} />
              <button className="button quiet" onClick={() => setDialog({ kind: 'rate' })}>
                {task.hourlyRate == null ? 'Set a rate' : `${moneyExact(task.hourlyRate)} an hour`}
              </button>
            </>
          )}
          {!canEdit && (
            <span className="clock-note">
              {task.hourlyRate == null ? 'No rate set' : `${moneyExact(task.hourlyRate)} an hour`}
            </span>
          )}
        </div>
      </section>

      <Panel
        title={
          <>
            {shift ? 'Shift history' : 'Time log'}{' '}
            <span className="muted small">({task.timeLogs.length})</span>
          </>
        }
        action={
          canEdit && (
            <button
              className="button secondary small"
              onClick={() => setDialog({ kind: 'session' })}
            >
              <Icon name="plus" />
              {shift ? 'Log a past shift' : 'Add a session'}
            </button>
          )
        }
      >
        {!sessions.length ? (
          <p className="muted">
            {shift ? 'Clock in or log a past shift to start the history.' : 'No time recorded yet.'}
          </p>
        ) : (
          <ul className="work-list">
            {sessions.map(({ log, index }) => {
              const open = log.stoppedAt === null;
              const rate = rateFor(task, log);
              const ms = sessionMs(log, now);
              const sameDay =
                open ||
                new Date(log.startedAt).toDateString() === new Date(log.stoppedAt!).toDateString();
              return (
                <li key={log.startedAt + '-' + index}>
                  <span className="grow">
                    <span className="work-title">
                      {when(log.startedAt)}
                      {open && <span className="live-dot" aria-hidden="true" />}
                    </span>
                    <span className="muted small block">
                      {open
                        ? `Since ${clock(log.startedAt)}`
                        : `${clock(log.startedAt)} to ${sameDay ? '' : when(log.stoppedAt!) + ', '}${clock(log.stoppedAt!)}`}
                      {log.manual ? ' · Added by hand' : ''}
                      {' · '}
                      {rate == null ? 'No rate' : `${moneyExact(rate)} an hour`}
                    </span>
                  </span>
                  <span className="work-hours num">{formatDuration(ms)}</span>
                  <span className="work-amount num">
                    {moneyExact((ms / 3600000) * (rate ?? 0))}
                  </span>
                  <span className="session-actions">
                    {editable && !open && !place?.archived && (
                      <>
                        <button
                          className="button quiet small"
                          aria-label={`Edit the ${shift ? 'shift' : 'session'} on ${when(log.startedAt)}`}
                          onClick={() => setDialog({ kind: 'session', index })}
                        >
                          Edit
                        </button>
                        <button
                          className="button quiet small danger-text"
                          disabled={remove.busy}
                          aria-label={`Delete the ${shift ? 'shift' : 'session'} on ${when(log.startedAt)}${deleting === index ? ' for good' : ''}`}
                          onClick={async () => {
                            if (deleting !== index) return setDeleting(index);
                            if (await remove.run(deleteSessionChange(task, index)))
                              setDeleting(null);
                          }}
                        >
                          {deleting === index ? 'Delete for good' : 'Delete'}
                        </button>
                      </>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <ErrorText text={remove.error} />
      </Panel>

      {canEdit && !(shift && running) && (
        <div>
          <button className="button danger" onClick={() => setDialog({ kind: 'end' })}>
            {shift ? 'Stop tracking shifts here' : 'End task'}
          </button>
        </div>
      )}

      {dialog?.kind === 'rate' && <RateDialog task={task} onClose={close} />}
      {dialog?.kind === 'session' && (
        <SessionDialog task={task} index={dialog.index} onClose={close} />
      )}
      {dialog?.kind === 'end' && (
        <ConfirmDialog
          title={shift ? 'Stop tracking shifts?' : 'End this task?'}
          action={shift ? 'Stop tracking' : 'End task'}
          onConfirm={() => apply(endChange(task))}
          describe={describe}
          onClose={close}
        >
          <p>
            {shift
              ? 'This takes shifts at this workplace off My work. Past shifts stay in the history and your totals. Clocking in here later starts a new shift history.'
              : 'This stops the task and moves it to past work. Its time log stays. This can’t be undone.'}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}
