import { useState } from 'react';
import { type Income } from '../../budget-data';
import { Dialog } from '../../dialogs';
import { moneyExact } from '../../format';
import { Field, Tabs } from '../../ui';

import { readAmount, type State } from './rows';

export function IncomeEditor({
  income,
  tracked,
  onClose,
  apply,
}: {
  income: Income;
  tracked: State['tracked'];
  onClose: () => void;
  apply: (income: Income) => void;
}) {
  const [source, setSource] = useState(income.source);
  const [pay, setPay] = useState(income.source === 'manual' ? String(income.gross) : '');
  const [tax, setTax] = useState(income.source === 'manual' ? String(income.taxes) : '');
  const gross = source === 'manual' ? readAmount(pay) : tracked.gross;
  const taxes = source === 'manual' ? readAmount(tax) : tracked.taxes;
  const valid = gross !== null && taxes !== null;
  return (
    <Dialog title="Monthly income" onClose={onClose}>
      <form
        className="dialog-body plan-income"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) apply(source === 'manual' ? { source, gross, taxes } : { source });
        }}
      >
        <Tabs
          label="Income source"
          value={source}
          onChange={setSource}
          options={[
            { value: 'tracked', label: 'From logged work' },
            { value: 'manual', label: 'Enter amounts' },
          ]}
        />
        {source === 'tracked' ? (
          <p className="muted small">
            {!tracked.loaded
              ? 'Loading logged income…'
              : gross
                ? `${tracked.basis}. Tax is estimated at that pace for a full year.`
                : 'No work logged in the last three full months. Enter amounts here or log work on My work.'}
          </p>
        ) : (
          <div className="field-pair">
            <Field label="Gross pay per month">
              <input
                inputMode="decimal"
                value={pay}
                placeholder="$0.00"
                onChange={(e) => setPay(e.target.value)}
                aria-invalid={!!pay && gross === null}
              />
            </Field>
            <Field label="Tax and deductions per month">
              <input
                inputMode="decimal"
                value={tax}
                placeholder="$0.00"
                onChange={(e) => setTax(e.target.value)}
                aria-invalid={!!tax && taxes === null}
              />
            </Field>
          </div>
        )}
        {valid && (
          <div className="plan-balance num">
            <span>Monthly take-home</span>
            <strong>{moneyExact(Math.max(0, gross - taxes))}</strong>
          </div>
        )}
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={!valid || (source === 'tracked' && !tracked.loaded)}>
            Apply to plan
          </button>
        </div>
      </form>
    </Dialog>
  );
}
