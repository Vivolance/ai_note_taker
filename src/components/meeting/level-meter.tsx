import { StyleSheet, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Converts recorder metering (dBFS, about -160..0) into a 0..1 level. */
export function meteringToLevel(db: number | undefined): number {
  if (db === undefined || !Number.isFinite(db)) return 0;
  const floor = -60;
  return Math.min(1, Math.max(0, (db - floor) / -floor));
}

export function LevelMeter({ metering, active }: { metering: number | undefined; active: boolean }) {
  const theme = useTheme();
  const level = active ? meteringToLevel(metering) : 0;
  return (
    <View
      accessibilityLabel="Input level"
      style={[styles.track, { backgroundColor: theme.backgroundSelected }]}>
      <View style={[styles.fill, { width: `${Math.round(level * 100)}%`, backgroundColor: theme.success }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 8, width: '100%', borderRadius: Radius.pill, overflow: 'hidden' },
  fill: { height: 8 },
});
