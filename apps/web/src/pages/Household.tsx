import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { api } from '@backend/_generated/api';
import { ErrorText, Field, Icon, PageHead } from '../ui';
import { useViewer } from '../viewer';
import { useSubmit } from '../submit';
import { ConfirmDialog } from '../dialogs';
import type { Id } from '@backend/_generated/dataModel';
import { HouseholdTaxSection } from '../household-tax';

/** Shown while the person waits for a household's owner to let them in. */
function Waiting({ householdName }: { householdName: string }) {
  const cancel = useMutation(api.households.cancelRequest);
  const cancelling = useSubmit();
  return (
    <section className="panel">
      <h2>Waiting to join {householdName}</h2>
      <p className="muted">
        The person who runs {householdName} needs to approve your request. You’ll join as soon as
        they do.
      </p>
      <ErrorText text={cancelling.error} />
      <div>
        <button
          className="button secondary"
          disabled={cancelling.busy}
          onClick={() => void cancelling.run(() => cancel({}))}
        >
          Cancel request
        </button>
      </div>
    </section>
  );
}

function Start() {
  const create = useMutation(api.households.create);
  const join = useMutation(api.households.join);
  const pending = useQuery(api.households.pending);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const creating = useSubmit();
  const joining = useSubmit();
  if (pending === undefined) return null;
  if (pending) return <Waiting householdName={pending.householdName} />;
  return (
    <div className="split">
      <form
        className="panel"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void creating.run(() => create({ name }));
        }}
      >
        <h2>Start a household</h2>
        <p className="muted">
          You’ll get an invite code to share with the people you live with or plan money with.
        </p>
        <Field label="Household name">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </Field>
        <ErrorText text={creating.error} />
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
          void joining.run(async () => {
            const result = await join({ code });
            if (!result.ok) throw new ConvexError(result.error);
            setCode('');
          });
        }}
      >
        <h2>Join with a code</h2>
        <p className="muted">
          Ask someone in the household for their invite code. The person who runs the household
          approves you before you can see anything.
        </p>
        <Field label="Invite code">
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
          />
        </Field>
        <ErrorText text={joining.error} />
        <div>
          <button className="button secondary" disabled={joining.busy || !code.trim()}>
            Ask to join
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
  const approve = useMutation(api.households.approve);
  const decline = useMutation(api.households.decline);
  const answering = useSubmit();
  const [name, setName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const renaming = useSubmit();
  const resetting = useSubmit();
  const [confirming, setConfirming] = useState<
    { kind: 'leave' } | { kind: 'remove'; userId: Id<'users'>; name: string } | null
  >(null);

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
                    if (await renaming.run(() => rename({ name }))) setName(null);
                  }}
                >
                  <Field label="Household name">
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={40}
                      autoFocus
                    />
                  </Field>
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
            <ErrorText text={renaming.error} />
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
              <p className="muted small">
                {household.isOwner
                  ? 'Anyone with this code can ask to join. You approve each person before they see anything.'
                  : 'Anyone with this code can ask to join. The person who runs the household approves each one.'}
              </p>
              {household.isOwner && (
                <div>
                  <button
                    className="button secondary small"
                    disabled={resetting.busy}
                    onClick={() => void resetting.run(() => resetCode({}))}
                  >
                    Replace code
                  </button>
                </div>
              )}
              <ErrorText text={resetting.error} />
            </div>
          </section>

          {household.requests.length > 0 && (
            <section className="panel">
              <h2>Asking to join</h2>
              <p className="muted">
                Once you approve someone, they see everyone’s hours, pay and tax estimates, and
                share the budget. Only approve people you know.
              </p>
              <div className="list">
                {household.requests.map((r) => (
                  <div key={r.userId}>
                    <span className="grow">
                      <b>{r.fullName}</b>
                    </span>
                    <button
                      className="button small"
                      disabled={answering.busy}
                      onClick={() => void answering.run(() => approve({ userId: r.userId }))}
                    >
                      Approve
                    </button>
                    <button
                      className="button quiet small"
                      disabled={answering.busy}
                      onClick={() => void answering.run(() => decline({ userId: r.userId }))}
                    >
                      Decline
                    </button>
                  </div>
                ))}
              </div>
              <ErrorText text={answering.error} />
            </section>
          )}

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
                      onClick={() =>
                        setConfirming({
                          kind: 'remove',
                          userId: m.userId,
                          name: m.fullName ?? 'this member',
                        })
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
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
            <div>
              <button className="button danger" onClick={() => setConfirming({ kind: 'leave' })}>
                Leave household
              </button>
            </div>
          </section>
          {confirming?.kind === 'remove' && (
            <ConfirmDialog
              title={`Remove ${confirming.name}?`}
              action="Remove"
              onConfirm={() => remove({ userId: confirming.userId })}
              onClose={() => setConfirming(null)}
            >
              <p>They leave {household.name} and stop seeing everyone’s hours and pay.</p>
            </ConfirmDialog>
          )}
          {confirming?.kind === 'leave' && (
            <ConfirmDialog
              title={`Leave ${household.name}?`}
              action="Leave"
              onConfirm={() => leave({})}
              onClose={() => setConfirming(null)}
            >
              <p>The others stop seeing your hours and pay.</p>
            </ConfirmDialog>
          )}
        </>
      )}
    </div>
  );
}
