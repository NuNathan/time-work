import { useState, type FormEvent } from 'react';
import type { Task, Workplace } from '@timework/core/types';
import { deleteChanges } from '../records';
import { ErrorText, Field } from '../ui';

import { Dialog, useSave } from './shared';

export function DeleteDialog({
  workplace: w,
  tasks,
  onClose,
}: {
  workplace: Workplace;
  tasks: Task[];
  onClose: () => void;
}) {
  const save = useSave();
  const [typed, setTyped] = useState('');
  const own = tasks.filter((t) => t.workplaceId === w.id);
  const sessions = own.reduce((n, t) => n + t.timeLogs.length, 0);
  const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  const parts = [
    count(w.hoursEntries?.length ?? 0, 'hours entry', 'hours entries'),
    count(sessions, 'timed session', 'timed sessions'),
    count(w.extraPay?.length ?? 0, 'tips or pay entry', 'tips and pay entries'),
  ];
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (typed.trim() !== w.name.trim()) return;
    if (await save.run(deleteChanges(w, tasks))) {
      onClose();
      window.location.hash = '#/workplaces';
    }
  }
  return (
    <Dialog title={`Delete ${w.name}?`} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <p>
          This deletes the workplace and everything logged there: {parts.join(', ')}. It’s removed
          from the phone app too, and it can’t be undone.
        </p>
        <p className="muted small">
          To keep the history for your totals and taxes, archive the workplace instead.
        </p>
        <Field label="Type the workplace name to confirm">
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
        <ErrorText text={save.error} />
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button danger" disabled={save.busy || typed.trim() !== w.name.trim()}>
            {save.busy ? 'Deleting…' : 'Delete workplace'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
