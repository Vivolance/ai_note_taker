import { StyleSheet, Text, View } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export function Chip({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'tint' | 'danger' | 'success' }) {
  const theme = useTheme();
  const color = { neutral: theme.textSecondary, tint: theme.tint, danger: theme.danger, success: theme.success }[tone];
  return (
    <View style={[styles.chip, { borderColor: color }]}>
      <Text style={[styles.label, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function ChipRow({ labels }: { labels: readonly string[] }) {
  if (labels.length === 0) return null;
  return (
    <View style={styles.row}>
      {labels.map((label) => (
        <Chip key={label} label={label} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.half,
  },
  label: { fontSize: 12, fontWeight: '500' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one },
});
