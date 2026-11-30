import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Icon } from './icon';

type Tone = 'info' | 'progress' | 'warning' | 'error';

export function Banner({ tone, message, action }: { tone: Tone; message: string; action?: ReactNode }) {
  const theme = useTheme();
  const color = { info: theme.tint, progress: theme.tint, warning: theme.warning, error: theme.danger }[tone];

  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={[styles.banner, { borderColor: color, backgroundColor: theme.backgroundElement }]}>
      <View style={styles.row}>
        {tone === 'progress' ? (
          <ActivityIndicator size="small" color={color} />
        ) : (
          <Icon name={tone === 'info' ? 'sparkles' : 'warning'} size={18} color={color} />
        )}
        <ThemedText type="small" style={styles.message}>
          {message}
        </ThemedText>
      </View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: 4,
    borderRadius: Radius.medium,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  message: { flex: 1 },
});
