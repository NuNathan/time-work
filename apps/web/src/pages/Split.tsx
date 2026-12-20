import { useState } from 'react';
import {
  cleanCustom,
  divide,
  splitFractions,
  wholePercents,
  type Split as AnySplit,
} from '@timework/core/budget';
import type { MemberIncome, Split } from '../budget-data';
import { Dialog } from '../dialogs';
import { money, moneyExact } from '../format';
import { Tabs } from '../ui';

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Each member's whole percent of an item under a split. */
export function percentsFor(split: AnySplit | undefined, members: MemberIncome[]) {
  const ids = members.map((m) => m.person.userId as string);
  const incomes = Object.fromEntries(members.map((m) => [m.person.userId, m.net]));
  return wholePercents(splitFractions(split, ids, incomes));
}

/** A short label for a split, like "Even" or "60 / 40". */
export function splitLabel(split: Split | undefined, members: MemberIncome[]) {
  const mode = split?.mode ?? 'equal';
  if (members.length < 2) return 'Just you';
  if (mode === 'equal') return 'Even split';
  const percents = [...percentsFor(split, members).values()];
  const ratio = members.length === 2 ? percents.join(' / ') : null;
  if (mode === 'income') return ratio ? `By income ${ratio}` : 'By income';
  return ratio ?? 'Custom split';
}

/** The split as a sentence for screen readers and tooltips. */
export function splitDescription(split: Split | undefined, members: MemberIncome[]) {
  const percents = percentsFor(split, members);
  return members
    .map(
      (m) =>
        `${m.person.isMe ? 'You' : firstName(m.person.name)} ${percents.get(m.person.userId)}%`,
    )
    .join(', ');
}

/** Who pays what for one item: "You $800 · Alex $800". */
export function PartsLine({
  parts,
  members,
}: {
  parts: Map<string, number>;
  members: MemberIncome[];
}) {
  if (members.length < 2) return null;
  return (
    <div className="split-parts num">
      {members.map((m) => (
        <span key={m.person.userId} className={m.person.isMe ? 'me' : undefined}>
          {m.person.isMe ? 'You' : firstName(m.person.name)}{' '}
          <b>{moneyExact(parts.get(m.person.userId) ?? 0)}</b>
        </span>
      ))}
    </div>
  );
}

export function SplitEditor({
  name,
  amount,
  split,
  members,
  onClose,
  apply,
}: {
  name: string;
  amount: number;
  split: Split | undefined;
  members: MemberIncome[];
  onClose: () => void;
  apply: (split: Split, everywhere: boolean) => void;
}) {
  const ids = members.map((m) => m.person.userId as string);
  const [mode, setMode] = useState<Split['mode']>(split?.mode ?? 'equal');
  // Custom percents as typed, starting from whatever the item uses now.
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries([...percentsFor(split, members)].map(([id, p]) => [id, String(p)])),
  );
  const custom = ids.map((userId) => {
    const text = typed[userId] ?? '0';
    const percent = /^\d{1,3}$/.test(text.trim()) ? Number(text) : NaN;
    return { userId, percent };
  });
  const total = custom.reduce((a, s) => a + (Number.isFinite(s.percent) ? s.percent : 0), 0);
  const customValid = custom.every((s) => s.percent >= 0 && s.percent <= 100) && total === 100;
  const next: AnySplit =
    mode === 'custom' ? { mode, shares: custom.map((s) => ({ ...s })) } : { mode };
  const valid = mode !== 'custom' || customValid;
  const preview = valid ? percentsFor(next, members) : null;
  const parts = valid ? divide(amount, splitFractions(next, ids, incomesOf(members))) : null;
  const noIncome = members.filter((m) => !m.net);
  const pair = members.length === 2;

  function setPercent(userId: string, text: string) {
    const clean = text.replace(/[^\d]/g, '').slice(0, 3);
    if (pair) {
      // With two people, the other part follows so the split stays at 100%.
      const other = ids.find((id) => id !== userId)!;
      const value = Math.min(100, Number(clean || 0));
      setTyped({ [userId]: clean, [other]: String(100 - value) });
    } else setTyped({ ...typed, [userId]: clean });
  }

  function submit(everywhere: boolean) {
    if (!valid) return;
    // Member IDs come from the household, so they are user IDs.
    apply((next.mode === 'custom' ? cleanCustom(next.shares, ids) : next) as Split, everywhere);
  }

  return (
    <Dialog title={`Split ${name || 'this item'}`} onClose={onClose}>
      <form
        className="dialog-body split-editor"
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <Tabs
          label="How to split"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'equal', label: 'Even' },
            { value: 'income', label: 'By income' },
            { value: 'custom', label: 'Custom' },
          ]}
        />
        <p className="muted small">
          {mode === 'equal'
            ? 'Everyone pays the same part.'
            : mode === 'income'
              ? 'Each person pays in proportion to their take-home pay, so the parts stay fair when pay changes.'
              : 'Choose each person’s percent. The parts must add up to 100%.'}
          {mode === 'income' &&
            noIncome.length > 0 &&
            ` ${noIncome.map((m) => (m.person.isMe ? 'You have' : `${firstName(m.person.name)} has`)).join(' and ')} no take-home pay yet, so ${noIncome.length === members.length ? 'it’s split evenly for now' : 'they pay nothing'}.`}
        </p>
        {mode === 'custom' && pair && (
          <label className="split-slider">
            <span className="sr-only">{firstName(members[0].person.name)}’s percent</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Number.isFinite(custom[0].percent) ? custom[0].percent : 50}
              onChange={(e) => setPercent(ids[0], e.target.value)}
            />
          </label>
        )}
        <div className="split-members">
          {members.map((m) => {
            const id = m.person.userId;
            const label = m.person.isMe ? 'You' : m.person.name;
            return (
              <div key={id} className="split-member">
                <span className="grow">
                  <b>{label}</b>
                  {mode === 'income' && (
                    <span className="muted small"> takes home {money(m.net)}/mo</span>
                  )}
                </span>
                {mode === 'custom' ? (
                  <label className="split-percent">
                    <input
                      inputMode="numeric"
                      aria-label={`${label} percent`}
                      value={typed[id] ?? ''}
                      onChange={(e) => setPercent(id, e.target.value)}
                      aria-invalid={!customValid}
                    />
                    %
                  </label>
                ) : (
                  <span className="num muted">{preview?.get(id)}%</span>
                )}
                <b className="num split-dollars">{parts ? moneyExact(parts.get(id) ?? 0) : '—'}</b>
              </div>
            );
          })}
        </div>
        {mode === 'custom' && !customValid && (
          <p className="error small">The parts add up to {total}%. Make them add up to 100%.</p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button quiet"
            disabled={!valid}
            onClick={() => submit(true)}
          >
            Use for every item
          </button>
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button" disabled={!valid}>
            Apply
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const incomesOf = (members: MemberIncome[]) =>
  Object.fromEntries(members.map((m) => [m.person.userId, m.net]));
