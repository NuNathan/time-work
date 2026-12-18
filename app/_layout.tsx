import { DarkTheme, ThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

export default function RootLayout() {
  return (
    <ThemeProvider value={DarkTheme}>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="workplace/[id]" options={{ title: 'Workplace' }} />
        <Stack.Screen name="task/[id]" options={{ title: 'Task Details' }} />
      </Stack>
      <StatusBar style="light" />
    </ThemeProvider>
  );
}
