import AsyncStorage from '@react-native-async-storage/async-storage';
import { Workplace, Task } from './types';

const WORKPLACES_KEY = 'workplaces';
const TASKS_KEY = 'tasks';

export async function getWorkplaces(): Promise<Workplace[]> {
  const raw = await AsyncStorage.getItem(WORKPLACES_KEY);
  return raw ? JSON.parse(raw) : [];
}

export async function saveWorkplaces(workplaces: Workplace[]): Promise<void> {
  await AsyncStorage.setItem(WORKPLACES_KEY, JSON.stringify(workplaces));
}

export async function getTasks(): Promise<Task[]> {
  const raw = await AsyncStorage.getItem(TASKS_KEY);
  return raw ? JSON.parse(raw) : [];
}

export async function saveTasks(tasks: Task[]): Promise<void> {
  await AsyncStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
}

export async function addWorkplace(name: string, color: string, hourlyRate: number | null): Promise<Workplace> {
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
}

export async function updateWorkplace(id: string, updates: Partial<Pick<Workplace, 'name' | 'color' | 'hourlyRate'>>): Promise<void> {
  const workplaces = await getWorkplaces();
  const wp = workplaces.find((w) => w.id === id);
  if (!wp) return;
  if (updates.name !== undefined) wp.name = updates.name;
  if (updates.color !== undefined) wp.color = updates.color;
  if (updates.hourlyRate !== undefined) wp.hourlyRate = updates.hourlyRate;
  await saveWorkplaces(workplaces);
}

export async function deleteWorkplace(id: string): Promise<void> {
  let workplaces = await getWorkplaces();
  workplaces = workplaces.filter((w) => w.id !== id);
  await saveWorkplaces(workplaces);
  let tasks = await getTasks();
  tasks = tasks.filter((t) => t.workplaceId !== id);
  await saveTasks(tasks);
}

export async function addTask(workplaceId: string, name: string, hourlyRate: number | null): Promise<Task> {
  const tasks = await getTasks();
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
}

export async function toggleTimer(taskId: string): Promise<Task | null> {
  const tasks = await getTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return null;

  const lastLog = task.timeLogs[task.timeLogs.length - 1];
  if (lastLog && lastLog.stoppedAt === null) {
    lastLog.stoppedAt = Date.now();
  } else {
    task.timeLogs.push({ startedAt: Date.now(), stoppedAt: null });
  }
  await saveTasks(tasks);
  return task;
}

export async function addManualSession(taskId: string, hours: number, minutes: number): Promise<void> {
  const tasks = await getTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;
  const durationMs = (hours * 3600 + minutes * 60) * 1000;
  const now = Date.now();
  task.timeLogs.push({ startedAt: now - durationMs, stoppedAt: now, manual: true });
  await saveTasks(tasks);
}

export async function deleteSession(taskId: string, sessionIndex: number): Promise<void> {
  const tasks = await getTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task || sessionIndex < 0 || sessionIndex >= task.timeLogs.length) return;
  task.timeLogs.splice(sessionIndex, 1);
  await saveTasks(tasks);
}

export async function updateTaskRate(taskId: string, hourlyRate: number | null): Promise<void> {
  const tasks = await getTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;
  task.hourlyRate = hourlyRate;
  await saveTasks(tasks);
}

export async function endTask(taskId: string): Promise<void> {
  const tasks = await getTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return;

  const lastLog = task.timeLogs[task.timeLogs.length - 1];
  if (lastLog && lastLog.stoppedAt === null) {
    lastLog.stoppedAt = Date.now();
  }
  task.endedAt = Date.now();
  await saveTasks(tasks);
}

export function getElapsedMs(task: Task): number {
  let total = 0;
  for (const log of task.timeLogs) {
    const end = log.stoppedAt ?? Date.now();
    total += end - log.startedAt;
  }
  return total;
}

export function isRunning(task: Task): boolean {
  const lastLog = task.timeLogs[task.timeLogs.length - 1];
  return lastLog != null && lastLog.stoppedAt === null;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}
