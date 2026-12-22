import { useRef, useState } from 'react';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import { accountLabel } from '../../bank-data';
import { type Category, type MemberIncome } from '../../budget-data';
import { percent } from '../../format';
import { Icon } from '../../ui';
import { PartsLine, splitDescription, splitLabel } from '../Split';
import { countsSummary } from './counts';

import { type Line, type Row } from './rows';
import type { FunctionReturnType } from 'convex/server';

type Saver = FunctionReturnType<typeof api.bank.accounts>[number];

/** One line of the plan: its name, its share or split, and its monthly amount. */
export function PlanRow({
  row: c,
  net,
  isHousehold,
  members,
  groups,
  savers,
  parts,
  repeated,
  edit,
  onRemove,
  onSplit,
  toHousehold,
  onGroup,
  onCounts,
}: {
  row: Line;
  net: number;
  isHousehold: boolean;
  members: MemberIncome[];
  groups: Record<Category['kind'], string>;
  savers: Saver[];
  /** Each member's part, for a household line. */
  parts?: Map<string, number>;
  /** Already a household cost, so it would count twice. */
  repeated: boolean;
  edit: (patch: Partial<Row>) => void;
  onRemove: () => void;
  onSplit: () => void;
  toHousehold?: () => void;
  onGroup: () => void;
  /** Chooses which bank categories count toward this line. */
  onCounts: () => void;
}) {
  const share = net && c.amount ? c.amount / net : 0;
  return (
    <div className="plan-row">
      <input
        className="plan-name"
        aria-label="Category name"
        maxLength={40}
        placeholder={isHousehold ? 'Shared cost' : 'Category name'}
        autoFocus={!c.name && !c.text}
        value={c.name}
        onChange={(e) => edit({ name: e.target.value })}
        aria-invalid={!c.name.trim() || repeated}
      />
      {isHousehold ? (
        <button
          type="button"
          className="split-button"
          disabled={members.length < 2}
          title={splitDescription(c.split, members)}
          aria-label={`Split for ${c.name || 'this cost'}: ${splitDescription(c.split, members)}. Change split`}
          onClick={onSplit}
        >
          {splitLabel(c.split, members)}
        </button>
      ) : (
        <div className="plan-share num" title="Share of take-home pay">
          <span className="sr-only">Share of take-home pay </span>
          <span className="plan-track" aria-hidden="true">
            <i style={{ width: percent(Math.min(1, share)) }} />
          </span>
          {net ? percent(share, 0) : '—'}
        </div>
      )}
      <label className="plan-amount">
        <span aria-hidden="true">$</span>
        <input
          inputMode="decimal"
          aria-label={`Monthly amount for ${c.name || 'category'}`}
          placeholder="0.00"
          value={c.text}
          aria-invalid={c.amount === null}
          onChange={(e) => edit({ text: e.target.value.replace(/\$/g, '') })}
        />
      </label>
      <RowActions
        name={c.name}
        kind={c.kind}
        groups={groups}
        move={(kind) => edit({ kind })}
        remove={onRemove}
        toHousehold={toHousehold}
        inGroup={!!c.group?.trim()}
        group={onGroup}
        ungroup={() => edit({ group: undefined })}
        counts={c.kind === 'spending' ? onCounts : undefined}
      />
      {!isHousehold && c.kind === 'saving' && savers.length > 0 && (
        <label className="plan-row-account small">
          <Icon name="bank" size={14} />
          <span className="muted">Put it in</span>
          <select
            value={savers.some((a) => a.id === c.account) ? c.account : ''}
            aria-label={`Account for ${c.name || 'this saving'}`}
            onChange={(e) =>
              edit({ account: (e.target.value || undefined) as Id<'bankAccounts'> | undefined })
            }
          >
            <option value="">No particular account</option>
            {savers.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)} · {a.bank}
              </option>
            ))}
          </select>
        </label>
      )}
      {c.kind === 'spending' && c.matches && (
        <span className="plan-row-counts small">
          <span className="muted">Counts {countsSummary(c)} from the bank</span>{' '}
          <button type="button" className="link-button" onClick={onCounts}>
            Change
          </button>
        </span>
      )}
      {repeated && (
        <span className="plan-row-error error small">
          Already a household cost. Your part is in Household share.
        </span>
      )}
      {parts && <PartsLine parts={parts} members={members} />}
    </div>
  );
}

export function RowActions({
  name,
  kind,
  groups,
  move,
  remove,
  toHousehold,
  inGroup,
  group,
  ungroup,
  counts,
}: {
  name: string;
  kind: Category['kind'];
  groups: Record<Category['kind'], string>;
  move: (kind: Category['kind']) => void;
  remove: () => void;
  /** For a personal line when the person is in a household. */
  toHousehold?: () => void;
  inGroup: boolean;
  group: () => void;
  ungroup: () => void;
  /** For a spending line: choose what bank spending counts toward it. */
  counts?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const target = kind === 'saving' ? 'spending' : 'saving';
  return (
    <div
      className="plan-options"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setOpen(false);
          button.current?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        aria-label={`Options for ${name || 'category'}`}
        className="icon-button"
        aria-expanded={open}
        onClick={() => {
          button.current?.focus();
          setOpen(!open);
        }}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="plan-menu" onMouseDown={(e) => e.preventDefault()}>
          <button type="button" onClick={() => move(target)}>
            Move to {groups[target].toLowerCase()}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              group();
            }}
          >
            {inGroup ? 'Change group…' : 'Add to a group…'}
          </button>
          {counts && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                counts();
              }}
            >
              Choose what counts here…
            </button>
          )}
          {inGroup && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                ungroup();
              }}
            >
              Take out of group
            </button>
          )}
          {toHousehold && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                toHousehold();
              }}
            >
              Move to household
            </button>
          )}
          <button type="button" className="error" onClick={remove}>
            Remove category
          </button>
        </div>
      )}
    </div>
  );
}
