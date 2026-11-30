import type { SQLiteDatabase } from 'expo-sqlite';

import { MEMORY } from '@/config/constants';
import { listOpenItemsForMeetings } from '@/data/action-items-repo';
import {
  getMeeting,
  getTranscript,
  listTopTopics,
  saveMinutes,
  saveTranscript,
  setMeetingAudio,
  setMeetingStatus,
} from '@/data/meetings-repo';
import { getSecret, type SecretName } from '@/data/secrets';
import { getSettings } from '@/data/settings-repo';
import { AppError, toUserMessage } from '@/lib/errors';
import { deleteRecording } from '@/services/audio/storage';
import { generateMinutes } from '@/services/llm/minutes';
import { resolveLlmTarget } from '@/services/llm/target';
import { memoryTextFromMinutes } from '@/services/memory/memory-text';
import { findCandidateMeetings, toSimilarityDoc } from '@/services/memory/retrieval';
import { decideLinks, normalizeParticipantNames } from '@/services/memory/similarity';
import { compactTranscript } from '@/services/memory/transcript';
import { buildTermVector } from '@/services/memory/vectors';
import { getTranscriptionProvider } from '@/services/transcription';

const inFlight = new Set<string>();

export function isProcessing(meetingId: string): boolean {
  return inFlight.has(meetingId);
}

async function requireSecret(name: SecretName, label: string): Promise<string> {
  const value = await getSecret(name);
  if (!value) throw new AppError('missing_api_key', `Add your ${label} API key in Settings, then tap Retry.`);
  return value;
}

/**
 * Runs a meeting through the full pipeline. Each stage is resumable: an
 * existing transcript is reused, so a failed summarization never pays for
 * transcription twice. Failures are recorded on the meeting, not thrown.
 */
export async function processMeeting(db: SQLiteDatabase, meetingId: string): Promise<void> {
  if (inFlight.has(meetingId)) return;
  inFlight.add(meetingId);

  try {
    const meeting = await getMeeting(db, meetingId);
    if (!meeting) return;
    const settings = await getSettings(db);

    // 1. Speech to text (skipped when a transcript already exists).
    let transcript = await getTranscript(db, meetingId);
    if (!transcript) {
      if (!meeting.audioUri) throw new AppError('audio_missing', 'This meeting has no audio to transcribe.');
      const provider = getTranscriptionProvider(settings.transcriptionProvider);
      const sttKey = await requireSecret(
        settings.transcriptionProvider,
        settings.transcriptionProvider === 'deepgram' ? 'Deepgram' : 'OpenAI',
      );
      await setMeetingStatus(db, meetingId, 'transcribing');
      transcript = await provider.transcribe(meeting.audioUri, sttKey, { language: settings.language });
      if (transcript.segments.length === 0) {
        throw new AppError('empty_transcript', 'No speech was detected in this recording.');
      }
      await saveTranscript(db, meetingId, transcript);
    }

    // 2. Recall related memories locally (zero tokens), then summarize.
    const llm = await resolveLlmTarget(db, settings);
    await setMeetingStatus(db, meetingId, 'summarizing');
    const compact = compactTranscript(transcript.segments);
    const { candidates, index } = await findCandidateMeetings(db, meetingId, compact);
    const [openItems, existingTopics] = await Promise.all([
      listOpenItemsForMeetings(
        db,
        candidates.map((candidate) => candidate.id),
        MEMORY.maxOpenItemsInPrompt,
      ),
      listTopTopics(db, MEMORY.topicVocabularySize),
    ]);

    const result = await generateMinutes(
      {
        meetingDate: meeting.createdAt,
        durationMs: meeting.durationMs,
        userTitle: meeting.titleLocked ? meeting.title : null,
        transcript: compact,
        existingTopics,
        relatedMeetings: candidates,
        openActionItems: openItems,
      },
      llm,
    );

    // 3. Index the new memory and link it to similar meetings / a series.
    const vector = buildTermVector(memoryTextFromMinutes(result.minutes));
    const decision = decideLinks(
      {
        id: meetingId,
        vector,
        topics: result.minutes.topics,
        participants: normalizeParticipantNames(result.minutes.participants.map((participant) => participant.name)),
      },
      index.map(toSimilarityDoc),
      new Set(result.minutes.relatedMeetingIds),
    );
    const seriesRoot = decision.joinSeriesOf ? index.find((entry) => entry.id === decision.joinSeriesOf) : undefined;
    const seriesId = seriesRoot ? (seriesRoot.seriesId ?? seriesRoot.id) : (meeting.seriesId ?? meetingId);

    await saveMinutes(db, {
      meetingId,
      minutes: result.minutes,
      vector,
      links: decision.links,
      seriesId,
      seriesRootId: seriesRoot && !seriesRoot.seriesId ? seriesRoot.id : null,
      model: result.model,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
    });

    // 4. Free storage: audio is only needed until the transcript exists.
    if (!settings.keepAudio && meeting.audioUri) {
      deleteRecording(meeting.audioUri);
      await setMeetingAudio(db, meetingId, null);
    }
  } catch (error) {
    if (__DEV__) console.warn(`Processing meeting ${meetingId} failed`, error);
    await setMeetingStatus(db, meetingId, 'failed', toUserMessage(error)).catch(() => undefined);
  } finally {
    inFlight.delete(meetingId);
  }
}

/** Fire-and-forget helper for UI handlers. */
export function startProcessing(db: SQLiteDatabase, meetingId: string): void {
  void processMeeting(db, meetingId);
}
