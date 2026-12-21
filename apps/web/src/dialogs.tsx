import { BrowserWorkContext } from './browser-work';
import { ViewerContext } from './viewer';
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { workplaceColors } from '@timework/core/colors';
import { employmentOf, employmentTypes } from '@timework/core/employment';
import { extraKinds, maxNote, parseAmount } from '@timework/core/extra';
import {
  conflict,
  dateLabel,
  hoursLabel,
  hoursDrafts,
  parseHours,
  timedHours,
  weekStart,
} from '@timework/core/hours';
import { lastShift, shiftOnDay } from '@timework/core/shifts';
import {
  formatDuration,
  isRunning,
  localFields,
  localTimestamp,
  manualInterval,
  rateFor,
} from '@timework/core/time';
import type {
  Employment,
  ExtraPay,
  HoursEntry,
  Task,
  TimeLog,
  Workplace,
} from '@timework/core/types';
import type { Change } from '@timework/core/sync';
import { moneyExact } from './format';
import {
  clockInChanges,
  deleteChanges,
  extraChange,
  extraProblem,
  hoursChange,
  hoursProblem,
  newId,
  overlaps,
  rateChangeFor,
  reason,
  removal,
  sessionChange,
  sessionProblem,
  usePush,
  workplaceChange,
} from './records';
import { Icon, Tabs } from './ui';

// Forms share the same record changes in browser-only and signed-in mode.

export const today = () => localFields(Date.now()).day;
export const validRate = (value: string) =>
  !value.trim() || /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value.trim());
export const parseRate = (value: string) => (value.trim() ? Number(value.trim()) : null);
const rateError = <p className="error small">Enter a rate in dollars and cents, like 18.50.</p>;

/** Runs one save at a time and keeps its error to show. */
export function useSave() {
  const local = useContext(BrowserWorkContext);
  const push = usePush();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(changes: Change[]) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      if (local) local.save(changes);
      else await push(changes);
      return true;
    } catch (e) {
      setError(local && e instanceof Error ? e.message : reason(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <Icon name="x" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function Actions({
  busy,
  label,
  disabled,
  onClose,
  extra,
  danger,
}: {
  busy: boolean;
  label: string;
  disabled?: boolean;
  onClose: () => void;
  extra?: ReactNode;
  danger?: boolean;
}) {
  return (
    <div className="dialog-actions">
      {extra}
      <span className="grow" />
      <button type="button" className="button quiet" onClick={onClose}>
        Cancel
      </button>
      <button className={danger ? 'button danger' : 'button'} disabled={busy || disabled}>
        {busy ? 'Saving…' : label}
      </button>
    </div>
  );
}

function Problem({ text }: { text: string }) {
  return text ? (
    <p className="error small" role="alert">
      {text}
    </p>
  ) : null;
}

/** A delete button that asks once more before it deletes. */
function DeleteButton({ busy, onDelete }: { busy: boolean; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button
      type="button"
      className="button danger small"
      disabled={busy}
      onClick={() => (sure ? onDelete() : setSure(true))}
    >
      {sure ? 'Delete for good' : 'Delete'}
    </button>
  );
}

/** Pick a workplace, shown as a list of cards with each one's color. */
function PlacePicker({
  places,
  value,
  onChange,
}: {
  places: Workplace[];
  value: Workplace;
  onChange: (w: Workplace) => void;
}) {
  if (places.length < 2) return null;
  return (
    <fieldset className="choices compact">
      <legend>Workplace</legend>
      {places.map((w) => (
        <label key={w.id} className="choice">
          <input
            type="radio"
            name="workplace"
            checked={value.id === w.id}
            onChange={() => onChange(w)}
          />
          <i className="dot" style={{ background: w.color }} />
          <b>{w.name}</b>
        </label>
      ))}
    </fieldset>
  );
}

export function WorkplaceDialog({
  workplace: w,
  initialName,
  onClose,
  onSaved,
}: {
  workplace?: Workplace;
  /** A starting name for a new workplace, like the payer on a bank deposit. */
  initialName?: string;
  onClose: () => void;
  onSaved?: (w: Workplace) => void;
}) {
  const save = useSave();
  const [name, setName] = useState(w?.name ?? initialName?.slice(0, 60) ?? '');
  const [rate, setRate] = useState(w?.hourlyRate?.toString() ?? '');
  const [weekly, setWeekly] = useState(w?.weeklyHours?.toString() ?? '');
  const [employment, setEmployment] = useState<Employment>(employmentOf(w ?? {}));
  const [tips, setTips] = useState<'none' | 'direct' | 'payroll'>(w?.tips ?? 'none');
  const [color, setColor] = useState(w?.color ?? workplaceColors.Iris);
  const [takeHome, setTakeHome] = useState(!!w?.takeHome);
  const [payFrom, setPayFrom] = useState<'logged' | 'bank'>(w?.payFrom ?? 'logged');
  // Outside the signed-in shell there's no bank to take deposits from.
  const local = useContext(ViewerContext)?.local ?? true;
  const self = employment === 'self';
  // Self-employed work has no paycheque, so its tips are paid directly.
  const tipsPaid = self && tips === 'payroll' ? 'direct' : tips;
  const weeklyHours = parseHours(weekly, 'week');
  const badWeekly = !!weekly.trim() && weeklyHours === null;
  const badRate = !validRate(rate);
  const swatches = Object.entries(workplaceColors);
  if (w && !swatches.some(([, tint]) => tint.toLowerCase() === w.color.toLowerCase()))
    swatches.unshift(['Saved color', w.color]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || badRate || badWeekly) return;
    const next: Workplace = {
      ...(w ?? { id: newId(), createdAt: Date.now() }),
      name: name.trim(),
      hourlyRate: parseRate(rate),
      weeklyHours,
      tips: tipsPaid === 'none' ? null : tipsPaid,
      color,
    };
    // An employee is the default, so it isn't stored.
    if (employment === 'employee') delete next.employment;
    else next.employment = employment;
    // Before tax is the default, so it isn't stored.
    if (takeHome) next.takeHome = true;
    else delete next.takeHome;
    // Logged work is the default, so it isn't stored.
    if (payFrom === 'bank') next.payFrom = 'bank';
    else delete next.payFrom;
    if (await save.run(workplaceChange(next))) {
      onClose();
      onSaved?.(next);
    }
  }

  return (
    <Dialog title={w ? 'Edit workplace' : 'New workplace'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        </label>
        <div className="field-pair">
          <label className="field">
            Hourly rate (optional)
            <input
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              inputMode="decimal"
              placeholder="No rate set"
              aria-invalid={badRate}
            />
          </label>
          <label className="field">
            Usual weekly hours (optional)
            <input
              value={weekly}
              onChange={(e) => setWeekly(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 37.5"
              aria-invalid={badWeekly}
            />
          </label>
        </div>
        {badRate && rateError}
        {badWeekly && (
          <p className="error small">
            Enter more than 0 and up to 168 hours, with up to two decimal places.
          </p>
        )}
        <fieldset className="choices">
          <legend>How you’re paid</legend>
          {employmentTypes.map((t) => (
            <label key={t.value} className="choice">
              <input
                type="radio"
                name="employment"
                checked={employment === t.value}
                onChange={() => setEmployment(t.value)}
              />
              <span>
                <b>{t.label}</b>
                <span className="muted small block">{t.note}</span>
              </span>
            </label>
          ))}
          <p className="muted small">This determines estimated taxes and contributions.</p>
        </fieldset>
        {(!local || w?.payFrom === 'bank') && (
          <fieldset className="choices">
            <legend>Count pay from</legend>
            <label className="choice">
              <input
                type="radio"
                name="payFrom"
                checked={payFrom === 'logged'}
                onChange={() => setPayFrom('logged')}
              />
              <span>
                <b>The work I log</b>
                <span className="muted small block">
                  Hours, shifts, tips and other pay you enter count as income.
                </span>
              </span>
            </label>
            <label className="choice">
              <input
                type="radio"
                name="payFrom"
                checked={payFrom === 'bank'}
                onChange={() => setPayFrom('bank')}
              />
              <span>
                <b>Bank deposits only</b>
                <span className="muted small block">
                  Keep logging hours and shifts for your records, but only deposits matched to this
                  workplace in Banking, Pay count as income.
                </span>
              </span>
            </label>
          </fieldset>
        )}
        <fieldset className="choices">
          <legend>The pay you record here is</legend>
          <label className="choice">
            <input type="radio" name="takeHome" checked={!takeHome} onChange={() => setTakeHome(false)} />
            <span>
              <b>Before tax</b>
              <span className="muted small block">
                Your rate and pay before anything is taken off. Timework estimates the tax.
              </span>
            </span>
          </label>
          <label className="choice">
            <input type="radio" name="takeHome" checked={takeHome} onChange={() => setTakeHome(true)} />
            <span>
              <b>Take-home pay</b>
              <span className="muted small block">
                What you actually get, with tax already taken off. It counts as income but isn’t in
                the tax estimate, so it isn’t taxed twice.
              </span>
            </span>
          </label>
        </fieldset>
        <div className="field">
          <span>Tips</span>
          <Tabs
            label="Tips"
            value={tipsPaid}
            onChange={setTips}
            options={[
              { value: 'none', label: 'No tips' },
              { value: 'direct', label: 'Paid to me' },
              ...(self ? [] : [{ value: 'payroll' as const, label: 'On my paycheque' }]),
            ]}
          />
          <span className="muted small">
            {tipsPaid === 'none'
              ? 'You can still add tips or other pay to any day.'
              : self
                ? 'Tips count as self-employment income.'
                : tipsPaid === 'direct'
                  ? 'Direct tips are taxable. In Quebec we assume you declare them to your employer.'
                  : 'Employer-controlled tips count as wages.'}
          </span>
        </div>
        <fieldset className="swatches">
          <legend>Color</legend>
          {swatches.map(([label, tint]) => (
            <label key={label} className="swatch-choice" title={label}>
              <input
                type="radio"
                name="color"
                className="sr-only"
                checked={color === tint}
                onChange={() => setColor(tint)}
                aria-label={label}
              />
              <span style={{ background: tint }} />
            </label>
          ))}
        </fieldset>
        <Problem text={save.error} />
        <Actions
          busy={save.busy}
          label={w ? 'Save changes' : 'Create workplace'}
          disabled={!name.trim() || badRate || badWeekly}
          onClose={onClose}
        />
      </form>
    </Dialog>
  );
}

export function HoursDialog({
  workplace,
  places = [workplace],
  tasks,
  entry,
  onClose,
}: {
  workplace: Workplace;
  places?: Workplace[];
  tasks: Task[];
  entry?: HoursEntry;
  onClose: () => void;
}) {
  const save = useSave();
  const [w, setW] = useState(workplace);
  const [period, setPeriod] = useState<HoursEntry['period']>(
    entry?.period ?? (w.weeklyHours ? 'week' : 'day'),
  );
  const [day, setDay] = useState(entry?.day ?? today());
  const [drafts, setDrafts] = useState(() => hoursDrafts(w, entry));
  const amount = drafts[period];
  const [rate, setRate] = useState((entry ? entry.hourlyRate : w.hourlyRate)?.toString() ?? '');
  const [tipsText, setTipsText] = useState('');
  const value = parseHours(amount, period);
  const start = period === 'week' && day ? weekStart(day) : day;
  const badRate = !validRate(rate);
  // Tips can be entered with a new day of hours at a job that earns them.
  const withTips = !entry && period === 'day' && !!w.tips;
  const tips = withTips && tipsText.trim() ? parseAmount(tipsText) : null;
  const badTips = withTips && !!tipsText.trim() && tips === null;
  const range = start ? { day: start, period } : null;
  const taken = range && conflict(w.hoursEntries ?? [], range, entry?.id);
  const timed =
    range && localTimestamp(range.day, '12:00') >= 0
      ? timedHours(
          tasks.filter((t) => t.workplaceId === w.id),
          range,
          Date.now(),
        )
      : 0;

  function choose(next: Workplace) {
    setW(next);
    setRate(next.hourlyRate?.toString() ?? '');
    const p = next.weeklyHours ? 'week' : 'day';
    setPeriod(p);
    setDrafts(hoursDrafts(next));
    setTipsText('');
    save.setError('');
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (value === null || badRate || badTips || !start) return;
    const next: HoursEntry = {
      id: entry?.id ?? newId(),
      period,
      day: start,
      hours: value,
      hourlyRate: parseRate(rate),
    };
    const problem = hoursProblem(w, next, entry?.id);
    if (problem) return save.setError(problem);
    const tip: ExtraPay | null = tips
      ? { id: newId() + 't', kind: 'tips', day: start, amount: tips, direct: w.tips === 'direct' }
      : null;
    const changes = [...hoursChange(w, next), ...(tip ? extraChange(w, tip) : [])];
    if (await save.run(changes)) onClose();
  }

  return (
    <Dialog title={entry ? 'Edit hours' : 'Log hours'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {!entry && <PlacePicker places={places} value={w} onChange={choose} />}
        <p className="muted small">
          For time you didn’t clock in for. {w.name}
          {w.hourlyRate == null ? '' : `, ${moneyExact(w.hourlyRate)} an hour`}.
        </p>
        <Tabs
          label="Period"
          value={period}
          onChange={(p) => {
            setPeriod(p);
            save.setError('');
          }}
          options={[
            { value: 'day', label: 'One day' },
            { value: 'week', label: 'A whole week' },
          ]}
        />
        <div className="field-pair">
          <label className="field">
            {period === 'week' ? 'Any day in the week' : 'Date'}
            <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="field">
            Hours
            <input
              value={amount}
              onChange={(e) => setDrafts({ ...drafts, [period]: e.target.value })}
              inputMode="decimal"
              placeholder={period === 'week' ? 'e.g. 37.5' : 'e.g. 7.5'}
              aria-invalid={!!amount.trim() && value === null}
            />
          </label>
        </div>
        {period === 'week' && start && (
          <p className="muted small">
            Week of {dateLabel({ period: 'week', day: start })}. It counts on the Sunday.
          </p>
        )}
        {!!amount.trim() && value === null && (
          <p className="error small">
            Enter more than 0 and up to {period === 'week' ? 168 : 24} hours, with up to two decimal
            places.
          </p>
        )}
        {taken ? (
          <p className="error small">
            You already logged hours for {dateLabel(taken)}. Edit that entry instead.
          </p>
        ) : timed > 0 ? (
          <p className="muted small">
            Your shifts and tasks already count {hoursLabel(timed)} for this{' '}
            {period === 'week' ? 'week' : 'day'}. Enter only additional hours.
          </p>
        ) : null}
        <label className="field">
          Hourly rate for these hours
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="No rate"
            aria-invalid={badRate}
          />
        </label>
        {badRate
          ? rateError
          : value !== null &&
            rate.trim() && (
              <p className="muted small">
                {hoursLabel(value)} × {moneyExact(Number(rate))}/hr ={' '}
                {moneyExact(value * Number(rate))}
              </p>
            )}
        {withTips && (
          <label className="field">
            Tips (optional)
            <input
              value={tipsText}
              onChange={(e) => setTipsText(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 85.00"
              aria-invalid={badTips}
            />
            <span className={badTips ? 'error small' : 'muted small'}>
              {badTips
                ? 'Enter an amount in dollars and cents, like 85 or 85.50.'
                : employmentOf(w) === 'self'
                  ? 'Tips count as business income.'
                  : w.tips === 'direct'
                    ? 'Tips paid to you directly.'
                    : 'Tips paid on your paycheque.'}
            </span>
          </label>
        )}
        <RecordOnly w={w} what="these hours" />
        <Problem text={save.error} />
        <Actions
          busy={save.busy}
          label={entry ? 'Save changes' : 'Save hours'}
          disabled={value === null || badRate || badTips || !start || !!taken}
          onClose={onClose}
          extra={
            entry && (
              <DeleteButton
                busy={save.busy}
                onDelete={async () => {
                  if (await save.run(removal('hours', entry.id))) onClose();
                }}
              />
            )
          }
        />
      </form>
    </Dialog>
  );
}

export function ExtraDialog({
  workplace,
  places = [workplace],
  entry,
  onClose,
}: {
  workplace: Workplace;
  places?: Workplace[];
  entry?: ExtraPay;
  onClose: () => void;
}) {
  const save = useSave();
  const [w, setW] = useState(workplace);
  const self = employmentOf(w) === 'self';
  const [kind, setKind] = useState<ExtraPay['kind']>(entry?.kind ?? 'tips');
  const [direct, setDirect] = useState(entry ? entry.direct : w.tips !== 'payroll');
  const [day, setDay] = useState(entry?.day ?? today());
  const [amountText, setAmountText] = useState(entry?.amount.toFixed(2) ?? '');
  const [note, setNote] = useState(entry?.note ?? '');
  const amount = parseAmount(amountText);
  const tips = kind === 'tips';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (amount === null || !day) return;
    const next: ExtraPay = {
      id: entry?.id ?? newId(),
      kind,
      day,
      amount,
      direct: tips && (direct || self),
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const problem = extraProblem(w, next);
    if (problem) return save.setError(problem);
    if (await save.run(extraChange(w, next))) onClose();
  }

  return (
    <Dialog title={entry ? 'Edit extra pay' : 'Add tips or extra pay'} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {!entry && (
          <PlacePicker
            places={places}
            value={w}
            onChange={(next) => {
              setW(next);
              setDirect(next.tips !== 'payroll');
              save.setError('');
            }}
          />
        )}
        <Tabs
          label="Kind of pay"
          value={kind}
          onChange={setKind}
          options={extraKinds.map((k) => ({ value: k.kind, label: k.label }))}
        />
        {tips && !self && (
          <Tabs
            label="How the tips were paid"
            value={direct ? 'direct' : 'payroll'}
            onChange={(v) => setDirect(v === 'direct')}
            options={[
              { value: 'direct', label: 'Paid to me' },
              { value: 'payroll', label: 'On my paycheque' },
            ]}
          />
        )}
        <p className="muted small">
          {tips && self
            ? 'Tips count as self-employment income.'
            : tips && direct
              ? 'Direct tips are taxable. In Quebec we assume you declare them to your employer.'
              : tips
                ? 'Employer-controlled tips count as wages.'
                : kind === 'salary'
                  ? 'Enter gross pay for this pay period. Exclude hours already recorded.'
                  : kind === 'bonus'
                    ? 'A one-time payment from this job, such as a holiday bonus.'
                    : 'Commission, an allowance or any other pay from this job.'}
        </p>
        <div className="field-pair">
          <label className="field">
            Date
            <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="field">
            Amount
            <input
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              inputMode="decimal"
              placeholder="e.g. 85.00"
              aria-invalid={!!amountText.trim() && amount === null}
            />
          </label>
        </div>
        {!!amountText.trim() && amount === null && (
          <p className="error small">Enter an amount in dollars and cents, like 85 or 85.50.</p>
        )}
        <label className="field">
          Note (optional)
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={maxNote}
            placeholder={tips ? 'e.g. Patio shift' : 'e.g. Holiday bonus'}
          />
        </label>
        <RecordOnly w={w} what="this pay" />
        <Problem text={save.error} />
        <Actions
          busy={save.busy}
          label={entry ? 'Save changes' : 'Add pay'}
          disabled={amount === null || !day}
          onClose={onClose}
          extra={
            entry && (
              <DeleteButton
                busy={save.busy}
                onDelete={async () => {
                  if (await save.run(removal('extra', entry.id))) onClose();
                }}
              />
            )
          }
        />
      </form>
    </Dialog>
  );
}

export function DeleteDialog({
  workplace: w,
  tasks,
  onClose,
}: {
  workplace: Workplace;
  tasks: Task[];
  onClose: () => void;
}) {
  const save = useSave();
  const [typed, setTyped] = useState('');
  const own = tasks.filter((t) => t.workplaceId === w.id);
  const sessions = own.reduce((n, t) => n + t.timeLogs.length, 0);
  const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  const parts = [
    count(w.hoursEntries?.length ?? 0, 'hours entry', 'hours entries'),
    count(sessions, 'timed session', 'timed sessions'),
    count(w.extraPay?.length ?? 0, 'tips or pay entry', 'tips and pay entries'),
  ];
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (typed.trim() !== w.name.trim()) return;
    if (await save.run(deleteChanges(w, tasks))) {
      onClose();
      window.location.hash = '#/workplaces';
    }
  }
  return (
    <Dialog title={`Delete ${w.name}?`} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <p>
          This deletes the workplace and everything logged there: {parts.join(', ')}. It’s removed
          from the phone app too, and it can’t be undone.
        </p>
        <p className="muted small">
          To keep the history for your totals and taxes, archive the workplace instead.
        </p>
        <label className="field">
          Type the workplace name to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </label>
        <Problem text={save.error} />
        <div className="dialog-actions">
          <span className="grow" />
          <button type="button" className="button quiet" onClick={onClose}>
            Cancel
          </button>
          <button className="button danger" disabled={save.busy || typed.trim() !== w.name.trim()}>
            {save.busy ? 'Deleting…' : 'Delete workplace'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** Start a shift or a named task, at one workplace or one of several. */
export function ClockInDialog({
  workplace,
  places = [workplace],
  tasks,
  onClose,
  onStarted,
}: {
  workplace: Workplace;
  places?: Workplace[];
  tasks: Task[];
  onClose: () => void;
  onStarted?: (task: Task) => void;
}) {
  const save = useSave();
  const [w, setW] = useState(workplace);
  const shiftAt = (place: Workplace) =>
    tasks.find((t) => t.workplaceId === place.id && t.kind === 'shift' && t.endedAt === null);
  const [kind, setKind] = useState<'shift' | 'task'>(() =>
    !shiftAt(w) && tasks.some((t) => t.workplaceId === w.id && t.endedAt === null)
      ? 'task'
      : 'shift',
  );
  const [name, setName] = useState('');
  const [rate, setRate] = useState(w.hourlyRate?.toString() ?? '');
  const shift = kind === 'shift';
  const existing = shift ? shiftAt(w) : undefined;
  const clockedIn = !!existing && isRunning(existing);
  const badRate = !existing && !validRate(rate);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (clockedIn || badRate || (!shift && !name.trim())) return;
    let started;
    try {
      started = clockInChanges(w, tasks, kind, name.trim(), parseRate(rate));
    } catch (error) {
      return save.setError(error instanceof Error ? error.message : String(error));
    }
    if (await save.run(started.changes)) {
      onClose();
      onStarted?.(started.task);
    }
  }

  return (
    <Dialog title="Clock in" onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <Tabs
          label="What to time"
          value={kind}
          onChange={(k) => {
            setKind(k);
            save.setError('');
          }}
          options={[
            { value: 'shift', label: 'Shift' },
            { value: 'task', label: 'Task' },
          ]}
        />
        <p className="muted small">
          {shift
            ? 'Clock out when you leave. Each shift is saved to this workplace’s shift history.'
            : 'Time one piece of work. Pause and resume it until it’s done.'}
        </p>
        <PlacePicker
          places={places}
          value={w}
          onChange={(next) => {
            setW(next);
            setRate(next.hourlyRate?.toString() ?? '');
            save.setError('');
          }}
        />
        {clockedIn ? (
          <p className="note-box">
            You’re already clocked in at {w.name}.{' '}
            <a href={`#/tasks/${existing.id}`} onClick={onClose}>
              See the current shift
            </a>
          </p>
        ) : (
          <>
            {!shift && (
              <label className="field">
                Task name
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Menu redesign"
                  maxLength={80}
                  autoFocus
                />
              </label>
            )}
            {existing ? (
              <p className="muted small">
                {existing.hourlyRate == null
                  ? 'No rate is set for shifts here.'
                  : `${moneyExact(existing.hourlyRate)} an hour. Change it from the shift history.`}
              </p>
            ) : (
              <label className="field">
                Hourly rate (optional)
                <input
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                  inputMode="decimal"
                  placeholder="No rate set"
                  aria-invalid={badRate}
                />
              </label>
            )}
            {badRate && rateError}
          </>
        )}
        <Problem text={save.error} />
        <Actions
          busy={save.busy}
          label={shift ? 'Clock in' : 'Start task'}
          disabled={clockedIn || badRate || (!shift && !name.trim())}
          onClose={onClose}
        />
      </form>
    </Dialog>
  );
}

const toInput = (ms: number) => {
  const f = localFields(ms);
  return f.day + 'T' + f.time.slice(0, 5);
};
// Unchanged fields keep their original seconds and daylight-saving offset.
const fromInput = (value: string, original?: number) => {
  if (original !== undefined && value === toInput(original)) return original;
  const [day, clock] = value.split('T');
  return clock ? localTimestamp(day, clock) : NaN;
};

/** Add a past shift or session by hand, or change one. */
export function SessionDialog({
  task,
  index,
  onClose,
}: {
  task: Task;
  index?: number;
  onClose: () => void;
}) {
  const save = useSave();
  const log = index === undefined ? undefined : task.timeLogs[index];
  const shift = task.kind === 'shift';
  const previous = shift && !log ? lastShift(task.timeLogs) : undefined;
  const [byDuration, setByDuration] = useState(false);
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [start, setStart] = useState(log ? toInput(log.startedAt) : '');
  const [end, setEnd] = useState(log ? toInput(log.stoppedAt!) : '');
  const [rate, setRate] = useState((log ? rateFor(task, log) : task.hourlyRate)?.toString() ?? '');
  const [endDay, endTime] = end.split('T');
  const interval = byDuration ? manualInterval(endDay, endTime, hours, minutes) : null;
  const session: TimeLog = {
    startedAt: byDuration ? (interval?.startedAt ?? NaN) : fromInput(start, log?.startedAt),
    stoppedAt: fromInput(end, log?.stoppedAt ?? undefined),
    hourlyRate: parseRate(rate),
  };
  const filled = (byDuration ? !!(hours || minutes) : !!start) && !!end;
  const problem = filled ? sessionProblem(task, session, index) : null;
  const overlap = filled && !problem && !shift && overlaps(task, session, index);
  const badRate = !validRate(rate);
  const noun = shift ? 'shift' : 'session';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!filled || problem || badRate) return;
    if (await save.run(sessionChange(task, session, index))) onClose();
  }

  return (
    <Dialog
      title={log ? `Edit ${noun}` : shift ? 'Log a past shift' : 'Add a session'}
      onClose={onClose}
    >
      <form className="dialog-body" onSubmit={submit}>
        <p className="muted small">
          {log
            ? `Change when this ${noun} started and ended, or its rate.`
            : `For time you didn’t clock in for. It’s added to ${shift ? 'the shift history' : task.name}.`}
        </p>
        {previous && (
          <div>
            <button
              type="button"
              className="button secondary small"
              onClick={() => {
                const day = start ? start.split('T')[0] : today();
                const times = shiftOnDay(previous, day);
                if (!times) return;
                setStart(times.start.day + 'T' + times.start.time.slice(0, 5));
                setEnd(times.end.day + 'T' + times.end.time.slice(0, 5));
              }}
            >
              Use the last shift’s times
            </button>
          </div>
        )}
        {!shift && !log && (
          <Tabs
            label="Enter session by"
            value={byDuration ? 'duration' : 'times'}
            options={[
              { value: 'times', label: 'Start and end' },
              { value: 'duration', label: 'Duration' },
            ]}
            onChange={(mode) => {
              setByDuration(mode === 'duration');
              if (mode === 'duration' && !end) setEnd(toInput(Date.now()));
            }}
          />
        )}
        {byDuration && (
          <div className="field-pair">
            <label className="field">
              Hours
              <input
                inputMode="numeric"
                value={hours}
                placeholder="0"
                onChange={(e) => setHours(e.target.value)}
              />
            </label>
            <label className="field">
              Minutes
              <input
                inputMode="numeric"
                value={minutes}
                placeholder="0"
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
          </div>
        )}
        <div className={byDuration ? '' : 'field-pair'}>
          {!byDuration && (
            <label className="field">
              Started
              <input
                type="datetime-local"
                value={start}
                max={toInput(Date.now())}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!log && end && start && next && start.split('T')[0] !== next.split('T')[0]) {
                    const times = shiftOnDay(session, next.split('T')[0]);
                    if (times) setEnd(times.end.day + 'T' + end.split('T')[1]);
                  }
                  setStart(next);
                }}
              />
            </label>
          )}
          <label className="field">
            Ended
            <input
              type="datetime-local"
              value={end}
              max={toInput(Date.now())}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
        {filled &&
          (problem ? (
            <p className="error small">{problem}</p>
          ) : (
            <p className="muted small">
              {shift ? 'Shift length' : 'Session length'}{' '}
              <b className="num">{formatDuration(session.stoppedAt! - session.startedAt)}</b>
              {overlap && '. This overlaps another session, and both count toward the total.'}
            </p>
          ))}
        <label className="field">
          Hourly rate
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="No rate"
            aria-invalid={badRate}
          />
        </label>
        {badRate && rateError}
        <Problem text={save.error} />
        <Actions
          busy={save.busy}
          label={log ? 'Save changes' : shift ? 'Save shift' : 'Add session'}
          disabled={!filled || !!problem || badRate}
          onClose={onClose}
        />
      </form>
    </Dialog>
  );
}

/** The rate for new sessions. Past sessions keep the rate they were timed at. */
export function RateDialog({ task, onClose }: { task: Task; onClose: () => void }) {
  const save = useSave();
  const [rate, setRate] = useState(task.hourlyRate?.toString() ?? '');
  const badRate = !validRate(rate);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (badRate) return;
    if (await save.run(rateChangeFor(task, parseRate(rate)))) onClose();
  }
  return (
    <Dialog title="Hourly rate" onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        <p className="muted small">
          This rate applies from the next time you clock in or resume. To correct a past rate, edit
          that session.
        </p>
        <label className="field">
          Hourly rate
          <input
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            inputMode="decimal"
            placeholder="No rate set"
            aria-invalid={badRate}
            autoFocus
          />
        </label>
        {badRate && rateError}
        <Problem text={save.error} />
        <Actions busy={save.busy} label="Save rate" disabled={badRate} onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** Asks before a change that can't be undone. */
export function ConfirmDialog({
  title,
  children,
  action,
  changes,
  onClose,
  onDone,
}: {
  title: string;
  children: ReactNode;
  action: string;
  changes: () => Change[];
  onClose: () => void;
  onDone?: () => void;
}) {
  const save = useSave();
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await save.run(changes())) {
      onClose();
      onDone?.();
    }
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="dialog-body" onSubmit={submit}>
        {children}
        <Problem text={save.error} />
        <Actions busy={save.busy} label={action} danger onClose={onClose} />
      </form>
    </Dialog>
  );
}

/** For a workplace paid from bank deposits, what logged pay counts for. */
function RecordOnly({ w, what }: { w: Pick<Workplace, 'name' | 'payFrom'>; what: string }) {
  if (w.payFrom !== 'bank') return null;
  return (
    <p className="muted small">
      {w.name} counts pay from bank deposits only, so {what} {what.endsWith('s') ? 'are' : 'is'}{' '}
      kept as a record and won’t add to your income.
    </p>
  );
}
