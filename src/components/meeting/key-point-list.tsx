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

/** Key points with the most important ones visually highlighted. */
export function KeyPointList({ points, onSeek }: KeyPointListProps) {
  const theme = useTheme();

  return (
    <View style={styles.list}>
      {points.map((point, index) => {
        const highlighted = point.importance === 'high';
        return (
          <View
            key={`${index}-${point.text}`}
            style={[
              styles.item,
              highlighted && { backgroundColor: theme.highlight, borderLeftColor: theme.warning },
            ]}>
            <View style={styles.marker}>
              {highlighted ? (
                <Icon name="star" size={14} color={theme.warning} />
              ) : (
                <View style={[styles.dot, { backgroundColor: theme.textSecondary }]} />
              )}
            </View>
            <View style={styles.body}>
              <ThemedText type={highlighted ? 'defaultBold' : 'default'}>{point.text}</ThemedText>
              {point.at !== null && onSeek ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Play from ${formatClock(point.at)}`}
                  hitSlop={8}
                  onPress={() => onSeek(point.at ?? 0)}>
                  <ThemedText type="caption" style={{ color: theme.tint }}>
                    ▶ {formatClock(point.at)}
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
  list: { gap: Spacing.one },
  item: {
    flexDirection: 'row',
    gap: Spacing.two,
    padding: Spacing.two,
    borderRadius: Radius.small,
    borderLeftWidth: 3,
    borderLeftColor: 'transparent',
  },
  marker: { width: 16, alignItems: 'center', paddingTop: 5 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  body: { flex: 1, gap: Spacing.half },
});
