import { useState } from 'react';
import { useBudget, type BudgetScope } from '../budget-data';
import { MoneyFlow } from '../sankey';
import { Empty, PageHead, Tabs } from '../ui';
import { useViewer } from '../viewer';
import { BudgetScopeTabs } from './Budget';

export function Flow() {
  const { household } = useViewer();
  const [chosen, setScope] = useState<BudgetScope>('me');
  const [span, setSpan] = useState<'month' | 'year'>('month');
  const scope = household ? chosen : 'me';
  const state = useBudget(scope);
  const k = span === 'year' ? 12 : 1;
  const categories = state.budget?.categories ?? [];
  const owner = scope === 'household' && household ? household.name : 'My';
  return (
    <div className="page">
      <PageHead title="Money flow">
        How gross pay splits into taxes and take-home pay, and where take-home pay goes in your
        budget. Each amount shows its share of gross pay.
      </PageHead>
      <div className="filters">
        <BudgetScopeTabs scope={scope} onChange={setScope} />
        <Tabs
          label="Time span"
          value={span}
          onChange={setSpan}
          options={[
            { value: 'month', label: 'Per month' },
            { value: 'year', label: 'Per year' },
          ]}
        />
      </div>
      {state.loading ? (
        <p className="muted">Loading budget…</p>
      ) : !state.gross || !categories.length ? (
        <Empty title={state.gross ? 'Plan your budget first' : 'No income to show yet'}>
          <p className="muted">
            {state.gross
              ? 'The flow follows your budget categories. Add them on the Budget page.'
              : 'Log work on the My work page, or enter your income on the Budget page.'}
          </p>
          <a className="button" href="#/budget">
            Go to Budget
          </a>
        </Empty>
      ) : (
        <MoneyFlow
          title={`${owner === 'My' ? 'My' : owner} ${span === 'year' ? 'yearly' : 'monthly'} money flow`}
          flow={{
            gross: state.gross * k,
            taxes: state.taxes * k,
            categories: categories.map((c) => ({ ...c, amount: c.amount * k })),
          }}
        />
      )}
    </div>
  );
}
