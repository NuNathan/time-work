import { AppState } from 'react-native';
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { getWorkplaces, getTasks, toggleTimer } from '@/store/storage';
import { isRunning, nextTimerTickMs } from '@/store/time';
import type { Task, Workplace } from '@/store/types';

export function useWork() {
  const [data, setData] = useState<{ tasks: Task[]; workplaces: Workplace[] } | null>(null);
  const reload = useCallback(async () => {
    const [tasks, workplaces] = await Promise.all([getTasks(), getWorkplaces()]);
    setData({ tasks, workplaces });
  }, []);
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  return { data, reload };
}

export function useTimerControl(task: Task | undefined, clock: number, reload: () => Promise<void>) {
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const running = !!task && isRunning(task);
  const onPress = async () => {
    if (!task || pressedAt !== null) return;
    // Freeze the display and record the same instant, even on slow storage.
    const at = Date.now();
    setPressedAt(at);
    try {
      await toggleTimer(task.id, running, at);
      await reload();
    } finally {
      setPressedAt(null);
    }
  };
  return { now: pressedAt ?? clock, running, onPress, pending: pressedAt !== null };
}

export function useClock(data: ReturnType<typeof useWork>['data']) {
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(
    useCallback(() => {
      if (!data) return;
      let id: ReturnType<typeof setTimeout>;
      const tick = () => {
        const time = Date.now();
        setNow(time);
        id = setTimeout(tick, nextTimerTickMs(data.tasks, time));
      };
      tick();
      const subscription = AppState.addEventListener('change', (state) => {
        clearTimeout(id);
        if (state === 'active') tick();
      });
      return () => {
        clearTimeout(id);
        subscription.remove();
      };
    }, [data]),
  );
  return now;
}
