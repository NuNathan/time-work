import { View, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { useRouter } from 'expo-router';
import { color as c, radius, space as s } from '@/constants/theme';
import { hoursLabel, dateLabel, weekStart } from '@timework/core/hours';
import { localFields } from '@timework/core/time';
import { timerDisplay } from '@timework/core/shifts';
import { getElapsedMs, formatDuration } from '@/store/storage';
import { useTimerControl } from '@/hooks/use-work';
import type { Task, Workplace } from '@timework/core/types';
import { Button, Copy, Dot, ui, useWide } from './ui';
import { Landscape, TimeSlip } from './art';

export function DayHeader({ now, tasks, hours }: { now: number; tasks: Task[]; hours: number }) {
  const wide = useWide();
  const { width, fontScale } = useWindowDimensions();

  const start = new Date(now).setHours(0, 0, 0, 0);
  const end = new Date(now).setHours(24, 0, 0, 0);
  // Use local clock positions so noon stays at the middle on daylight-saving days.
  const fraction = (time: number) => {
    if (time <= start) return 0;
    if (time >= end) return 1;
    const clock = new Date(time);
    return (clock.getHours() * 3600 + clock.getMinutes() * 60 + clock.getSeconds()) / 86400;
  };
  const time = new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const position = fraction(now);
  const sparse = width / fontScale < 310;
  return (
    <View
      style={{
        borderRadius: radius.feature,
        overflow: 'hidden',
        backgroundColor: c.night,
        paddingHorizontal: wide ? 36 : 20,
        paddingTop: wide ? 36 : 24,
        paddingBottom: 20,
      }}
    >
      <Landscape wide={wide} />
      <View style={[ui.row, { gap: s.sm }]}>
        <Feather name="calendar" color={c.mist} size={16} />
        <Copy tone={c.mist} kind="action">
          This week
        </Copy>
      </View>
      <Copy
        kind="title"
        accessibilityRole="header"
        tone={c.paper}
        style={{
          fontSize: wide ? 48 : Math.min(30, width * 0.076),
          lineHeight: wide ? 64 : 42,
          letterSpacing: -1.1,
          marginTop: s.sm,
          maxWidth: wide ? '65%' : '63%',
        }}
      >
        {hoursLabel(hours)}
      </Copy>
      <Copy kind="note" tone={c.mist} style={{ marginTop: s.xs, maxWidth: '66%' }}>
        {dateLabel({ day: weekStart(localFields(now).day), period: 'week' })}
      </Copy>
      {tasks.length > 0 && (
        <View
          style={{ marginTop: wide ? 32 : 26, paddingTop: 26 }}
          accessible
          accessibilityLabel={'Today, ' + time}
        >
          <View style={{ height: 24, justifyContent: 'center' }}>
            <View style={{ height: 2, backgroundColor: c.ruler }} />
            <View
              style={[
                StyleSheet.absoluteFill,
                { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
              ]}
            >
              {Array.from({ length: wide ? 97 : 49 }, (_, i) => (
                <View
                  key={i}
                  style={{
                    width: 1,
                    height: i % (wide ? 24 : 12) === 0 ? 20 : i % (wide ? 4 : 2) === 0 ? 12 : 6,
                    backgroundColor: c.mist,
                    opacity: i % (wide ? 4 : 2) === 0 ? 0.95 : 0.55,
                  }}
                />
              ))}
            </View>
            {tasks.flatMap((t) =>
              t.timeLogs.map((log, i) => {
                const left = fraction(log.startedAt),
                  right = fraction(log.stoppedAt ?? now);
                if (right <= left) return null;
                return (
                  <View
                    key={t.id + '-' + i}
                    style={{
                      position: 'absolute',
                      left: `${left * 100}%`,
                      width: `${(right - left) * 100}%`,
                      minWidth: 2,
                      height: 8,
                      borderRadius: 5,
                      backgroundColor: c.sun,
                    }}
                  />
                );
              }),
            )}
            <View
              style={{
                position: 'absolute',
                left: `${position * 100}%`,
                height: 30,
                width: 2,
                backgroundColor: c.sun,
                alignItems: 'center',
              }}
            >
              <View
                style={{
                  position: 'absolute',
                  bottom: 31,
                  width: 78,
                  alignItems: 'center',
                  transform: [{ translateX: position < 0.14 ? 24 : position > 0.86 ? -24 : 0 }],
                }}
              >
                <Copy
                  kind="label"
                  maxFontSizeMultiplier={1.25}
                  tone={c.sun}
                  style={{ backgroundColor: c.night, paddingHorizontal: 6, borderRadius: 6 }}
                >
                  {time}
                </Copy>
              </View>
              <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c.sun }} />
            </View>
          </View>
          <View style={{ height: 21, marginTop: s.xs }}>
            {['12 am', '6 am', 'Noon', '6 pm', '12 am'].map((label, i) =>
              sparse && i % 2 === 1 ? null : (
                <Copy
                  key={i}
                  maxFontSizeMultiplier={1.3}
                  kind="label"
                  tone={c.mist}
                  style={{
                    fontSize: 12,
                    position: 'absolute',
                    width: 60,
                    left: `${25 * i}%`,
                    marginLeft: i === 0 ? 0 : i === 4 ? -60 : -30,
                    textAlign: i === 0 ? 'left' : i === 4 ? 'right' : 'center',
                  }}
                >
                  {label}
                </Copy>
              ),
            )}
          </View>
        </View>
      )}
    </View>
  );
}

export function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <View
      style={{ alignItems: 'center', paddingVertical: s.xl, paddingHorizontal: s.lg, gap: s.sm }}
    >
      <TimeSlip />
      <Copy kind="heading" style={{ textAlign: 'center', marginTop: s.sm }}>
        {title}
      </Copy>
      <Copy tone={c.slate} style={{ textAlign: 'center', maxWidth: 344 }}>
        {description}
      </Copy>
      {action && <View style={{ marginTop: s.md }}>{action}</View>}
    </View>
  );
}

export function TimerRow({
  task,
  workplace,
  reload,
  detailsOnly = false,
  now: clock,
}: {
  task: Task;
  now: number;
  workplace?: Workplace;
  reload: () => Promise<void>;
  detailsOnly?: boolean;
}) {
  const router = useRouter();
  const wide = useWide();
  const compact = useWindowDimensions().width < 360;
  const { now, running, onPress, pending } = useTimerControl(task, clock, reload);
  const ended = task.endedAt != null;
  const status = ended ? 'Ended' : running ? 'Running' : 'Paused';
  const { label, caption, elapsed } = timerDisplay(task, now);
  const shift = task.kind === 'shift';
  const workplaceName = workplace?.name ?? 'Unknown workplace';
  const title = shift && !detailsOnly ? workplaceName : task.name;
  const subtitle = shift && !ended ? caption : detailsOnly ? status : workplaceName;
  return (
    <View
      style={[
        ui.row,
        { padding: wide ? s.xl : s.lg, backgroundColor: running ? c.active : c.paper },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push(`/task/${task.id}`)}
        style={({ pressed }) => ({
          flex: 1,
          gap: s.sm,
          paddingRight: detailsOnly && !wide ? s.section : 0,
          flexDirection: wide ? 'row' : 'column',
          alignItems: wide ? 'center' : 'flex-start',
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <View style={{ gap: s.xs, flex: wide ? 1 : undefined, maxWidth: '100%' }}>
          <View style={[ui.row, { gap: s.sm }]}>
            <Dot color={workplace?.color ?? c.slate} />
            <Copy kind="label" tone={c.slate} style={{ flexShrink: 1 }}>
              {subtitle}
            </Copy>
          </View>
          <Copy kind="name">{title}</Copy>
        </View>
        <Copy
          kind="number"
          tone={running ? c.violet : c.ink}
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[{ marginRight: wide ? s.xl : 0, maxWidth: '100%' }, compact && { fontSize: 22 }]}
        >
          {formatDuration(ended ? getElapsedMs(task, now) : elapsed)}
        </Copy>
        {detailsOnly && (
          <Feather
            name="chevron-right"
            color={c.slate}
            size={20}
            style={!wide ? { position: 'absolute', right: 0, top: '42%' } : undefined}
          />
        )}
      </Pressable>
      {!detailsOnly && !ended && (
        <Button
          icon={shift ? (running ? 'log-out' : 'log-in') : running ? 'pause' : 'play'}
          label={label}
          variant={running ? 'primary' : 'secondary'}
          onPress={onPress}
          disabled={pending}
          style={{
            minWidth: wide ? 130 : shift ? 110 : 100,
            maxWidth: '48%',
            paddingHorizontal: s.md,
          }}
        />
      )}
    </View>
  );
}
