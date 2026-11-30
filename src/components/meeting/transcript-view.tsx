import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Radius, Spacing } from '@/constants/theme';
import type { Participant, TranscriptSegment } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { formatClock } from '@/lib/time';

const PAGE_SIZE = 40;

interface Turn {
  start: number;
  end: number;
  speaker: string | null;
  text: string;
}

/** Merges consecutive segments from the same speaker into readable turns. */
export function toTurns(segments: readonly TranscriptSegment[]): Turn[] {
  const turns: Turn[] = [];
  for (const segment of segments) {
    const last = turns[turns.length - 1];
    if (last && last.speaker === segment.speaker && segment.start - last.start < 90) {
      last.text = `${last.text} ${segment.text}`;
      last.end = segment.end;
    } else {
      turns.push({ start: segment.start, end: segment.end, speaker: segment.speaker, text: segment.text });
    }
  }
  return turns;
}

interface TranscriptViewProps {
  segments: readonly TranscriptSegment[];
  participants: readonly Participant[];
  /** Seconds referenced by key points; matching turns are highlighted. */
  highlightTimes: readonly number[];
}

export function TranscriptView({ segments, participants, highlightTimes }: TranscriptViewProps) {
  const theme = useTheme();
  const [visible, setVisible] = useState(PAGE_SIZE);
  const turns = toTurns(segments);
  const names = new Map(
    participants.flatMap((participant) => (participant.speakerLabel ? [[participant.speakerLabel, participant.name]] : [])),
  );
  const isHighlighted = (turn: Turn) =>
    highlightTimes.some((time) => time >= Math.floor(turn.start) && time <= Math.ceil(Math.max(turn.end, turn.start + 1)));

  return (
    <View style={styles.list}>
      {turns.slice(0, visible).map((turn) => {
        const highlighted = isHighlighted(turn);
        const speaker = turn.speaker ? (names.get(turn.speaker) ?? turn.speaker) : null;
        return (
          <View
            key={`${turn.start}-${turn.speaker}`}
            style={[styles.turn, highlighted && { backgroundColor: theme.highlight }]}>
            <ThemedText type="caption" themeColor="textSecondary">
              {formatClock(turn.start)}
              {speaker ? ` · ${speaker}` : ''}
            </ThemedText>
            <ThemedText type="small">{turn.text}</ThemedText>
          </View>
        );
      })}
      {turns.length > visible ? (
        <Button
          variant="secondary"
          compact
          label={`Show more (${turns.length - visible} remaining)`}
          onPress={() => setVisible((count) => count + PAGE_SIZE * 2)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.one },
  turn: { gap: Spacing.half, padding: Spacing.two, borderRadius: Radius.small },
});
