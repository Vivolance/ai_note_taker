import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { MeetingRow } from '@/components/meeting/meeting-row';
import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { TextField } from '@/components/ui/text-field';
import { listMeetings } from '@/data/meetings-repo';
import { useDbQuery } from '@/data/use-db-query';
import { useSecretStatus, useSettings } from '@/hooks/use-settings';
import { isLlmConfigured } from '@/services/llm/providers';

export default function MeetingsScreen() {
  const [search, setSearch] = useState('');
  const settings = useSettings();
  const secrets = useSecretStatus();
  const meetings = useDbQuery(`meetings:${search}`, (db) => listMeetings(db, search), ['meetings', 'action_items']);

  const missingKeys = secrets && (!isLlmConfigured(settings, secrets) || !secrets[settings.transcriptionProvider]);
  const items = meetings.data ?? [];
  const seriesSizes = new Map<string, number>();
  for (const meeting of items) {
    if (meeting.seriesId) seriesSizes.set(meeting.seriesId, (seriesSizes.get(meeting.seriesId) ?? 0) + 1);
  }

  return (
    <Screen title="Meetings">
      {missingKeys ? (
        <Banner
          tone="warning"
          message="Finish setup in Settings to transcribe and summarize meetings."
          action={<Button compact variant="secondary" label="Open Settings" onPress={() => router.navigate('/settings')} />}
        />
      ) : null}

      <TextField
        value={search}
        onChangeText={setSearch}
        placeholder="Search meetings, topics, people…"
        returnKeyType="search"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />

      {meetings.status === 'loading' ? <ActivityIndicator /> : null}
      {meetings.status === 'error' ? <Banner tone="error" message={meetings.error.message} /> : null}

      {meetings.status === 'success' && items.length === 0 ? (
        search ? (
          <ThemedText type="small" themeColor="textSecondary">
            No meetings match “{search}”.
          </ThemedText>
        ) : (
          <EmptyState
            icon="record"
            title="No meetings yet"
            message="Record a meeting and Mething will transcribe it, write the minutes and track follow-ups."
            action={<Button label="Record a meeting" icon="record" onPress={() => router.navigate('/record')} />}
          />
        )
      ) : null}

      {items.map((meeting) => (
        <MeetingRow
          key={meeting.id}
          meeting={meeting}
          seriesSize={meeting.seriesId ? (seriesSizes.get(meeting.seriesId) ?? 1) : 1}
        />
      ))}
    </Screen>
  );
}
