import { profileProblem, provinceOptions, regions, type Province } from '@timework/core/profile';
import { useAuthActions } from '@convex-dev/auth/react';
import { BrowserWork, BrowserWorkContext } from './browser-work';
import { useMemo, useState, type FormEvent } from 'react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import { useSignInWithUsernamePassword } from '@convex-dev/auth/methods/username-password/react';
import { authMessage } from './auth-message';
import type { Person } from './data';
import { Icon, Logo, Select, Tabs, type IconName } from './ui';
import { ViewerContext, useNow, useRoute, useViewer, type Scope, type Viewer } from './viewer';
import { Overview } from './pages/Overview';
import { Taxes } from './pages/Taxes';
import { Budget } from './pages/Budget';
import { Flow } from './pages/Flow';
import { HouseholdPage } from './pages/Household';
import { Account } from './pages/Account';
import { Workplaces } from './pages/Workplaces';
import { Work } from './pages/Work';
import { Task } from './pages/Task';

export function App() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip');
  if (isLoading || (isAuthenticated && me === undefined))
    return <div className="main muted">Loading…</div>;
  if (!isAuthenticated || !me) return <SignedOut />;
  return <Shell key={me.id} me={me} />;
}

const browserMode = 'timework.browser-mode';

function SignedOut() {
  const [local, setLocal] = useState<BrowserWork | null>(() => {
    try {
      return sessionStorage.getItem(browserMode) ? new BrowserWork() : null;
    } catch {
      return null;
    }
  });
  const [province, setProvince] = useState<Province>(() => {
    try {
      const saved = localStorage.getItem('timework.browser-province') as Province | null;
      if (saved && Object.hasOwn(regions, saved)) return saved;
    } catch {
      /* Storage may be disabled. */
    }
    return 'AB';
  });
  const [localError, setLocalError] = useState('');
  function beginLocal() {
    try {
      const work = new BrowserWork();
      sessionStorage.setItem(browserMode, '1');
      setLocal(work);
      window.location.hash = '#/work';
    } catch {
      setLocalError(
        'Cannot open local work. Check your browser storage settings. No data has been changed.',
      );
    }
  }
  function exitLocal() {
    sessionStorage.removeItem(browserMode);
    setLocal(null);
  }
  if (!local) return <SignIn beginLocal={beginLocal} localError={localError} />;
  return (
    <BrowserWorkContext.Provider value={local}>
      <Shell
        me={{ id: 'browser' as Viewer['me']['id'], email: '', fullName: 'Me', province }}
        setLocalProvince={(value) => {
          localStorage.setItem('timework.browser-province', value);
          setProvince(value);
        }}
        exitLocal={exitLocal}
      />
    </BrowserWorkContext.Provider>
  );
}

const pages: { route: string; label: string; icon: IconName }[] = [
  { route: 'overview', label: 'Overview', icon: 'overview' },
  { route: 'work', label: 'My work', icon: 'clock' },
  { route: 'workplaces', label: 'Workplaces', icon: 'workplaces' },
  { route: 'taxes', label: 'Taxes', icon: 'taxes' },
  { route: 'budget', label: 'Budget', icon: 'budget' },
  { route: 'flow', label: 'Money flow', icon: 'flow' },
  { route: 'household', label: 'Household', icon: 'household' },
];

function Shell({
  me,
  exitLocal,
  setLocalProvince,
}: {
  me: Viewer['me'];
  exitLocal?: () => void;
  setLocalProvince?: (p: Province) => void;
}) {
  const [requested, detail] = useRoute().split('/');
  const accessible = exitLocal
    ? pages.filter((p) => ['work', 'overview', 'workplaces', 'taxes'].includes(p.route))
    : pages;
  const route =
    exitLocal &&
    !['account', 'tasks'].includes(requested) &&
    !accessible.some((p) => p.route === requested)
      ? 'work'
      : requested;
  const now = useNow();
  const household = useQuery(api.households.mine, exitLocal ? 'skip' : {}) ?? null;
  const [chosen, setScope] = useState<Scope>(me.id);
  const people: Person[] = useMemo(() => {
    const others =
      household?.members
        .filter((m) => !m.isMe)
        .map((m) => ({
          userId: m.userId,
          name: m.fullName,
          province: m.province,
          isMe: false,
        })) ?? [];
    return [{ userId: me.id, name: me.fullName, province: me.province, isMe: true }, ...others];
  }, [household, me]);
  // Someone who leaves the household can no longer be viewed.
  const scope =
    chosen === 'household'
      ? household && people.length > 1
        ? chosen
        : me.id
      : people.some((p) => p.userId === chosen)
        ? chosen
        : me.id;
  const viewer: Viewer = { me, household, people, scope, setScope, now };
  const page =
    route === 'work' ? (
      <Work />
    ) : route === 'tasks' && detail ? (
      <Task key={detail} id={detail} />
    ) : route === 'workplaces' ? (
      <Workplaces key={detail ?? ''} id={detail || undefined} />
    ) : route === 'taxes' ? (
      <Taxes />
    ) : route === 'budget' ? (
      <Budget />
    ) : route === 'flow' ? (
      <Flow />
    ) : route === 'household' ? (
      <HouseholdPage />
    ) : route === 'account' ? (
      <Account exitLocal={exitLocal} setLocalProvince={setLocalProvince} />
    ) : (
      <Overview />
    );
  return (
    <ViewerContext.Provider value={viewer}>
      <div className="shell">
        <aside className="rail">
          <a className="brand" href="#/overview">
            <Logo />
            Timework
          </a>
          <nav className="nav" aria-label="Pages">
            {accessible.map((p) => (
              <a
                key={p.route}
                href={'#/' + p.route}
                aria-current={
                  route === p.route || (route === 'tasks' && p.route === 'work')
                    ? 'page'
                    : undefined
                }
              >
                <Icon name={p.icon} />
                {p.label}
              </a>
            ))}
            <a
              href="#/account"
              aria-current={route === 'account' ? 'page' : undefined}
              className="account-link"
            >
              <Icon name="account" />
              {exitLocal ? 'Browser data' : 'Account'}
            </a>
          </nav>
          <div className="rail-foot small">
            <span>{exitLocal ? 'Saved in this browser only' : 'Signed in as ' + me.fullName}</span>
          </div>
        </aside>
        <main className="main">{page}</main>
      </div>
    </ViewerContext.Provider>
  );
}

/** Choose whose numbers to see: yours, a household member's, or everyone's. */
export function ScopeSelect({ allowHousehold = true }: { allowHousehold?: boolean }) {
  const { people, scope, setScope, household } = useViewer();
  if (people.length < 2) return null;
  const options = [
    ...people.map((p) => ({
      value: p.userId as Scope,
      label: p.isMe ? `${p.name} (you)` : p.name,
    })),
    ...(allowHousehold && household
      ? [{ value: 'household' as Scope, label: `${household.name}, together` }]
      : []),
  ];
  const value = options.some((o) => o.value === scope) ? scope : people[0].userId;
  return <Select label="Showing" value={value} options={options} onChange={setScope} />;
}

function SignIn({ beginLocal, localError }: { beginLocal: () => void; localError: string }) {
  const signUp = useMutation(api.auth.signUp);
  const { setSession } = useAuthActions();
  const [signingUp, setSigningUp] = useState(false);
  const [fullName, setFullName] = useState('');
  const [province, setProvince] = useState<Province>('AB');
  const [confirmation, setConfirmation] = useState('');
  const { signIn, pending: signingIn } = useSignInWithUsernamePassword(api.auth);
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const busy = signingIn || signingUp;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !email.trim() || !password) return;
    setError('');
    const address = email.trim().toLowerCase();
    if (mode === 'up') {
      const problem = profileProblem(address, fullName, province);
      if (problem) return setError(problem);
      if (password !== confirmation) return setError('The passwords don’t match.');
    }
    setSigningUp(true);
    try {
      const result =
        mode === 'up'
          ? await signUp({ email: address, password, fullName, province })
          : await signIn({ username: address, password });
      if (result.status === 'error') return setError(authMessage(result.userError));
      if (mode === 'up') await setSession(result.tokens);
    } catch {
      setError('Couldn’t complete sign-in. Check your connection and try again.');
    } finally {
      setSigningUp(false);
    }
  }
  return (
    <div className="auth">
      <section className="auth-art">
        <span className="brand">
          <Logo />
          Timework
        </span>
        <div style={{ display: 'grid', gap: 18, position: 'relative', zIndex: 1 }}>
          <h1>See where your pay goes.</h1>
          <p>
            Log daily or weekly hours, shifts and tips. Sign in for phone sync, shared budgets and a
            map of every dollar.
          </p>
        </div>
        <span className="sun" aria-hidden="true" />
      </section>
      <section className="auth-form">
        <form onSubmit={submit}>
          <h2>{mode === 'in' ? 'Sign in' : 'Create an account'}</h2>
          <Tabs
            label="Sign in or create an account"
            value={mode}
            onChange={(m) => {
              setMode(m);
              setPassword('');
              setConfirmation('');
              setError('');
            }}
            options={[
              { value: 'in', label: 'Sign in' },
              { value: 'up', label: 'Create account' },
            ]}
          />
          <p className="muted small">
            {mode === 'in'
              ? 'Use the email and password from the Timework phone app.'
              : 'Use the same account on the web and phone to keep your work in sync.'}
          </p>
          {mode === 'up' && (
            <label className="field">
              Full name
              <input
                required
                maxLength={80}
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </label>
          )}
          <label className="field">
            Email
            <input
              type="email"
              required
              maxLength={100}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
            />
          </label>
          <label className="field">
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            />
          </label>
          {mode === 'up' && (
            <>
              <label className="field">
                Confirm password
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                Province or territory of residence
                <select value={province} onChange={(e) => setProvince(e.target.value as Province)}>
                  {provinceOptions.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small">
                Use at least 10 characters for your password. Your province determines your tax
                estimate.
              </p>
            </>
          )}
          {error && (
            <p className="error small" role="alert">
              {error}
            </p>
          )}
          <button className="button" disabled={busy || !email.trim() || !password}>
            {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
          </button>
          <button className="button secondary" type="button" onClick={beginLocal}>
            Continue without an account
          </button>
          <p className="muted small">
            Local work stays in this browser. Anyone using this browser profile can open it.
          </p>
          {localError && (
            <p className="error small" role="alert">
              {localError}
            </p>
          )}
        </form>
      </section>
    </div>
  );
}
