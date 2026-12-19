import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Brand } from '@/components/work/art';
import { Button, Heading, Page, Panel, ui, useWide } from '@/components/work/ui';
import { DayHeader, Empty, TimerRow } from '@/components/work/timers';
import { WorkForm, WorkplaceForm } from '@/components/work/forms';
import { HoursForm, HoursHistory } from '@/components/work/hours';
import { ExtraForm, ExtraHistory } from '@/components/work/extra';
import { useClock, useWork } from '@/hooks/use-work';
import { weekHours } from '@timework/core/hours';

export default function WorkScreen() {
  const { data, reload } = useWork();
  const now = useClock(data);
  const wide = useWide();
  const [form, setForm] = useState<'hours' | 'timer' | 'place' | 'extra'>();
  const close = () => setForm(undefined);
  if (!data)
    return (
      <Page>
        <ActivityIndicator />
      </Page>
    );
  const { tasks } = data;
  const workplaces = data.workplaces.filter((w) => !w.archived);
  const active = tasks.filter(
    (t) => t.endedAt === null && workplaces.some((w) => w.id === t.workplaceId),
  );
  return (
    <Page>
      {!wide && <Brand />}
      <DayHeader now={now} tasks={active} hours={weekHours(data.workplaces, tasks, now)} />
      {workplaces.length ? (
        <>
          <View style={ui.wrap}>
            <Button
              label="Log hours"
              icon="plus"
              style={{ flexGrow: 1 }}
              onPress={() => setForm('hours')}
            />
            <Button
              label="Clock in"
              icon="clock"
              variant="secondary"
              style={{ flexGrow: 1 }}
              onPress={() => setForm('timer')}
            />
            <Button
              label="Add tips or extra pay"
              icon="dollar-sign"
              variant="quiet"
              style={{ flexBasis: '100%' }}
              onPress={() => setForm('extra')}
            />
          </View>
          {active.length > 0 && (
            <View style={ui.group}>
              <Heading title="Shifts and tasks" />
              <Panel>
                {active.map((task, i) => (
                  <View key={task.id}>
                    {i > 0 && <View style={ui.divider} />}
                    <TimerRow
                      task={task}
                      now={now}
                      workplace={workplaces.find((w) => w.id === task.workplaceId)}
                      reload={reload}
                    />
                  </View>
                ))}
              </Panel>
            </View>
          )}
          <HoursHistory workplaces={workplaces} now={now} reload={reload} />
          <ExtraHistory workplaces={workplaces} now={now} reload={reload} />
          {!active.length &&
            !workplaces.some((w) => w.hoursEntries?.length || w.extraPay?.length) && (
              <Panel>
                <Empty
                  title="Log your first hours"
                  description="Enter a day or a week of work. To track time as it happens, clock in instead."
                />
              </Panel>
            )}
        </>
      ) : (
        <Panel>
          <Empty
            title="Where do you work?"
            description="Add a workplace to log daily or weekly hours and track earnings."
            action={
              <Button label="Add workplace" icon="briefcase" onPress={() => setForm('place')} />
            }
          />
        </Panel>
      )}
      {form === 'place' && <WorkplaceForm onClose={close} onSaved={reload} />}
      {form === 'hours' && (
        <HoursForm
          workplaces={workplaces}
          now={now}
          reload={reload}
          initial={{ workplace: workplaces[0] }}
          onClose={close}
        />
      )}
      {form === 'extra' && (
        <ExtraForm
          workplaces={workplaces}
          now={now}
          reload={reload}
          initial={{ workplace: workplaces[0] }}
          onClose={close}
        />
      )}
      {form === 'timer' && (
        <WorkForm tasks={active} workplaces={workplaces} onClose={close} onSaved={reload} />
      )}
    </Page>
  );
}
