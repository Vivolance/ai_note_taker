import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { MEMORY } from '@/config/constants';
import { Radius, Spacing } from '@/constants/theme';
import { dismissInsight } from '@/data/memory-repo';
import type { Insight, ScheduledEvent } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { formatDayLabel, formatDuration, formatTimeOfDay } from '@/lib/time';

/** What was found, in plain words. Built from the plans themselves, so it shows even without the model's advice. */
export function describeInsight(insight: Insight): string {
  const { first, second } = insight;
  const plans = `“${first.title}” at ${formatTimeOfDay(first.startAt)} and “${second.title}” at ${formatTimeOfDay(second.startAt)} on ${formatDayLabel(first.startAt)}`;
  const who = insight.sharedNames.length > 0 ? `Both involve ${insight.sharedNames.join(', ')}.` : 'Both need you.';
  const assumed = [first, second].filter((event) => event.endAssumed);
  const caveat =
    assumed.length > 0
      ? ` No length was given for ${assumed.map((event) => `“${event.title}”`).join(' or ')}, so ${formatDuration(
          MEMORY.defaultEventMinutes * 60_000,
        )} was assumed.`
      : '';
  return insight.kind === 'duplicate'
    ? `${plans} look like the same plan agreed in two meetings. ${who}${caveat}`
    : `${plans} overlap. ${who}${caveat}`;
}

function MeetingLink({ event }: { event: ScheduledEvent }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push({ pathname: '/meeting/[id]', params: { id: event.meetingId } })}>
      <ThemedText type="caption" style={{ color: theme.tint }} numberOfLines={1}>
        “{event.title}” from {event.meetingTitle}
      </ThemedText>
    </Pressable>
  );
}

/** A clash between plans from different meetings, with the model's suggestions when available. */
export function InsightCard({ insight }: { insight: Insight }) {
  const db = useSQLiteContext();
  const theme = useTheme();
  const advice = insight.advice;
  const heading = insight.kind === 'duplicate' ? 'Possible duplicate plan' : 'Schedule clash';

  return (
    <View
      accessibilityRole="alert"
      style={[styles.card, { borderColor: theme.warning, backgroundColor: theme.backgroundElement }]}>
      <View style={styles.header}>
        <Icon name="warning" size={18} color={theme.warning} />
        <ThemedText type="defaultBold" style={styles.flex}>
          {heading}
        </ThemedText>
      </View>
      <ThemedText type="small">{advice?.summary || describeInsight(insight)}</ThemedText>
      {advice?.summary ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {describeInsight(insight)}
        </ThemedText>
      ) : null}

      {advice && advice.keyPoints.length > 0 ? (
        <View style={styles.list}>
          <ThemedText type="smallBold">Key points</ThemedText>
          {advice.keyPoints.map((point) => (
            <ThemedText key={point} type="small">
              • {point}
            </ThemedText>
          ))}
        </View>
      ) : null}
      {advice && advice.suggestions.length > 0 ? (
        <View style={styles.list}>
          <ThemedText type="smallBold">Suggestions</ThemedText>
          {advice.suggestions.map((suggestion) => (
            <ThemedText key={suggestion} type="small">
              → {suggestion}
            </ThemedText>
          ))}
        </View>
      ) : null}

      <View style={styles.list}>
        <MeetingLink event={insight.first} />
        <MeetingLink event={insight.second} />
      </View>
      <View style={styles.actions}>
        <Button compact variant="ghost" label="Dismiss" onPress={() => void dismissInsight(db, insight.id)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: 4,
    borderRadius: Radius.medium,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  flex: { flex: 1 },
  list: { gap: Spacing.half },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
});
