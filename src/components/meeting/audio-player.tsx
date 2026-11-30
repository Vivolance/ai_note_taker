import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Card } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatClock } from '@/lib/time';

export interface SeekRequest {
  seconds: number;
  /** Changes on every request so seeking to the same time twice still works. */
  nonce: number;
}

export function AudioPlayer({ uri, seekRequest }: { uri: string; seekRequest: SeekRequest | null }) {
  const theme = useTheme();
  const player = useAudioPlayer(uri, { updateInterval: 500 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    if (!seekRequest) return;
    void player.seekTo(seekRequest.seconds).then(() => player.play());
  }, [player, seekRequest]);

  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    if (status.didJustFinish || (status.duration > 0 && status.currentTime >= status.duration)) {
      void player.seekTo(0);
    }
    player.play();
  };

  const skip = (delta: number) => {
    const target = Math.min(Math.max(0, status.currentTime + delta), status.duration || status.currentTime + delta);
    void player.seekTo(target);
  };

  const progress = status.duration > 0 ? Math.min(1, status.currentTime / status.duration) : 0;

  return (
    <Card>
      <View style={styles.controls}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back 15 seconds" hitSlop={8} onPress={() => skip(-15)}>
          <ThemedText type="smallBold" style={{ color: theme.tint }}>
            −15s
          </ThemedText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status.playing ? 'Pause' : 'Play'}
          onPress={toggle}
          style={[styles.play, { backgroundColor: theme.tint }]}>
          <Icon name={status.playing ? 'pause' : 'play'} size={22} color={theme.onTint} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Forward 15 seconds" hitSlop={8} onPress={() => skip(15)}>
          <ThemedText type="smallBold" style={{ color: theme.tint }}>
            +15s
          </ThemedText>
        </Pressable>
      </View>
      <View style={[styles.track, { backgroundColor: theme.backgroundSelected }]}>
        <View style={[styles.fill, { backgroundColor: theme.tint, width: `${progress * 100}%` }]} />
      </View>
      <ThemedText type="caption" themeColor="textSecondary" style={styles.time}>
        {formatClock(status.currentTime)} / {formatClock(status.duration)}
      </ThemedText>
    </Card>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.five },
  play: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  track: { height: 4, borderRadius: Radius.pill, overflow: 'hidden' },
  fill: { height: 4 },
  time: { textAlign: 'center' },
});
