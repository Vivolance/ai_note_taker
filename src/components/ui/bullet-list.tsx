import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { Icon, type IconName } from './icon';

/** A list whose wrapped lines stay indented past the marker. */
export function BulletList({
  items,
  icon,
  color,
}: {
  items: readonly string[];
  /** Marker icon; a small dot when omitted. */
  icon?: IconName;
  color?: string;
}) {
  const theme = useTheme();
  const markerColor = color ?? theme.textSecondary;
  return (
    <View style={styles.list}>
      {items.map((item, index) => (
        <View key={`${index}-${item}`} style={styles.row}>
          <View style={styles.marker}>
            {icon ? (
              <Icon name={icon} size={16} color={markerColor} />
            ) : (
              <View style={[styles.dot, { backgroundColor: markerColor }]} />
            )}
          </View>
          <ThemedText selectable style={styles.text}>
            {item}
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.two },
  // Centers the marker on the first line of text (line height 23).
  marker: { width: 18, height: 23, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { flex: 1 },
});
