import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { color as c, space as s } from '@/constants/theme';
import type { HoursEntry, Workplace } from '@timework/core/types';
import {
  conflict,
  dateLabel,
  hoursLabel,
  hoursDrafts,
  lastDay,
  moveDay,
  parseHours,
  weekStart,
} from '@timework/core/hours';
import { localFields, localTimestamp } from '@timework/core/time';
import { saveHours, deleteHours } from '@/store/storage';
import { parseAmount } from '@timework/core/extra';
import {
  Button,
  Copy,
  Dot,
  Field,
  Heading,
  IconButton,
  Options,
  Panel,
  Segmented,
  Sheet,
  confirmAction,
  money,
  ui,
} from './ui';

export type HoursDraft = { workplace: Workplace; entry?: HoursEntry };
type Props = {
  workplaces: Workplace[];
  now: number;
  reload: () => Promise<void>;
};

export function HoursForm({
  workplaces,
  now,
  reload,
  initial,
  onClose,
}: Props & { initial: HoursDraft; onClose: () => void }) {
  const { entry } = initial;
  const today = localFields(now).day;
  const [wp, setWp] = useState(initial.workplace);
  const [period, setPeriod] = useState<HoursEntry['period']>(
    entry?.period ?? (wp.weeklyHours ? 'week' : 'day'),
  );
  const [date, setDate] = useState(entry?.day ?? today);
  const [drafts, setDrafts] = useState(() => hoursDrafts(wp, entry));
  const amount = drafts[period];
  const [tipsText, setTipsText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const weekly = period === 'week';
  // Tips can be entered with a new day of hours at a job that earns them.
  const withTips = !entry && !weekly && !!wp.tips;
  const tips = withTips && tipsText.trim() ? parseAmount(tipsText) : null;
  const invalidTips = withTips && !!tipsText.trim() && tips === null;
  const rate = entry ? entry.hourlyRate : wp.hourlyRate;
  const hours = parseHours(amount, period);
  const day = weekly ? weekStart(date) : date;
  const validDate = localTimestamp(date, '12:00') >= 0 && day <= today;
  const range = { day, period };
  const existing = validDate && conflict(wp.hoursEntries ?? [], range, entry?.id);
  function select(place: Workplace, mode: HoursEntry['period']) {
    setWp(place);
    setPeriod(mode);
    setError('');
    if (place.id !== wp.id) {
      setDrafts(hoursDrafts(place));
      setTipsText('');
    }
  }
  async function save(remove = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (remove && entry) await deleteHours(wp.id, entry.id);
      else if (hours && validDate && !existing)
        await saveHours(
          wp.id,
          { day, period, hours, hourlyRate: rate },
          entry?.id,
          tips ? { amount: tips, direct: wp.tips === 'direct' } : undefined,
        );
      await reload();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save hours.');
      setBusy(false);
    }
  }
  return (
    <Sheet title={entry ? 'Edit hours' : 'Log hours'} onClose={onClose}>
      {!entry && workplaces.length > 1 ? (
        <Options
          label="Workplace"
          value={wp.id}
          options={workplaces.map((w) => ({ value: w.id, label: w.name, dot: w.color }))}
          onChange={(id) => {
            const w = workplaces.find((p) => p.id === id)!;
            if (w.id !== wp.id) select(w, w.weeklyHours ? 'week' : 'day');
          }}
        />
      ) : (
        <View style={ui.row}>
          <Dot color={wp.color} />
          <Copy kind="name" style={{ flexShrink: 1 }}>
            {wp.name}
          </Copy>
        </View>
      )}
      <View style={ui.group}>
        <Segmented
          label="Period"
          value={period}
          onChange={(p) => {
            if (p !== period) select(wp, p);
          }}
          options={[
            { value: 'day', label: 'One day' },
            { value: 'week', label: 'A whole week' },
          ]}
        />
        <DateStepper date={date} onChange={setDate} today={today} weekly={weekly} />
        {validDate && day.slice(0, 4) !== lastDay(range).slice(0, 4) && (
          <Copy kind="note" tone={c.slate}>
            This week counts toward {lastDay(range).slice(0, 4)} earnings.
          </Copy>
        )}
      </View>
      <View style={ui.group}>
        <Field
          label="Hours worked"
          value={amount}
          placeholder={weekly ? 'e.g. 37.5' : 'e.g. 7.5'}
          keyboardType="decimal-pad"
          onChangeText={(text) => setDrafts({ ...drafts, [period]: text })}
          selectTextOnFocus
        />
        {amount && !hours ? (
          <Copy kind="note" tone={c.danger}>
            Enter more than 0 and up to {weekly ? 168 : 24} hours, with up to two decimal places.
          </Copy>
        ) : (
          <Copy kind="note" tone={c.slate}>
            {hours && rate != null
              ? hoursLabel(hours) + ' × ' + money(rate) + '/hr = ' + money(rate * hours)
              : 'Use decimal hours. For example, 7.5 is 7 hours and 30 minutes.'}
          </Copy>
        )}
        {existing ? (
          <Copy tone={c.danger}>
            You already logged hours for {dateLabel(existing)}. Edit that entry in Logged hours.
          </Copy>
        ) : null}
      </View>
      {withTips && (
        <View style={ui.group}>
          <Field
            label="Tips (optional)"
            value={tipsText}
            placeholder="e.g. 85.00"
            keyboardType="decimal-pad"
            onChangeText={setTipsText}
          />
          <Copy kind="note" tone={invalidTips ? c.danger : c.slate}>
            {invalidTips
              ? 'Enter an amount in dollars and cents, like 85 or 85.50.'
              : wp.employment === 'self'
                ? 'Tips count as business income. Edit them later under Tips and extra pay.'
                : wp.tips === 'direct'
                  ? 'Tips paid to you directly. Edit them later under Tips and extra pay.'
                  : 'Tips paid on your paycheque. Edit them later under Tips and extra pay.'}
          </Copy>
        </View>
      )}
      {!!error && <Copy tone={c.danger}>{error}</Copy>}
      <Button
        label={entry ? 'Save changes' : 'Save hours'}
        disabled={!hours || !validDate || !!existing || invalidTips}
        busy={busy}
        onPress={() => save()}
      />
      {entry && (
        <Button
          label="Delete entry"
          variant="danger"
          disabled={busy}
          onPress={() =>
            confirmAction(
              'Delete hours?',
              'Remove ' + hoursLabel(entry.hours) + ' for ' + dateLabel(entry) + '?',
              'Delete',
              () => save(true),
            )
          }
        />
      )}
    </Sheet>
  );
}

export function HoursHistory({ workplaces, now, reload }: Props) {
  const [editing, setEditing] = useState<HoursDraft>();
  const [limit, setLimit] = useState(5);
  const rows = workplaces
    .flatMap((workplace) => (workplace.hoursEntries ?? []).map((entry) => ({ workplace, entry })))
    .sort((a, b) => b.entry.day.localeCompare(a.entry.day));
  if (!rows.length) return null;
  return (
    <View style={ui.group}>
      <Heading title="Logged hours" />
      <Panel>
        {rows.slice(0, limit).map(({ workplace, entry }, index) => (
          <View key={workplace.id + '-' + entry.id}>
            {index > 0 && <View style={ui.divider} />}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={'Edit hours for ' + workplace.name + ' ' + dateLabel(entry)}
              disabled={workplace.archived}
              onPress={() => setEditing({ workplace, entry })}
              style={({ pressed }) => [ui.row, { padding: s.lg, opacity: pressed ? 0.65 : 1 }]}
            >
              <Dot color={workplace.color} />
              <View style={{ flex: 1, gap: s.xs }}>
                <Copy kind="action">{workplace.name}</Copy>
                <Copy kind="note" tone={c.slate}>
                  {dateLabel(entry)}
                </Copy>
              </View>
              <View style={{ alignItems: 'flex-end', gap: s.xs }}>
                <Copy kind="name">{hoursLabel(entry.hours)}</Copy>
                {entry.hourlyRate != null && (
                  <Copy kind="note" tone={c.slate}>
                    {money(entry.hours * entry.hourlyRate)}
                  </Copy>
                )}
              </View>
              {!workplace.archived && <Feather name="edit-2" size={16} color={c.slate} />}
            </Pressable>
          </View>
        ))}
        {rows.length > limit && (
          <Button variant="quiet" label="Show more" onPress={() => setLimit(limit + 10)} />
        )}
      </Panel>
      {editing && (
        <HoursForm
          initial={editing}
          workplaces={workplaces}
          now={now}
          reload={reload}
          onClose={() => setEditing(undefined)}
        />
      )}
    </View>
  );
}

// Steps a day or a week at a time and never moves past today. Tap the label
// to type a date.
export function DateStepper({
  date,
  onChange,
  today,
  weekly = false,
}: {
  date: string;
  onChange: (date: string) => void;
  today: string;
  weekly?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const day = weekly ? weekStart(date) : date;
  const valid = localTimestamp(date, '12:00') >= 0 && day <= today;
  const range = { day, period: weekly ? ('week' as const) : ('day' as const) };
  const current = day === (weekly ? weekStart(today) : today);
  const label = weekly ? 'week' : 'day';
  if (editing)
    return (
      <View style={ui.group}>
        <Field
          label={weekly ? 'Date in week' : 'Date'}
          placeholder="YYYY-MM-DD"
          value={date}
          onChangeText={onChange}
          autoFocus
        />
        <Button
          variant="secondary"
          label={valid ? dateLabel(range) : 'Use today'}
          onPress={() => {
            if (!valid) onChange(today);
            setEditing(false);
          }}
        />
      </View>
    );
  return (
    <View style={[ui.row, { gap: 0, backgroundColor: c.canvas, borderRadius: 14 }]}>
      <IconButton
        name="chevron-left"
        label={'Previous ' + label}
        onPress={() => onChange(moveDay(date, weekly ? -7 : -1))}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Choose date"
        style={{ flex: 1, alignItems: 'center', paddingVertical: s.md }}
        onPress={() => setEditing(true)}
      >
        <Copy kind="action" tone={c.violet} style={{ textAlign: 'center' }}>
          {current ? (weekly ? 'This week' : 'Today') : dateLabel(range)}
        </Copy>
        {current && (
          <Copy kind="note" tone={c.slate} style={{ textAlign: 'center' }}>
            {dateLabel(range)}
          </Copy>
        )}
      </Pressable>
      {current ? (
        <View style={ui.target}>
          <Feather name="chevron-right" size={20} color={c.edge} />
        </View>
      ) : (
        <IconButton
          name="chevron-right"
          label={'Next ' + label}
          onPress={() => onChange(moveDay(date, weekly ? 7 : 1))}
        />
      )}
    </View>
  );
}
