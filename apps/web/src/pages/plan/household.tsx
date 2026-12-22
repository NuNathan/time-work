import { type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { api } from '@backend/_generated/api';
import { Dialog } from '../../dialogs';
import { money, moneyExact, percent } from '../../format';
import { useSubmit } from '../../submit';
import { ErrorText, Icon } from '../../ui';
import { percentsFor, splitDescription } from '../Split';

import { type Row, type State } from './rows';

/** A member's part of each shared cost, read-only in their own budget. */
export function HouseholdShare({
  state,
  net,
  openHousehold,
}: {
  state: State;
  net: number;
  openHousehold: () => void;
}) {
  const shared = state.household!;
  const me = shared.members[0];
  const items = shared.items.filter((i) => i.amount > 0);
  return (
    <section className="panel plan-group household" aria-label="Household share">
      <div className="plan-heading">
        <h2>
          <span>
            <Icon name="household" size={20} />
          </span>
          Household share
        </h2>
        <b className="num">{moneyExact(shared.myShare)}</b>
      </div>
      {items.length ? (
        items.map((item) => {
          const mine = item.parts.get(me.person.userId) ?? 0;
          const pct = percentsFor(item.split, shared.members).get(me.person.userId) ?? 0;
          return (
            <div className="plan-row plan-shared" key={item.id}>
              <span className="plan-name">
                {item.name}
                {item.kind === 'saving' && <span className="muted small"> (saving)</span>}
              </span>
              <span className="plan-share num" title={splitDescription(item.split, shared.members)}>
                {shared.members.length > 1
                  ? `${pct}% of ${money(item.amount)}`
                  : money(item.amount)}
              </span>
              <span className="num plan-fixed">{moneyExact(mine)}</span>
              {net > 0 && (
                <span className="sr-only">{percent(mine / net, 0)} of your take-home pay</span>
              )}
            </div>
          );
        })
      ) : (
        <p className="muted small plan-note">
          No shared costs yet. Add rent, groceries and other shared bills to the household budget,
          and your part shows up here.
        </p>
      )}
      <button className="button quiet small plan-add" type="button" onClick={openHousehold}>
        <Icon name="edit" size={15} />{' '}
        {items.length ? 'Change shared costs or splits' : 'Add shared costs'}
      </button>
    </section>
  );
}

export function MoveToHousehold({
  rows,
  group,
  repeats,
  onClose,
  onMoved,
}: {
  rows: (Row & { amount: number | null })[];
  /** Set when moving a whole group; it keeps its name in the household. */
  group?: string;
  repeats: Set<string>;
  onClose: () => void;
  onMoved: () => void;
}) {
  const moveLines = useMutation(api.budgets.moveToHousehold);
  const { busy, error, run } = useSubmit();
  const title = group ?? (rows[0].name.trim() || 'this line');
  const unnamed = rows.find((r) => !r.name.trim());
  const invalid = rows.find((r) => r.amount === null);
  const repeat = rows.find((r) => repeats.has(r.id));
  const problem = unnamed
    ? 'Give every line a name first.'
    : invalid
      ? `Enter a valid monthly amount for ${invalid.name.trim()} first.`
      : repeat
        ? `The household already has ${repeat.name.trim()}. Remove it from your own budget instead.`
        : '';
  const total = rows.reduce((a, r) => a + (r.amount ?? 0), 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (problem) return;
    await run(async () => {
      await moveLines({
        lines: rows.map((r) => ({
          id: r.id,
          name: r.name.trim(),
          amount: r.amount!,
          kind: r.kind,
          ...(r.matches ? { matches: r.matches } : {}),
        })),
        ...(group ? { group } : {}),
      });
      onMoved();
    });
  }

  return (
    <Dialog title={`Move ${title} to the household?`} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {problem ? (
          <ErrorText text={problem} />
        ) : group ? (
          <>
            <p>
              The <b>{group}</b> group, {money(total)} a month, moves to the household with its{' '}
              {rows.length} line{rows.length === 1 ? '' : 's'}:{' '}
              {rows.map((r) => r.name.trim()).join(', ')}. Each is split equally to start, and your
              part shows in your household share.
            </p>
            <p className="muted small">
              Everyone in the household can see and edit them, and change their splits in the
              household budget. Spending you already logged under them stays in your own log.
            </p>
          </>
        ) : (
          <>
            <p>
              <b>{title}</b>, {money(total)} a month, becomes a shared{' '}
              {rows[0].kind === 'saving' ? 'savings goal' : 'cost'}, split equally to start. Your
              part of it then shows in your household share.
            </p>
            <p className="muted small">
              Everyone in the household can see and edit it, and change its split in the household
              budget. Spending you already logged under it stays in your own log.
            </p>
          </>
        )}
        <ErrorText text={error} />
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={busy || !!problem}>
            {busy ? 'Moving…' : 'Move to household'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
