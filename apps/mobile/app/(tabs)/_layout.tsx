import { Tabs, type BottomTabBarProps } from 'expo-router/js-tabs';
import { View, Pressable } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { Brand } from '@/components/work/art';
import { Copy, type IconName, useWide } from '@/components/work/ui';
import { color as c, layout, space as s, radius } from '@/constants/theme';

const icons: Record<string, IconName> = {
  index: 'calendar',
  workplaces: 'briefcase',
  export: 'bar-chart-2',
};

function Navigation({ state, descriptors, navigateToTab, emitter, insets }: BottomTabBarProps) {
  const wide = useWide();
  return (
    <View
      style={{
        paddingBottom: wide ? 0 : insets.bottom,
        paddingTop: wide ? insets.top : 0,
        backgroundColor: c.paper,
        borderColor: c.edge,
        borderTopWidth: wide ? 0 : 1,
        borderBottomWidth: wide ? 1 : 0,
      }}
    >
      <View
        style={{
          maxWidth: layout.max,
          width: '100%',
          alignSelf: 'center',
          flexDirection: 'row',
          alignItems: 'center',
          paddingVertical: wide ? s.lg : s.sm,
          paddingHorizontal: wide ? s.section : s.sm,
          gap: s.xs,
        }}
      >
        {wide && (
          <View style={{ flex: 1 }}>
            <Brand />
          </View>
        )}
        {state.routes.map((route, i) => {
          const selected = state.index === i;
          const ink = selected ? c.violet : c.slate;
          const title = descriptors[route.key].options.title ?? route.name;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={title}
              accessibilityState={{ selected }}
              onPress={() => {
                if (process.env.EXPO_OS === 'ios')
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                const event = emitter.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!selected && !event.defaultPrevented) navigateToTab(route.key);
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
              style={({ pressed }) => ({
                flex: wide ? undefined : 1,
                minHeight: wide ? 46 : 58,
                paddingHorizontal: wide ? 20 : 0,
                alignItems: 'center',
                justifyContent: 'center',
                flexDirection: wide ? 'row' : 'column',
                gap: wide ? s.sm : 3,
                borderRadius: wide ? radius.round : radius.field,
                backgroundColor: selected ? c.soft : pressed ? c.canvas : 'transparent',
              })}
            >
              <Feather name={icons[route.name]} color={ink} size={wide ? 18 : 21} />
              <Copy tone={ink} kind={wide ? 'action' : 'label'} style={{ textAlign: 'center' }}>
                {title}
              </Copy>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  const wide = useWide();
  return (
    <Tabs
      tabBar={(props) => <Navigation {...props} />}
      screenOptions={{ headerShown: false, tabBarPosition: wide ? 'top' : 'bottom' }}
    >
      <Tabs.Screen name="index" options={{ title: 'My work' }} />
      <Tabs.Screen name="workplaces" options={{ title: 'Workplaces' }} />
      <Tabs.Screen name="export" options={{ title: 'Analysis' }} />
    </Tabs>
  );
}
