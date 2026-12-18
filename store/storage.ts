import { mergeBackup, type Backup } from './backup';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Workplace, Task, TimeLog } from './types';
import { closeStrandedSessions, pause, toggle, changeRate, isRunning } from './time';
export { getElapsedMs, formatDuration, isRunning } from './time';

const WORKPLACES_KEY = 'workplaces';
const TASKS_KEY = 'tasks';

export async function getWorkplaces(): Promise<Workplace[]> {
  const raw = await AsyncStorage.getItem(WORKPLACES_KEY);
  return raw ? JSON.parse(raw) : [];
}

async function saveWorkplaces(workplaces: Workplace[]): Promise<void> {
  await AsyncStorage.setItem(WORKPLACES_KEY, JSON.stringify(workplaces));
}

export async function getTasks(): Promise<Task[]> {
  const raw = await AsyncStorage.getItem(TASKS_KEY);
  const tasks: Task[] = raw ? JSON.parse(raw) : [];
  tasks.forEach(closeStrandedSessions);
  return tasks;
}

async function saveTasks(tasks: Task[]): Promise<void> {
  await AsyncStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
}

export async function addWorkplace(
  name: string,
  color: string,
  hourlyRate: number | null,
): Promise<Workplace> {
  return write(async () => {
    const workplaces = await getWorkplaces();
    const wp: Workplace = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      color,
      hourlyRate,
      createdAt: Date.now(),
    };
    workplaces.push(wp);
    await saveWorkplaces(workplaces);
    return wp;
  });
}

export async function updateWorkplace(
  id: string,
  updates: Partial<Pick<Workplace, 'name' | 'color' | 'hourlyRate'>>,
): Promise<void> {
  return write(async () => {
    const workplaces = await getWorkplaces();
    const wp = workplaces.find((w) => w.id === id);
    if (!wp) return;
    if (updates.name !== undefined) wp.name = updates.name;
    if (updates.color !== undefined) wp.color = updates.color;
    if (updates.hourlyRate !== undefined) wp.hourlyRate = updates.hourlyRate;
    await saveWorkplaces(workplaces);
  });
}

export async function deleteWorkplace(id: string): Promise<void> {
  return write(async () => {
    const [workplaces, tasks] = await Promise.all([getWorkplaces(), getTasks()]);
    await saveBoth(
      workplaces.filter((w) => w.id !== id),
      tasks.filter((t) => t.workplaceId !== id),
    );
  });
}

export async function addTask(
  workplaceId: string,
  name: string,
  hourlyRate: number | null,
): Promise<Task> {
  return write(async () => {
    const tasks = await getTasks();
    const wp = (await getWorkplaces()).find((w) => w.id === workplaceId);
    if (!wp || wp.archived) throw Error('Select an active workplace.');
    const task: Task = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      workplaceId,
      name,
      hourlyRate,
      createdAt: Date.now(),
      endedAt: null,
      timeLogs: [],
    };
    tasks.push(task);
    await saveTasks(tasks);
    return task;
  });
}

// AsyncStorage stores the entire task list under one key. Serialize edits so
// near-simultaneous taps on different timers cannot overwrite each other.
let pending = Promise.resolve();
function write<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

function editTask(id: string, edit: (task: Task) => void) {
  return write(async () => {
    const tasks = await getTasks();
    const task = tasks.find((t) => t.id === id);
    if (!task) return null;
    edit(task);
    await saveTasks(tasks);
    return task;
  });
}

export function toggleTimer(id: string, expectedRunning: boolean, pressedAt: number) {
  return editTask(id, (task) => {
    if (expectedRunning === isRunning(task)) toggle(task, pressedAt);
  });
}

export function saveSession(id: string, session: TimeLog, index?: number) {
  return editTask(id, (task) => {
    if (
      session.stoppedAt == null ||
      !Number.isSafeInteger(session.startedAt) ||
      !Number.isSafeInteger(session.stoppedAt) ||
      session.startedAt < 0 ||
      session.stoppedAt <= session.startedAt ||
      session.stoppedAt > Date.now()
    )
      throw Error('Check the session dates and duration.');
    if (index === undefined) {
      if (task.endedAt !== null) throw Error('This task has ended.');
      task.timeLogs.push({ ...session, manual: true });
    } else {
      const current = task.timeLogs[index];
      if (!current || current.stoppedAt === null)
        throw Error('Pause the session before editing it.');
      task.timeLogs[index] = { ...current, ...session };
    }
  });
}

export function deleteSession(id: string, index: number) {
  return editTask(id, (task) => {
    if (task.timeLogs[index]?.stoppedAt != null) task.timeLogs.splice(index, 1);
  });
}

export function updateTaskRate(id: string, rate: number | null) {
  return editTask(id, (task) => changeRate(task, rate));
}

export function endTask(id: string) {
  return editTask(id, (task) => {
    if (task.endedAt !== null) return;
    const now = Date.now();
    pause(task, now);
    task.endedAt = now;
  });
}

export function setArchived(id: string, archived: boolean) {
  return write(async () => {
    const [workplaces, tasks] = await Promise.all([getWorkplaces(), getTasks()]);
    const workplace = workplaces.find((w) => w.id === id);
    if (!workplace) return;
    if (archived) {
      const now = Date.now();
      for (const task of tasks) if (task.workplaceId === id) pause(task, now);
    }
    workplace.archived = archived;
    await saveBoth(workplaces, tasks);
  });
}

async function saveBoth(workplaces: Workplace[], tasks: Task[]) {
  await AsyncStorage.multiSet([
    [WORKPLACES_KEY, JSON.stringify(workplaces)],
    [TASKS_KEY, JSON.stringify(tasks)],
  ]);
}

export function restoreBackup(incoming: Backup, mode: 'merge' | 'replace') {
  return write(async () => {
    const [workplaces, tasks] = await Promise.all([getWorkplaces(), getTasks()]);
    const next = mode === 'merge' ? mergeBackup({ workplaces, tasks }, incoming) : incoming;
    try {
      await saveBoth(next.workplaces, next.tasks);
    } catch (error) {
      // Web storage and some native implementations can partially apply a batch.
      await saveBoth(workplaces, tasks);
      throw error;
    }
  });
}
