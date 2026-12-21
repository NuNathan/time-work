import { useState, type FormEvent } from 'react';
import { employmentOf } from '@timework/core/employment';
import { parseAmount } from '@timework/core/extra';
import {
  conflict,
  dateLabel,
  hoursLabel,
  hoursDrafts,
  parseHours,
  timedHours,
  weekStart,
} from '@timework/core/hours';
import { localTimestamp } from '@timework/core/time';
import type { ExtraPay, HoursEntry, Task, Workplace } from '@timework/core/types';
import { moneyExact } from '../format';
import { extraChange, hoursChange, hoursProblem, newId, removal } from '../records';
import { ErrorText, Field, Tabs } from '../ui';
import { parseRate, validRate } from '@timework/core/rate';

import {
  Actions,
  DeleteButton,
  Dialog,
  PlacePicker,
  RecordOnly,
  rateError,
  today,
  useSave,
} from './shared';

export function HoursDialog({
  workplace,
  places = [workplace],
  tasks,
  entry,
  onClose,
}: {
  workplace: Workplace;
  places?: Workplace[];
  tasks: Task[];
  entry?: HoursEntry;
  onClose: () => void;
}) {
  const save = useSave();
  const [w, setW] = useState(workplace);
  const [period, setPeriod] = useState<HoursEntry['period']>(
    entry?.period ?? (w.weeklyHours ? 'week' : 'day'),
  );
  const [day, setDay] = useState(entry?.day ?? today());
  const [drafts, setDrafts] = useState(() => hoursDrafts(w, entry));
  const amount = drafts[period];
  const [rate, setRate] = useState((entry ? entry.hourlyRate : w.hourlyRate)?.toString() ?? '');
  const [tipsText, setTipsText] = useState('');
  const value = parseHours(amount, period);
  const start = period === 'week' && day ? weekStart(day) : day;
  const badRate = !validRate(rate);
  // Tips can be entered with a new day of hours at a job that earns them.
  const withTips = !entry && period === 'day' && !!w.tips;
  const tips = withTips && tipsText.trim() ? parseAmount(tipsText) : null;
  const badTips = withTips && !!tipsText.trim() && tips === null;
  const range = start ? { day: start, period } : null;
  const taken = range && conflict(w.hoursEntries ?? [], range, entry?.id);
  const timed =
    range && localTimestamp(range.day, '12:00') >= 0
      ? timedHours(
          tasks.filter((t) => t.workplaceId === w.id),
          range,
          Date.now(),
        )
      : 0;

  function choose(next: Workplace) {
    setW(next);
    setRate(next.hourlyRate?.toString() ?? '');
    const p = next.weeklyHours ? 'week' : 'day';
    setPeriod(p);
    setDrafts(hoursDrafts(next));
    setTipsText('');
    save.setError('');
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (value === null || badRate || badTips || !start) return;
    const next: HoursEntry = {
      id: entry?.id ?? newId(),
      period,
      day: start,
      hours: value,
      hourlyRate: parseRate(rate),
    };
    const problem = hoursProblem(w, next, entry?.id);
    if (problem) return save.setError(problem);
    const tip: ExtraPay | null = tips
      ? { id: newId() + 't', kind: 'tips', day: start, amount: tips, direct: w.tips === 'direct' }
      : null;
    const changes = [...hoursChange(w, next), ...(tip ? extraChange(w, tip) : [])];
    if (await save.run(changes)) onClose();
  }

  return (
    <Dialog title={entry ? 'Edit hours' : 'Log hours'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {!entry && <PlacePicker places={places} value={w} onChange={choose} />}
        <p className="muted small">
          For time you didn’t clock in for. {w.name}
          {w.hourlyRate == null ? '' : `, ${moneyExact(w.hourlyRate)} an hour`}.
        </p>
        <Tabs
          label="Period"
          value={period}
          onChange={(p) => {
            setPeriod(p);
            save.setError('');
          }}
          options={[
            { value: 'day', label: 'One day' },
            { value: 'week', label: 'A whole week' },
          ]}
        />
        <div className="field-pair">
          <label className="field">
            {period === 'week' ? 'Any day in the week' : 'Date'}
            <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
          </label>
          <Field label="Hours">
            <input
              value={amount}
              onChange={(e) => setDrafts({ ...drafts, [period]: e.target.value })}
              inputMode="decimal"
              placeholder={period === 'week' ? 'e.g. 37.5' : 'e.g. 7.5'}
              aria-invalid={!!amount.trim() && value === null}
            />
          </Field>
        </div>
        {period === 'week' && start && (
          <p className="muted small">
            Week of {dateLabel({ period: 'week', day: start })}. It counts on the Sunday.
          </p>
        )}
        {!!amount.trim() && value === null && (
          <p className="error small">
            Enter more than 0 and up to {period === 'week' ? 168 : 24} hours, with up to two decimal
            places.
          </p>
        )}
        {taken ? (
          <p className="error small">
            You already logged hours for {dateLabel(taken)}. Edit that entry instead.
          </p>
        ) : timed > 0 ? (
          <p className="muted small">
            Your shifts and tasks already count {hoursLabel(timed)} for this{' '}
            {period === 'week' ? 'week' : 'day'}. Enter only additional hours.
          </p>
        ) : null}
        <Field label="Hourly rate for these hours">
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="No rate"
            aria-invalid={badRate}
          />
        </Field>
        {badRate
          ? rateError
          : value !== null &&
            rate.trim() && (
              <p className="muted small">
                {hoursLabel(value)} × {moneyExact(Number(rate))}/hr ={' '}
                {moneyExact(value * Number(rate))}
              </p>
            )}
        {withTips && (
          <Field label="Tips (optional)">
            <input
              value={tipsText}
              onChange={(e) => setTipsText(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 85.00"
              aria-invalid={badTips}
            />
            <span className={badTips ? 'error small' : 'muted small'}>
              {badTips
                ? 'Enter an amount in dollars and cents, like 85 or 85.50.'
                : employmentOf(w) === 'self'
                  ? 'Tips count as business income.'
                  : w.tips === 'direct'
                    ? 'Tips paid to you directly.'
                    : 'Tips paid on your paycheque.'}
            </span>
          </Field>
        )}
        <RecordOnly w={w} what="these hours" />
        <ErrorText text={save.error} />
        <Actions
          busy={save.busy}
          label={entry ? 'Save changes' : 'Save hours'}
          disabled={value === null || badRate || badTips || !start || !!taken}
          onClose={onClose}
          extra={
            entry && (
              <DeleteButton
                busy={save.busy}
                onDelete={async () => {
                  if (await save.run(removal('hours', entry.id))) onClose();
                }}
              />
            )
          }
        />
      </form>
    </Dialog>
  );
}
