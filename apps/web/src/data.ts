import { BrowserWorkContext } from './browser-work';
import { useContext, useMemo, useSyncExternalStore } from 'react';
import { ConvexReactClient } from 'convex/react';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import type { SyncTable } from '@backend/schema';
import { build, emptyCursor, keyOf, type Change, type Cursor } from '@timework/core/sync';
import type { Backup } from '@timework/core/backup';
import { ledger, type Line } from '@timework/core/ledger';

const url = import.meta.env.VITE_CONVEX_URL as string | undefined;
if (!url) throw new Error('Set VITE_CONVEX_URL in apps/web/.env.local. See README.md.');
export const convex = new ConvexReactClient(url);

type ServerCursor = { [T in SyncTable]: bigint };
const toServer = (c: Cursor): ServerCursor => ({
  workplaces: BigInt(c.workplaces),
  tasks: BigInt(c.tasks),
  hours: BigInt(c.hours),
  extra: BigInt(c.extra),
});
const fromServer = (c: ServerCursor): Cursor => ({
  workplaces: String(c.workplaces),
  tasks: String(c.tasks),
  hours: String(c.hours),
  extra: String(c.extra),
});

export type PersonData = { loaded: boolean; data: Backup; denied: boolean };

// Follows one person's records page by page, then stays subscribed to the last
// page so edits from the phone appear as they happen.
class Feed {
  private records = new Map<string, Change>();
  private cursor: Cursor = { ...emptyCursor };
  private unsubscribe: () => void = () => {};
  private listeners = new Set<() => void>();
  private uses = 0;
  snapshot: PersonData = {
    loaded: false,
    data: { workplaces: [], tasks: [] },
    denied: false,
  };

  constructor(private userId: Id<'users'> | undefined) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.uses++ === 0) this.follow();
    return () => {
      this.listeners.delete(listener);
      if (--this.uses === 0) {
        // Stay briefly, so switching between views doesn't download again.
        setTimeout(() => {
          if (this.uses === 0) this.stop();
        }, 30000);
      }
    };
  };

  /** Safe to call more than once: Convex throws on a second unsubscribe. */
  private stop() {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = () => {};
    unsubscribe();
  }

  private follow() {
    this.stop();
    const args = {
      since: toServer(this.cursor),
      ...(this.userId ? { userId: this.userId } : {}),
    };
    const watch = convex.watchQuery(api.sync.pull, args);
    const update = () => {
      let page;
      try {
        page = watch.localQueryResult();
      } catch {
        return;
      }
      if (page === undefined) return;
      if (page === null) {
        this.publish({
          loaded: true,
          data: { workplaces: [], tasks: [] },
          denied: true,
        });
        return;
      }
      for (const c of page.changes as Change[]) {
        if (c.data === null) this.records.delete(keyOf(c));
        else this.records.set(keyOf(c), c);
      }
      const next = fromServer(page.cursor);
      const moved = JSON.stringify(next) !== JSON.stringify(this.cursor);
      this.cursor = next;
      if (page.changes.length || !this.snapshot.loaded)
        this.publish({
          loaded: !page.more,
          data: build(
            [...this.records.values()].map(
              (c) => ({ table: c.table, id: c.id, data: c.data }) as never,
            ),
          ),
          denied: false,
        });
      if (moved) this.follow();
    };
    this.unsubscribe = watch.onUpdate(update);
    update();
  }

  private publish(next: PersonData) {
    this.snapshot = next;
    this.listeners.forEach((l) => l());
  }
}

const feeds = new Map<string, Feed>();
function feedFor(userId: Id<'users'> | undefined) {
  const key = userId ?? 'me';
  let feed = feeds.get(key);
  if (!feed) feeds.set(key, (feed = new Feed(userId)));
  return feed;
}
/** Forgets downloaded data, after signing out. */
export const forgetFeeds = () => feeds.clear();

export function usePersonData(userId?: Id<'users'>) {
  const feed = useContext(BrowserWorkContext) ?? feedFor(userId);
  return useSyncExternalStore(feed.subscribe, () => feed.snapshot);
}

export type Person = {
  province: import('@timework/core/profile').Province;
  userId: Id<'users'>;
  name: string;
  isMe: boolean;
};
export type PersonLines = { person: Person; data: Backup; lines: Line[] };

const SLOTS = 12; // Matches MAX_MEMBERS in convex/households.ts

function useSlot(person: Person | undefined) {
  return usePersonData(person && !person.isMe ? person.userId : undefined);
}

/** Ledgers for each person in the list, recomputed when their data changes. */
export function useLedgers(people: Person[], now: number) {
  // Hooks can't run in a loop of changing length, so a fixed number of slots
  // follow the first people in the list.
  const states: PersonData[] = [];
  for (let i = 0; i < SLOTS; i++) states.push(useSlot(people[i]));
  const loaded = people.every((_, i) => states[i].loaded);
  const who = JSON.stringify(people);
  const result = useMemo(
    () =>
      people.slice(0, SLOTS).map((person, i) => ({
        person,
        data: states[i].data,
        lines: ledger(states[i].data, now),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [who, now, ...states.map((s) => s.data)],
  );
  return { loaded, people: result };
}
