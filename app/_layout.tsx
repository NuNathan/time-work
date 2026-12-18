import { DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { Manrope_500Medium } from '@expo-google-fonts/manrope/500Medium';
import { Manrope_700Bold } from '@expo-google-fonts/manrope/700Bold';
import { Manrope_800ExtraBold } from '@expo-google-fonts/manrope/800ExtraBold';
import Feather from '@expo/vector-icons/Feather';
import { color as c } from '@/constants/theme';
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

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Manrope_500Medium,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    ...Feather.font,
  });
  if (!loaded && !error) return null;
  return (
    <ThemeProvider value={theme}>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="workplace/[id]" options={{ title: 'Workplace' }} />
        <Stack.Screen name="task/[id]" options={{ title: 'Task details' }} />
      </Stack>
      <StatusBar style="dark" />
    </ThemeProvider>
  );
}
