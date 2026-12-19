// Copy this file into app/ for a detail screen. Replace the example data,
// title and row action with the feature's real content. Nothing here writes data.
import { useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';

import { Button, Copy, Dot, Heading, Page, Panel, ui } from '@/components/work/ui';
import { Empty } from '@/components/work/timers';
import { color, space } from '@/constants/theme';
import { useWork } from '@/hooks/use-work';

export default function ScreenTemplate() {
  const router = useRouter();
  const { data } = useWork();
  return (
    <Page detail>
      <Heading large title="Workplace rates" />
      {!data ? (
        <ActivityIndicator accessibilityLabel="Loading workplaces" color={color.violet} />
      ) : !data.workplaces.length ? (
        <Panel>
          <Empty
            title="No workplaces yet"
            description="Add a workplace to set its default rate."
            action={
              <Button
                label="Go to workplaces"
                icon="briefcase"
                onPress={() => router.navigate('/workplaces')}
              />
            }
          />
        </Panel>
      ) : (
        <View style={ui.group}>
          <Copy tone={color.slate}>
            New shifts and tasks use the default rate for their workplace.
          </Copy>
          <Panel>
            {data.workplaces.map((place, index) => (
              <View key={place.id}>
                {index > 0 && <View style={ui.divider} />}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/workplace/${place.id}`)}
                  style={({ pressed }) => [
                    ui.row,
                    { padding: space.lg, opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Dot color={place.color} />
                  <View style={{ flex: 1 }}>
                    <Copy kind="name">{place.name}</Copy>
                    <Copy tone={color.slate}>
                      {place.hourlyRate == null ? 'No default rate' : `$${place.hourlyRate}/hr`}
                    </Copy>
                  </View>
                  <Feather name="chevron-right" size={20} color={color.slate} />
                </Pressable>
              </View>
            ))}
          </Panel>
        </View>
      )}
    </Page>
  );
}
