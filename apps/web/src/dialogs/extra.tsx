import { useState, type FormEvent } from 'react';
import { employmentOf } from '@timework/core/employment';
import { extraKinds, maxNote, parseAmount } from '@timework/core/extra';
import type { ExtraPay, Workplace } from '@timework/core/types';
import { extraChange, extraProblem, newId, removal } from '../records';
import { ErrorText, Field, Tabs } from '../ui';

import { Actions, DeleteButton, Dialog, PlacePicker, RecordOnly, today, useSave } from './shared';

export function ExtraDialog({
  workplace,
  places = [workplace],
  entry,
  onClose,
}: {
  workplace: Workplace;
  places?: Workplace[];
  entry?: ExtraPay;
  onClose: () => void;
}) {
  const save = useSave();
  const [w, setW] = useState(workplace);
  const self = employmentOf(w) === 'self';
  const [kind, setKind] = useState<ExtraPay['kind']>(entry?.kind ?? 'tips');
  const [direct, setDirect] = useState(entry ? entry.direct : w.tips !== 'payroll');
  const [day, setDay] = useState(entry?.day ?? today());
  const [amountText, setAmountText] = useState(entry?.amount.toFixed(2) ?? '');
  const [note, setNote] = useState(entry?.note ?? '');
  const amount = parseAmount(amountText);
  const tips = kind === 'tips';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (amount === null || !day) return;
    const next: ExtraPay = {
      id: entry?.id ?? newId(),
      kind,
      day,
      amount,
      direct: tips && (direct || self),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const problem = extraProblem(w, next);
    if (problem) return save.setError(problem);
    if (await save.run(extraChange(w, next))) onClose();
  }

  return (
    <Dialog title={entry ? 'Edit extra pay' : 'Add tips or extra pay'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {!entry && (
          <PlacePicker
            places={places}
            value={w}
            onChange={(next) => {
              setW(next);
              setDirect(next.tips !== 'payroll');
              save.setError('');
            }}
          />
        )}
        <Tabs
          label="Kind of pay"
          value={kind}
          onChange={setKind}
          options={extraKinds.map((k) => ({ value: k.kind, label: k.label }))}
        />
        {tips && !self && (
          <Tabs
            label="How the tips were paid"
            value={direct ? 'direct' : 'payroll'}
            onChange={(v) => setDirect(v === 'direct')}
            options={[
              { value: 'direct', label: 'Paid to me' },
              { value: 'payroll', label: 'On my paycheque' },
            ]}
          />
        )}
        <p className="muted small">
          {tips && self
            ? 'Tips count as self-employment income.'
            : tips && direct
              ? 'Direct tips are taxable. In Quebec we assume you declare them to your employer.'
              : tips
                ? 'Employer-controlled tips count as wages.'
                : kind === 'salary'
                  ? 'Enter gross pay for this pay period. Exclude hours already recorded.'
                  : kind === 'bonus'
                    ? 'A one-time payment from this job, such as a holiday bonus.'
                    : 'Commission, an allowance or any other pay from this job.'}
        </p>
        <div className="field-pair">
          <Field label="Date">
            <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Amount">
            <input
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 85.00"
              aria-invalid={!!amountText.trim() && amount === null}
            />
          </Field>
        </div>
        {!!amountText.trim() && amount === null && (
          <p className="error small">Enter an amount in dollars and cents, like 85 or 85.50.</p>
        )}
        <Field label="Note (optional)">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={maxNote}
            placeholder={tips ? 'e.g. Patio shift' : 'e.g. Holiday bonus'}
          />
        </Field>
        <RecordOnly w={w} what="this pay" />
        <ErrorText text={save.error} />
        <Actions
          busy={save.busy}
          label={entry ? 'Save changes' : 'Add pay'}
          disabled={amount === null || !day}
          onClose={onClose}
          extra={
            entry && (
              <DeleteButton
                busy={save.busy}
                onDelete={async () => {
                  if (await save.run(removal('extra', entry.id))) onClose();
                }}
              />
            )
          }
        />
      </form>
    </Dialog>
  );
}
