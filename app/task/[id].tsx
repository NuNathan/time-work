import { useState } from 'react';
import { ActivityIndicator, View, Pressable } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Button,
  Copy,
  Dot,
  Field,
  Heading,
  IconButton,
  Page,
  Panel,
  Sheet,
  confirmAction,
  ui,
  money,
} from '@/components/work/ui';
import { SessionForm } from '@/components/work/session-form';
import { earned, rateFor, sessionMs } from '@/store/time';
import { parseRate, validRate } from '@/components/work/forms';
import { color as c, space as s } from '@/constants/theme';
import { useWork, useClock, useTimerControl } from '@/hooks/use-work';
import {
  deleteSession,
  endTask,
  formatDuration,
  getElapsedMs,
  updateTaskRate,
} from '@/store/storage';

const date = (ts: number) => new Date(ts).toLocaleString();

export default function TaskDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data, reload } = useWork();
  const clock = useClock(data);
  const [form, setForm] = useState<'rate' | 'manual' | null>(null);
  const [rate, setRate] = useState('');
  const [sessionIndex, setSessionIndex] = useState<number>();
  const close = () => setForm(null);
  const task = data?.tasks.find((t) => t.id === id);
  const { now, running, onPress, pending } = useTimerControl(task, clock, reload);
  if (!task)
    return <Page detail>{data ? <Copy>Task not found.</Copy> : <ActivityIndicator />}</Page>;
  const wp = data?.workplaces.find((w) => w.id === task.workplaceId);
  const elapsed = getElapsedMs(task, now);
  const active = task.endedAt === null && !wp?.archived;
  const earnings = earned(task, now);
  const end = () =>
    confirmAction(
      'End task?',
      'This stops the timer and moves the task to Ended tasks. You can still view its time log. This cannot be undone.',
      'End task',
      async () => {
        await endTask(task.id);
        if (router.canGoBack()) router.back();
        else router.replace('/');
      },
    );
  const remove = (index: number) =>
    confirmAction(
      'Delete session?',
      `Session ${index + 1} will be removed permanently.`,
      'Delete session',
      async () => {
        await deleteSession(task.id, index);
        await reload();
      },
    );
  return (
    <Page detail>
      <View style={ui.group}>
        <View style={ui.row}>
          <Dot color={wp?.color ?? c.slate} />
          <Copy kind="action" tone={c.slate} style={{ flexShrink: 1 }}>
            {wp?.name ?? 'Unknown workplace'}
          </Copy>
        </View>
        <Heading large title={task.name} />
      </View>
      <Panel>
        <View style={ui.inset}>
          <Copy
            kind="display"
            adjustsFontSizeToFit
            numberOfLines={1}
            tone={running ? c.violet : c.ink}
          >
            {formatDuration(elapsed)}
          </Copy>
          <Pressable
            accessibilityRole={task.endedAt === null ? 'button' : undefined}
            disabled={task.endedAt !== null}
            accessibilityLabel={task.endedAt === null ? 'Edit hourly rate' : undefined}
            onPress={() => {
              setRate(task.hourlyRate?.toString() ?? '');
              setForm('rate');
            }}
            style={[ui.row, { minHeight: 48 }]}
          >
            <View style={{ flex: 1 }}>
              {task.endedAt === null && (
                <Copy kind="action" tone={c.violet}>
                  {task.hourlyRate == null ? 'Set hourly rate' : '$' + task.hourlyRate + '/hr'}
                </Copy>
              )}
              {(task.endedAt !== null || task.hourlyRate != null || earnings !== 0) && (
                <Copy tone={c.slate}>{money(earnings)} earned</Copy>
              )}
            </View>
            {task.endedAt === null && <Feather name="edit-2" size={19} color={c.violet} />}
          </Pressable>
          {active ? (
            <Button
              label={running ? 'Pause' : task.timeLogs.length ? 'Resume' : 'Start'}
              icon={running ? 'pause' : 'play'}
              onPress={onPress}
              disabled={pending}
            />
          ) : (
            <Copy tone={c.slate}>
              {task.endedAt !== null
                ? 'Ended ' + date(task.endedAt)
                : 'Restore the workplace to track time.'}
            </Copy>
          )}
        </View>
      </Panel>
      <View style={ui.group}>
        <Heading
          title={`Time log (${task.timeLogs.length})`}
          action={
            active && (
              <Button
                icon="plus"
                label="Manual session"
                variant="quiet"
                onPress={() => {
                  setSessionIndex(undefined);
                  setForm('manual');
                }}
              />
            )
          }
        />
        {task.timeLogs.length === 0 ? (
          <Copy tone={c.slate}>No sessions recorded.</Copy>
        ) : (
          <Panel>
            {task.timeLogs
              .map((log, i) => ({ log, number: i + 1 }))
              .sort((a, b) => b.log.startedAt - a.log.startedAt || b.number - a.number)
              .map(({ log, number }, index) => {
                return (
                  <View key={number}>
                    {index > 0 && <View style={ui.divider} />}
                    <View style={{ padding: s.lg, gap: s.xs }}>
                      <View style={ui.row}>
                        <Copy kind="action" style={{ flex: 1 }}>
                          Session {number}
                          {log.manual ? ' (manual)' : ''}
                        </Copy>
                        <Copy
                          kind="name"
                          tone={log.stoppedAt == null ? c.violet : c.ink}
                          style={{ fontVariant: ['tabular-nums'] }}
                        >
                          {formatDuration(sessionMs(log, now))}
                        </Copy>
                      </View>
                      <Copy kind="note" tone={c.slate}>
                        Started {date(log.startedAt)}
                      </Copy>
                      <Copy kind="note" tone={log.stoppedAt == null ? c.violet : c.slate}>
                        {log.stoppedAt == null ? 'Running' : 'Stopped ' + date(log.stoppedAt)}
                      </Copy>
                      <View style={ui.row}>
                        <Copy kind="note" tone={c.slate} style={{ flex: 1 }}>
                          {rateFor(task, log) == null
                            ? 'No rate set'
                            : '$' + rateFor(task, log) + '/hr'}
                        </Copy>
                        {log.stoppedAt != null && (
                          <>
                            <IconButton
                              name="edit-2"
                              label={'Edit session ' + number}
                              onPress={() => {
                                setSessionIndex(number - 1);
                                setForm('manual');
                              }}
                            />
                            <IconButton
                              name="trash-2"
                              label={'Delete session ' + number}
                              onPress={() => remove(number - 1)}
                            />
                          </>
                        )}
                      </View>
                    </View>
                  </View>
                );
              })}
          </Panel>
        )}
      </View>
      {active && <Button variant="danger" icon="stop-circle" label="End task" onPress={end} />}
      {form === 'manual' && (
        <SessionForm task={task} now={now} index={sessionIndex} onClose={close} reload={reload} />
      )}
      {form === 'rate' && (
        <Sheet title="Edit hourly rate" onClose={close}>
          <Copy tone={c.slate}>
            This rate applies to new sessions. To correct a past rate, edit that session in the time
            log.
          </Copy>
          <Field
            label="Hourly rate"
            placeholder="No rate set"
            value={rate}
            onChangeText={setRate}
            keyboardType="decimal-pad"
            autoFocus
          />
          <Button
            label="Save changes"
            disabled={!validRate(rate)}
            onPress={async () => {
              await updateTaskRate(task.id, parseRate(rate));
              close();
              await reload();
            }}
          />
        </Sheet>
      )}
    </Page>
  );
}
