import { useState } from 'react';
import { BUDGET_CATEGORIES, lineCategories, lineForCategory } from '@timework/core/bank';
import { nameKey } from '@timework/core/budget';
import { Dialog } from '../../dialogs';
import { useOwnCategories } from '../../category-pick';

import { listNames, type Row } from './rows';

/** The categories a line counts, said briefly: "Internet and Phone". */
export function countsSummary(row: Pick<Row, 'name' | 'matches'>, extra: string[] = []) {
  const list = lineCategories(row, extra);
  return list.length ? listNames(list) : 'nothing from the bank';
}

/**
 * Which bank categories count toward a budget line. By default a line counts
 * what its name suggests: "Internet and phone" counts both. Unticking Phone
 * leaves phone bills to each person's own budget.
 */
export function CountsDialog({
  row,
  rows,
  isHousehold,
  onClose,
  apply,
}: {
  row: Row;
  /** Every spending line in this plan, to say where a category goes now. */
  rows: Row[];
  isHousehold: boolean;
  onClose: () => void;
  apply: (matches: string[] | undefined) => void;
}) {
  const own = useOwnCategories();
  const all = [...new Map([...BUDGET_CATEGORIES, ...own].map((c) => [nameKey(c), c])).values()];
  const auto = lineCategories({ name: row.name }, own);
  const [ticked, setTicked] = useState(() => new Set(lineCategories(row, own).map(nameKey)));
  const name = row.name.trim() || 'this line';
  // A line always counts the category it's named after.
  const fixed = (c: string) =>
    nameKey(c) === nameKey(row.name) || nameKey(row.name) === 'other ' + nameKey(c);
  const others = rows.filter((r) => r.id !== row.id && r.kind === 'spending');
  const elsewhere = (c: string) => {
    const place = lineForCategory(c, others);
    return place && 'line' in place ? place.line.name.trim() : null;
  };
  const same = (a: Set<string>, b: string[]) =>
    a.size === b.length && b.every((c) => a.has(nameKey(c)));
  const list = all.filter((c) => ticked.has(nameKey(c)));
  return (
    <Dialog title={`What counts toward ${name}`} onClose={onClose}>
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          apply(same(ticked, auto) ? undefined : list);
        }}
      >
        <p className="muted">
          Bank spending in the ticked categories counts toward {name}
          {isHousehold ? ' for everyone in the household' : ''}. Untick one to leave it out
          {isHousehold ? ', so it stays in each person’s own budget' : ''}.
        </p>
        <fieldset className="choices">
          <legend>Categories</legend>
          <div className="list compact counts-list">
            {all.map((c) => {
              const k = nameKey(c);
              const there = !ticked.has(k) && elsewhere(c);
              return (
                <label key={c} className="bank-pick">
                  <input
                    type="checkbox"
                    checked={ticked.has(k)}
                    disabled={fixed(c)}
                    onChange={(e) => {
                      const next = new Set(ticked);
                      if (e.target.checked) next.add(k);
                      else next.delete(k);
                      setTicked(next);
                    }}
                  />
                  <span className="grow">
                    {c}
                    {fixed(c) && <span className="muted small"> · named after it</span>}
                    {there && <span className="muted small"> · now counts toward {there}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <p className="muted small">
          A transaction can also go to another category of its own: choose its category in your
          month so far or in Banking.
        </p>
        <div className="dialog-actions">
          {row.matches && (
            <button
              type="button"
              className="button quiet small"
              onClick={() => setTicked(new Set(auto.map(nameKey)))}
            >
              Go by the name again
            </button>
          )}
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button">Done</button>
        </div>
      </form>
    </Dialog>
  );
}
