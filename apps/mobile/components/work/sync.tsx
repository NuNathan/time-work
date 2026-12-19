import type { Province } from '@timework/core/profile';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Platform } from 'react-native';
import { ConvexReactClient, useConvexAuth, useMutation, useQuery } from 'convex/react';
import { ConvexAuthProvider, type TokenStorage } from '@convex-dev/auth/react';
import * as SecureStore from 'expo-secure-store';
import { api } from '@backend/_generated/api';
import { applyPage, startSync, stopSync, syncStatus } from '@/store/sync-engine';
import { connectAccount, leaveAccount, loadMode, modeStore } from '@/store/mode';
import type { Cursor } from '@timework/core/sync';

const url = process.env.EXPO_PUBLIC_CONVEX_URL;
const convex = url ? new ConvexReactClient(url, { unsavedChangesWarning: false }) : null;

/** False when the app was built without a Convex URL. It then works without accounts. */
export const syncAvailable = convex !== null;

// Phones keep the session in the keychain or keystore. The web uses localStorage.
const secureStorage: TokenStorage | undefined =
  Platform.OS === 'web'
    ? undefined
    : {
        getItem: (key) => SecureStore.getItemAsync(key),
        setItem: (key, value) => SecureStore.setItemAsync(key, value),
        removeItem: (key) => SecureStore.deleteItemAsync(key),
      };

/** How this phone keeps data. The first use loads it from storage. */
export function useMode() {
  // In an effect, so static web rendering doesn't touch storage.
  useEffect(() => {
    void loadMode();
  }, []);
  return useSyncExternalStore(modeStore.subscribe, modeStore.get, modeStore.get);
}

export function SyncProvider({ children }: { children: ReactNode }) {
  if (!convex) return children;
  return (
    <ConvexAuthProvider
      client={convex}
      storage={secureStorage}
      api={{
        refreshSession: api.auth.refreshSession,
        signOut: api.auth.signOut,
        isAuthenticated: api.auth.isAuthenticated,
      }}
    >
      <SyncBridge>{children}</SyncBridge>
    </ConvexAuthProvider>
  );
}

const toServer = (cursor: Cursor) => ({
  workplaces: BigInt(cursor.workplaces),
  tasks: BigInt(cursor.tasks),
  hours: BigInt(cursor.hours),
  extra: BigInt(cursor.extra),
});
const fromServer = (cursor: { [K in keyof Cursor]: bigint }): Cursor => ({
  workplaces: cursor.workplaces.toString(),
  tasks: cursor.tasks.toString(),
  hours: cursor.hours.toString(),
  extra: cursor.extra.toString(),
});

// Keeps the saved mode in step with the session. Signing in makes the account
// this phone's source of truth. A session that ends on its own (expired, or
// the account was deleted on the website) returns to the welcome screen.
const ProvinceContext = createContext<Province | null>('AB');
export const useProvince = () => useContext(ProvinceContext);
function SyncBridge({ children }: { children: ReactNode }) {
  const mode = useMode();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip');
  useEffect(() => {
    if (isLoading || me === undefined) {
      if (mode.kind === 'cloud' && !isLoading && !isAuthenticated)
        void leaveAccount({ keepOutbox: true });
      return;
    }
    if (mode.kind === 'cloud' && (me === null || me.id !== mode.owner))
      void leaveAccount({ keepOutbox: true });
    else if ((mode.kind === 'new' || mode.kind === 'local') && me) void connectAccount(me.id);
  }, [mode, isLoading, isAuthenticated, me]);
  return (
    <ProvinceContext.Provider
      value={mode.kind === 'cloud' ? (me?.id === mode.owner ? me.province : null) : 'AB'}
    >
      {mode.kind === 'cloud' && (
        <AccountSync key={mode.owner} owner={mode.owner} authed={isAuthenticated} />
      )}
      {children}
    </ProvinceContext.Provider>
  );
}

// Follows the server's changes for one account. The pull query is live, so
// changes from other devices arrive as they happen.
function AccountSync({ owner, authed }: { owner: string; authed: boolean }) {
  const push = useMutation(api.sync.push);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  useEffect(() => {
    if (!authed) return;
    const start = startSync(owner, (changes) => push({ changes }));
    // Scheduled, so the effect doesn't set state while React is committing.
    const id = setTimeout(() => setCursor(start), 0);
    return () => {
      clearTimeout(id);
      stopSync(true);
      setCursor(null);
    };
  }, [authed, owner, push]);
  const page = useQuery(api.sync.pull, authed && cursor ? { since: toServer(cursor) } : 'skip');
  useEffect(() => {
    if (!page || !cursor) return;
    let live = true;
    void applyPage(owner, page.changes, fromServer(page.cursor), page.more).then((at) => {
      if (live && at && JSON.stringify(at) !== JSON.stringify(cursor)) setCursor(at);
    });
    return () => {
      live = false;
    };
    // Only a new page from the server should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);
  return null;
}

export function useSyncStatus() {
  return useSyncExternalStore(syncStatus.subscribe, syncStatus.get, syncStatus.get);
}
