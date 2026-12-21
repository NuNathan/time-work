import AsyncStorage from '@react-native-async-storage/async-storage';
import { withData, onDataChange } from './storage';
import {
  acknowledge,
  applyRemote,
  emptyCursor,
  freshState,
  keyOf,
  localChanges,
  markDirty,
  type Change,
  type Cursor,
  type SyncState,
} from '@timework/core/sync';

// Keeps the in-memory copy of an account in step with the server. The account
// is the source of truth: each launch downloads everything, and the phone only
// saves edits the server hasn't confirmed yet (the outbox). Every step that
// reads or writes data goes through `withData`, so it never interleaves with a
// tap in the app. See docs/sync.md.

const OUTBOX_KEY = 'outbox';
const MAX_PUSH = 100; // Matches convex/sync.ts
const RETRY_MS = 15000;

export type SyncStatus = {
  phase: 'off' | 'syncing' | 'synced' | 'error';
  pending: number; // Edits the server doesn't have yet
  downloading: boolean; // The account hasn't fully loaded. The app waits.
  error?: string;
};

type Push = (changes: Change[]) => Promise<{ rejected: Change[]; merged?: Change[] }>;
type Outbox = { owner: string; changes: Change[] };

export async function readOutbox(): Promise<Outbox | null> {
  const raw = await AsyncStorage.getItem(OUTBOX_KEY);
  return raw ? JSON.parse(raw) : null;
}
async function writeOutbox(owner: string, changes: Change[]) {
  if (changes.length)
    await AsyncStorage.setItem(OUTBOX_KEY, JSON.stringify({ owner, changes } satisfies Outbox));
  else await AsyncStorage.removeItem(OUTBOX_KEY);
}
export const clearOutbox = () => AsyncStorage.removeItem(OUTBOX_KEY);

/** Queues changes for an account, keeping the newest edit of each record. */
export async function addToOutbox(owner: string, changes: Change[]) {
  const box = await readOutbox();
  const merged = new Map<string, Change>();
  for (const c of [...(box?.owner === owner ? box.changes : []), ...changes]) {
    const known = merged.get(keyOf(c));
    if (!known || known.editedAt <= c.editedAt) merged.set(keyOf(c), c);
  }
  await writeOutbox(owner, [...merged.values()]);
}

let status: SyncStatus = { phase: 'off', pending: 0, downloading: false };
const watchers = new Set<() => void>();
function setStatus(next: Partial<SyncStatus>) {
  status = { ...status, ...next };
  watchers.forEach((w) => w());
}
export const syncStatus = {
  get: () => status,
  subscribe(watcher: () => void) {
    watchers.add(watcher);
    return () => {
      watchers.delete(watcher);
    };
  },
};

// Each start gets a new id. Work that began under an earlier session checks it
// inside the storage lock and stops, so it can't write into the next account.
type Session = {
  id: number;
  owner: string;
  push: Push;
  state: SyncState; // The server's copy of each record. Never saved.
  downloaded: boolean;
  flushed: boolean; // The outbox from an earlier launch has been sent
};
let session: Session | null = null;
let retired: Session | null = null; // The last session, until the next one starts
let sessions = 0;
const current = (id: number) => session?.id === id;
let pushing: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let unsubscribe: (() => void) | undefined;

function schedule(delay = 400) {
  clearTimeout(timer);
  timer = setTimeout(() => void pushChanges(), delay);
}

const ready = (s: Session) => s.downloaded && s.flushed;
function markReady(s: Session) {
  if (!ready(s) || !current(s.id)) return;
  setStatus({ downloading: false });
  schedule(0);
}

/**
 * Starts following an account and returns the download cursor. The in-memory
 * copy is cleared and downloaded again from the beginning. Edits left in the
 * outbox, by an earlier launch or a session that just stopped, are sent first.
 */
export function startSync(owner: string, push: Push): Cursor {
  const previous = retired;
  retired = null;
  const s: Session = {
    id: ++sessions,
    owner,
    push,
    state: freshState(owner),
    downloaded: false,
    flushed: false,
  };
  session = s;
  unsubscribe?.();
  unsubscribe = onDataChange(() => schedule());
  setStatus({ phase: 'syncing', downloading: true, pending: 0, error: undefined });
  void withData(async (data) => {
    if (!current(s.id)) return { result: null };
    if (previous?.owner === owner && ready(previous)) {
      const pending = localChanges(data, previous.state, Date.now());
      if (pending.length) await addToOutbox(owner, pending);
    }
    return { next: { workplaces: [], tasks: [] }, result: null };
  }).then(() => flush(s));
  return { ...emptyCursor };
}

// Sends the outbox saved by an earlier launch. Records the server rejects
// already have a newer edit there, and shift histories it merged hold both
// copies' sessions. The download that follows brings either in.
async function flush(s: Session) {
  while (current(s.id)) {
    const box = await readOutbox();
    if (!box || box.owner !== s.owner || !box.changes.length) break;
    setStatus({ pending: box.changes.length });
    const batch = box.changes.slice(0, MAX_PUSH);
    try {
      await s.push(batch);
    } catch (e) {
      setStatus({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      continue;
    }
    if (!current(s.id)) return;
    await writeOutbox(s.owner, box.changes.slice(MAX_PUSH));
  }
  if (!current(s.id)) return;
  const box = await readOutbox();
  if (box && box.owner !== s.owner) await clearOutbox(); // Left by another account
  s.flushed = true;
  setStatus({ phase: 'syncing', pending: 0, error: undefined });
  markReady(s);
}

/**
 * Stops syncing. `restart` keeps the session's state so that, if the same
 * account starts again, edits made meanwhile are found and kept.
 */
export function stopSync(restart = false) {
  retired = restart ? session : null;
  session = null;
  unsubscribe?.();
  unsubscribe = undefined;
  clearTimeout(timer);
  setStatus({ phase: 'off', pending: 0, downloading: false, error: undefined });
}

/** Merges a page of records from the server and returns the next cursor. */
export async function applyPage(
  owner: string,
  changes: Change[],
  cursor: Cursor,
  more: boolean,
): Promise<Cursor | null> {
  const s = session;
  if (s?.owner !== owner) return null;
  const next = await withData(async (data) => {
    if (!current(s.id)) return { result: null };
    const merged = applyRemote(data, s.state, changes, Date.now());
    s.state = { ...merged.state, cursor };
    return { next: merged.changed ? merged.local : undefined, result: cursor };
  });
  if (next && !more && !s.downloaded) {
    s.downloaded = true;
    markReady(s);
  }
  return next;
}

async function pushChanges(): Promise<void> {
  if (pushing) {
    again = true;
    return pushing;
  }
  pushing = (async () => {
    do {
      again = false;
      await pushOnce();
    } while (again);
  })().finally(() => {
    pushing = null;
  });
  return pushing;
}

async function pushOnce() {
  while (session && ready(session)) {
    const s = session;
    // Edits are saved to the outbox before sending, so they survive the app
    // closing while offline. The outbox empties as the server confirms them.
    const changes = await withData(async (data) => {
      if (!current(s.id)) return { result: [] as Change[] };
      const found = localChanges(data, s.state, Date.now());
      s.state = markDirty(s.state, found);
      await writeOutbox(s.owner, found);
      return { result: found };
    });
    if (!current(s.id)) return;
    setStatus({ pending: changes.length });
    if (!changes.length) {
      setStatus({ phase: 'synced', error: undefined });
      return;
    }
    setStatus({ phase: 'syncing' });
    const batch = changes.slice(0, MAX_PUSH);
    let reply: Awaited<ReturnType<Push>>;
    try {
      reply = await s.push(batch);
    } catch (e) {
      setStatus({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
      schedule(RETRY_MS);
      return;
    }
    if (!current(s.id)) return;
    await withData(async (data) => {
      if (!current(s.id)) return { result: null };
      // The server holds what was sent, except records it kept a newer edit
      // of and shift histories it merged with another device's copy. Those
      // come back and are adopted, unless they were edited again meanwhile:
      // then the new edit is sent next, and timers merge once more.
      const sent = acknowledge(s.state, batch);
      const back = [...reply.rejected, ...(reply.merged ?? [])];
      const result = applyRemote(data, sent, back, Date.now());
      s.state = result.state;
      return { next: result.changed ? result.local : undefined, result: null };
    });
  }
}

/** Edits not yet uploaded, for the sign-out warning. */
export async function countPending() {
  const s = session;
  if (s && ready(s))
    return withData(async (data) => ({
      result: current(s.id) ? localChanges(data, s.state, Date.now()).length : 0,
    }));
  return (await readOutbox())?.changes.length ?? 0;
}
