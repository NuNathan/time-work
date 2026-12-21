import { mergeBackup, type Backup } from '@timework/core/backup';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { conflict, validHours } from '@timework/core/hours';
import { validExtra } from '@timework/core/extra';
import type {
  Employment,
  ExtraPay,
  HoursEntry,
  Workplace,
  Task,
  TimeLog,
} from '@timework/core/types';
import {
  localFields,
  closeStrandedSessions,
  pause,
  toggle,
  changeRate,
  isRunning,
  addSession,
  editSession,
  removeSession,
  historyFull,
  continueHistory,
} from '@timework/core/time';
export { getElapsedMs, formatDuration, isRunning } from '@timework/core/time';

const WORKPLACES_KEY = 'workplaces';
const TASKS_KEY = 'tasks';

// Without an account, data is saved on the phone. With one, the account is the
// only full copy: data is held in memory, filled from the server on each
// launch. Unsynced edits wait in sync-engine's outbox. See docs/sync.md.
let memory: Backup | null = { workplaces: [], tasks: [] };
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export async function getWorkplaces(): Promise<Workplace[]> {
  if (memory) return copy(memory.workplaces);
  const raw = await AsyncStorage.getItem(WORKPLACES_KEY);
  return raw ? JSON.parse(raw) : [];
}

/** Switches between the phone's storage and an in-memory copy of the account. */
export function setDeviceStorage(device: boolean) {
  return write(async () => {
    memory = device ? null : { workplaces: [], tasks: [] };
    notify();
  });
}

/**
 * Removes the data saved on the phone, after `keep` has stored it elsewhere.
 * Used when a phone-only user connects an account.
 */
export function moveDeviceData(keep: (data: Backup) => Promise<void>) {
  return write(async () => {
    const [workplaces, tasks] = await AsyncStorage.multiGet([WORKPLACES_KEY, TASKS_KEY]);
    const data: Backup = {
      workplaces: workplaces[1] ? JSON.parse(workplaces[1]) : [],
      tasks: tasks[1] ? JSON.parse(tasks[1]) : [],
    };
    await keep(data);
    await AsyncStorage.multiRemove([WORKPLACES_KEY, TASKS_KEY]);
    if (!memory) notify();
  });
}

// Screens and sync listen for saved changes, including ones that arrive from
// another device.
const listeners = new Set<() => void>();
export function onDataChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}

async function saveWorkplaces(workplaces: Workplace[]): Promise<void> {
  if (memory) {
    memory.workplaces = copy(workplaces);
    return notify();
  }
  await AsyncStorage.setItem(WORKPLACES_KEY, JSON.stringify(workplaces));
  notify();
}

export async function getTasks(): Promise<Task[]> {
  const raw = memory ? null : await AsyncStorage.getItem(TASKS_KEY);
  const tasks: Task[] = memory ? copy(memory.tasks) : raw ? JSON.parse(raw) : [];
  tasks.forEach(closeStrandedSessions);
  return tasks;
}

async function saveTasks(tasks: Task[]): Promise<void> {
  if (memory) {
    memory.tasks = copy(tasks);
    return notify();
  }
  await AsyncStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
  notify();
}

export async function addWorkplace(
  name: string,
  color: string,
  hourlyRate: number | null,
  weeklyHours: number | null = null,
  tips: Workplace['tips'] = null,
  employment: Employment = 'employee',
): Promise<Workplace> {
  return write(async () => {
    const workplaces = await getWorkplaces();
    const wp: Workplace = {
      weeklyHours,
      tips,
      ...(employment !== 'employee' && { employment }),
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
  updates: Partial<
    Pick<Workplace, 'name' | 'color' | 'hourlyRate' | 'weeklyHours' | 'tips' | 'employment'>
  >,
): Promise<void> {
  return write(async () => {
    const workplaces = await getWorkplaces();
    const wp = workplaces.find((w) => w.id === id);
    if (!wp) return;
    if (updates.name !== undefined) wp.name = updates.name;
    if (updates.weeklyHours !== undefined) wp.weeklyHours = updates.weeklyHours;
    if (updates.tips !== undefined) wp.tips = updates.tips;
    // An employee is the default, so it isn't stored.
    if (updates.employment === 'employee') delete wp.employment;
    else if (updates.employment !== undefined) wp.employment = updates.employment;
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
  kind: NonNullable<Task['kind']> = 'task',
): Promise<Task> {
  return write(async () => {
    const tasks = await getTasks();
    const wp = (await getWorkplaces()).find((w) => w.id === workplaceId);
    if (!wp || wp.archived) throw Error('Select an active workplace.');
    if (
      kind === 'shift' &&
      tasks.some((t) => t.kind === 'shift' && t.workplaceId === workplaceId && t.endedAt === null)
    )
      throw Error('You already track shifts at this workplace.');
    const task: Task = {
      kind,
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

/**
 * Starts or stops a timer. Clocking in to a full shift history closes it and
 * starts the next one (see SHIFT_HISTORY_LIMIT), which is returned.
 */
export function toggleTimer(id: string, expectedRunning: boolean, pressedAt: number) {
  return write(async () => {
    const tasks = await getTasks();
    const task = tasks.find((t) => t.id === id);
    if (!task) return null;
    if (expectedRunning !== isRunning(task)) return task;
    let target = task;
    if (!expectedRunning && task.endedAt === null && historyFull(task)) {
      target = continueHistory(task, newId(), pressedAt);
      tasks.push(target);
    }
    toggle(target, pressedAt);
    await saveTasks(tasks);
    return target;
  });
}

/**
 * Adds or changes a session entered by hand. A new session for a full shift
 * history goes into the next one.
 */
export function saveSession(id: string, session: TimeLog, index?: number) {
  return write(async () => {
    const tasks = await getTasks();
    let task = tasks.find((t) => t.id === id);
    if (!task) return null;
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
      if (task.endedAt !== null) throw Error('This shift history or task has ended.');
      if (historyFull(task) && !isRunning(task)) {
        task = continueHistory(task, newId(), Date.now());
        tasks.push(task);
      }
      addSession(task, session);
    } else {
      const current = task.timeLogs[index];
      if (!current || current.stoppedAt === null)
        throw Error('Pause the session before editing it.');
      editSession(task, index, session);
    }
    await saveTasks(tasks);
    return task;
  });
}

export function deleteSession(id: string, index: number) {
  return editTask(id, (task) => {
    if (task.timeLogs[index]?.stoppedAt != null) removeSession(task, index);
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
  try {
    if (memory) memory = copy({ workplaces, tasks });
    else
      await AsyncStorage.multiSet([
        [WORKPLACES_KEY, JSON.stringify(workplaces)],
        [TASKS_KEY, JSON.stringify(tasks)],
      ]);
  } finally {
    notify();
  }
}

/**
 * Reads all data and optionally replaces it, without another write in between.
 * Sync uses this to merge changes from other devices.
 */
export function withData<T>(
  operation: (data: Backup) => Promise<{ next?: Backup; result: T }>,
): Promise<T> {
  return write(async () => {
    const [workplaces, tasks] = await Promise.all([getWorkplaces(), getTasks()]);
    const { next, result } = await operation({ workplaces, tasks });
    if (next) await saveBoth(next.workplaces, next.tasks);
    return result;
  });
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

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Tips entered with a new day of hours are saved in the same write.
export function saveHours(
  workplaceId: string,
  values: Omit<HoursEntry, 'id'>,
  id?: string,
  tips?: Omit<ExtraPay, 'id' | 'day' | 'kind'>,
) {
  return write(async () => {
    const places = await getWorkplaces();
    const wp = places.find((w) => w.id === workplaceId);
    if (!wp || wp.archived) throw Error('Select an active workplace.');
    const entries = wp.hoursEntries ?? [];
    const entry = {
      ...values,
      id: id ?? newId(),
    };
    const tip: ExtraPay | null = tips
      ? { ...tips, id: newId() + 't', kind: 'tips', day: entry.day }
      : null;
    if (tip && (id || entry.period !== 'day' || !validExtra(tip)))
      throw Error('Check the tips amount.');
    if (!validHours(entry) || entry.day > localFields(Date.now()).day)
      throw Error('Check the date and hours.');
    if (conflict(entries, entry, id))
      throw Error('Hours already cover this period. Edit the existing entry instead.');
    if (id) {
      const index = entries.findIndex((e) => e.id === id);
      if (index === -1) throw Error('This entry no longer exists.');
      entries[index] = entry;
    } else entries.push(entry);
    wp.hoursEntries = entries;
    if (tip) wp.extraPay = [...(wp.extraPay ?? []), tip];
    await saveWorkplaces(places);
  });
}

export function saveExtra(workplaceId: string, values: Omit<ExtraPay, 'id'>, id?: string) {
  return write(async () => {
    const places = await getWorkplaces();
    const wp = places.find((w) => w.id === workplaceId);
    if (!wp || wp.archived) throw Error('Select an active workplace.');
    const entries = wp.extraPay ?? [];
    const entry: ExtraPay = { ...values, id: id ?? newId() };
    if (!entry.note) delete entry.note;
    if (!validExtra(entry) || entry.day > localFields(Date.now()).day)
      throw Error('Check the date and amount.');
    if (id) {
      const index = entries.findIndex((e) => e.id === id);
      if (index === -1) throw Error('This entry no longer exists.');
      entries[index] = entry;
    } else entries.push(entry);
    wp.extraPay = entries;
    await saveWorkplaces(places);
  });
}

export function deleteExtra(workplaceId: string, id: string) {
  return write(async () => {
    const places = await getWorkplaces();
    const wp = places.find((w) => w.id === workplaceId);
    if (!wp || wp.archived) return;
    wp.extraPay = wp.extraPay?.filter((e) => e.id !== id);
    await saveWorkplaces(places);
  });
}

export function deleteHours(workplaceId: string, id: string) {
  return write(async () => {
    const places = await getWorkplaces();
    const wp = places.find((w) => w.id === workplaceId);
    if (!wp || wp.archived) return;
    wp.hoursEntries = wp.hoursEntries?.filter((e) => e.id !== id);
    await saveWorkplaces(places);
  });
}
