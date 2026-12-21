import { createContext, useContext, useEffect, useState } from 'react';
import type { FunctionReturnType } from 'convex/server';
import type { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import type { Person } from './data';

export type Household = NonNullable<FunctionReturnType<typeof api.households.mine>>;
/** Whose numbers a page shows: one person, or the whole household together. */
export type Scope = 'household' | Id<'users'>;

export type Viewer = {
  me: NonNullable<FunctionReturnType<typeof api.users.me>>;
  household: Household | null;
  people: Person[]; // Me first, then the rest of the household
  scope: Scope;
  setScope: (scope: Scope) => void;
  now: number;
  /** Saved in this browser only, with no account: no bank, budget or household. */
  local: boolean;
};

export const ViewerContext = createContext<Viewer | null>(null);
export function useViewer() {
  const viewer = useContext(ViewerContext);
  if (!viewer) throw new Error('useViewer needs the signed-in shell.');
  return viewer;
}

/** The people a scope covers. */
export function scoped(viewer: Viewer) {
  return viewer.scope === 'household'
    ? viewer.people
    : viewer.people.filter((p) => p.userId === viewer.scope);
}

/** Whose records a page shows and edits. The household view shows your own. */
export function usePerson(): Person {
  const { people, scope } = useViewer();
  return people.find((p) => p.userId === scope) ?? people[0];
}

/** The current time, updated each minute so running shifts keep counting. */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** The page in the URL hash, like #/taxes. */
export function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '') || 'overview';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onHash = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return route;
}
