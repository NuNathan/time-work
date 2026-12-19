import { useState } from 'react';
import { ActivityIndicator, View, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import {
  Button,
  Heading,
  Copy,
  Page,
  Panel,
  IconButton,
  ui,
  confirmAction,
  useWide,
} from '@/components/work/ui';
import { Empty } from '@/components/work/timers';
import { WorkplaceForm } from '@/components/work/forms';
import { useWork } from '@/hooks/use-work';
import { color as c, space as s } from '@/constants/theme';
import { deleteWorkplace, setArchived } from '@/store/storage';
import type { Workplace } from '@timework/core/types';
import { employmentLabel } from '@timework/core/employment';

export default function WorkplacesScreen() {
  const { data, reload } = useWork();
  const router = useRouter();
  const wide = useWide();
  const [adding, setAdding] = useState(false);
  if (!data)
    return (
      <Page>
        <ActivityIndicator />
      </Page>
    );
  const archive = (wp: Workplace) =>
    confirmAction(
      'Archive workplace?',
      'This clocks out of any running shift or task and hides the workplace from My work. You can restore it here. Your hours and earnings stay in Analysis.',
      'Archive',
      async () => {
        await setArchived(wp.id, true);
        await reload();
      },
    );
  const remove = (wp: Workplace) =>
    confirmAction(
      'Delete workplace?',
      `This permanently deletes “${wp.name}” and all its logged hours, shifts and tasks.`,
      'Delete workplace',
      async () => {
        await deleteWorkplace(wp.id);
        await reload();
      },
    );
  const create = (
    <Button
      label={wide || !data.workplaces.length ? 'New workplace' : 'New'}
      icon="plus"
      onPress={() => setAdding(true)}
    />
  );
  return (
    <Page>
      <Heading large title="Workplaces" action={data.workplaces.length > 0 && create} />
      {[false, true].map((archived) => {
        const group = data.workplaces.filter((w) => !!w.archived === archived);
        if (!group.length && (archived || data.workplaces.length)) return null;
        return (
          <View key={String(archived)} style={ui.group}>
            {archived && <Heading title="Archived" />}
            <Panel>
              {group.length ? (
                group.map((wp, i) => (
                  <View key={wp.id}>
                    {i > 0 && <View style={ui.divider} />}
                    <View style={[ui.row, { paddingRight: s.md, gap: 0 }]}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => router.push(`/workplace/${wp.id}`)}
                        onLongPress={() => (archived ? remove(wp) : archive(wp))}
                        style={({ pressed }) => [
                          ui.row,
                          {
                            flex: 1,
                            paddingVertical: s.xl,
                            paddingLeft: s.md + s.sm,
                            paddingRight: s.sm,
                            opacity: pressed ? 0.65 : 1,
                          },
                        ]}
                      >
                        <View style={[ui.target, { backgroundColor: c.canvas }]}>
                          <Feather name="briefcase" size={23} color={wp.color} />
                        </View>
                        <View style={{ flex: 1, gap: s.xs }}>
                          <Copy kind="name">{wp.name}</Copy>
                          <Copy tone={c.slate}>
                            {wp.hourlyRate == null
                              ? 'No default rate'
                              : '$' + wp.hourlyRate + '/hr'}
                            {wp.employment && wp.employment !== 'employee'
                              ? ' · ' + employmentLabel(wp)
                              : ''}
                          </Copy>
                        </View>
                        <Feather name="chevron-right" color={c.slate} size={20} />
                      </Pressable>
                      {archived ? (
                        <>
                          <IconButton
                            name="rotate-ccw"
                            label={'Restore ' + wp.name}
                            onPress={async () => {
                              await setArchived(wp.id, false);
                              await reload();
                            }}
                          />
                          <IconButton
                            name="trash-2"
                            label={'Delete ' + wp.name}
                            onPress={() => remove(wp)}
                          />
                        </>
                      ) : (
                        <IconButton
                          name="archive"
                          label={'Archive ' + wp.name}
                          onPress={() => archive(wp)}
                        />
                      )}
                    </View>
                  </View>
                ))
              ) : (
                <Empty
                  title="Add your first workplace"
                  description="Add an hourly rate and usual weekly hours if you have them."
                  action={create}
                />
              )}
            </Panel>
          </View>
        );
      })}
      {adding && <WorkplaceForm onClose={() => setAdding(false)} onSaved={reload} />}
    </Page>
  );
}
