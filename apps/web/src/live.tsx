import { useEffect, useState } from 'react';
import { timerDisplay } from '@timework/core/shifts';
import { earned, formatDuration, isRunning, rateFor, sessionMs } from '@timework/core/time';
import type { Task } from '@timework/core/types';
import type { PersonLines } from './data';
import { moneyExact } from './format';

// Shifts and tasks running right now, counting up like the phone. Nothing is
// sent while they run: clocking in syncs one record with the start time, and
// this works out the time and pay from it each second. Only this component
// re-renders every second.

/** The current time, updated on each whole second. */
export function useSecond() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      id = setTimeout(tick, 1000 - (time % 1000));
    };
    id = setTimeout(tick, 1000 - (Date.now() % 1000));
    return () => clearTimeout(id);
  }, []);
  return now;
}

// A shift shows the session since clocking in, or today's shifts when clocked
// out. A task shows its running total. Both match the phone.
export function timerPay(task: Task, now: number) {
  if (task.kind !== 'shift') return earned(task, now);
  const open = task.timeLogs.find((log) => log.stoppedAt === null);
  const from = open ? -Infinity : new Date(now).setHours(0, 0, 0, 0);
  const to = open ? Infinity : new Date(now).setHours(24, 0, 0, 0);
  return (open ? [open] : task.timeLogs).reduce(
    (sum, log) => sum + (sessionMs(log, now, from, to) * (rateFor(task, log) ?? 0)) / 3600000,
    0,
  );
}

export function LiveWork({ people }: { people: PersonLines[] }) {
  const now = useSecond();
  const running = people.flatMap((p) =>
    p.data.tasks.filter(isRunning).map((task) => ({
      person: p.person,
      task,
      workplace: p.data.workplaces.find((w) => w.id === task.workplaceId),
      open: task.timeLogs.find((log) => log.stoppedAt === null)!,
    })),
  );
  if (!running.length) return null;
  const together = people.length > 1;
  return (
    <section className="live" aria-label="Clocked in now">
      {running.map(({ person, task, workplace, open }) => {
        const rate = rateFor(task, open);
        const { elapsed } = timerDisplay(task, now);
        const since = new Date(open.startedAt).toLocaleTimeString('en-CA', {
          hour: 'numeric',
          minute: '2-digit',
        });
        const where = workplace?.name ?? 'a removed workplace';
        return (
          <div className="live-row" key={person.userId + task.id}>
            <span
              className="live-dot"
              style={{ background: workplace?.color }}
              aria-hidden="true"
            />
            <div className="live-what">
              <span className="live-title">
                {together && !person.isMe ? `${person.name} is ` : together ? 'You’re ' : ''}
                {task.kind === 'shift'
                  ? `${together ? 'c' : 'C'}locked in at ${where}`
                  : `${together ? 'w' : 'W'}orking on ${task.name} at ${where}`}
              </span>
              <span className="live-note">
                Since {since}
                {rate ? `, ${moneyExact(rate)} an hour` : ', unpaid'}
              </span>
            </div>
            <div className="live-figures" aria-hidden="true">
              <span className="live-money">{moneyExact(timerPay(task, now))}</span>
              <span className="live-time">{formatDuration(elapsed)}</span>
            </div>
            <span className="sr-only">
              {task.kind === 'shift' ? 'This shift' : 'This task'} has run for{' '}
              {Math.floor(elapsed / 60000)} minutes.
            </span>
          </div>
        );
      })}
    </section>
  );
}
