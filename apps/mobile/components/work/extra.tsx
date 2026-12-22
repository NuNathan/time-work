import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { color as c, space as s } from '@/constants/theme';
import type { ExtraPay, Workplace } from '@timework/core/types';
import {
  extraKinds,
  extraLabel,
  isTakeHome,
  maxNote,
  parseAmount,
  taxNote,
} from '@timework/core/extra';
import { dateLabel } from '@timework/core/hours';
import { localFields, localTimestamp } from '@timework/core/time';
import { deleteExtra, saveExtra } from '@/store/storage';
import {
  Button,
  Copy,
  Dot,
  Field,
  Heading,
  Options,
  Panel,
  Segmented,
  Sheet,
  confirmAction,
  money,
  ui,
} from './ui';
import { DateStepper } from './hours';

export type ExtraDraft = { workplace: Workplace; entry?: ExtraPay };
type Props = {
  workplaces: Workplace[];
  now: number;
  reload: () => Promise<void>;
};

const dayLabel = (day: string) => dateLabel({ day, period: 'day' });

export function ExtraForm({
  workplaces,
  now,
  reload,
  initial,
  onClose,
}: Props & { initial: ExtraDraft; onClose: () => void }) {
  const { entry } = initial;
  const today = localFields(now).day;
  const [wp, setWp] = useState(initial.workplace);
  const [kind, setKind] = useState<ExtraPay['kind']>(entry?.kind ?? 'tips');
  const [direct, setDirect] = useState(entry ? entry.direct : wp.tips !== 'payroll');
  const [afterTax, setAfterTax] = useState(entry ? isTakeHome(wp, entry) : !!wp.takeHome);
  const [date, setDate] = useState(entry?.day ?? today);
  const [amountText, setAmountText] = useState(entry?.amount.toFixed(2) ?? '');
  const [note, setNote] = useState(entry?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amount = parseAmount(amountText);
  const validDate = localTimestamp(date, '12:00') >= 0 && date <= today;
  const tips = kind === 'tips';
  // Self-employed work has no payroll, so tips there are always paid directly.
  const self = wp.employment === 'self';
  async function save(remove = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (remove && entry) await deleteExtra(wp.id, entry.id);
      else if (amount && validDate)
        await saveExtra(
          wp.id,
          {
            kind,
            day: date,
            amount,
            direct: tips && (direct || self),
            // Stored only when it differs from the workplace (or was already
            // set), so other entries keep following the workplace's setting.
            takeHome:
              entry?.takeHome !== undefined || afterTax !== !!wp.takeHome ? afterTax : undefined,
            note: note.trim() || undefined,
          },
          entry?.id,
        );
      await reload();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      setBusy(false);
    }
  }
  return (
    <Sheet title={entry ? 'Edit pay' : 'Add pay'} onClose={onClose}>
      {!entry && workplaces.length > 1 ? (
        <Options
          label="Workplace"
          value={wp.id}
          options={workplaces.map((w) => ({ value: w.id, label: w.name, dot: w.color }))}
          onChange={(id) => {
            const w = workplaces.find((p) => p.id === id)!;
            if (w.id === wp.id) return;
            setWp(w);
            setDirect(w.tips !== 'payroll');
            setAfterTax(!!w.takeHome);
            setError('');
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
          label="Kind of pay"
          value={kind}
          onChange={setKind}
          options={extraKinds.map((k) => ({ value: k.kind, label: k.label }))}
        />
        {tips && !self && (
          <Segmented
            label="How the tips were paid"
            value={direct ? 'direct' : 'payroll'}
            onChange={(v) => setDirect(v === 'direct')}
            options={[
              { value: 'direct', label: 'Paid to me' },
              { value: 'payroll', label: 'On my paycheque' },
            ]}
          />
        )}
        <Copy kind="note" tone={c.slate}>
          {tips && self
            ? 'Tips count as self-employment income.'
            : tips && direct
              ? 'Direct tips are taxable. In Quebec we assume you declare them to your employer.'
              : tips
                ? 'Employer-controlled tips count as wages.'
                : kind === 'salary'
                  ? afterTax
                    ? 'Enter what reached you for this pay period. Exclude hours already recorded.'
                    : 'Enter gross pay for this pay period. Exclude hours already recorded.'
                  : kind === 'bonus'
                    ? 'A one-time payment from this job, such as a holiday bonus.'
                    : 'Commission, an allowance or any other pay from this job.'}
        </Copy>
      </View>
      <View style={ui.group}>
        <Segmented
          label="This amount is"
          value={afterTax ? 'after' : 'before'}
          onChange={(v) => setAfterTax(v === 'after')}
          options={[
            { value: 'before', label: 'Before tax' },
            { value: 'after', label: 'After tax' },
          ]}
        />
        <Copy kind="note" tone={c.slate}>
          {afterTax
            ? 'Take-home pay counts as income. Its tax is estimated as already taken off, so it isn’t owed again.'
            : 'Timework estimates the tax on it.'}
        </Copy>
      </View>
      <DateStepper date={date} onChange={setDate} today={today} />
      <View style={ui.group}>
        <Field
          label="Amount"
          value={amountText}
          placeholder="e.g. 85.00"
          keyboardType="decimal-pad"
          onChangeText={setAmountText}
          selectTextOnFocus
        />
        {!!amountText.trim() && !amount && (
          <Copy kind="note" tone={c.danger}>
            Enter an amount in dollars and cents, like 85 or 85.50.
          </Copy>
        )}
      </View>
      <Field
        label="Note (optional)"
        value={note}
        placeholder={tips ? 'e.g. Patio shift' : 'e.g. Holiday bonus'}
        maxLength={maxNote}
        onChangeText={setNote}
      />
      {!!error && <Copy tone={c.danger}>{error}</Copy>}
      <Button
        label={entry ? 'Save changes' : 'Save'}
        disabled={!amount || !validDate}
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
              'Delete this pay?',
              'Remove ' +
                money(entry.amount) +
                ' ' +
                extraLabel(entry).toLowerCase() +
                ' from ' +
                dayLabel(entry.day) +
                '?',
              'Delete',
              () => save(true),
            )
          }
        />
      )}
    </Sheet>
  );
}

export function ExtraHistory({ workplaces, now, reload }: Props) {
  const [editing, setEditing] = useState<ExtraDraft>();
  const [limit, setLimit] = useState(5);
  const rows = workplaces
    .flatMap((workplace) => (workplace.extraPay ?? []).map((entry) => ({ workplace, entry })))
    .sort((a, b) => b.entry.day.localeCompare(a.entry.day));
  if (!rows.length) return null;
  return (
    <View style={ui.group}>
      <Heading title="Pay" />
      <Panel>
        {rows.slice(0, limit).map(({ workplace, entry }, index) => (
          <View key={workplace.id + '-' + entry.id}>
            {index > 0 && <View style={ui.divider} />}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                'Edit ' + extraLabel(entry) + ' for ' + workplace.name + ' ' + dayLabel(entry.day)
              }
              disabled={workplace.archived}
              onPress={() => setEditing({ workplace, entry })}
              style={({ pressed }) => [ui.row, { padding: s.lg, opacity: pressed ? 0.65 : 1 }]}
            >
              <Dot color={workplace.color} />
              <View style={{ flex: 1, gap: s.xs }}>
                <Copy kind="action">{workplace.name}</Copy>
                <Copy kind="note" tone={c.slate}>
                  {extraLabel(entry)}
                  {taxNote(workplace, entry) && ' · ' + taxNote(workplace, entry)} ·{' '}
                  {dayLabel(entry.day)}
                </Copy>
              </View>
              <Copy kind="name">{money(entry.amount)}</Copy>
              {!workplace.archived && <Feather name="edit-2" size={16} color={c.slate} />}
            </Pressable>
          </View>
        ))}
        {rows.length > limit && (
          <Button variant="quiet" label="Show more" onPress={() => setLimit(limit + 10)} />
        )}
      </Panel>
      {editing && (
        <ExtraForm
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
