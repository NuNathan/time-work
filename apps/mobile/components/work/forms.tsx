import { useState } from 'react';
import { useRouter } from 'expo-router';
import { View, Pressable } from 'react-native';
import { color as c, workplaceColors } from '@/constants/theme';
import { type Task, type Workplace } from '@timework/core/types';
import { addWorkplace, updateWorkplace, addTask, isRunning, toggleTimer } from '@/store/storage';
import { parseHours } from '@timework/core/hours';
import { employmentOf, employmentTypes } from '@timework/core/employment';
import { Button, Copy, Dot, Field, Options, Segmented, Sheet, ui } from './ui';

type FormProps = { onClose: () => void; onSaved: () => Promise<void> };
export function validRate(value: string) {
  return (
    !value.trim() ||
    (/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()) && Number.isFinite(Number(value)))
  );
}
export function parseRate(value: string) {
  const rate = parseFloat(value);
  return Number.isFinite(rate) ? rate : null;
}
export function WorkplaceForm({
  workplace,
  onClose,
  onSaved,
}: FormProps & { workplace?: Workplace }) {
  const [name, setName] = useState(workplace?.name ?? '');
  const [rate, setRate] = useState(workplace?.hourlyRate?.toString() ?? '');
  const [weekly, setWeekly] = useState(workplace?.weeklyHours?.toString() ?? '');
  const [tips, setTips] = useState<Workplace['tips']>(workplace?.tips ?? null);
  const [employment, setEmployment] = useState(employmentOf(workplace ?? {}));
  const self = employment === 'self';
  // Self-employed work has no paycheque, so its tips are always paid directly.
  const tipsPaid = self && tips === 'payroll' ? 'direct' : tips;
  const weeklyHours = parseHours(weekly, 'week');
  const invalidWeekly = !!weekly.trim() && weeklyHours === null;
  const [color, setColor] = useState(workplace?.color ?? workplaceColors.Iris);
  // A workplace from an older version or a backup can have a different color.
  const swatches = Object.entries(workplaceColors);
  if (workplace && !swatches.some(([, tint]) => tint === workplace.color)) {
    swatches.unshift(['Saved color', workplace.color]);
  }
  const save = async () => {
    if (!name.trim()) return;
    if (workplace)
      await updateWorkplace(workplace.id, {
        name: name.trim(),
        hourlyRate: parseRate(rate),
        weeklyHours,
        tips: tipsPaid,
        employment,
        color,
      });
    else await addWorkplace(name.trim(), color, parseRate(rate), weeklyHours, tipsPaid, employment);
    onClose();
    await onSaved();
  };
  return (
    <Sheet onClose={onClose} title={workplace ? 'Edit workplace' : 'New workplace'}>
      <Field
        label="Name"
        autoFocus
        placeholder="e.g. Corner Café"
        value={name}
        onChangeText={setName}
      />
      <View style={ui.group}>
        <View style={[ui.row, { alignItems: 'flex-end' }]}>
          <View style={{ flex: 1 }}>
            <Field
              label="Hourly rate"
              placeholder="Optional"
              keyboardType="decimal-pad"
              value={rate}
              onChangeText={setRate}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field
              label="Weekly hours"
              placeholder="Optional"
              keyboardType="decimal-pad"
              value={weekly}
              onChangeText={setWeekly}
            />
          </View>
        </View>
        {!validRate(rate) && (
          <Copy kind="note" tone={c.danger}>
            Enter a rate in dollars and cents, like 18.50.
          </Copy>
        )}
        {invalidWeekly && (
          <Copy kind="note" tone={c.danger}>
            Enter more than 0 and up to 168 weekly hours, with up to two decimal places.
          </Copy>
        )}
      </View>
      <View style={ui.group}>
        <Options
          label="How you’re paid"
          value={employment}
          onChange={setEmployment}
          options={employmentTypes.map((t) => ({ value: t.value, label: t.label, note: t.note }))}
        />
        <Copy kind="note" tone={c.slate}>
          This determines estimated taxes and contributions.
        </Copy>
      </View>
      <View style={ui.group}>
        <Copy kind="action">Tips</Copy>
        <Segmented
          label="Tips"
          value={tipsPaid ?? 'none'}
          onChange={(v) => setTips(v === 'none' ? null : v)}
          options={[
            { value: 'none', label: 'No tips' },
            { value: 'direct', label: 'Paid to me' },
            ...(self ? [] : [{ value: 'payroll' as const, label: 'On my paycheque' }]),
          ]}
        />
        <Copy kind="note" tone={c.slate}>
          {!tipsPaid
            ? 'You can still add tips or other pay to any day.'
            : (self
                ? 'Tips count as self-employment income.'
                : tipsPaid === 'direct'
                  ? 'Direct tips are taxable. In Quebec we assume you declare them to your employer.'
                  : 'Employer-controlled tips count as wages.') +
              ' Log hours asks for the day’s tips.'}
        </Copy>
      </View>
      <View style={ui.group}>
        <Copy kind="action">Color</Copy>
        <View style={[ui.wrap, { gap: 2 }]}>
          {swatches.map(([label, tint]) => (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityLabel={label}
              aria-checked={color === tint}
              style={ui.target}
              onPress={() => setColor(tint)}
            >
              <View
                style={{
                  borderColor: color === tint ? c.ink : 'transparent',
                  borderWidth: 2,
                  padding: 4,
                  borderRadius: 22,
                }}
              >
                <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: tint }} />
              </View>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={[ui.row, { justifyContent: 'flex-end' }]}>
        <Button label="Cancel" variant="quiet" onPress={onClose} />
        <Button
          label={workplace ? 'Save changes' : 'Create workplace'}
          disabled={!name.trim() || !validRate(rate) || invalidWeekly}
          onPress={save}
          style={{ flexShrink: 1 }}
        />
      </View>
    </Sheet>
  );
}

// Clock in creates the shift or task and starts it in one step. A workplace
// keeps one shift history, so clocking in there again resumes that history.
export function WorkForm({
  workplaces,
  tasks,
  onClose,
  onSaved,
}: FormProps & { workplaces: Workplace[]; tasks: Task[] }) {
  const router = useRouter();
  const [wp, setWp] = useState(workplaces[0]);
  const active = tasks.filter((t) => t.endedAt === null);
  const shiftAt = (w: Workplace) =>
    active.find((t) => t.workplaceId === w.id && t.kind === 'shift');
  const [mode, setMode] = useState<'shift' | 'task'>(() =>
    !shiftAt(wp) && active.some((t) => t.workplaceId === wp.id) ? 'task' : 'shift',
  );
  const shift = mode === 'shift';
  const existing = shiftAt(wp);
  const clockedIn = shift && !!existing && isRunning(existing);
  const [name, setName] = useState('');
  const [rate, setRate] = useState(wp.hourlyRate?.toString() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    const pressedAt = Date.now();
    if (busy || clockedIn || !validRate(rate) || (!shift && !name.trim())) return;
    setBusy(true);
    try {
      const target =
        shift && existing
          ? existing
          : await addTask(wp.id, shift ? 'Shifts' : name.trim(), parseRate(rate), mode);
      await toggleTimer(target.id, false, pressedAt);
      await onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not clock in.');
      setBusy(false);
    }
  };
  return (
    <Sheet title="Clock in" onClose={onClose}>
      <View style={ui.group}>
        <Segmented
          label="What to time"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'shift', label: 'Shift' },
            { value: 'task', label: 'Task' },
          ]}
        />
        <Copy kind="note" tone={c.slate}>
          {shift
            ? 'Clock out when you leave. Each shift is saved to this workplace’s shift history.'
            : 'Work on one assignment. Pause and resume until it’s done.'}
        </Copy>
      </View>
      {workplaces.length === 1 && (
        <View style={ui.row}>
          <Dot color={wp.color} />
          <Copy kind="name" style={{ flexShrink: 1 }}>
            {wp.name}
          </Copy>
        </View>
      )}
      {workplaces.length > 1 && (
        <Options
          label="Workplace"
          value={wp.id}
          options={workplaces.map((w) => ({ value: w.id, label: w.name, dot: w.color }))}
          onChange={(id) => {
            const w = workplaces.find((p) => p.id === id)!;
            if (w.id === wp.id) return;
            setWp(w);
            setRate(w.hourlyRate?.toString() ?? '');
            setError('');
          }}
        />
      )}
      {clockedIn ? (
        <>
          <Copy tone={c.slate}>You’re already clocked in at {wp.name}.</Copy>
          <Button
            label="View current shift"
            onPress={() => {
              onClose();
              router.push(`/task/${existing.id}`);
            }}
          />
        </>
      ) : (
        <>
          {!shift && (
            <Field
              label="Task name"
              placeholder="e.g. Menu redesign"
              value={name}
              onChangeText={setName}
              autoFocus
            />
          )}
          {shift && existing ? (
            <Copy tone={c.slate}>
              {existing.hourlyRate == null
                ? 'No rate set for shifts here.'
                : '$' + existing.hourlyRate + '/hr. Change the rate from the shift history.'}
            </Copy>
          ) : (
            <Field
              label="Hourly rate (optional)"
              placeholder="No rate set"
              value={rate}
              onChangeText={setRate}
              keyboardType="decimal-pad"
            />
          )}
          {!!error && <Copy tone={c.danger}>{error}</Copy>}
          <Button
            onPress={save}
            busy={busy}
            disabled={(!shift && !name.trim()) || (!(shift && existing) && !validRate(rate))}
            label={shift ? 'Clock in' : 'Start task'}
          />
        </>
      )}
    </Sheet>
  );
}
