import { provinceOptions, type Province } from '@timework/core/profile';
import { useState, type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { useAuthActions } from '@convex-dev/auth/react';
import { api } from '@backend/_generated/api';
import { mergeBackup, readBackup, type Backup } from '@timework/core/backup';
import { countExtraPay } from '@timework/core/extra';
import { exportFiles } from '@timework/core/export';
import { countHoursEntries } from '@timework/core/hours';
import { forgetFeeds, usePersonData } from '../data';
import { Dialog, useSave } from '../dialogs';
import { diffChanges } from '../records';
import { Icon, PageHead } from '../ui';
import { TwoFactorPanel } from '../two-factor';
import { useViewer } from '../viewer';

export function Account({
  exitLocal,
  setLocalProvince,
}: {
  exitLocal?: () => void;
  setLocalProvince?: (p: Province) => void;
}) {
  const { me } = useViewer();
  const [error, setError] = useState('');
  if (!exitLocal) return <SignedInAccount />;
  return (
    <div className="page">
      <PageHead title="Browser data">
        Saved on this browser only. Clearing site data removes this work.
      </PageHead>
      <section className="panel">
        <label className="field">
          Province or territory of residence
          <select
            value={me.province}
            onChange={(e) => {
              try {
                setLocalProvince?.(e.target.value as Province);
                setError('');
              } catch {
                setError('Could not save this setting in your browser.');
              }
            }}
          >
            {provinceOptions.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
      <DataPanel />
      <section className="panel">
        <h2>Use an account</h2>
        <p className="muted">
          To move this work to your phone, export a ZIP first. Sign in, then import it on the
          Account page. Your local copy stays in this browser.
        </p>
        <div>
          <button className="button secondary" onClick={exitLocal}>
            Return to sign in
          </button>
        </div>
      </section>
    </div>
  );
}
function SignedInAccount() {
  const { me, household } = useViewer();
  const update = useMutation(api.users.updateProfile);
  const [fullName, setFullName] = useState(me.fullName);
  const [province, setProvince] = useState(me.province);
  const [notice, setNotice] = useState('');
  const { signOut } = useAuthActions();
  const deleteAccount = useMutation(api.account.deleteAccount);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function leave() {
    await signOut();
    forgetFeeds();
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    if (!confirm('Permanently delete your account and everything in it?')) return;
    setBusy(true);
    setError('');
    try {
      const result = await deleteAccount({ password });
      if (!result.deleted) {
        setError(result.error);
        return;
      }
      await leave().catch(() => {});
    } catch {
      setError('Couldn’t reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHead title="Account">Your profile, sign-in security and the data you keep here.</PageHead>
      <section className="panel">
        <div className="panel-head">
          <h2>Profile</h2>
          <span className="muted small">{me.email}</span>
        </div>
        <form
          className="profile-form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await update({ fullName, province });
              setNotice('Profile saved.');
            } catch {
              setNotice('Could not save your profile. Check your name and connection.');
            }
          }}
        >
          <label className="field">
            Full name
            <input
              value={fullName}
              onChange={(e) => {
                setNotice('');
                setFullName(e.target.value);
              }}
              required
              maxLength={80}
            />
          </label>
          <label className="field">
            Province or territory of residence
            <select
              value={province}
              onChange={(e) => {
                setNotice('');
                setProvince(e.target.value as Province);
              }}
            >
              {provinceOptions.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">
            Used for all years. Choose where you lived on December 31 for the year you’re reviewing.
            Household members see your name and province.
          </p>
          <div className="row">
            <button className="button" disabled={!fullName.trim()}>
              Save profile
            </button>
            <button type="button" className="button secondary" onClick={() => void leave()}>
              Sign out
            </button>
          </div>
          {notice && <p role="status">{notice}</p>}
        </form>
      </section>
      <TwoFactorPanel />
      <DataPanel />
      <form className="panel" onSubmit={submit} style={{ borderColor: '#e9c3cc' }}>
        <h2>Delete account</h2>
        <p className="muted">
          Permanently deletes your profile, every workplace, hour, shift, task, tip and payment, and
          your personal budget. Phones signed in to this account are signed out.
          {household &&
            ` You also leave ${household.name}${household.members.length === 1 ? ', which is deleted with its budget' : ''}.`}{' '}
          This can’t be undone. To keep a copy first, export your data above.
        </p>
        <label className="field" style={{ maxWidth: 360 }}>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        {error && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        <div>
          <button className="button danger" disabled={busy || !password}>
            Delete account permanently
          </button>
        </div>
      </form>
    </div>
  );
}

const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const describe = (b: Backup) =>
  [
    count(b.workplaces.length, 'workplace'),
    count(countHoursEntries(b.workplaces), 'hours entry', 'hours entries'),
    count(countExtraPay(b.workplaces), 'tips or pay entry', 'tips and pay entries'),
    count(b.tasks.length, 'shift or task history', 'shift and task histories'),
  ].join(', ');

/** Export everything as a ZIP of CSV files and a backup, or bring a backup in. */
function DataPanel() {
  const { loaded, data } = usePersonData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [incoming, setIncoming] = useState<Backup | null>(null);

  async function download() {
    setBusy(true);
    setError('');
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      for (const [path, contents] of exportFiles(data, Date.now())) zip.file(path, contents);
      const url = URL.createObjectURL(await zip.generateAsync({ type: 'blob' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'time_logs.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setError('Couldn’t make the ZIP. Try again.');
    } finally {
      setBusy(false);
    }
  }
  async function open(file: File | undefined) {
    if (!file) return;
    setError('');
    try {
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const backup = zip.file('backup.json');
      if (!backup) return setError('This ZIP has no backup.json, so it isn’t a Timework export.');
      setIncoming(readBackup(await backup.async('string')));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t read that file.');
    }
  }

  return (
    <section className="panel">
      <h2>Your data</h2>
      <p className="muted">
        Export a ZIP with a spreadsheet (CSV) for each workplace’s hours, pay, shifts and tasks, and
        a backup you can import here or in the phone app.
      </p>
      <div className="row">
        <button className="button" disabled={!loaded || busy} onClick={() => void download()}>
          <Icon name="download" />
          Export as ZIP
        </button>
        <label className="button secondary">
          <Icon name="upload" />
          Import from ZIP
          <input
            type="file"
            accept=".zip,application/zip"
            className="sr-only"
            disabled={!loaded}
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {incoming && (
        <ImportDialog current={data} incoming={incoming} onClose={() => setIncoming(null)} />
      )}
    </section>
  );
}

function ImportDialog({
  current,
  incoming,
  onClose,
}: {
  current: Backup;
  incoming: Backup;
  onClose: () => void;
}) {
  const save = useSave();
  const [replacing, setReplacing] = useState(false);
  const [done, setDone] = useState('');
  const merged = mergeBackup(current, incoming);
  const added: Backup = {
    workplaces: merged.workplaces.slice(current.workplaces.length),
    tasks: merged.tasks.slice(current.tasks.length),
  };
  const newHours = countHoursEntries(merged.workplaces) - countHoursEntries(current.workplaces);
  const newExtra = countExtraPay(merged.workplaces) - countExtraPay(current.workplaces);
  async function apply(mode: 'merge' | 'replace') {
    if (mode === 'replace' && !replacing) return setReplacing(true);
    const changes = diffChanges(current, mode === 'merge' ? merged : incoming);
    if (!changes.length) return setDone('Nothing to change. You already have everything in it.');
    if (await save.run(changes))
      setDone(mode === 'merge' ? 'Added the new records.' : 'Replaced your data with the backup.');
  }
  return (
    <Dialog title="Import a backup" onClose={onClose}>
      <div className="dialog-body">
        {done ? (
          <>
            <p>{done}</p>
            <div className="dialog-actions">
              <span className="grow" />
              <button className="button" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <p>This backup has {describe(incoming)}.</p>
            <p className="muted small">
              Merging adds {count(added.workplaces.length, 'workplace')},{' '}
              {count(newHours, 'hours entry', 'hours entries')},{' '}
              {count(newExtra, 'tips or pay entry', 'tips and pay entries')} and{' '}
              {count(added.tasks.length, 'shift or task history', 'shift and task histories')}. It
              keeps your hours where dates overlap, and skips shifts and tasks you already have.
            </p>
            {replacing && (
              <p className="note-box">
                Replacing deletes what you have now ({describe(current)}) and puts the backup in its
                place. This can’t be undone.
              </p>
            )}
            {save.error && (
              <p className="error small" role="alert">
                {save.error}
              </p>
            )}
            <div className="dialog-actions">
              <button
                type="button"
                className="button danger small"
                disabled={save.busy}
                onClick={() => void apply('replace')}
              >
                {replacing ? 'Replace everything' : 'Replace all data'}
              </button>
              <span className="grow" />
              <button type="button" className="button quiet" onClick={onClose}>
                Cancel
              </button>
              <button className="button" disabled={save.busy} onClick={() => void apply('merge')}>
                {save.busy ? 'Saving…' : 'Merge new records'}
              </button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
