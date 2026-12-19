import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Button, Copy, Heading, Page, Panel, Dot, ui } from '@/components/work/ui';
import { WorkplaceForm, WorkForm } from '@/components/work/forms';
import { HoursForm, HoursHistory } from '@/components/work/hours';
import { ExtraForm, ExtraHistory } from '@/components/work/extra';
import { TimerRow } from '@/components/work/timers';
import { useWork, useClock } from '@/hooks/use-work';
import { color as c } from '@/constants/theme';
import { employmentLabel } from '@timework/core/employment';

export default function WorkplaceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, reload } = useWork();
  const now = useClock(data);
  const [form, setForm] = useState<'task' | 'hours' | 'edit' | 'extra' | null>(null);
  const close = () => setForm(null);
  const workplace = data?.workplaces.find((w) => w.id === id);
  if (!data || !workplace)
    return <Page detail>{data ? <Copy>Workplace not found.</Copy> : <ActivityIndicator />}</Page>;
  const tasks = data.tasks.filter((t) => t.workplaceId === id);
  const create = (
    <Button icon="plus" variant="secondary" label="Clock in" onPress={() => setForm('task')} />
  );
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
            {workplace.weeklyHours ? ' · ' + workplace.weeklyHours + ' hrs/week' : ''}
            {workplace.tips ? ' · Tips' : ''}
            {' · ' + employmentLabel(workplace)}
          </Copy>
        </View>
      </View>
      {workplace.archived && (
        <Copy tone={c.slate}>Archived. Restore this workplace in Workplaces to track time.</Copy>
      )}
      {!workplace.archived && (
        <View style={ui.wrap}>
          <Button label="Log hours" icon="plus" onPress={() => setForm('hours')} />
          {create}
          <Button
            label="Add tips or extra pay"
            icon="dollar-sign"
            variant="quiet"
            onPress={() => setForm('extra')}
          />
        </View>
      )}
      <HoursHistory workplaces={[workplace]} now={now} reload={reload} />
      <ExtraHistory workplaces={[workplace]} now={now} reload={reload} />
      {form === 'extra' && (
        <ExtraForm
          initial={{ workplace }}
          workplaces={[workplace]}
          now={now}
          reload={reload}
          onClose={close}
        />
      )}
      {form === 'hours' && (
        <HoursForm
          initial={{ workplace }}
          workplaces={[workplace]}
          now={now}
          reload={reload}
          onClose={close}
        />
      )}
      {[false, true].map((ended) => {
        const group = tasks.filter((t) => (t.endedAt !== null) === ended);
        if (!group.length) return null;
        return (
          <View key={String(ended)} style={ui.group}>
            <Heading title={ended ? 'Past work' : 'Shifts and tasks'} />
            <Panel>
              {group.map((task, i) => (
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
              ))}
            </Panel>
          </View>
        );
      })}
      {form === 'edit' && <WorkplaceForm workplace={workplace} onClose={close} onSaved={reload} />}
      {form === 'task' && (
        <WorkForm workplaces={[workplace]} tasks={tasks} onClose={close} onSaved={reload} />
      )}
    </Page>
  );
}
