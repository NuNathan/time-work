import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Manrope_500Medium } from '@expo-google-fonts/manrope/500Medium';
import { Manrope_700Bold } from '@expo-google-fonts/manrope/700Bold';
import { Manrope_800ExtraBold } from '@expo-google-fonts/manrope/800ExtraBold';
import Feather from '@expo/vector-icons/Feather';
import { color as c } from '@/constants/theme';
import { SyncProvider, useMode, useSyncStatus } from '@/components/work/sync';
import { Start } from '@/components/work/welcome';
import 'react-native-reanimated';

const theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: c.canvas,
    card: c.paper,
    primary: c.violet,
    border: c.edge,
    text: c.ink,
  },
};

// The app opens once this phone has chosen how to keep data, and an account
// has finished loading. Until then the welcome or loading screen shows, and
// the app's screens mount fresh when it opens.
function Screens() {
  const mode = useMode();
  const status = useSyncStatus();
  if (mode.kind === 'loading') return null;
  const ready =
    mode.kind === 'local' ||
    (mode.kind === 'cloud' && status.phase !== 'off' && !status.downloading);
  if (!ready) return <Start />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="workplace/[id]" options={{ title: 'Workplace' }} />
      <Stack.Screen name="task/[id]" options={{ title: 'Task details' }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Manrope_500Medium,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    ...Feather.font,
  });
  if (!loaded && !error) return null;
  return (
    <SyncProvider>
      <ThemeProvider value={theme}>
        <Screens />
        <StatusBar style="dark" />
      </ThemeProvider>
    </SyncProvider>
  );
}
