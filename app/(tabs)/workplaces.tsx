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
import type { Workplace } from '@/store/types';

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
      'This pauses its running timers and hides it from Timers. You can restore it here. Your hours and earnings stay in Analysis.',
      'Archive',
      async () => {
        await setArchived(wp.id, true);
        await reload();
      },
    );
  const remove = (wp: Workplace) =>
    confirmAction(
      'Delete workplace?',
      `This permanently deletes “${wp.name}” and all its tasks and time logs.`,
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
                    <View style={[ui.row, { paddingHorizontal: s.md, gap: 0 }]}>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => router.push(`/workplace/${wp.id}`)}
                        onLongPress={() => (archived ? remove(wp) : archive(wp))}
                        style={({ pressed }) => [
                          ui.row,
                          {
                            flex: 1,
                            paddingVertical: s.xl,
                            paddingHorizontal: s.sm,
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
                  description="Choose a name, a color and an optional hourly rate for new tasks."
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
