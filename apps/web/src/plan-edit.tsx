import { useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@backend/_generated/api';
import { assumedRate } from '@timework/core/projection';
import { accountLabel } from './bank-data';
import { Dialog } from './dialogs';
import { dayLabel, moneyExact, parseMoney } from './format';
import { retirementType, type Model } from './plans-data';
import { useSubmit } from './submit';
import { ErrorText, Field } from './ui';

// Setting an account's rate, monthly amount and whether it counts toward
// retirement. Used on Banking and on Savings and loans.

export const pct = (n: number) => `${Number(n.toFixed(2))}%`;

export const rateNote: Record<Model['rateFrom'], string> = {
  set: 'you set',
  bank: 'from your bank',
  charged: 'estimated',
  earned: 'estimated',
  assumed: 'typical',
};

/** Long-run yearly returns by how much ups and downs someone can take. */
const RISK = [
  { label: 'Conservative', rate: 4, hint: 'Mostly bonds and cash' },
  { label: 'Balanced', rate: 5.5, hint: 'About half stocks' },
  { label: 'Growth', rate: 7, hint: 'Mostly stocks' },
] as const;

/** What the rate field is called for this account. */
export function rateLabel(m: Model) {
  return m.kind === 'savings' && m.account.type === 'investment'
    ? 'Expected return'
    : 'Interest rate';
}

/** The terms the bank reports for a loan or card, in a line. */
export function termsLine(m: Model) {
  const t = m.terms;
  if (!t) return null;
  const parts = [];
  if (t.minimum !== null && t.minimum > 0)
    parts.push(
      `${m.account.type === 'credit' ? 'Minimum payment' : 'Payment'} ${moneyExact(t.minimum)}`,
    );
  if (t.nextDue) parts.push(`due ${dayLabel(t.nextDue)}`);
  return parts.length ? parts.join(', ') : null;
}

export function EditPlan({ m, onClose }: { m: Model; onClose: () => void }) {
  const save = useMutation(api.plans.savePlan);
  const debt = m.kind === 'debt';
  const investment = m.account.type === 'investment';
  const card = m.account.type === 'credit';
  const [rate, setRate] = useState(m.plan.rate === null ? '' : String(m.plan.rate));
  const [monthly, setMonthly] = useState(m.plan.monthly === null ? '' : String(m.plan.monthly));
  const [retirement, setRetirement] = useState(m.retirement);
  const { busy, error, setError, run } = useSubmit();
  const found = m.activity.monthly;
  const bankRate = m.terms?.rate ?? null;
  const minimum = m.terms?.minimum ?? null;
  // What a blank rate falls back to, and why.
  const fallback =
    bankRate !== null
      ? { rate: bankRate, why: 'from your bank' }
      : m.activity.rate !== null
        ? {
            rate: m.activity.rate,
            why: `estimated from the interest ${debt ? 'charged' : 'paid'} lately`,
          }
        : {
            rate: assumedRate(m.account.type, m.account.subtype),
            why: 'typical for this kind of account',
          };

  async function submit() {
    const r = rate.trim() === '' ? null : Number(rate.replace('%', '').trim());
    const p = monthly.trim() === '' ? null : parseMoney(monthly);
    if (r !== null && (!Number.isFinite(r) || r < 0 || r > 50))
      return setError('Enter a rate from 0 to 50%, or leave it blank.');
    if (monthly.trim() !== '' && p === null)
      return setError('Enter a dollar amount, or leave it blank.');
    // Matching what the account type suggests needs nothing saved.
    const sameAsType = retirement === retirementType(m.account);
    await run(async () => {
      await save({
        account: m.account.id,
        plan: {
          rate: r,
          // Savings go by transfers and goals, so only debts take a payment.
          monthly: debt ? p : null,
          retirement: debt ? m.plan.retirement : sameAsType ? null : retirement,
        },
      });
      onClose();
    });
  }

  return (
    <Dialog title={accountLabel(m.account)} onClose={onClose}>
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          {investment ? 'Expected yearly return (%)' : 'Interest rate (yearly %)'}
          <input
            inputMode="decimal"
            value={rate}
            placeholder={pct(fallback.rate)}
            onChange={(e) => setRate(e.target.value)}
            autoFocus
          />
          <span className="muted small">
            Leave blank to use {pct(fallback.rate)}, {fallback.why}.
            {debt && bankRate === null && ' Your statement shows the real rate.'}
            {!debt && !investment && ' Your bank’s website lists the rate it pays on this account.'}
          </span>
        </label>
        {investment && (
          <div className="risk-presets" role="group" aria-label="Fill in a return by risk">
            {RISK.map((p) => (
              <button
                key={p.label}
                type="button"
                className={'risk-preset' + (rate === String(p.rate) ? ' on' : '')}
                onClick={() => setRate(String(p.rate))}
              >
                <b>{p.label}</b>
                <span className="num">{pct(p.rate)} a year</span>
                <span className="muted small">{p.hint}</span>
              </button>
            ))}
            <p className="muted small">
              Rough long-run yearly averages, before fees and inflation. Real returns rise and fall
              from year to year.
            </p>
          </div>
        )}
        {debt && (
          <Field label="Monthly payment">
            <input
              inputMode="decimal"
              value={monthly}
              placeholder={
                card
                  ? 'Paid in full'
                  : found > 0
                    ? moneyExact(found)
                    : minimum
                      ? moneyExact(minimum)
                      : '$0'
              }
              onChange={(e) => setMonthly(e.target.value)}
            />
            <span className="muted small">
              {card
                ? 'Leave blank if you pay the card off in full each month. If you carry a balance, enter what you pay a month to see when it’s paid off.'
                : found > 0
                  ? `Leave blank to use ${moneyExact(found)}, your usual payment over the last four months.`
                  : minimum
                    ? `Leave blank to use ${moneyExact(minimum)}, the payment your bank lists.`
                    : 'No payments were found. Enter what you pay each month.'}
            </span>
          </Field>
        )}
        {!debt && (
          <label className="choice">
            <input
              type="checkbox"
              checked={retirement}
              onChange={(e) => setRetirement(e.target.checked)}
            />
            <span>
              This is a retirement account
              <span className="muted small block">
                It counts toward your savings at retirement on Savings and loans.
              </span>
            </span>
          </label>
        )}
        <ErrorText text={error} />
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
