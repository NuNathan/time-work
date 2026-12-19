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
import { timerDisplay } from '@timework/core/shifts';
import { earned, rateFor, sessionMs } from '@timework/core/time';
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
const shiftDate = (ts: number) =>
  new Date(ts).toLocaleDateString('en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
function shiftRange(start: number, stop: number | null) {
  const time = (ms: number) =>
    new Date(ms).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  if (stop === null) return 'Clocked in at ' + time(start);
  const endDay =
    new Date(start).toDateString() === new Date(stop).toDateString() ? '' : shiftDate(stop) + ' ';
  return time(start) + ' – ' + endDay + time(stop);
}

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
    return (
      <Page detail>
        {data ? <Copy>This shift or task no longer exists.</Copy> : <ActivityIndicator />}
      </Page>
    );
  const wp = data?.workplaces.find((w) => w.id === task.workplaceId);
  const shift = task.kind === 'shift';
  const { elapsed, label, caption } = timerDisplay(task, now);
  const total = getElapsedMs(task, now);

  const active = task.endedAt === null && !wp?.archived;
  const earnings = earned(task, now);
  const end = () =>
    confirmAction(
      shift ? 'Stop tracking shifts?' : 'End task?',
      shift
        ? 'This removes Shifts from My work. Your past shifts stay under Past work. Clocking in here later starts a new shift history.'
        : 'This clocks out of the task and moves it to Past work. You can still view its time log. This cannot be undone.',
      shift ? 'Stop tracking' : 'End task',
      async () => {
        await endTask(task.id);
        if (router.canGoBack()) router.back();
        else router.replace('/');
      },
    );
  const remove = (index: number) =>
    confirmAction(
      shift ? 'Delete shift?' : 'Delete session?',
      shift
        ? `The shift starting ${date(task.timeLogs[index].startedAt)} will be removed permanently.`
        : `Session ${index + 1} will be removed permanently.`,
      shift ? 'Delete shift' : 'Delete session',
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
          {shift && active && (
            <Copy kind="action" tone={c.slate}>
              {caption}
            </Copy>
          )}
          <Copy
            kind="display"
            adjustsFontSizeToFit
            numberOfLines={1}
            tone={running ? c.violet : c.ink}
          >
            {formatDuration(active ? elapsed : total)}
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
              {shift && active ? (
                <Copy tone={c.slate}>
                  All time · {formatDuration(total)}
                  {task.hourlyRate != null || earnings !== 0 ? ' · ' + money(earnings) : ''}
                </Copy>
              ) : (
                (task.endedAt !== null || task.hourlyRate != null || earnings !== 0) && (
                  <Copy tone={c.slate}>{money(earnings)} earned</Copy>
                )
              )}
            </View>
            {task.endedAt === null && <Feather name="edit-2" size={19} color={c.violet} />}
          </Pressable>
          {active ? (
            <Button
              label={label}
              icon={shift ? (running ? 'log-out' : 'log-in') : running ? 'pause' : 'play'}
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
          title={shift ? 'Shift history' : `Time log (${task.timeLogs.length})`}
          action={
            active && (
              <Button
                icon="plus"
                label={shift ? 'Log shift' : 'Manual session'}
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
          <Copy tone={c.slate}>
            {shift
              ? 'Clock in or log a past shift to start your history.'
              : 'No sessions recorded.'}
          </Copy>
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
                          {shift ? shiftDate(log.startedAt) : 'Session ' + number}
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
                      {shift ? (
                        <Copy kind="note" tone={log.stoppedAt == null ? c.violet : c.slate}>
                          {shiftRange(log.startedAt, log.stoppedAt)}
                        </Copy>
                      ) : (
                        <>
                          <Copy kind="note" tone={c.slate}>
                            Started {date(log.startedAt)}
                          </Copy>
                          <Copy kind="note" tone={log.stoppedAt == null ? c.violet : c.slate}>
                            {log.stoppedAt == null ? 'Running' : 'Stopped ' + date(log.stoppedAt)}
                          </Copy>
                        </>
                      )}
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
                              label={(shift ? 'Edit shift ' : 'Edit session ') + number}
                              onPress={() => {
                                setSessionIndex(number - 1);
                                setForm('manual');
                              }}
                            />
                            <IconButton
                              name="trash-2"
                              label={(shift ? 'Delete shift ' : 'Delete session ') + number}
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
      {active && !(shift && running) && (
        <Button
          variant="danger"
          icon="stop-circle"
          label={shift ? 'Stop tracking shifts' : 'End task'}
          onPress={end}
        />
      )}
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
