import { sharedDuplicates } from '@timework/core/budget';
import { typicalCategories, type Category } from '../../budget-data';
import { Icon } from '../../ui';

import { toRows, type Row, type State } from './rows';

/** The first step of an empty plan: start from typical lines or add one. */
export function PlanStart({
  isHousehold,
  shared,
  net,
  householdShare,
  onReplace,
  onAdd,
}: {
  isHousehold: boolean;
  shared: State['household'];
  net: number;
  householdShare: number;
  onReplace: (rows: Row[]) => void;
  onAdd: (kind: Category['kind']) => void;
}) {
  return isHousehold ? (
    <section className="panel plan-start">
      <h2>List what you share</h2>
      <p className="muted">
        Add the costs everyone in the household pays toward, like rent, groceries and bills. Then
        choose how each one is split. Each person’s part shows in their own budget.
      </p>
      <div className="row">
        <button
          type="button"
          className="button"
          onClick={() => onReplace(toRows(typicalCategories(net, 'household')))}
        >
          Start with common shared costs
        </button>
        <button type="button" className="button secondary" onClick={() => onAdd('spending')}>
          <Icon name="plus" size={16} /> Add a shared cost
        </button>
      </div>
    </section>
  ) : (
    <section className="panel plan-start">
      <h2>{shared ? 'Plan the rest of your pay' : 'Plan your take-home pay'}</h2>
      <p className="muted">
        {shared
          ? 'Add what you spend and save on your own, outside the household costs.'
          : 'Start with common expenses and savings goals, or build your own list.'}
        {!net && ' Set your monthly income to calculate suggested amounts.'}
      </p>
      <div className="row">
        <button
          type="button"
          className="button"
          onClick={() =>
            onReplace(
              toRows(
                // Leave out anything the household already shares.
                typicalCategories(
                  Math.max(0, net - householdShare),
                  shared ? 'member' : 'personal',
                ).filter((c) => !sharedDuplicates([c], shared?.items ?? []).length),
              ),
            )
          }
        >
          Start from a typical split
        </button>
        <button type="button" className="button secondary" onClick={() => onAdd('spending')}>
          <Icon name="plus" size={16} /> Add a category
        </button>
      </div>
    </section>
  );
}
