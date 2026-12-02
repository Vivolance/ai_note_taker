import * as Haptics from 'expo-haptics';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/text-field';
import { Spacing } from '@/constants/theme';
import { setSpeakerAnswer } from '@/data/meetings-repo';
import type { Participant, SpeakerAnswer, SpeakerAnswers } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { speakerTitle, type SpeakerSummary } from '@/lib/speakers';
import { formatClock } from '@/lib/time';

interface SpeakerListProps {
  meetingId: string;
  voices: readonly SpeakerSummary[];
  answers: SpeakerAnswers;
  /** Who the model thinks a voice is, with where the transcript shows it. */
  suggestions: readonly Participant[];
  /** People the meeting mentions, offered as quick answers. */
  people: readonly string[];
  /** The user's name from Settings, used for "Me". */
  ownerName: string;
  /** Open follow-ups each voice took on that are waiting for a name. */
  waiting: ReadonlyMap<string, number>;
  /** Plays the recording from a line, when the audio was kept. */
  onPlay?: (seconds: number) => void;
}

/**
 * "Who's who": the user, who was in the room, says who each voice is. Speech
 * to text only tells voices apart, so names come from here; the model's
 * suggestions are shown with their evidence but never applied on their own.
 */
export function SpeakerList({ meetingId, voices, answers, suggestions, people, ownerName, waiting, onPlay }: SpeakerListProps) {
  const db = useSQLiteContext();
  const [editing, setEditing] = useState<string | null>(null);

  const answer = async (label: string, value: SpeakerAnswer | null) => {
    void Haptics.selectionAsync();
    setEditing(null);
    await setSpeakerAnswer(db, meetingId, label, value);
  };

  return (
    <Card>
      {voices.map((voice) => {
        const suggestion = suggestions.find((participant) => participant.speakerLabel === voice.label) ?? null;
        return editing === voice.label ? (
          <SpeakerEditor
            key={voice.label}
            voice={voice}
            current={answers[voice.label] ?? null}
            suggestion={suggestion}
            people={people}
            ownerName={ownerName}
            onPlay={onPlay}
            onAnswer={(value) => void answer(voice.label, value)}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <SpeakerRow
            key={voice.label}
            voice={voice}
            current={answers[voice.label] ?? null}
            suggestion={suggestion}
            waiting={waiting.get(voice.label) ?? 0}
            onPress={() => setEditing(voice.label)}
          />
        );
      })}
    </Card>
  );
}

interface SpeakerRowProps {
  voice: SpeakerSummary;
  current: SpeakerAnswer | null;
  suggestion: Participant | null;
  waiting: number;
  onPress: () => void;
}

function SpeakerRow({ voice, current, suggestion, waiting, onPress }: SpeakerRowProps) {
  const theme = useTheme();
  const title = speakerTitle(voice.label);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${current?.name ?? 'not named'}`}
      accessibilityHint="Say who this voice is"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={styles.header}>
        <ThemedText type="smallBold">{title}</ThemedText>
        <ThemedText type="smallBold" style={{ color: current ? theme.text : theme.tint }}>
          {current ? `${current.name}${current.isMe ? ' (you)' : ''}` : 'Who is this?'}
        </ThemedText>
      </View>
      {voice.samples[0] ? (
        <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
          “{voice.samples[0].text}”
        </ThemedText>
      ) : null}
      {!current && suggestion ? (
        <ThemedText type="caption" themeColor="textSecondary" numberOfLines={2}>
          Maybe {suggestion.name}
          {suggestion.evidence ? `: ${suggestion.evidence}` : ''}
        </ThemedText>
      ) : null}
      {!current && waiting > 0 ? (
        <ThemedText type="caption" style={{ color: theme.danger }}>
          {waiting === 1 ? '1 follow-up is waiting for a name' : `${waiting} follow-ups are waiting for a name`}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

interface SpeakerEditorProps {
  voice: SpeakerSummary;
  current: SpeakerAnswer | null;
  suggestion: Participant | null;
  people: readonly string[];
  ownerName: string;
  onPlay?: (seconds: number) => void;
  onAnswer: (value: SpeakerAnswer | null) => void;
  onCancel: () => void;
}

function SpeakerEditor({ voice, current, suggestion, people, ownerName, onPlay, onAnswer, onCancel }: SpeakerEditorProps) {
  const theme = useTheme();
  const [name, setName] = useState(current && !current.isMe ? current.name : '');
  const me = ownerName.trim();
  const quick = [...new Set([suggestion?.name, ...people].filter((value): value is string => Boolean(value)))]
    .filter((value) => value !== me)
    .slice(0, 6);
  const save = () => {
    const typed = name.trim();
    if (typed) onAnswer({ name: typed, isMe: false });
  };

  return (
    <View style={styles.editor}>
      <ThemedText type="smallBold">Who is {speakerTitle(voice.label)}?</ThemedText>
      {voice.samples.map((sample) => (
        <Pressable
          key={sample.start}
          disabled={!onPlay}
          accessibilityRole={onPlay ? 'button' : 'text'}
          accessibilityHint={onPlay ? 'Plays the recording from this line' : undefined}
          onPress={() => onPlay?.(sample.start)}>
          <ThemedText type="small" themeColor="textSecondary">
            <ThemedText type="caption" style={{ color: onPlay ? theme.tint : theme.textSecondary }}>
              {onPlay ? '▶ ' : ''}
              {formatClock(sample.start)}{' '}
            </ThemedText>
            “{sample.text}”
          </ThemedText>
        </Pressable>
      ))}
      {suggestion?.evidence ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Suggested: {suggestion.name}, {suggestion.evidence}
        </ThemedText>
      ) : null}
      <View style={styles.quick}>
        <Button compact variant="secondary" label={me ? `Me (${me})` : 'Me'} onPress={() => onAnswer({ name: me || 'Me', isMe: true })} />
        {quick.map((person) => (
          <Button key={person} compact variant="secondary" label={person} onPress={() => onAnswer({ name: person, isMe: false })} />
        ))}
      </View>
      <TextField
        value={name}
        onChangeText={setName}
        placeholder="Or type a name"
        autoCapitalize="words"
        returnKeyType="done"
        onSubmitEditing={save}
      />
      <View style={styles.quick}>
        <Button compact label="Save" disabled={!name.trim()} onPress={save} />
        {current ? <Button compact variant="ghost" label="Not sure" onPress={() => onAnswer(null)} /> : null}
        <Button compact variant="ghost" label="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.half, paddingVertical: Spacing.two },
  header: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.two },
  editor: { gap: Spacing.two, paddingVertical: Spacing.two },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
