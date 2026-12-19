import { timerDisplay } from '@timework/core/shifts';
import { formatDuration, isRunning } from '@timework/core/time';
import type { Task, Workplace } from '@timework/core/types';
import { useSave } from './dialogs';
import { moneyExact } from './format';
import { timerPay, useSecond } from './live';
import { toggleChange } from './records';

// Shifts and tasks with a running clock and the button to start or stop them,
// like the phone's My work list. Each row opens its history.

export const startLabel = (task: Task, running: boolean) =>
  task.kind === 'shift'
    ? running
      ? 'Clock out'
      : 'Clock in'
    : running
      ? 'Pause'
      : task.timeLogs.length
        ? 'Resume'
        : 'Start';

/** The button that starts or stops a timer. */
export function TimerButton({ task, small }: { task: Task; small?: boolean }) {
  const save = useSave();
  const running = isRunning(task);
  return (
    <span className="timer-button">
      <button
        className={`button ${running ? '' : 'secondary'} ${small ? 'small' : ''}`}
        disabled={save.busy}
        onClick={(e) => {
          e.stopPropagation();
          void save.run(toggleChange(task));
        }}
      >
        {startLabel(task, running)}
      </button>
      {save.error && <span className="error small">{save.error}</span>}
    </span>
  );
}

export function TimerList({
  tasks,
  places,
  editable,
  showPlace = true,
}: {
  tasks: Task[];
  places: Workplace[];
  editable: boolean;
  showPlace?: boolean;
}) {
  const now = useSecond();
  return (
    <ul className="timer-list">
      {tasks.map((task) => {
        const place = places.find((w) => w.id === task.workplaceId);
        const running = isRunning(task);
        const { elapsed, caption } = timerDisplay(task, now);
        const shift = task.kind === 'shift';
        const open = () => (window.location.hash = `#/tasks/${task.id}`);
        return (
          <li key={task.id} className={running ? 'click-row running' : 'click-row'} onClick={open}>
            <i className="dot" style={{ background: place?.color }} />
            <span className="grow">
              <a
                className="place-link"
                href={`#/tasks/${task.id}`}
                onClick={(e) => e.stopPropagation()}
              >
                {shift ? (showPlace ? (place?.name ?? 'Shifts') : 'Shifts') : task.name}
              </a>
              <span className="muted small block">
                {shift
                  ? running
                    ? 'On the clock'
                    : `${caption}, not clocked in`
                  : (showPlace ? (place?.name ?? '') + ' · ' : '') +
                    (running ? 'Running' : 'Paused')}
              </span>
            </span>
            <span className="timer-figures">
              <span className={running ? 'timer-time on' : 'timer-time'}>
                {formatDuration(elapsed)}
              </span>
              <span className="muted small">{moneyExact(timerPay(task, now))}</span>
            </span>
            {editable && <TimerButton task={task} small />}
          </li>
        );
      })}
    </ul>
  );
}
