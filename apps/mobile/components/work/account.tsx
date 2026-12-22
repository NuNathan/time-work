import { profileProblem, provinceOptions, type Province, regions } from '@timework/core/profile';
import { useState } from 'react';
import { View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useMutation, useQuery } from 'convex/react';
import { useAuthActions } from '@convex-dev/auth/react';
import * as Clipboard from 'expo-clipboard';
import { api } from '@backend/_generated/api';
import { authMessage } from '@backend/authMessage';
import { color as c, space as s } from '@/constants/theme';
import { countPending } from '@/store/sync-engine';
import { leaveAccount } from '@/store/mode';
import { Button, Copy, Field, Panel, Sheet, Options, confirmAction, ui } from './ui';
import { syncAvailable, useMode, useSyncStatus } from './sync';

/**
 * Create an account or sign in. Once the session starts, the sync bridge makes
 * the account this phone's source of truth and the app reopens on it.
 */
export function AuthSheet({ mode, onClose }: { mode: 'up' | 'in'; onClose: () => void }) {
  const signUp = useMutation(api.auth.signUp);
  const { setSession } = useAuthActions();
  const [signingUp, setSigningUp] = useState(false);
  const [fullName, setFullName] = useState('');
  const [province, setProvince] = useState<Province>('AB');
  const [confirmation, setConfirmation] = useState('');
  const [choosing, setChoosing] = useState(false);
  const signIn = useMutation(api.auth.signIn);
  const local = useMode().kind === 'local';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  // Set once the password is right on an account with two-step verification.
  const [challenge, setChallenge] = useState<string | null>(null);
  const creating = mode === 'up';
  const busy = signingUp;

  if (challenge) {
    return (
      <CodeSheet
        challenge={challenge}
        onSignedIn={onClose}
        onRestart={(text) => {
          setChallenge(null);
          setPassword('');
          setError(text);
        }}
        onClose={onClose}
      />
    );
  }

  async function submit() {
    if (busy || !email || !password) return;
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
          : await signIn({ email: address, password });
      if (result.status === 'error') return setError(authMessage(result.userError));
      if (result.status === 'needsCode') {
        setChallenge(result.challenge);
        return;
      }
      await setSession(result.tokens);
      onClose();
    } catch {
      setError('Couldn’t complete sign-in. Check your connection and try again.');
    } finally {
      setSigningUp(false);
    }
  }
  return (
    <Sheet title={creating ? 'Create account' : 'Sign in'} onClose={onClose}>
      <Copy tone={c.slate}>
        {local
          ? creating
            ? 'Everything on this phone moves to your new account.'
            : 'Everything on this phone is added to your account.'
          : creating
            ? 'Use the same email and password on the Timework website.'
            : 'Your hours and pay load from your account.'}
      </Copy>
      {creating && (
        <Field
          label="Full name"
          value={fullName}
          onChangeText={setFullName}
          autoComplete="name"
          autoCapitalize="words"
          maxLength={80}
        />
      )}
      <Field
        label="Email"
        keyboardType="email-address"
        maxLength={100}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        autoFocus={!creating}
      />
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={creating ? 'new-password' : 'current-password'}
        textContentType={creating ? 'newPassword' : 'password'}
        onSubmitEditing={creating ? undefined : submit}
      />
      {creating && (
        <>
          <Copy kind="note" tone={c.slate}>
            Use at least 10 characters.
          </Copy>
          <Field
            label="Confirm password"
            value={confirmation}
            onChangeText={setConfirmation}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
          />
          <View style={ui.group}>
            <Copy kind="action">Province or territory of residence</Copy>
            <Button
              label={regions[province]}
              variant="secondary"
              icon={choosing ? 'chevron-up' : 'chevron-down'}
              onPress={() => setChoosing(!choosing)}
            />
            {choosing && (
              <Options
                value={province}
                options={provinceOptions}
                onChange={(p) => {
                  setProvince(p);
                  setChoosing(false);
                }}
              />
            )}
            <Copy kind="note" tone={c.slate}>
              Used for your tax estimate.
            </Copy>
          </View>
          <Copy kind="note" tone={c.slate}>
            For extra security, turn on two-step verification on the Timework website after you sign
            up. Signing in will then also ask for a code from an authenticator app.
          </Copy>
        </>
      )}
      {!!error && <Copy tone={c.danger}>{error}</Copy>}
      <Button
        label={creating ? 'Create account' : 'Sign in'}
        busy={busy}
        disabled={!email.trim() || !password}
        onPress={submit}
      />
    </Sheet>
  );
}

/**
 * The second sign-in step: a code from the authenticator app, or a recovery
 * code. Two-step verification is set up on the Timework website.
 */
function CodeSheet({
  challenge,
  onSignedIn,
  onRestart,
  onClose,
}: {
  challenge: string;
  onSignedIn: () => void;
  onRestart: (message: string) => void;
  onClose: () => void;
}) {
  const signInWithCode = useMutation(api.auth.signInWithCode);
  const { setSession } = useAuthActions();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // App codes keep only their digits, so a code copied as "123 456" or with a
  // line break still fits. Recovery codes are checked as typed, less spaces.
  const clean = (text: string) =>
    recovery ? text.trim().slice(0, 16) : text.replace(/\D/g, '').slice(0, 6);

  function enter(text: string) {
    const next = clean(text);
    setCode(next);
    // A whole app code verifies straight away, so a pasted one needs no tap.
    if (!recovery && next.length === 6) void submit(next);
  }

  // Long-press paste doesn't always appear in a sheet on Android, so the
  // clipboard is also a button away.
  async function paste() {
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (!clean(text)) {
      setError('Copy the code first, then tap Paste.');
      return;
    }
    setError('');
    enter(text);
  }

  async function submit(value = code) {
    if (busy || !value.trim()) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await signInWithCode({ challenge, code: value });
      if (result.status === 'complete') {
        await setSession(result.tokens);
        onSignedIn();
        return;
      }
      if (result.userError.error === 'EXPIRED') {
        onRestart(authMessage(result.userError));
        return;
      }
      setCode('');
      setError(authMessage(result.userError));
    } catch {
      setError('Couldn’t complete sign-in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function toggleRecovery() {
    setRecovery(!recovery);
    setCode('');
    setError('');
  }

  return (
    <Sheet title="Two-step verification" onClose={onClose}>
      <Copy tone={c.slate}>
        {recovery
          ? 'Enter one of the recovery codes you saved when you turned on two-step verification. Each code works once.'
          : 'Enter the 6-digit code from your authenticator app.'}
      </Copy>
      <Field
        key={recovery ? 'recovery' : 'app'}
        label={recovery ? 'Recovery code' : 'Code'}
        value={code}
        onChangeText={enter}
        keyboardType={recovery ? 'default' : 'number-pad'}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        autoFocus
        onSubmitEditing={() => void submit()}
      />
      {!!error && <Copy tone={c.danger}>{error}</Copy>}
      <View style={[ui.row, { flexWrap: 'wrap' }]}>
        <Button
          label="Paste"
          icon="clipboard"
          variant="secondary"
          disabled={busy}
          onPress={() => void paste()}
          style={{ flexGrow: 1 }}
        />
        <Button
          label="Verify"
          busy={busy}
          disabled={!code.trim()}
          onPress={() => void submit()}
          style={{ flexGrow: 1 }}
        />
      </View>
      <Button
        label={recovery ? 'Use a code from the app' : 'Use a recovery code instead'}
        variant="quiet"
        onPress={toggleRecovery}
      />
      <Button label="Back to sign in" variant="quiet" onPress={() => onRestart('')} />
    </Sheet>
  );
}

export function statusLine(status: ReturnType<typeof useSyncStatus>) {
  const changes = (n: number) => `${n} ${n === 1 ? 'change' : 'changes'}`;
  if (status.phase === 'error')
    return status.pending
      ? `Offline. ${changes(status.pending)} will upload when you reconnect.`
      : 'Couldn’t reach your account. Retrying soon.';
  if (status.downloading) return 'Loading your account…';
  if (status.pending) return `Saving ${changes(status.pending)}…`;
  if (status.phase === 'synced') return 'Everything is saved to your account.';
  return 'Connecting…';
}

// Waits briefly for the server so a hanging connection can't block sign-out.
async function endSession(signOut: () => Promise<void>) {
  try {
    await Promise.race([signOut(), new Promise((resolve) => setTimeout(resolve, 5000))]);
  } catch {}
  await leaveAccount();
}

/** Confirms sign-out, warning about edits the account doesn't have yet. */
export function useSignOut() {
  const { signOut } = useAuthActions();
  const [busy, setBusy] = useState(false);
  async function confirm() {
    const pending = await countPending();
    confirmAction(
      'Sign out?',
      pending
        ? `${pending} ${pending === 1 ? 'change hasn’t' : 'changes haven’t'} reached your account yet and will be lost. Connect to the internet and wait for “Everything is saved” to keep ${pending === 1 ? 'it' : 'them'}.`
        : 'Your data stays in your account. Sign in again on any device to see it.',
      'Sign out',
      async () => {
        setBusy(true);
        try {
          await endSession(signOut);
        } finally {
          setBusy(false);
        }
      },
    );
  }
  return { busy, confirm };
}

function SignedIn() {
  const me = useQuery(api.users.me);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const update = useMutation(api.users.updateProfile);
  const status = useSyncStatus();
  const { busy, confirm } = useSignOut();
  const ok = status.phase === 'synced' && !status.downloading && !status.pending;
  return (
    <Panel style={ui.inset}>
      <View style={ui.row}>
        <Feather name={ok ? 'check-circle' : 'refresh-cw'} size={20} color={c.violet} />
        <View style={{ flex: 1, gap: s.xs }}>
          <Copy kind="action">{me?.fullName ? 'Signed in as ' + me.fullName : 'Signed in'}</Copy>
          {me && (
            <Copy kind="note">
              {me.email} · {regions[me.province]}
            </Copy>
          )}
          <Copy kind="note" tone={status.phase === 'error' ? c.danger : c.slate}>
            {statusLine(status)}
          </Copy>
        </View>
      </View>
      <Copy kind="note" tone={c.slate}>
        Sign in on the Timework website with the same email for deeper analysis, taxes, household
        totals and budgets. You can also turn on two-step verification or delete your account there.
      </Copy>
      {me && <Button label="Tax residence" variant="secondary" onPress={() => setEditing(true)} />}
      {me && editing && (
        <Sheet title="Tax residence" onClose={() => setEditing(false)}>
          <Copy tone={c.slate}>
            Choose your province or territory on December 31. This applies to every year in
            Analysis.
          </Copy>
          {error && <Copy tone={c.danger}>{error}</Copy>}
          <Options
            value={me.province}
            options={provinceOptions}
            onChange={async (province) => {
              try {
                await update({ fullName: me.fullName, province });
                setEditing(false);
                setError('');
              } catch {
                setError('Couldn’t save your province. Check your connection.');
              }
            }}
          />
        </Sheet>
      )}
      <Button label="Sign out" variant="secondary" busy={busy} onPress={confirm} />
    </Panel>
  );
}

function PhoneOnly() {
  const [sheet, setSheet] = useState<'up' | 'in' | null>(null);
  return (
    <Panel style={ui.inset}>
      <View style={ui.row}>
        <Feather name="smartphone" size={20} color={c.violet} />
        <Copy kind="action" style={{ flex: 1 }}>
          Saved on this phone only
        </Copy>
      </View>
      <Copy tone={c.slate}>
        Create an account to keep your hours and pay in the cloud, open them on other devices, and
        use the Timework website. Everything on this phone moves to the account.
      </Copy>
      <View style={ui.wrap}>
        <Button label="Create account" style={{ flexGrow: 1 }} onPress={() => setSheet('up')} />
        <Button
          label="Sign in"
          variant="secondary"
          style={{ flexGrow: 1 }}
          onPress={() => setSheet('in')}
        />
      </View>
      {sheet && <AuthSheet mode={sheet} onClose={() => setSheet(null)} />}
    </Panel>
  );
}

/** Account status, or the option to create one, for the Analysis tab. */
export function AccountPanel() {
  const mode = useMode();
  if (!syncAvailable) return null;
  return mode.kind === 'cloud' ? <SignedIn /> : <PhoneOnly />;
}
