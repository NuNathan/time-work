import { useState } from 'react';
import { View } from 'react-native';
import { color } from '@/constants/theme';
import { saveSession } from '@/store/storage';
import { localFields, localTimestamp, manualInterval, rateFor } from '@/store/time';
import type { Task } from '@/store/types';
import { Button, Copy, Field, Sheet, ui } from './ui';
import { parseRate, validRate } from './forms';

function Timestamp({
  label,
  value,
  change,
}: {
  label: string;
  value: ReturnType<typeof localFields>;
  change: (v: ReturnType<typeof localFields>) => void;
}) {
  return (
    <View style={ui.row}>
      <View style={{ flex: 1.25 }}>
        <Field
          label={label + ' date'}
          value={value.day}
          placeholder="YYYY-MM-DD"
          onChangeText={(day) => change({ ...value, day })}
        />
      </View>
      <View style={{ flex: 1 }}>
        <Field
          label={label + ' time'}
          value={value.time}
          placeholder="HH:MM"
          onChangeText={(time) => change({ ...value, time })}
        />
      </View>
    </View>
  );
}

export function SessionForm({
  task,
  index,
  onClose,
  reload,
  now,
}: {
  task: Task;
  now: number;
  index?: number;
  onClose: () => void;
  reload: () => Promise<void>;
}) {
  const log = index === undefined ? undefined : task.timeLogs[index];
  const [start, setStart] = useState(() => localFields(log?.startedAt ?? Date.now()));
  const [end, setEnd] = useState(() => localFields(log?.stoppedAt ?? Date.now()));
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [rate, setRate] = useState(
    () => (log ? rateFor(task, log) : task.hourlyRate)?.toString() ?? '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Keep the original milliseconds and DST offset on unchanged fields.
  function timestamp(input: typeof start, original: number) {
    const previous = localFields(original);
    return input.day === previous.day && input.time === previous.time
      ? original
      : localTimestamp(input.day, input.time);
  }
  const range = log
    ? { startedAt: timestamp(start, log.startedAt), stoppedAt: timestamp(end, log.stoppedAt!) }
    : manualInterval(end.day, end.time, hours, minutes);
  const valid =
    range && range.startedAt >= 0 && range.stoppedAt > range.startedAt && range.stoppedAt <= now;
  const overlaps =
    range &&
    task.timeLogs.some(
      (entry, i) =>
        i !== index &&
        entry.startedAt < range.stoppedAt &&
        (entry.stoppedAt ?? Infinity) > range.startedAt,
    );
  async function save() {
    if (!valid || !range || saving) return;
    setSaving(true);
    try {
      await saveSession(task.id, { ...range, hourlyRate: parseRate(rate) }, index);
      await reload();
      onClose();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Could not save the session. Check the times and try again.',
      );
      setSaving(false);
    }
  }
  return (
    <Sheet title={log ? 'Edit session' : 'Manual session'} onClose={onClose}>
      {log ? (
        <Timestamp label="Start" value={start} change={setStart} />
      ) : (
        <View style={ui.row}>
          <View style={{ flex: 1 }}>
            <Field
              label="Hours"
              placeholder="0"
              value={hours}
              onChangeText={setHours}
              autoFocus
              keyboardType="number-pad"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field
              label="Minutes"
              placeholder="0"
              value={minutes}
              onChangeText={setMinutes}
              keyboardType="number-pad"
            />
          </View>
        </View>
      )}
      <View style={ui.group}>
        <Timestamp label="End" value={end} change={setEnd} />
        <Copy kind="note" tone={color.slate}>
          Use YYYY-MM-DD and local 24-hour time (HH:MM or HH:MM:SS).
        </Copy>
        {valid && range ? (
          <Copy kind="note">
            From {new Date(range.startedAt).toLocaleString()} to{' '}
            {new Date(range.stoppedAt).toLocaleString()}
          </Copy>
        ) : log || hours || minutes ? (
          <Copy kind="note" tone={color.danger}>
            Enter valid dates and a positive duration ending no later than now.
          </Copy>
        ) : null}
        {valid && overlaps && (
          <Copy tone={color.danger} kind="note">
            This overlaps another session. Both will count toward the total.
          </Copy>
        )}
      </View>
      <Field
        label="Session rate per hour"
        keyboardType="decimal-pad"
        value={rate}
        onChangeText={setRate}
        placeholder="No rate set"
      />
      {!validRate(rate) && (
        <Copy tone={color.danger}>Enter a nonnegative rate or leave it blank.</Copy>
      )}
      {!!error && <Copy tone={color.danger}>{error}</Copy>}
      <Button
        label={log ? 'Save changes' : 'Add session'}
        disabled={!valid || !validRate(rate)}
        busy={saving}
        onPress={save}
      />
    </Sheet>
  );
}
