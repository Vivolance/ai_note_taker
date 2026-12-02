import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, View } from 'react-native';

import { ActionItemRow } from '@/components/meeting/action-item-row';
import { AudioPlayer, type SeekRequest } from '@/components/meeting/audio-player';
import { KeyPointList } from '@/components/meeting/key-point-list';
import { SpeakerList } from '@/components/meeting/speaker-list';
import { isBusy, STATUS_LABELS } from '@/components/meeting/status-badge';
import { TranscriptView } from '@/components/meeting/transcript-view';
import { EventRow } from '@/components/memory/event-row';
import { InsightCard } from '@/components/memory/insight-card';
import { ThemedText } from '@/components/themed-text';
import { Banner } from '@/components/ui/banner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ChipRow } from '@/components/ui/chip';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { TextField } from '@/components/ui/text-field';
import { getModelInfo } from '@/config/constants';
import { Spacing } from '@/constants/theme';
import { listActionItemsForMeeting, listItemsResolvedBy } from '@/data/action-items-repo';
import {
  deleteMeeting,
  getMeeting,
  getRelatedMeetings,
  getSeriesMeetings,
  getTranscript,
  renameMeeting,
} from '@/data/meetings-repo';
import { listEventsForMeeting, listOpenInsights, listPeopleInMeeting } from '@/data/memory-repo';
import { useDbQuery } from '@/data/use-db-query';
import type { Meeting } from '@/domain/types';
import { useSettings } from '@/hooks/use-settings';
import { useTheme } from '@/hooks/use-theme';
import { estimateCostUsd, formatUsd } from '@/lib/cost';
import { summarizeSpeakers } from '@/lib/speakers';
import { formatDuration, formatMeetingDate } from '@/lib/time';
import { deleteRecording, recordingExists } from '@/services/audio/storage';
import { minutesToMarkdown } from '@/services/export/markdown';
import { isProcessing, startProcessing } from '@/services/pipeline/process-meeting';

function MeetingLink({ id, title, subtitle }: { id: string; title: string; subtitle: string }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => router.push({ pathname: '/meeting/[id]', params: { id } })}
      style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}>
      <View style={styles.flex}>
        <ThemedText type="smallBold" numberOfLines={1}>
          {title}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {subtitle}
        </ThemedText>
      </View>
      <Icon name="chevron" size={14} color={theme.textSecondary} />
    </Pressable>
  );
}

function UsageFooter({ meeting }: { meeting: Meeting }) {
  if (meeting.inputTokens === null || meeting.outputTokens === null) return null;
  const cost = estimateCostUsd(meeting.model, meeting.inputTokens, meeting.outputTokens);
  const model = getModelInfo(meeting.model)?.label ?? meeting.model;
  return (
    <ThemedText type="caption" themeColor="textSecondary">
      {model} · {meeting.inputTokens.toLocaleString()} input / {meeting.outputTokens.toLocaleString()} output tokens
      {cost !== null ? ` · ≈ ${formatUsd(cost)}` : ''}
    </ThemedText>
  );
}

export default function MeetingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useSQLiteContext();
  const [showTranscript, setShowTranscript] = useState(false);
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const meetingQuery = useDbQuery(`meeting:${id}`, (database) => getMeeting(database, id), ['meetings']);
  const meeting = meetingQuery.data ?? null;
  const items = useDbQuery(`items:${id}`, (database) => listActionItemsForMeeting(database, id), ['action_items']).data;
  const resolved = useDbQuery(`resolved:${id}`, (database) => listItemsResolvedBy(database, id), ['action_items']).data;
  const related = useDbQuery(`related:${id}`, (database) => getRelatedMeetings(database, id), ['meetings']).data;
  const events = useDbQuery(`events:${id}`, (database) => listEventsForMeeting(database, id), ['meetings', 'memory']).data;
  const insights = useDbQuery(
    `insights:${id}`,
    (database) => listOpenInsights(database, { now: Date.now(), meetingId: id }),
    ['meetings', 'memory'],
  ).data;
  const seriesId = meeting?.seriesId ?? null;
  const series = useDbQuery(
    `series:${seriesId}`,
    (database) => (seriesId ? getSeriesMeetings(database, seriesId) : Promise.resolve([])),
    ['meetings'],
  ).data;
  // Loaded up front: "Who's who" shows a few lines from each voice.
  const transcript = useDbQuery(`transcript:${id}`, (database) => getTranscript(database, id), ['meetings']);
  const people = useDbQuery(`people:${id}`, (database) => listPeopleInMeeting(database, id), ['meetings', 'memory']).data;
  const settings = useSettings();

  if (meetingQuery.status === 'loading') {
    return <ActivityIndicator style={styles.loading} />;
  }
  if (!meeting) {
    return (
      <Screen insetTop={false}>
        <Banner tone="error" message="This meeting no longer exists." />
      </Screen>
    );
  }

  const busy = isBusy(meeting.status) || isProcessing(meeting.id);
  const detail = meeting.detail;
  const hasAudio = recordingExists(meeting.audioUri);
  const seriesOthers = (series ?? []).filter((entry) => entry.id !== meeting.id);
  const relatedOutsideSeries = (related ?? []).filter((entry) => !seriesOthers.some((other) => other.id === entry.id));
  const voices = summarizeSpeakers(transcript.data?.segments ?? []);
  const waiting = new Map<string, number>();
  for (const item of items ?? []) {
    if (item.ownerSpeaker && !item.owner && item.status === 'open') {
      waiting.set(item.ownerSpeaker, (waiting.get(item.ownerSpeaker) ?? 0) + 1);
    }
  }
  const play = hasAudio ? (seconds: number) => setSeekRequest({ seconds, nonce: Date.now() }) : undefined;

  const share = () =>
    void Share.share({ title: meeting.title, message: minutesToMarkdown(meeting, items ?? [], events ?? []) }).catch(
      () => undefined,
    );
  const clashingIds = new Set((insights ?? []).flatMap((insight) => [insight.first.id, insight.second.id]));

  const regenerate = () =>
    Alert.alert(
      'Regenerate minutes?',
      'The transcript is reused (no new transcription cost). Action items and plans from this meeting will be recreated.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Regenerate', onPress: () => startProcessing(db, meeting.id) },
      ],
    );

  const remove = () =>
    Alert.alert('Delete meeting?', 'Minutes, transcript, audio and follow-ups will be deleted permanently.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const audioUri = await deleteMeeting(db, meeting.id);
          deleteRecording(audioUri);
          router.back();
        },
      },
    ]);

  const saveTitle = async () => {
    const title = renaming?.trim();
    if (title && title !== meeting.title) await renameMeeting(db, meeting.id, title);
    setRenaming(null);
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: '',
          headerRight: () =>
            detail ? <Button compact variant="ghost" icon="share" label="Share" onPress={share} /> : null,
        }}
      />
      <Screen insetTop={false}>
        {renaming !== null ? (
          <View style={styles.rename}>
            <TextField value={renaming} onChangeText={setRenaming} autoFocus onSubmitEditing={() => void saveTitle()} />
            <View style={styles.row}>
              <Button compact label="Save" onPress={() => void saveTitle()} />
              <Button compact variant="ghost" label="Cancel" onPress={() => setRenaming(null)} />
            </View>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Rename this meeting"
            onLongPress={() => setRenaming(meeting.title)}>
            <ThemedText type="title">{meeting.title}</ThemedText>
          </Pressable>
        )}
        <ThemedText type="small" themeColor="textSecondary">
          {formatMeetingDate(meeting.createdAt)} · {formatDuration(meeting.durationMs)}
        </ThemedText>
        <ChipRow labels={meeting.topics} />

        {busy ? <Banner tone="progress" message={STATUS_LABELS[meeting.status]} /> : null}
        {!busy && meeting.status === 'failed' ? (
          <Banner
            tone="error"
            message={meeting.error ?? 'Processing failed.'}
            action={<Button compact label="Retry" icon="retry" onPress={() => startProcessing(db, meeting.id)} />}
          />
        ) : null}
        {!busy && meeting.status === 'recorded' ? (
          <Banner
            tone="info"
            message="This recording hasn't been processed yet."
            action={<Button compact label="Process now" icon="sparkles" onPress={() => startProcessing(db, meeting.id)} />}
          />
        ) : null}

        {hasAudio && meeting.audioUri ? <AudioPlayer uri={meeting.audioUri} seekRequest={seekRequest} /> : null}

        {meeting.summary ? (
          <Section title="Summary">
            <ThemedText selectable>{meeting.summary}</ThemedText>
            {meeting.continuityNotes ? (
              <ThemedText type="small" themeColor="textSecondary">
                ↳ {meeting.continuityNotes}
              </ThemedText>
            ) : null}
          </Section>
        ) : null}

        {insights && insights.length > 0 ? (
          <Section title="Heads-up">
            {insights.map((insight) => (
              <InsightCard key={insight.id} insight={insight} />
            ))}
          </Section>
        ) : null}

        {detail && detail.keyPoints.length > 0 ? (
          <Section title="Key points">
            <KeyPointList
              points={detail.keyPoints}
              onSeek={hasAudio ? (seconds) => setSeekRequest({ seconds, nonce: Date.now() }) : undefined}
            />
          </Section>
        ) : null}

        {items && items.length > 0 ? (
          <Section title="Follow-ups">
            <Card>
              {items.map((item) => (
                <ActionItemRow key={item.id} item={item} />
              ))}
            </Card>
          </Section>
        ) : null}

        {detail && voices.length > 0 ? (
          <Section title="Who's speaking">
            <ThemedText type="small" themeColor="textSecondary">
              Speech to text tells voices apart but not who they are. Tap a voice to say who it is.
            </ThemedText>
            <SpeakerList
              meetingId={meeting.id}
              voices={voices}
              answers={meeting.speakers}
              suggestions={detail.participants}
              people={people ?? []}
              ownerName={settings.ownerName}
              waiting={waiting}
              onPlay={play}
            />
          </Section>
        ) : null}

        {events && events.length > 0 ? (
          <Section title="Schedule">
            <Card>
              {events.map((event) => (
                <EventRow key={event.id} event={event} clash={clashingIds.has(event.id)} />
              ))}
            </Card>
          </Section>
        ) : null}

        {resolved && resolved.length > 0 ? (
          <Section title="Closed from earlier meetings">
            <Card>
              {resolved.map((item) => (
                <ActionItemRow key={item.id} item={item} showMeeting />
              ))}
            </Card>
          </Section>
        ) : null}

        {detail && detail.decisions.length > 0 ? (
          <Section title="Decisions">
            {detail.decisions.map((decision) => (
              <ThemedText key={decision}>• {decision}</ThemedText>
            ))}
          </Section>
        ) : null}

        {detail && detail.openQuestions.length > 0 ? (
          <Section title="Open questions">
            {detail.openQuestions.map((question) => (
              <ThemedText key={question}>? {question}</ThemedText>
            ))}
          </Section>
        ) : null}

        {seriesOthers.length > 0 ? (
          <Section title={`In this series (${seriesOthers.length + 1})`}>
            <Card>
              {seriesOthers.map((entry) => (
                <MeetingLink key={entry.id} id={entry.id} title={entry.title} subtitle={formatMeetingDate(entry.createdAt)} />
              ))}
            </Card>
          </Section>
        ) : null}

        {relatedOutsideSeries.length > 0 ? (
          <Section title="Related meetings">
            <Card>
              {relatedOutsideSeries.map((entry) => (
                <MeetingLink
                  key={entry.id}
                  id={entry.id}
                  title={entry.title}
                  subtitle={`${formatMeetingDate(entry.createdAt)} · ${Math.round(entry.score * 100)}% match`}
                />
              ))}
            </Card>
          </Section>
        ) : null}

        {meeting.status === 'ready' || meeting.status === 'failed' ? (
          <Section title="Transcript">
            {showTranscript ? (
              transcript.data ? (
                <TranscriptView
                  segments={transcript.data.segments}
                  speakers={meeting.speakers}
                  highlightTimes={(detail?.keyPoints ?? []).flatMap((point) =>
                    point.importance === 'high' && point.at !== null ? [point.at] : [],
                  )}
                />
              ) : transcript.status === 'loading' ? (
                <ActivityIndicator />
              ) : (
                <ThemedText type="small" themeColor="textSecondary">
                  No transcript stored for this meeting.
                </ThemedText>
              )
            ) : (
              <Button variant="secondary" compact label="Show transcript" onPress={() => setShowTranscript(true)} />
            )}
          </Section>
        ) : null}

        <UsageFooter meeting={meeting} />

        <View style={styles.actions}>
          {!busy && detail ? <Button variant="secondary" compact icon="retry" label="Regenerate" onPress={regenerate} /> : null}
          {!busy ? <Button variant="secondary" compact icon="edit" label="Rename" onPress={() => setRenaming(meeting.title)} /> : null}
          {!busy ? <Button variant="danger" compact icon="trash" label="Delete" onPress={remove} /> : null}
        </View>
      </Screen>
    </>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: Spacing.six },
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: Spacing.two },
  rename: { gap: Spacing.two },
  link: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
});
