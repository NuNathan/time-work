import { BrowserWorkContext } from '../browser-work';
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { localFields } from '@timework/core/time';
import type { Workplace } from '@timework/core/types';
import type { Change } from '@timework/core/sync';
import { usePush } from '../records';
import { ErrorText, Icon } from '../ui';
import { reason, useSubmit } from '../submit';

// Forms share the same record changes in browser-only and signed-in mode.

export const today = () => localFields(Date.now()).day;
export const rateError = (
  <p className="error small">Enter a rate in dollars and cents, like 18.50.</p>
);

/**
 * Applies record changes in browser-only or signed-in mode. `describe` says
 * what went wrong: browser-only saves fail with a message of their own.
 */
export function useApply() {
  const local = useContext(BrowserWorkContext);
  const push = usePush();
  return {
    apply: async (changes: Change[]) => (local ? local.save(changes) : push(changes)),
    describe: (e: unknown) => (local && e instanceof Error ? e.message : reason(e)),
  };
}

/** Runs one save at a time and keeps its error to show. */
export function useSave() {
  const { apply, describe } = useApply();
  const submit = useSubmit(describe);
  return { ...submit, run: (changes: Change[]) => submit.run(() => apply(changes)) };
}

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Actions({
  busy,
  label,
  disabled,
  onClose,
  extra,
  danger,
}: {
  busy: boolean;
  label: string;
  disabled?: boolean;
  onClose: () => void;
  extra?: ReactNode;
  danger?: boolean;
}) {
  return (
    <div className="dialog-actions">
      {extra}
      <span className="grow" />
      <button type="button" className="button quiet" onClick={onClose}>
        Cancel
      </button>
      <button className={danger ? 'button danger' : 'button'} disabled={busy || disabled}>
        {busy ? 'Saving…' : label}
      </button>
    </div>
  );
}

/** A delete button that asks once more before it deletes. */
export function DeleteButton({ busy, onDelete }: { busy: boolean; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button
      type="button"
      className="button danger small"
      disabled={busy}
      onClick={() => (sure ? onDelete() : setSure(true))}
    >
      {sure ? 'Delete for good' : 'Delete'}
    </button>
  );
}

/** Pick a workplace, shown as a list of cards with each one's color. */
export function PlacePicker({
  places,
  value,
  onChange,
}: {
  places: Workplace[];
  value: Workplace;
  onChange: (w: Workplace) => void;
}) {
  if (places.length < 2) return null;
  return (
    <fieldset className="choices compact">
      <legend>Workplace</legend>
      {places.map((w) => (
        <label key={w.id} className="choice">
          <input
            type="radio"
            name="workplace"
            checked={value.id === w.id}
            onChange={() => onChange(w)}
          />
          <i className="dot" style={{ background: w.color }} />
          <b>{w.name}</b>
        </label>
      ))}
    </fieldset>
  );
}

/** Asks before doing something that can't be undone. */
export function ConfirmDialog({
  title,
  children,
  action,
  onConfirm,
  describe,
  onClose,
}: {
  title: string;
  children: ReactNode;
  action: string;
  onConfirm: () => Promise<unknown>;
  describe?: (e: unknown) => string;
  onClose: () => void;
}) {
  const { busy, error, run } = useSubmit(describe);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await run(onConfirm)) onClose();
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {children}
        <ErrorText text={error} />
        <Actions busy={busy} label={action} danger onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** For a workplace paid from bank deposits, what logged pay counts for. */
export function RecordOnly({ w, what }: { w: Pick<Workplace, 'name' | 'payFrom'>; what: string }) {
  if (w.payFrom !== 'bank') return null;
  return (
    <p className="muted small">
      {w.name} counts pay from bank deposits only, so {what} {what.endsWith('s') ? 'are' : 'is'}{' '}
      kept as a record and won’t add to your income.
    </p>
  );
}
