import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Spacing } from '@/constants/theme';
import type { MeetingListItem } from '@/domain/types';
import { formatDuration, formatMeetingDate } from '@/lib/time';

import { StatusBadge } from './status-badge';

export function MeetingRow({ meeting, seriesSize }: { meeting: MeetingListItem; seriesSize: number }) {
  const open = () => router.push({ pathname: '/meeting/[id]', params: { id: meeting.id } });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${meeting.title}, ${formatMeetingDate(meeting.createdAt)}`}
      onPress={open}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Card>
        <ThemedText type="defaultBold" numberOfLines={2}>
          {meeting.title}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {formatMeetingDate(meeting.createdAt)} · {formatDuration(meeting.durationMs)}
        </ThemedText>
        <StatusBadge status={meeting.status} />
        {meeting.summary ? (
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
            {meeting.summary}
          </ThemedText>
        ) : null}
        <View style={styles.chips}>
          {meeting.openActionCount > 0 ? (
            <Chip
              tone="tint"
              label={`${meeting.openActionCount} follow-up${meeting.openActionCount === 1 ? '' : 's'}`}
            />
          ) : null}
          {seriesSize > 1 ? <Chip tone="success" label={`Series · ${seriesSize}`} /> : null}
          {meeting.topics.slice(0, 3).map((topic) => (
            <Chip key={topic} label={topic} />
          ))}
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.one },
});
