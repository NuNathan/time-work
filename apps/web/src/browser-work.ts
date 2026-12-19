import { createContext } from 'react';
import { readBackup, type Backup } from '@timework/core/backup';
import { applyRemote, freshState, type Change } from '@timework/core/sync';
import type { PersonData } from './data';

// Local work is completely separate from signed-in feeds. Persist only after
// an explicit edit and refuse to overwrite data another tab has changed.
const key = 'timework.browser-work.v1';
export const BrowserWorkContext = createContext<BrowserWork | null>(null);

export class BrowserWork {
  private raw: string | null;
  snapshot: PersonData;
  private listeners = new Set<() => void>();

  constructor(private storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage) {
    this.raw = storage.getItem(key);
    this.snapshot = { loaded: true, denied: false, data: this.read(this.raw) };
  }

  private read(raw: string | null): Backup {
    return raw === null ? { workplaces: [], tasks: [] } : readBackup(raw);
  }
  private publish(raw: string | null, data: Backup) {
    this.raw = raw;
    this.snapshot = { loaded: true, denied: false, data };
    for (const notify of this.listeners) notify();
  }
  private refresh = () => {
    const next = this.storage.getItem(key);
    if (next !== this.raw) this.publish(next, this.read(next));
  };
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    if (this.listeners.size === 1) {
      window.addEventListener('storage', this.refresh);
      this.refresh();
    }
    return () => {
      this.listeners.delete(notify);
      if (!this.listeners.size) window.removeEventListener('storage', this.refresh);
    };
  };
  save(changes: Change[]) {
    if (this.storage.getItem(key) !== this.raw) {
      this.refresh();
      throw new Error('Another tab changed your work. Review it before saving again.');
    }
    const { local } = applyRemote(this.snapshot.data, freshState(), changes, Date.now(), true);
    const next = JSON.stringify(local);
    const data = readBackup(next);
    try {
      this.storage.setItem(key, next);
    } catch {
      throw new Error(
        'This browser could not save your changes. Check storage settings and available space.',
      );
    }
    this.publish(next, data);
  }
}
