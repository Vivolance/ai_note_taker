import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Chip } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { Spacing } from '@/constants/theme';
import type { ScheduledEvent } from '@/domain/types';
import { useTheme } from '@/hooks/use-theme';
import { formatDuration, formatEventWhen } from '@/lib/time';

function openMeeting(id: string) {
  router.push({ pathname: '/meeting/[id]', params: { id } });
}

/** One plan with its time, who's involved, and whether a later meeting moved or cancelled it. */
export function EventRow({
  event,
  showMeeting = false,
  clash = false,
}: {
  event: ScheduledEvent;
  /** Show which meeting the plan came from (used outside the meeting page). */
  showMeeting?: boolean;
  /** Mark the plan as part of an open clash. */
  clash?: boolean;
}) {
  const theme = useTheme();
  const replaced = event.supersededBy;
  const inactive = event.status === 'cancelled' || replaced !== null;

  const when = formatEventWhen(event);
  const assumed = event.endAssumed ? ` (length assumed: ${formatDuration(event.endAt - event.startAt)})` : '';
  const meta = [
    event.involved.length > 0 ? `With ${event.involved.join(', ')}` : null,
    event.owner ? `Owner: ${event.owner}` : null,
    event.location,
  ].filter(Boolean);

  return (
    <View style={styles.row} accessible accessibilityLabel={`${event.title}, ${when}${clash ? ', clashes with another plan' : ''}`}>
      <Icon name={clash ? 'warning' : 'clock'} size={18} color={clash ? theme.warning : theme.textSecondary} />
      <View style={styles.body}>
        <ThemedText type="defaultBold" themeColor={inactive ? 'textSecondary' : 'text'} style={inactive ? styles.struck : undefined}>
          {event.title}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {when}
          {assumed}
        </ThemedText>
        {meta.length > 0 ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {meta.join(' · ')}
          </ThemedText>
        ) : null}
        <View style={styles.chips}>
          {event.status === 'tentative' && !inactive ? <Chip label="Tentative" /> : null}
          {event.status === 'cancelled' ? <Chip label="Cancelled" tone="danger" /> : null}
          {replaced ? (
            <Chip
              label={replaced.status === 'cancelled' ? 'Cancelled later' : `Moved to ${formatEventWhen({ startAt: replaced.startAt, endAt: replaced.startAt, allDay: false })}`}
              tone="tint"
            />
          ) : null}
        </View>
        {replaced ? (
          <Pressable accessibilityRole="link" onPress={() => openMeeting(replaced.meetingId)}>
            <ThemedText type="caption" style={{ color: theme.tint }} numberOfLines={1}>
              Changed in: {replaced.meetingTitle}
            </ThemedText>
          </Pressable>
        ) : null}
        {showMeeting ? (
          <Pressable accessibilityRole="link" onPress={() => openMeeting(event.meetingId)}>
            <ThemedText type="caption" style={{ color: theme.tint }} numberOfLines={1}>
              From: {event.meetingTitle}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: Spacing.two, paddingVertical: Spacing.two },
  body: { flex: 1, gap: Spacing.half },
  struck: { textDecorationLine: 'line-through' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one },
});
