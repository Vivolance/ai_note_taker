import { DarkTheme, DefaultTheme, type ErrorBoundaryProps, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Colors, Spacing } from '@/constants/theme';
import { DATABASE_NAME, initDatabase } from '@/data/db';
import { useTheme } from '@/hooks/use-theme';

void SplashScreen.preventAutoHideAsync();

/** Rendered by SQLiteProvider only after migrations finish, so the splash covers DB setup. */
function HideSplash() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return null;
}

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      <StatusBar style="auto" />
      <SQLiteProvider databaseName={DATABASE_NAME} onInit={initDatabase}>
        <HideSplash />
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="meeting/[id]"
            options={{
              title: '',
              headerBackTitle: 'Back',
              // Same colour as the page, without a divider, so the header doesn't read as an empty bar.
              headerStyle: { backgroundColor: Colors[scheme === 'dark' ? 'dark' : 'light'].background },
              headerShadowVisible: false,
            }}
          />
        </Stack>
      </SQLiteProvider>
    </ThemeProvider>
  );
}

/** Last-resort error screen (e.g. the database failed to open). */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const theme = useTheme();
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  return (
    <View style={[styles.error, { backgroundColor: theme.background }]}>
      <ThemedText type="heading">Something went wrong</ThemedText>
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        {error.message}
      </ThemedText>
      <Button label="Try again" icon="retry" onPress={() => void retry()} />
    </View>
  );
}

const styles = StyleSheet.create({
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.three, padding: Spacing.four },
  center: { textAlign: 'center' },
});
