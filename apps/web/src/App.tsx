import { profileProblem, provinceOptions, regions, type Province } from '@timework/core/profile';
import { useAuthActions } from '@convex-dev/auth/react';
import { BrowserWork, BrowserWorkContext } from './browser-work';
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { api } from '@backend/_generated/api';
import { authMessage } from '@backend/authMessage';
import { forgetFeeds, type Person } from './data';
import { offerTwoFactorAfterSignUp, TwoFactorOffer, twoFactorOfferPending } from './two-factor';
import { ErrorText, Field, Icon, type IconName, Logo, Tabs } from './ui';
import { ViewerContext, useNow, useRoute, type Scope, type Viewer } from './viewer';
import { useSubmit } from './submit';
// Each page loads when first opened, so signing in, and browser-only work,
// don't download the bank, budget and money flow pages.
const Overview = lazy(() => import('./pages/Overview').then((m) => ({ default: m.Overview })));
const Taxes = lazy(() => import('./pages/Taxes').then((m) => ({ default: m.Taxes })));
const Budget = lazy(() => import('./pages/Budget').then((m) => ({ default: m.Budget })));
const Flow = lazy(() => import('./pages/Flow').then((m) => ({ default: m.Flow })));
const HouseholdPage = lazy(() =>
  import('./pages/Household').then((m) => ({ default: m.HouseholdPage })),
);
const Account = lazy(() => import('./pages/Account').then((m) => ({ default: m.Account })));
const Workplaces = lazy(() =>
  import('./pages/Workplaces').then((m) => ({ default: m.Workplaces })),
);
const Work = lazy(() => import('./pages/Work').then((m) => ({ default: m.Work })));
const Task = lazy(() => import('./pages/Task').then((m) => ({ default: m.Task })));
const Bank = lazy(() => import('./pages/Bank').then((m) => ({ default: m.Bank })));
const SavingsLoans = lazy(() =>
  import('./pages/SavingsLoans').then((m) => ({ default: m.SavingsLoans })),
);

export function App() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : 'skip');
  // Downloaded records belong to one account. However the session ended,
  // drop them when nobody, or someone else, is signed in.
  const settled = !isLoading && !(isAuthenticated && me === undefined);
  const signedIn = isAuthenticated && me ? me.id : null;
  useEffect(() => {
    if (settled) forgetFeeds(signedIn ?? undefined);
  }, [settled, signedIn]);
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

// Grouped in the rail: what you earn, what you do with it, who you share it with.
const pages: { route: string; label: string; icon: IconName; group?: string }[] = [
  { route: 'overview', label: 'Overview', icon: 'overview' },
  { route: 'work', label: 'My work', icon: 'clock', group: 'Work' },
  { route: 'workplaces', label: 'Workplaces', icon: 'workplaces', group: 'Work' },
  { route: 'taxes', label: 'Taxes', icon: 'taxes', group: 'Work' },
  { route: 'budget', label: 'Budget', icon: 'budget', group: 'Money' },
  { route: 'flow', label: 'Money flow', icon: 'flow', group: 'Money' },
  { route: 'savings', label: 'Savings & loans', icon: 'savings', group: 'Money' },
  { route: 'bank', label: 'Banking', icon: 'bank', group: 'Money' },
  { route: 'household', label: 'Household', icon: 'household', group: 'Sharing' },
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
  const [offerTwoFactor, setOfferTwoFactor] = useState(() => !exitLocal && twoFactorOfferPending());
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
  const viewer: Viewer = { me, household, people, scope, setScope, now, local: !!exitLocal };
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
    ) : route === 'bank' ? (
      <Bank />
    ) : route === 'savings' ? (
      <SavingsLoans />
    ) : route === 'household' ? (
      <HouseholdPage />
    ) : route === 'account' ? (
      <Account exitLocal={exitLocal} setLocalProvince={setLocalProvince} />
    ) : (
      <Overview local={!!exitLocal} />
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
            {accessible.map((p, i) => [
              p.group && p.group !== accessible[i - 1]?.group && (
                <span key={'g:' + p.group} className="nav-group">
                  {p.group}
                </span>
              ),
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
                {p.route === 'household' && !!household?.requests.length && (
                  <span
                    className="nav-count"
                    aria-label={`${household.requests.length} waiting to join`}
                  >
                    {household.requests.length}
                  </span>
                )}
              </a>,
            ])}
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
            {!exitLocal && <SignOutButton />}
          </div>
        </aside>
        <main className="main">
          <Suspense fallback={<p className="muted">Loading…</p>}>{page}</Suspense>
        </main>
        {offerTwoFactor && <TwoFactorOffer onClose={() => setOfferTwoFactor(false)} />}
      </div>
    </ViewerContext.Provider>
  );
}

function SignOutButton() {
  const { signOut } = useAuthActions();
  const { busy, run } = useSubmit();
  const handleSignOut = () =>
    run(async () => {
      await signOut();
      forgetFeeds();
    });

  return (
    <button type="button" className="rail-signout" disabled={busy} onClick={handleSignOut}>
      <Icon name="signOut" />
      {busy ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

function SignIn({ beginLocal, localError }: { beginLocal: () => void; localError: string }) {
  const signUp = useMutation(api.auth.signUp);
  const { setSession } = useAuthActions();
  const [fullName, setFullName] = useState('');
  const [province, setProvince] = useState<Province>('AB');
  const [confirmation, setConfirmation] = useState('');
  const signIn = useMutation(api.auth.signIn);
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useSubmit(
    () => 'Couldn’t complete sign-in. Check your connection and try again.',
  );
  // Set once the password is right on an account with two-step verification.
  const [challenge, setChallenge] = useState<string | null>(null);

  if (challenge) {
    return (
      <AuthLayout>
        <CodeStep
          challenge={challenge}
          onRestart={(message) => {
            setChallenge(null);
            setPassword('');
            setError(message);
          }}
        />
      </AuthLayout>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !email.trim() || !password) return;
    const address = email.trim().toLowerCase();
    if (mode === 'up') {
      const problem = profileProblem(address, fullName, province);
      if (problem) return setError(problem);
      if (password !== confirmation) return setError('The passwords don’t match.');
    }
    await run(async () => {
      const result =
        mode === 'up'
          ? await signUp({ email: address, password, fullName, province })
          : await signIn({ email: address, password });
      if (result.status === 'error') return setError(authMessage(result.userError));
      if (result.status === 'needsCode') {
        setChallenge(result.challenge);
        return;
      }
      if (mode === 'up') {
        offerTwoFactorAfterSignUp();
      }
      await setSession(result.tokens);
    });
  }
  return (
    <AuthLayout>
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
          <Field label="Full name">
            <input
              required
              maxLength={80}
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </Field>
        )}
        <Field label="Email">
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
        </Field>
        <Field label="Password">
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          />
        </Field>
        {mode === 'up' && (
          <>
            <Field label="Confirm password">
              <input
                type="password"
                autoComplete="new-password"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                required
              />
            </Field>
            <Field label="Province or territory of residence">
              <select value={province} onChange={(e) => setProvince(e.target.value as Province)}>
                {provinceOptions.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>
            <p className="muted small">
              Use at least 10 characters for your password. Your province determines your tax
              estimate.
            </p>
            <p className="muted small">
              Next, you can turn on two-step verification. Signing in will then also ask for a code
              from an authenticator app on your phone.
            </p>
          </>
        )}
        <ErrorText text={error} />
        <button className="button" disabled={busy || !email.trim() || !password}>
          {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
        </button>
        <button className="button secondary" type="button" onClick={beginLocal}>
          Continue without an account
        </button>
        <p className="muted small">
          Local work stays in this browser. Anyone using this browser profile can open it.
        </p>
        <ErrorText text={localError} />
      </form>
    </AuthLayout>
  );
}

function AuthLayout({ children }: { children: React.ReactNode }) {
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
      <section className="auth-form">{children}</section>
    </div>
  );
}

/** The second sign-in step: a code from the authenticator app, or a recovery code. */
function CodeStep({
  challenge,
  onRestart,
}: {
  challenge: string;
  onRestart: (message: string) => void;
}) {
  const signInWithCode = useMutation(api.auth.signInWithCode);
  const { setSession } = useAuthActions();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const { busy, error, setError, run } = useSubmit(
    () => 'Couldn’t complete sign-in. Check your connection and try again.',
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !code.trim()) {
      return;
    }
    await run(async () => {
      const result = await signInWithCode({ challenge, code });
      if (result.status === 'complete') {
        await setSession(result.tokens);
        return;
      }
      if (result.userError.error === 'EXPIRED') {
        onRestart(authMessage(result.userError));
        return;
      }
      setCode('');
      setError(authMessage(result.userError));
    });
  }

  function toggleRecovery() {
    setRecovery(!recovery);
    setCode('');
    setError('');
  }

  return (
    <form onSubmit={submit}>
      <h2>Two-step verification</h2>
      <p className="muted small">
        {recovery
          ? 'Enter one of the recovery codes you saved when you turned on two-step verification. Each code works once.'
          : 'Enter the 6-digit code from your authenticator app.'}
      </p>
      <label className="field">
        {recovery ? 'Recovery code' : 'Code'}
        <input
          key={recovery ? 'recovery' : 'app'}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          inputMode={recovery ? 'text' : 'numeric'}
          autoCapitalize="none"
          spellCheck={false}
          maxLength={recovery ? 16 : 9}
          autoFocus
        />
      </label>
      <ErrorText text={error} />
      <button className="button" disabled={busy || !code.trim()}>
        {busy ? 'One moment…' : 'Verify'}
      </button>
      <button className="button quiet" type="button" onClick={toggleRecovery}>
        {recovery ? 'Use a code from the app' : 'Use a recovery code instead'}
      </button>
      <button className="button quiet" type="button" onClick={() => onRestart('')}>
        Back to sign in
      </button>
    </form>
  );
}
