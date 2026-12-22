import { ViewerContext } from '../viewer';
import { useContext, useState, type FormEvent } from 'react';
import { workplaceColors } from '@timework/core/colors';
import { employmentOf, employmentTypes } from '@timework/core/employment';
import { parseHours } from '@timework/core/hours';
import type { Employment, Workplace } from '@timework/core/types';
import { newId, workplaceChange } from '../records';
import { ErrorText, Field, Tabs } from '../ui';
import { parseRate, validRate } from '@timework/core/rate';

import { Actions, Dialog, rateError, useSave } from './shared';

export function WorkplaceDialog({
  workplace: w,
  initialName,
  onClose,
  onSaved,
}: {
  workplace?: Workplace;
  /** A starting name for a new workplace, like the payer on a bank deposit. */
  initialName?: string;
  onClose: () => void;
  onSaved?: (w: Workplace) => void;
}) {
  const save = useSave();
  const [name, setName] = useState(w?.name ?? initialName?.slice(0, 60) ?? '');
  const [rate, setRate] = useState(w?.hourlyRate?.toString() ?? '');
  const [weekly, setWeekly] = useState(w?.weeklyHours?.toString() ?? '');
  const [employment, setEmployment] = useState<Employment>(employmentOf(w ?? {}));
  const [tips, setTips] = useState<'none' | 'direct' | 'payroll'>(w?.tips ?? 'none');
  const [color, setColor] = useState(w?.color ?? workplaceColors.Iris);
  const [takeHome, setTakeHome] = useState(!!w?.takeHome);
  const [payFrom, setPayFrom] = useState<'logged' | 'bank'>(w?.payFrom ?? 'logged');
  // Outside the signed-in shell there's no bank to take deposits from.
  const local = useContext(ViewerContext)?.local ?? true;
  const self = employment === 'self';
  // Self-employed work has no paycheque, so its tips are paid directly.
  const tipsPaid = self && tips === 'payroll' ? 'direct' : tips;
  const weeklyHours = parseHours(weekly, 'week');
  const badWeekly = !!weekly.trim() && weeklyHours === null;
  const badRate = !validRate(rate);
  const swatches = Object.entries(workplaceColors);
  if (w && !swatches.some(([, tint]) => tint.toLowerCase() === w.color.toLowerCase()))
    swatches.unshift(['Saved color', w.color]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || badRate || badWeekly) return;
    const next: Workplace = {
      ...(w ?? { id: newId(), createdAt: Date.now() }),
      name: name.trim(),
      hourlyRate: parseRate(rate),
      weeklyHours,
      tips: tipsPaid === 'none' ? null : tipsPaid,
      color,
    };
    // An employee is the default, so it isn't stored.
    if (employment === 'employee') delete next.employment;
    else next.employment = employment;
    // Before tax is the default, so it isn't stored.
    if (takeHome) next.takeHome = true;
    else delete next.takeHome;
    // Logged work is the default, so it isn't stored.
    if (payFrom === 'bank') next.payFrom = 'bank';
    else delete next.payFrom;
    if (await save.run(workplaceChange(next))) {
      onClose();
      onSaved?.(next);
    }
  }

  return (
    <Dialog title={w ? 'Edit workplace' : 'New workplace'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        </Field>
        <div className="field-pair">
          <Field label="Hourly rate (optional)">
            <input
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              inputMode="decimal"
              placeholder="No rate set"
              aria-invalid={badRate}
            />
          </Field>
          <Field label="Usual weekly hours (optional)">
            <input
              value={weekly}
              onChange={(e) => setWeekly(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 37.5"
              aria-invalid={badWeekly}
            />
          </Field>
        </div>
        {badRate && rateError}
        {badWeekly && (
          <p className="error small">
            Enter more than 0 and up to 168 hours, with up to two decimal places.
          </p>
        )}
        <fieldset className="choices">
          <legend>How you’re paid</legend>
          {employmentTypes.map((t) => (
            <label key={t.value} className="choice">
              <input
                type="radio"
                name="employment"
                checked={employment === t.value}
                onChange={() => setEmployment(t.value)}
              />
              <span>
                <b>{t.label}</b>
                <span className="muted small block">{t.note}</span>
              </span>
            </label>
          ))}
          <p className="muted small">This determines estimated taxes and contributions.</p>
        </fieldset>
        {(!local || w?.payFrom === 'bank') && (
          <fieldset className="choices">
            <legend>Count pay from</legend>
            <label className="choice">
              <input
                type="radio"
                name="payFrom"
                checked={payFrom === 'logged'}
                onChange={() => setPayFrom('logged')}
              />
              <span>
                <b>The work I log</b>
                <span className="muted small block">
                  Hours, shifts, tips and other pay you enter count as income.
                </span>
              </span>
            </label>
            <label className="choice">
              <input
                type="radio"
                name="payFrom"
                checked={payFrom === 'bank'}
                onChange={() => setPayFrom('bank')}
              />
              <span>
                <b>Bank deposits only</b>
                <span className="muted small block">
                  Keep logging hours and shifts for your records, but only deposits matched to this
                  workplace in Banking, Pay count as income.
                </span>
              </span>
            </label>
          </fieldset>
        )}
        <fieldset className="choices">
          <legend>The pay you record here is usually</legend>
          <label className="choice">
            <input
              type="radio"
              name="takeHome"
              checked={!takeHome}
              onChange={() => setTakeHome(false)}
            />
            <span>
              <b>Before tax</b>
              <span className="muted small block">
                Your rate and pay before anything is taken off. Timework estimates the tax.
              </span>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="takeHome"
              checked={takeHome}
              onChange={() => setTakeHome(true)}
            />
            <span>
              <b>Take-home pay</b>
              <span className="muted small block">
                What you actually get, with tax already taken off. It counts as income, and its tax
                is estimated as already taken off, so it isn’t owed again.
              </span>
            </span>
          </label>
          <p className="muted small">
            Pay entries and bank deposit rules can each say otherwise, like take-home paycheques
            with cash tips before tax.
          </p>
        </fieldset>
        <div className="field">
          <span>Tips</span>
          <Tabs
            label="Tips"
            value={tipsPaid}
            onChange={setTips}
            options={[
              { value: 'none', label: 'No tips' },
              { value: 'direct', label: 'Paid to me' },
              ...(self ? [] : [{ value: 'payroll' as const, label: 'On my paycheque' }]),
            ]}
          />
          <span className="muted small">
            {tipsPaid === 'none'
              ? 'You can still add tips or other pay to any day.'
              : self
                ? 'Tips count as self-employment income.'
                : tipsPaid === 'direct'
                  ? 'Direct tips are taxable. In Quebec we assume you declare them to your employer.'
                  : 'Employer-controlled tips count as wages.'}
          </span>
        </div>
        <fieldset className="swatches">
          <legend>Color</legend>
          {swatches.map(([label, tint]) => (
            <label key={label} className="swatch-choice" title={label}>
              <input
                type="radio"
                name="color"
                className="sr-only"
                checked={color === tint}
                onChange={() => setColor(tint)}
                aria-label={label}
              />
              <span style={{ background: tint }} />
            </label>
          ))}
        </fieldset>
        <ErrorText text={save.error} />
        <Actions
          busy={save.busy}
          label={w ? 'Save changes' : 'Create workplace'}
          disabled={!name.trim() || badRate || badWeekly}
          onClose={onClose}
        />
      </form>
    </Dialog>
  );
}
