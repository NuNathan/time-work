import { useState, type FormEvent } from 'react';
import { lastShift, shiftOnDay } from '@timework/core/shifts';
import {
  formatDuration,
  localFields,
  localTimestamp,
  manualInterval,
  rateFor,
} from '@timework/core/time';
import type { Task, TimeLog } from '@timework/core/types';
import { overlaps, rateChangeFor, sessionChange, sessionProblem } from '../records';
import { ErrorText, Field, Tabs } from '../ui';
import { parseRate, validRate } from '@timework/core/rate';

import { Actions, Dialog, rateError, today, useSave } from './shared';

const toInput = (ms: number) => {
  const f = localFields(ms);
  return f.day + 'T' + f.time.slice(0, 5);
};
// Unchanged fields keep their original seconds and daylight-saving offset.
const fromInput = (value: string, original?: number) => {
  if (original !== undefined && value === toInput(original)) return original;
  const [day, clock] = value.split('T');
  return clock ? localTimestamp(day, clock) : NaN;
};

/** Add a past shift or session by hand, or change one. */
export function SessionDialog({
  task,
  index,
  onClose,
}: {
  task: Task;
  index?: number;
  onClose: () => void;
}) {
  const save = useSave();
  const log = index === undefined ? undefined : task.timeLogs[index];
  const shift = task.kind === 'shift';
  const previous = shift && !log ? lastShift(task.timeLogs) : undefined;
  const [byDuration, setByDuration] = useState(false);
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [start, setStart] = useState(log ? toInput(log.startedAt) : '');
  const [end, setEnd] = useState(log ? toInput(log.stoppedAt!) : '');
  const [rate, setRate] = useState((log ? rateFor(task, log) : task.hourlyRate)?.toString() ?? '');
  const [endDay, endTime] = end.split('T');
  const interval = byDuration ? manualInterval(endDay, endTime, hours, minutes) : null;
  const session: TimeLog = {
    startedAt: byDuration ? (interval?.startedAt ?? NaN) : fromInput(start, log?.startedAt),
    stoppedAt: fromInput(end, log?.stoppedAt ?? undefined),
    hourlyRate: parseRate(rate),
  };
  const filled = (byDuration ? !!(hours || minutes) : !!start) && !!end;
  const problem = filled ? sessionProblem(task, session, index) : null;
  const overlap = filled && !problem && !shift && overlaps(task, session, index);
  const badRate = !validRate(rate);
  const noun = shift ? 'shift' : 'session';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!filled || problem || badRate) return;
    if (await save.run(sessionChange(task, session, index))) onClose();
  }

  return (
    <Dialog
      title={log ? `Edit ${noun}` : shift ? 'Log a past shift' : 'Add a session'}
      onClose={onClose}
    >
      <form className="dialog-body" onSubmit={submit}>
        <p className="muted small">
          {log
            ? `Change when this ${noun} started and ended, or its rate.`
            : `For time you didn’t clock in for. It’s added to ${shift ? 'the shift history' : task.name}.`}
        </p>
        {previous && (
          <div>
            <button
              type="button"
              className="button secondary small"
              onClick={() => {
                const day = start ? start.split('T')[0] : today();
                const times = shiftOnDay(previous, day);
                if (!times) return;
                setStart(times.start.day + 'T' + times.start.time.slice(0, 5));
                setEnd(times.end.day + 'T' + times.end.time.slice(0, 5));
              }}
            >
              Use the last shift’s times
            </button>
          </div>
        )}
        {!shift && !log && (
          <Tabs
            label="Enter session by"
            value={byDuration ? 'duration' : 'times'}
            options={[
              { value: 'times', label: 'Start and end' },
              { value: 'duration', label: 'Duration' },
            ]}
            onChange={(mode) => {
              setByDuration(mode === 'duration');
              if (mode === 'duration' && !end) setEnd(toInput(Date.now()));
            }}
          />
        )}
        {byDuration && (
          <div className="field-pair">
            <Field label="Hours">
              <input
                inputMode="numeric"
                value={hours}
                placeholder="0"
                onChange={(e) => setHours(e.target.value)}
              />
            </Field>
            <Field label="Minutes">
              <input
                inputMode="numeric"
                value={minutes}
                placeholder="0"
                onChange={(e) => setMinutes(e.target.value)}
              />
            </Field>
          </div>
        )}
        <div className={byDuration ? '' : 'field-pair'}>
          {!byDuration && (
            <Field label="Started">
              <input
                type="datetime-local"
                value={start}
                max={toInput(Date.now())}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!log && end && start && next && start.split('T')[0] !== next.split('T')[0]) {
                    const times = shiftOnDay(session, next.split('T')[0]);
                    if (times) setEnd(times.end.day + 'T' + end.split('T')[1]);
                  }
                  setStart(next);
                }}
              />
            </Field>
          )}
          <Field label="Ended">
            <input
              type="datetime-local"
              value={end}
              max={toInput(Date.now())}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        {filled &&
          (problem ? (
            <ErrorText text={problem} />
          ) : (
            <p className="muted small">
              {shift ? 'Shift length' : 'Session length'}{' '}
              <b className="num">{formatDuration(session.stoppedAt! - session.startedAt)}</b>
              {overlap && '. This overlaps another session, and both count toward the total.'}
            </p>
          ))}
        <Field label="Hourly rate">
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="No rate"
            aria-invalid={badRate}
          />
        </Field>
        {badRate && rateError}
        <ErrorText text={save.error} />
        <Actions
          busy={save.busy}
          label={log ? 'Save changes' : shift ? 'Save shift' : 'Add session'}
          disabled={!filled || !!problem || badRate}
          onClose={onClose}
        />
      </form>
    </Dialog>
  );
}

/** The rate for new sessions. Past sessions keep the rate they were timed at. */
export function RateDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const save = useSave();
  const [rate, setRate] = useState(task.hourlyRate?.toString() ?? '');
  const badRate = !validRate(rate);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (badRate) return;
    if (await save.run(rateChangeFor(task, parseRate(rate)))) onClose();
  }
  return (
    <Dialog title="Hourly rate" onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <p className="muted small">
          This rate applies from the next time you clock in or resume. To correct a past rate, edit
          that session.
        </p>
        <Field label="Hourly rate">
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="No rate set"
            aria-invalid={badRate}
            autoFocus
          />
        </Field>
        {badRate && rateError}
        <ErrorText text={save.error} />
        <Actions busy={save.busy} label="Save rate" disabled={badRate} onClose={onClose} />
      </form>
    </Dialog>
  );
}
