import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { encode } from 'uqr';
import { api } from '@backend/_generated/api';
import { authMessage, type AuthError } from './auth-message';
import { Dialog } from './dialogs';

type Step =
  | { kind: 'idle' }
  | { kind: 'setup'; secret: string; link: string }
  | { kind: 'codes'; codes: string[] }
  | { kind: 'confirm'; action: 'renew' | 'disable' };

/** Makes a new shared key on the server and moves to the setup step. */
function useBeginSetup(setStep: (step: Step) => void) {
  const startSetup = useMutation(api.twoFactor.startSetup);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function begin() {
    setBusy(true);
    setError('');
    try {
      const { secret, link } = await startSetup();
      setStep({ kind: 'setup', secret, link });
    } catch {
      setError('Couldn’t start setup. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return { begin, error, busy };
}

/** Account panel: turn two-step verification on or off, and manage recovery codes. */
export function TwoFactorPanel() {
  const status = useQuery(api.twoFactor.status);
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const { begin, error, busy } = useBeginSetup(setStep);
  const backToIdle = () => setStep({ kind: 'idle' });

  function content() {
    if (step.kind === 'setup') {
      return (
        <Setup
          secret={step.secret}
          link={step.link}
          onDone={(codes) => setStep({ kind: 'codes', codes })}
          onCancel={backToIdle}
        />
      );
    }

    if (step.kind === 'codes') {
      return <RecoveryCodes codes={step.codes} onDone={backToIdle} />;
    }

    if (!status) {
      return <p className="muted">Loading…</p>;
    }

    if (!status.enabled) {
      return (
        <>
          <p className="muted">
            <strong>Off.</strong> Ask for a code from an authenticator app, such as Google
            Authenticator, Microsoft Authenticator, 1Password or Authy, each time you sign in.
            Someone who learns your password still can’t get in without your phone.
          </p>
          <ErrorText text={error} />
          <div>
            <button className="button" disabled={busy} onClick={() => void begin()}>
              Set up
            </button>
          </div>
        </>
      );
    }

    if (step.kind === 'confirm') {
      return (
        <ConfirmWithCode
          action={step.action}
          onDone={(codes) => setStep(codes ? { kind: 'codes', codes } : { kind: 'idle' })}
          onCancel={backToIdle}
        />
      );
    }

    const codesLeft = status.recoveryCodesLeft;
    return (
      <>
        <p className="muted">
          <strong>On.</strong> Signing in on the web or the phone app asks for a code from your
          authenticator app.{' '}
          {codesLeft === 0
            ? 'You have no recovery codes left. Make new ones so you can still sign in without your phone.'
            : `${codesLeft} recovery ${codesLeft === 1 ? 'code' : 'codes'} left.`}
        </p>
        <div className="row">
          <button
            className="button secondary"
            onClick={() => setStep({ kind: 'confirm', action: 'renew' })}
          >
            New recovery codes
          </button>
          <button
            className="button secondary"
            onClick={() => setStep({ kind: 'confirm', action: 'disable' })}
          >
            Turn off
          </button>
        </div>
      </>
    );
  }

  return (
    <section className="panel">
      <h2>Two-step verification</h2>
      {content()}
    </section>
  );
}

// Set by sign-up so the app offers two-step verification once the account
// opens. In memory only: after a reload, it's on the Account page instead.
let offerPending = false;

export function offerTwoFactorAfterSignUp() {
  offerPending = true;
}

export function twoFactorOfferPending() {
  return offerPending;
}

/** Shown right after sign-up: offers to turn on two-step verification. */
export function TwoFactorOffer({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const { begin, error, busy } = useBeginSetup(setStep);
  const showingCodes = step.kind === 'codes';

  function close() {
    offerPending = false;
    onClose();
  }

  function content() {
    if (step.kind === 'setup') {
      return (
        <Setup
          secret={step.secret}
          link={step.link}
          onDone={(codes) => setStep({ kind: 'codes', codes })}
          onCancel={() => setStep({ kind: 'idle' })}
        />
      );
    }

    if (step.kind === 'codes') {
      return <RecoveryCodes codes={step.codes} onDone={close} />;
    }

    return (
      <div className="dialog-body">
        <p>
          Your account is ready. Turn on two-step verification so that someone who learns your
          password still can’t sign in without your phone.
        </p>
        <p className="muted small">
          You’ll need an authenticator app, such as Google Authenticator, Microsoft Authenticator
          or 1Password. It takes about a minute. You can also do it later on the Account page.
        </p>
        <ErrorText text={error} />
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={close}>
            Not now
          </button>
          <button className="button" disabled={busy} onClick={() => void begin()}>
            Set up now
          </button>
        </div>
      </div>
    );
  }

  return (
    <Dialog
      title={showingCodes ? 'Save your recovery codes' : 'Protect your account'}
      // The recovery codes are shown only once, so leave that step by its button.
      onClose={showingCodes ? () => {} : close}
    >
      {content()}
    </Dialog>
  );
}

function Setup({
  secret,
  link,
  onDone,
  onCancel,
}: {
  secret: string;
  link: string;
  onDone: (codes: string[]) => void;
  onCancel: () => void;
}) {
  const confirm = useMutation(api.twoFactor.confirmSetup);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !code.trim()) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await confirm({ code });
      if (result.ok) {
        onDone(result.recoveryCodes);
        return;
      }
      setCode('');
      setError(authMessage(result.error));
    } catch {
      setError('Couldn’t turn it on. Start again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="dialog-body" onSubmit={submit}>
      <p className="note-box">
        <strong>Not on yet.</strong> Two-step verification starts only after you enter a code from
        the app in step 2.
      </p>
      <p>
        1. Open an authenticator app on your phone, such as Google Authenticator, Microsoft
        Authenticator or 1Password. On an iPhone, the built-in Passwords app works too. Add an
        account, choose to scan a QR code, and scan this one.
      </p>
      <p className="note-box">
        Scan it from inside the authenticator app. Your phone’s regular camera can’t set it up and
        may open an unrelated app instead.
      </p>
      <QrCode text={link} />
      <p className="muted small">
        Setting up on this phone? <a href={link}>Open in your authenticator app</a>. Can’t scan it?
        Enter this key instead:{' '}
        <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{groupInFours(secret)}</code>
      </p>
      <label className="field" style={{ maxWidth: 240 }}>
        2. Enter the 6-digit code it shows
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          inputMode="numeric"
          maxLength={9}
          autoFocus
        />
      </label>
      <ErrorText text={error} />
      <div className="row">
        <button className="button" disabled={busy || !code.trim()}>
          {busy ? 'Checking…' : 'Verify and turn on'}
        </button>
        <button className="button quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** The shared key in groups of four, for typing into an app by hand. */
function groupInFours(secret: string) {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

function ConfirmWithCode({
  action,
  onDone,
  onCancel,
}: {
  action: 'renew' | 'disable';
  onDone: (codes?: string[]) => void;
  onCancel: () => void;
}) {
  const renew = useMutation(api.twoFactor.renewRecoveryCodes);
  const disable = useMutation(api.twoFactor.disable);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !code.trim()) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      let failure: AuthError;
      if (action === 'renew') {
        const result = await renew({ code });
        if (result.ok) {
          onDone(result.recoveryCodes);
          return;
        }
        failure = result.error;
      } else {
        const result = await disable({ code });
        if (result.ok) {
          onDone();
          return;
        }
        failure = result.error;
      }
      setCode('');
      setError(authMessage(failure));
    } catch {
      setError('Couldn’t reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="dialog-body" onSubmit={submit}>
      <p className="muted">
        {action === 'renew'
          ? 'Your old recovery codes stop working. Enter a code from your authenticator app to continue.'
          : 'Sign-in will ask only for your password. Enter a code from your authenticator app, or a recovery code, to continue.'}
      </p>
      <label className="field" style={{ maxWidth: 240 }}>
        Code
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={16}
          autoFocus
        />
      </label>
      <ErrorText text={error} />
      <div className="row">
        <button className={action === 'disable' ? 'button danger' : 'button'} disabled={busy}>
          {action === 'renew' ? 'Make new codes' : 'Turn off'}
        </button>
        <button className="button quiet" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [notice, setNotice] = useState('');
  const text = `Timework recovery codes\nEach code works once.\n\n${codes.join('\n')}\n`;

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'timework-recovery-codes.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Copied.');
    } catch {
      setNotice('Couldn’t copy. Select the codes and copy them instead.');
    }
  }

  return (
    <div className="dialog-body">
      <div className="note-box">
        <p>
          <strong>Two-step verification is on.</strong> Save these recovery codes somewhere safe,
          such as a password manager. If you lose your phone, each code signs you in once. This is
          the only time they’re shown.
        </p>
      </div>
      <ul
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))',
          gap: '6px 16px',
          listStyle: 'none',
          padding: 0,
          margin: 0,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize: 15,
        }}
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="row">
        <button className="button secondary" onClick={download}>
          Download
        </button>
        <button className="button secondary" onClick={() => void copy()}>
          Copy
        </button>
        <button className="button" onClick={onDone}>
          I’ve saved them
        </button>
      </div>
      {notice && (
        <p className="small" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}

function ErrorText({ text }: { text: string }) {
  if (!text) {
    return null;
  }
  return (
    <p className="error small" role="alert">
      {text}
    </p>
  );
}

/** Dark squares on white, whatever the theme, so every camera can read it. */
function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });

  // One 1×1 square per dark module.
  let path = '';
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) {
        path += `M${x} ${y}h1v1h-1z`;
      }
    });
  });

  return (
    <svg
      role="img"
      aria-label="QR code for your authenticator app"
      viewBox={`0 0 ${size} ${size}`}
      width={192}
      height={192}
      shapeRendering="crispEdges"
      style={{ background: '#fff', borderRadius: 8 }}
    >
      <path d={path} fill="#000" />
    </svg>
  );
}
