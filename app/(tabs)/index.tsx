import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Brand } from '@/components/work/art';
import { Button, Heading, Page, Panel, ui, useWide, notice } from '@/components/work/ui';
import { DayHeader, Empty, TimerRow } from '@/components/work/timers';
import { TaskForm } from '@/components/work/forms';
import { useClock, useWork } from '@/hooks/use-work';

export default function TimersScreen() {
  const { data, reload } = useWork();
  const now = useClock(data);
  const wide = useWide();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  if (!data)
    return (
      <Page>
        <ActivityIndicator />
      </Page>
    );
  const { tasks } = data;
  const archived = new Set(data.workplaces.filter((w) => w.archived).map((w) => w.id));
  const workplaces = data.workplaces.filter((w) => !w.archived);
  const active = tasks.filter((task) => task.endedAt === null && !archived.has(task.workplaceId));
  const open = () =>
    workplaces.length
      ? setAdding(true)
      : notice('Add a workplace first', 'Open Workplaces to create a workplace for this task.');
  return (
    <Page>
      {!wide && <Brand />}
      <DayHeader now={now} tasks={active} />
      <View style={ui.group}>
        <Heading
          title="Tasks"
          action={
            active.length > 0 ? <Button icon="plus" label="New task" onPress={open} /> : undefined
          }
        />
        <Panel>
          {active.length ? (
            active.map((task, i) => (
              <View key={task.id}>
                {i > 0 && <View style={ui.divider} />}
                <TimerRow
                  task={task}
                  now={now}
                  workplace={workplaces.find((w) => w.id === task.workplaceId)}
                  reload={reload}
                />
              </View>
            ))
          ) : workplaces.length ? (
            <Empty
              title="No active tasks"
              description="Create a task to start tracking your time."
              action={<Button label="New task" icon="plus" onPress={open} />}
            />
          ) : (
            <Empty
              title="Ready to track time?"
              description="Add a workplace first. Then you can create tasks and start a timer."
              action={
                <Button
                  label="Go to workplaces"
                  icon="briefcase"
                  onPress={() => router.navigate('/workplaces')}
                />
              }
            />
          )}
        </Panel>
      </View>
      {adding && (
        <TaskForm workplaces={workplaces} onClose={() => setAdding(false)} onSaved={reload} />
      )}
    </Page>
  );
}
