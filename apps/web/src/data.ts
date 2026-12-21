import { BrowserWorkContext } from './browser-work';
import { ViewerContext } from './viewer';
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

/** How long downloaded records are kept before they're dropped and downloaded again. */
export const FEED_TTL_MS = 24 * 60 * 60 * 1000;
const emptySnapshot = (): PersonData => ({
  loaded: false,
  data: { workplaces: [], tasks: [] },
  denied: false,
});

// Follows one person's records page by page, then stays subscribed to the last
// page so edits from the phone appear as they happen. Each feed belongs to the
// signed-in viewer, so another account in the same tab never sees its records.
class Feed {
  private records = new Map<string, Change>();
  private cursor: Cursor = { ...emptyCursor };
  private unsubscribe: () => void = () => {};
  private listeners = new Set<() => void>();
  private uses = 0;
  private idle: ReturnType<typeof setTimeout> | undefined;
  /** When the records were first downloaded. */
  startedAt = Date.now();
  snapshot: PersonData = emptySnapshot();

  constructor(private userId: Id<'users'>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.uses++ === 0) this.follow();
    return () => {
      this.listeners.delete(listener);
      if (--this.uses === 0) {
        // Stay briefly, so switching between views doesn't download again.
        clearTimeout(this.idle);
        this.idle = setTimeout(() => {
          if (this.uses === 0) this.stop();
        }, 30000);
      }
    };
  };

  get inUse() {
    return this.uses > 0;
  }

  get expired() {
    return Date.now() - this.startedAt >= FEED_TTL_MS;
  }

  /** Drops every downloaded record, and downloads again if the feed is in use. */
  reset() {
    this.stop();
    this.records.clear();
    this.cursor = { ...emptyCursor };
    this.startedAt = Date.now();
    this.publish(emptySnapshot());
    if (this.uses > 0) this.follow();
  }

  /** Stops following and drops the records, for good. */
  close() {
    clearTimeout(this.idle);
    this.stop();
    this.records.clear();
    this.snapshot = emptySnapshot();
  }

  /** Safe to call more than once: Convex throws on a second unsubscribe. */
  private stop() {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = () => {};
    unsubscribe();
  }

  private follow() {
    this.stop();
    const args = { since: toServer(this.cursor), userId: this.userId };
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

// Feeds by signed-in viewer and the person whose records they hold.
const feeds = new Map<string, Feed>();
function feedFor(viewer: Id<'users'>, userId: Id<'users'>) {
  const key = viewer + ':' + userId;
  let feed = feeds.get(key);
  // An expired feed nobody is using starts over. One in use is reset by the sweep below.
  if (feed?.expired && !feed.inUse) {
    feed.close();
    feed = undefined;
  }
  if (!feed) feeds.set(key, (feed = new Feed(userId)));
  return feed;
}

/** Forgets downloaded data, after signing out or when someone else signs in. */
export function forgetFeeds(keep?: Id<'users'>) {
  for (const [key, feed] of feeds)
    if (!keep || !key.startsWith(keep + ':')) {
      feed.close();
      feeds.delete(key);
    }
}

// Records are never kept longer than FEED_TTL_MS: an open feed downloads
// fresh, and one nobody is using is dropped.
if (typeof window !== 'undefined')
  setInterval(
    () => {
      for (const [key, feed] of feeds) {
        if (!feed.expired) continue;
        if (feed.inUse) feed.reset();
        else {
          feed.close();
          feeds.delete(key);
        }
      }
    },
    60 * 1000,
  );

export function usePersonData(userId?: Id<'users'>) {
  const viewer = useContext(ViewerContext);
  const local = useContext(BrowserWorkContext);
  if (!local && !viewer) throw new Error('usePersonData needs the signed-in shell.');
  const feed = local ?? feedFor(viewer!.me.id, userId ?? viewer!.me.id);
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
