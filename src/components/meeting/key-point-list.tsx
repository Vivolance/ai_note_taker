import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Radius, Spacing } from '@/constants/theme';
import type { KeyPoint } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { formatClock } from '@/lib/time';

interface KeyPointListProps {
  points: readonly KeyPoint[];
  /** Called with seconds when a timestamp is tapped. */
  onSeek?: (seconds: number) => void;
}

/** Key points; the most important ones get a star and bold text. */
export function KeyPointList({ points, onSeek }: KeyPointListProps) {
  const theme = useTheme();

  return (
    <View style={styles.list}>
      {points.map((point, index) => {
        const highlighted = point.importance === 'high';
        return (
          <View key={`${index}-${point.text}`} style={styles.item}>
            <View style={styles.marker}>
              {highlighted ? (
                <Icon name="star" size={15} color={theme.warning} />
              ) : (
                <View style={[styles.dot, { backgroundColor: theme.textSecondary }]} />
              )}
            </View>
            <View style={styles.body}>
              <ThemedText selectable type={highlighted ? 'defaultBold' : 'default'}>
                {point.text}
              </ThemedText>
              {point.at !== null && onSeek ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Play from ${formatClock(point.at)}`}
                  hitSlop={8}
                  onPress={() => onSeek(point.at ?? 0)}
                  style={[styles.time, { backgroundColor: theme.backgroundSelected }]}>
                  <Icon name="play" size={10} color={theme.tint} />
                  <ThemedText type="caption" style={{ color: theme.tint }}>
                    {formatClock(point.at)}
                  </ThemedText>
                </Pressable>
              ) : point.at !== null ? (
                <ThemedText type="caption" themeColor="textSecondary">
                  {formatClock(point.at)}
                </ThemedText>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.three },
  item: { flexDirection: 'row', gap: Spacing.two },
  // Centers the marker on the first line of text (line height 23).
  marker: { width: 18, height: 23, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  body: { flex: 1, gap: Spacing.one, alignItems: 'flex-start' },
  time: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.half,
    borderRadius: Radius.pill,
  },
});
