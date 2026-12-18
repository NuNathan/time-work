import { useState } from 'react';
import { View, Pressable } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { color as c, workplaceColors } from '@/constants/theme';
import { type Workplace } from '@/store/types';
import { addWorkplace, updateWorkplace, addTask } from '@/store/storage';
import { Button, Choice, Copy, Field, Sheet, ui } from './ui';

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
        color,
      });
    else await addWorkplace(name.trim(), color, parseRate(rate));
    onClose();
    await onSaved();
  };
  return (
    <Sheet onClose={onClose} title={workplace ? 'Edit workplace' : 'New workplace'}>
      <Field
        label="Workplace name"
        autoFocus
        placeholder="Workplace name"
        value={name}
        onChangeText={setName}
      />
      <Field
        label="Hourly rate (optional)"
        placeholder="No rate set"
        keyboardType="decimal-pad"
        value={rate}
        onChangeText={setRate}
      />
      <View style={ui.group}>
        <Copy kind="action">Workplace color</Copy>
        <View style={[ui.wrap, { gap: 0, maxWidth: 240 }]}>
          {swatches.map(([label, tint]) => (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: color === tint }}
              style={[ui.target, { width: '25%' }]}
              onPress={() => setColor(tint)}
            >
              <View
                style={{
                  borderColor: color === tint ? c.ink : 'transparent',
                  borderWidth: 2,
                  padding: 3,
                  borderRadius: 22,
                }}
              >
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    backgroundColor: tint,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {color === tint && <Feather name="check" color={c.paper} size={20} />}
                </View>
              </View>
            </Pressable>
          ))}
        </View>
      </View>
      <Button
        label={workplace ? 'Save changes' : 'Create workplace'}
        disabled={!name.trim() || !validRate(rate)}
        onPress={save}
      />
    </Sheet>
  );
}

export function TaskForm({
  workplaces,
  onClose,
  onSaved,
  fixed = false,
}: FormProps & { workplaces: Workplace[]; fixed?: boolean }) {
  const [wp, setWp] = useState(workplaces[0]);
  const [name, setName] = useState('');
  const [rate, setRate] = useState(fixed ? '' : (wp.hourlyRate?.toString() ?? ''));
  const save = async () => {
    if (!name.trim()) return;
    await addTask(wp.id, name.trim(), fixed && !rate.trim() ? wp.hourlyRate : parseRate(rate));
    onClose();
    await onSaved();
  };
  return (
    <Sheet title="New task" onClose={onClose}>
      <View style={ui.group}>
        <Copy kind="action">Workplace</Copy>
        <View style={ui.wrap}>
          {workplaces.map((w) => (
            <Choice
              key={w.id}
              label={w.name}
              dot={w.color}
              selected={wp.id === w.id}
              onPress={() => {
                setWp(w);
                if (!fixed) setRate(w.hourlyRate?.toString() ?? '');
              }}
            />
          ))}
        </View>
      </View>
      <Field
        label="Task name"
        placeholder="Task name"
        value={name}
        onChangeText={setName}
        autoFocus
      />
      <Field
        label="Hourly rate (optional)"
        placeholder={
          fixed && wp.hourlyRate != null ? 'Default $' + wp.hourlyRate + '/hr' : 'No rate set'
        }
        value={rate}
        onChangeText={setRate}
        keyboardType="decimal-pad"
      />
      <Button onPress={save} disabled={!name.trim() || !validRate(rate)} label="Create task" />
    </Sheet>
  );
}
