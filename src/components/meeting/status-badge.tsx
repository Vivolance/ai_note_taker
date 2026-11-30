import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { MeetingStatus } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';

export const STATUS_LABELS: Record<MeetingStatus, string> = {
  recorded: 'Waiting to process',
  transcribing: 'Transcribing…',
  summarizing: 'Writing minutes…',
  ready: 'Ready',
  failed: 'Needs attention',
};

export const isBusy = (status: MeetingStatus) => status === 'transcribing' || status === 'summarizing';

export function StatusBadge({ status }: { status: MeetingStatus }) {
  const theme = useTheme();
  if (status === 'ready') return null;
  const color = status === 'failed' ? theme.danger : theme.tint;

  return (
    <View style={styles.badge}>
      {isBusy(status) ? <ActivityIndicator size="small" color={color} /> : null}
      <ThemedText type="caption" style={{ color }}>
        {STATUS_LABELS[status]}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: Spacing.one },
});
