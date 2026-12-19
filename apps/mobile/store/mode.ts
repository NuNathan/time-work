import AsyncStorage from '@react-native-async-storage/async-storage';
import { freshState, isEmpty, localChanges, type SyncState } from '@timework/core/sync';
import { moveDeviceData, setDeviceStorage } from './storage';
import { addToOutbox, clearOutbox, stopSync } from './sync-engine';

// How this phone keeps data, chosen on the welcome screen:
// - local: saved on this phone only, no account.
// - cloud: the account is the source of truth. See sync-engine.ts.
// - new: nothing chosen yet, or signed out. The welcome screen shows.
export type Mode =
  { kind: 'loading' } | { kind: 'new' } | { kind: 'local' } | { kind: 'cloud'; owner: string };

const MODE_KEY = 'account-mode'; // 'local' or 'cloud:<user id>'
const LEGACY_SYNC_KEY = 'sync-state'; // Before accounts became the source of truth

let mode: Mode = { kind: 'loading' };
const watchers = new Set<() => void>();
function setMode(next: Mode) {
  mode = next;
  watchers.forEach((w) => w());
}
export const modeStore = {
  get: () => mode,
  subscribe(watcher: () => void) {
    watchers.add(watcher);
    return () => {
      watchers.delete(watcher);
    };
  },
};

function parse(raw: string | null): Mode {
  if (raw === 'local') return { kind: 'local' };
  if (raw?.startsWith('cloud:')) return { kind: 'cloud', owner: raw.slice(6) };
  return { kind: 'new' };
}

// Older versions kept a full copy of the account on the phone. The account
// already has it, so only unsynced edits move to the outbox.
async function migrate() {
  const raw = await AsyncStorage.getItem(LEGACY_SYNC_KEY);
  if (!raw) return;
  const legacy: SyncState = { ...freshState(), ...JSON.parse(raw) };
  const owner = legacy.owner;
  if (owner) {
    await moveDeviceData(async (data) => {
      const pending = localChanges(data, legacy, Date.now());
      if (pending.length) await addToOutbox(owner, pending);
    });
    await AsyncStorage.setItem(MODE_KEY, 'cloud:' + owner);
  }
  await AsyncStorage.removeItem(LEGACY_SYNC_KEY);
}

let loading: Promise<void> | null = null;
export function loadMode() {
  loading ??= (async () => {
    try {
      await migrate();
    } catch (e) {
      console.warn('Couldn’t migrate sync data', e);
    }
    const next = parse(await AsyncStorage.getItem(MODE_KEY));
    await setDeviceStorage(next.kind === 'local');
    setMode(next);
  })();
  return loading;
}

/** Without an account: everything is saved on this phone. */
export async function chooseLocal() {
  await setDeviceStorage(true);
  await AsyncStorage.setItem(MODE_KEY, 'local');
  setMode({ kind: 'local' });
}

/**
 * Makes an account this phone's source of truth. Anything saved on the phone
 * moves to the outbox, is uploaded, and leaves the phone once the server has it.
 */
export async function connectAccount(owner: string) {
  if (mode.kind === 'cloud' && mode.owner === owner) return;
  stopSync();
  await moveDeviceData(async (data) => {
    if (!isEmpty(data)) await addToOutbox(owner, localChanges(data, freshState(), Date.now()));
  });
  await setDeviceStorage(false);
  await AsyncStorage.setItem(MODE_KEY, 'cloud:' + owner);
  setMode({ kind: 'cloud', owner });
}

/**
 * Back to the welcome screen. The in-memory copy of the account is dropped.
 * Pass `keepOutbox` when the session ended on its own, so unsynced edits
 * upload when the same account signs in again.
 */
export async function leaveAccount({ keepOutbox = false } = {}) {
  stopSync();
  if (!keepOutbox) await clearOutbox();
  await setDeviceStorage(false);
  await AsyncStorage.removeItem(MODE_KEY);
  setMode({ kind: 'new' });
}
