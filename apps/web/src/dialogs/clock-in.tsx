import { useState, type FormEvent } from 'react';
import { isRunning } from '@timework/core/time';
import type { Task, Workplace } from '@timework/core/types';
import { moneyExact } from '../format';
import { clockInChanges } from '../records';
import { ErrorText, Field, Tabs } from '../ui';
import { parseRate, validRate } from '@timework/core/rate';

import { Actions, Dialog, PlacePicker, rateError, useSave } from './shared';

/** Start a shift or a named task, at one workplace or one of several. */
export function ClockInDialog({
  workplace,
  places = [workplace],
  tasks,
  onClose,
  onStarted,
}: {
  workplace: Workplace;
  places?: Workplace[];
  tasks: Task[];
  onClose: () => void;
  onStarted?: (task: Task) => void;
}) {
  const save = useSave();
  const [w, setW] = useState(workplace);
  const shiftAt = (place: Workplace) =>
    tasks.find((t) => t.workplaceId === place.id && t.kind === 'shift' && t.endedAt === null);
  const [kind, setKind] = useState<'shift' | 'task'>(() =>
    !shiftAt(w) && tasks.some((t) => t.workplaceId === w.id && t.endedAt === null)
      ? 'task'
      : 'shift',
  );
  const [name, setName] = useState('');
  const [rate, setRate] = useState(w.hourlyRate?.toString() ?? '');
  const shift = kind === 'shift';
  const existing = shift ? shiftAt(w) : undefined;
  const clockedIn = !!existing && isRunning(existing);
  const badRate = !existing && !validRate(rate);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (clockedIn || badRate || (!shift && !name.trim())) return;
    let started;
    try {
      started = clockInChanges(w, tasks, kind, name.trim(), parseRate(rate));
    } catch (error) {
      return save.setError(error instanceof Error ? error.message : String(error));
    }
    if (await save.run(started.changes)) {
      onClose();
      onStarted?.(started.task);
    }
  }

  return (
    <Dialog title="Clock in" onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <Tabs
          label="What to time"
          value={kind}
          onChange={(k) => {
            setKind(k);
            save.setError('');
          }}
          options={[
            { value: 'shift', label: 'Shift' },
            { value: 'task', label: 'Task' },
          ]}
        />
        <p className="muted small">
          {shift
            ? 'Clock out when you leave. Each shift is saved to this workplace’s shift history.'
            : 'Time one piece of work. Pause and resume it until it’s done.'}
        </p>
        <PlacePicker
          places={places}
          value={w}
          onChange={(next) => {
            setW(next);
            setRate(next.hourlyRate?.toString() ?? '');
            save.setError('');
          }}
        />
        {clockedIn ? (
          <p className="note-box">
            You’re already clocked in at {w.name}.{' '}
            <a href={`#/tasks/${existing.id}`} onClick={onClose}>
              See the current shift
            </a>
          </p>
        ) : (
          <>
            {!shift && (
              <Field label="Task name">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Menu redesign"
                  maxLength={80}
                  autoFocus
                />
              </Field>
            )}
            {existing ? (
              <p className="muted small">
                {existing.hourlyRate == null
                  ? 'No rate is set for shifts here.'
                  : `${moneyExact(existing.hourlyRate)} an hour. Change it from the shift history.`}
              </p>
            ) : (
              <Field label="Hourly rate (optional)">
                <input
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                  inputMode="decimal"
                  placeholder="No rate set"
                  aria-invalid={badRate}
                />
              </Field>
            )}
            {badRate && rateError}
          </>
        )}
        <ErrorText text={save.error} />
        <Actions
          busy={save.busy}
          label={shift ? 'Clock in' : 'Start task'}
          disabled={clockedIn || badRate || (!shift && !name.trim())}
          onClose={onClose}
        />
      </form>
    </Dialog>
  );
}
