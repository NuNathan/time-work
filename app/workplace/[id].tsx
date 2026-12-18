import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Copy, Heading, Page, Panel, Dot, ui, notice } from '@/components/work/ui';
import { WorkplaceForm, TaskForm } from '@/components/work/forms';
import { TimerRow, Empty } from '@/components/work/timers';
import { useWork, useClock } from '@/hooks/use-work';
import { color as c } from '@/constants/theme';

export default function WorkplaceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, reload } = useWork();
  const now = useClock(data);
  const [form, setForm] = useState<'task' | 'edit' | null>(null);
  const close = () => setForm(null);
  const workplace = data?.workplaces.find((w) => w.id === id);
  if (!data || !workplace)
    return <Page detail>{data ? <Copy>Workplace not found.</Copy> : <ActivityIndicator />}</Page>;
  const tasks = data.tasks.filter((t) => t.workplaceId === id);
  const create = <Button icon="plus" label="New task" onPress={() => setForm('task')} />;
  return (
    <Page detail>
      <View style={ui.group}>
        <Heading
          large
          title={workplace.name}
          action={
            <Button
              variant="secondary"
              label="Edit"
              icon="edit-2"
              onPress={() => setForm('edit')}
            />
          }
        />
        <View style={ui.row}>
          <Dot color={workplace.color} />
          <Copy tone={c.slate}>
            {workplace.hourlyRate == null ? 'No default rate' : '$' + workplace.hourlyRate + '/hr'}
          </Copy>
        </View>
      </View>
      {workplace.archived && (
        <Copy tone={c.slate}>Archived. Restore this workplace in Workplaces to track time.</Copy>
      )}
      {[false, true].map((ended) => {
        const group = tasks.filter((t) => (t.endedAt !== null) === ended);
        if (!group.length && ended) return null;
        return (
          <View key={String(ended)} style={ui.group}>
            <Heading
              title={ended ? 'Ended tasks' : 'Active tasks'}
              action={!workplace.archived && !ended && group.length > 0 && create}
            />
            <Panel>
              {group.length ? (
                group.map((task, i) => (
                  <View key={task.id}>
                    {i > 0 && <View style={ui.divider} />}
                    <TimerRow
                      task={task}
                      now={now}
                      workplace={workplace}
                      reload={reload}
                      detailsOnly
                    />
                  </View>
                ))
              ) : (
                <Empty
                  title="No active tasks"
                  description={
                    workplace.archived
                      ? 'This workplace is archived.'
                      : 'Add a task here, then start it from Timers.'
                  }
                  action={!workplace.archived && create}
                />
              )}
            </Panel>
          </View>
        );
      })}
      {form === 'edit' && <WorkplaceForm workplace={workplace} onClose={close} onSaved={reload} />}
      {form === 'task' && (
        <TaskForm
          workplaces={[workplace]}
          fixed
          onClose={close}
          onSaved={async () => {
            await reload();
            notice('Task created', 'Go to Timers to start tracking.');
          }}
        />
      )}
    </Page>
  );
}
