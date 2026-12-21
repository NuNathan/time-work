import { useState, type ReactNode } from 'react';
import { Dialog } from '../../dialogs';
import { moneyExact, percent } from '../../format';
import { Field, Icon } from '../../ui';

import type { Row } from './rows';

export function PlanBundle({
  name,
  rows,
  net,
  open,
  toggle,
  edit,
  ungroup,
  toHousehold,
  children,
}: {
  name: string;
  rows: { amount: number | null }[];
  /** Take-home pay, for a personal budget's share column. 0 hides it. */
  net: number;
  open: boolean;
  toggle: () => void;
  edit: () => void;
  ungroup: () => void;
  /** Moves the whole group to the household budget. */
  toHousehold?: () => void;
  children: ReactNode;
}) {
  const total = rows.reduce((a, r) => a + (r.amount ?? 0), 0);
  const share = net ? total / net : 0;
  const [menu, setMenu] = useState(false);
  return (
    <div className={'plan-bundle' + (open ? ' open' : '')}>
      <div className="plan-row plan-bundle-row">
        <button type="button" className="plan-bundle-toggle" aria-expanded={open} onClick={toggle}>
          <Icon name={open ? 'down' : 'right'} size={16} />
          <b>{name}</b>
          <span className="muted small">
            {rows.length} item{rows.length === 1 ? '' : 's'}
          </span>
        </button>
        {net ? (
          <div className="plan-share num" title="Share of take-home pay">
            <span className="sr-only">Share of take-home pay </span>
            <span className="plan-track" aria-hidden="true">
              <i style={{ width: percent(Math.min(1, share)) }} />
            </span>
            {percent(share, 0)}
          </div>
        ) : (
          <span />
        )}
        <b className="plan-bundle-total num">{moneyExact(total)}</b>
        <div
          className="plan-options"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
          }}
        >
          <button
            type="button"
            aria-label={`Options for the ${name} group`}
            className="icon-button"
            aria-expanded={menu}
            onClick={(e) => {
              e.currentTarget.focus();
              setMenu(!menu);
            }}
          >
            <Icon name="more" />
          </button>
          {menu && (
            <div className="plan-menu" onMouseDown={(e) => e.preventDefault()}>
              <button
                type="button"
                onClick={() => {
                  setMenu(false);
                  edit();
                }}
              >
                Rename or change items…
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenu(false);
                  ungroup();
                }}
              >
                Ungroup
              </button>
              {toHousehold && (
                <button
                  type="button"
                  onClick={() => {
                    setMenu(false);
                    toHousehold();
                  }}
                >
                  Move group to household
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {open && <div className="plan-bundle-items">{children}</div>}
    </div>
  );
}

/** Puts lines in a group, or renames a group and changes what's in it. */
export function GroupDialog({
  name: initial,
  start,
  rows,
  others,
  onClose,
  apply,
}: {
  name: string;
  /** The line the group was started from, ticked to begin with. */
  start?: string;
  rows: (Row & { amount: number | null })[];
  /** Other groups in this part of the budget, to pick from. */
  others: string[];
  onClose: () => void;
  apply: (name: string, ids: Set<string>) => void;
}) {
  const [name, setName] = useState(initial);
  const [ids, setIds] = useState(
    () =>
      new Set(
        rows
          .filter((r) => r.id === start || (initial && r.group?.trim() === initial))
          .map((r) => r.id),
      ),
  );
  const clean = name.trim();
  // Picking another group takes in its lines too, so it isn't split in two.
  function pick(other: string) {
    setName(other);
    setIds(new Set([...ids, ...rows.filter((r) => r.group?.trim() === other).map((r) => r.id)]));
  }
  return (
    <Dialog title={initial ? `Change the ${initial} group` : 'Add to a group'} onClose={onClose}>
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (clean && ids.size) apply(clean, ids);
        }}
      >
        <Field label="Group name">
          <input
            value={name}
            maxLength={40}
            placeholder="e.g. Streaming"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        {!initial && others.length > 0 && (
          <div className="row group-picks">
            <span className="muted small">Or add to</span>
            {others.map((g) => (
              <button key={g} type="button" className="button quiet small" onClick={() => pick(g)}>
                {g}
              </button>
            ))}
          </div>
        )}
        <fieldset className="choices">
          <legend>What’s in it</legend>
          <div className="list compact">
            {rows.map((r) => (
              <label key={r.id} className="bank-pick">
                <input
                  type="checkbox"
                  checked={ids.has(r.id)}
                  onChange={(e) => {
                    const next = new Set(ids);
                    if (e.target.checked) next.add(r.id);
                    else next.delete(r.id);
                    setIds(next);
                  }}
                />
                <span className="grow">
                  {r.name.trim() || 'Unnamed line'}
                  {r.group?.trim() && r.group.trim() !== clean && (
                    <span className="muted small"> · now in {r.group.trim()}</span>
                  )}
                </span>
                <span className="num">{r.amount !== null ? moneyExact(r.amount) : '—'}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="muted small">
          A group shows its total in your plan and spending log, and opens to show what’s in it.
          Each line keeps its own amount{rows.some((r) => r.split) ? ' and split' : ''}.
        </p>
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={!clean || !ids.size}>
            {initial ? 'Save group' : 'Group'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
