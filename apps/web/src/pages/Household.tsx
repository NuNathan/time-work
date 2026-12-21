import { useState, type FormEvent } from 'react';
import { useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@backend/_generated/api';
import type { Id } from '@backend/_generated/dataModel';
import { Icon, PageHead } from '../ui';
import { useViewer } from '../viewer';
import { HouseholdTaxSection } from '../household-tax';

const reason = (e: unknown) =>
  e instanceof ConvexError
    ? String(e.data)
    : 'Couldn’t reach the server. Check your connection and try again.';

function useAction<A extends unknown[]>(run: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function go(...args: A) {
    setBusy(true);
    setError('');
    try {
      await run(...args);
      return true;
    } catch (e) {
      setError(reason(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, go };
}

function Start() {
  const create = useMutation(api.households.create);
  const join = useMutation(api.households.join);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const creating = useAction((n: string) => create({ name: n }));
  const joining = useAction((c: string) => join({ code: c }));
  return (
    <div className="split">
      <form
        className="panel"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void creating.go(name);
        }}
      >
        <h2>Start a household</h2>
        <p className="muted">
          You’ll get an invite code to share with the people you live with or plan money with.
        </p>
        <label className="field">
          Household name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </label>
        {creating.error && <p className="error small">{creating.error}</p>}
        <div>
          <button className="button" disabled={creating.busy || !name.trim()}>
            Create household
          </button>
        </div>
      </form>
      <form
        className="panel"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void joining.go(code);
        }}
      >
        <h2>Join with a code</h2>
        <p className="muted">Ask someone in the household for their invite code.</p>
        <label className="field">
          Invite code
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
          />
        </label>
        {joining.error && <p className="error small">{joining.error}</p>}
        <div>
          <button className="button secondary" disabled={joining.busy || !code.trim()}>
            Join household
          </button>
        </div>
      </form>
    </div>
  );
}

export function HouseholdPage() {
  const { household } = useViewer();
  const rename = useMutation(api.households.rename);
  const resetCode = useMutation(api.households.resetCode);
  const remove = useMutation(api.households.removeMember);
  const leave = useMutation(api.households.leave);
  const [name, setName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const renaming = useAction((n: string) => rename({ name: n }));
  const resetting = useAction(() => resetCode({}));
  const removing = useAction((userId: Id<'users'>) => remove({ userId }));
  const leaving = useAction(() => leave({}));

  return (
    <div className="page">
      <PageHead title="Household">
        People in a household see each other’s hours, pay and tax estimates, and share a budget.
        Only join a household with people you trust with that.
      </PageHead>
      {!household ? (
        <Start />
      ) : (
        <>
          <section className="panel">
            <div className="panel-head">
              {name === null ? (
                <h2>{household.name}</h2>
              ) : (
                <form
                  className="row"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await renaming.go(name)) setName(null);
                  }}
                >
                  <label className="field">
                    Household name
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={40}
                      autoFocus
                    />
                  </label>
                  <button className="button small" disabled={renaming.busy || !name.trim()}>
                    Save name
                  </button>
                  <button
                    type="button"
                    className="button quiet small"
                    onClick={() => setName(null)}
                  >
                    Cancel
                  </button>
                </form>
              )}
              {household.isOwner && name === null && (
                <button className="button quiet small" onClick={() => setName(household.name)}>
                  Rename
                </button>
              )}
            </div>
            {renaming.error && <p className="error small">{renaming.error}</p>}
            <div style={{ display: 'grid', gap: 6 }}>
              <span className="muted small">Invite code</span>
              <div className="row">
                <span className="code">{household.code}</span>
                <button
                  className="icon-button"
                  aria-label="Copy invite code"
                  onClick={async () => {
                    await navigator.clipboard.writeText(household.code);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  <Icon name="copy" />
                </button>
                {copied && (
                  <span className="muted small" role="status">
                    Copied
                  </span>
                )}
              </div>
              <p className="muted small">Anyone with this code can join until it’s replaced.</p>
              {household.isOwner && (
                <div>
                  <button
                    className="button secondary small"
                    disabled={resetting.busy}
                    onClick={() => void resetting.go()}
                  >
                    Replace code
                  </button>
                </div>
              )}
              {resetting.error && <p className="error small">{resetting.error}</p>}
            </div>
          </section>

          <section className="panel">
            <h2>Members</h2>
            <div className="list">
              {household.members.map((m) => (
                <div key={m.userId}>
                  <span className="grow">
                    <b>{m.fullName ?? 'Member'}</b>
                    {m.isMe && <span className="muted"> (you)</span>}
                  </span>
                  {m.isOwner && <span className="pill">Created the household</span>}
                  {household.isOwner && !m.isMe && (
                    <button
                      className="button quiet small"
                      disabled={removing.busy}
                      onClick={() => {
                        if (
                          confirm(`Remove ${m.fullName ?? 'this member'} from ${household.name}?`)
                        )
                          void removing.go(m.userId);
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
            {removing.error && <p className="error small">{removing.error}</p>}
          </section>

          {household.members.length > 1 && <HouseholdTaxSection />}

          <section className="panel">
            <h2>Leave {household.name}</h2>
            <p className="muted">
              The others stop seeing your hours and pay. Your own data stays in your account.
              {household.members.length === 1
                ? ' You’re the last member, so the household and its budget are deleted.'
                : household.isOwner
                  ? ' The next longest-standing member takes over the household.'
                  : ''}
            </p>
            {leaving.error && <p className="error small">{leaving.error}</p>}
            <div>
              <button
                className="button danger"
                disabled={leaving.busy}
                onClick={() => {
                  if (confirm(`Leave ${household.name}?`)) void leaving.go();
                }}
              >
                Leave household
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
