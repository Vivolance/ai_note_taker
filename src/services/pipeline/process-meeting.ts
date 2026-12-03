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
import { listActiveEvents, listEntityIdsForMeetings, listKnownEntities } from '@/data/memory-repo';
import { getSecret, type SecretName } from '@/data/secrets';
import { getSettings } from '@/data/settings-repo';
import { AppError, toUserMessage } from '@/lib/errors';
import { deleteRecording } from '@/services/audio/storage';
import { generateMinutes } from '@/services/llm/minutes';
import { resolveLlmTarget } from '@/services/llm/target';
import { selectEntitiesForPrompt } from '@/services/memory/entities';
import { buildMeetingMemory } from '@/services/memory/meeting-memory';
import { memoryTextFromMinutes } from '@/services/memory/memory-text';
import { findCandidateMeetings, toSimilarityDoc } from '@/services/memory/retrieval';
import { selectEventsForPrompt } from '@/services/memory/schedule';
import { decideLinks, normalizeParticipantNames } from '@/services/memory/similarity';
import { compactTranscript } from '@/services/memory/transcript';
import { buildTermVector } from '@/services/memory/vectors';
import { getTranscriptionProvider } from '@/services/transcription';

import { detectScheduleConflicts, explainConflicts } from './schedule-check';

const DAY_MS = 24 * 60 * 60 * 1000;
const inFlight = new Set<string>();

/** Whether any meeting is being processed right now (a restore must wait for it). */
export function isAnyProcessing(): boolean {
  return inFlight.size > 0;
}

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
    const candidateIds = candidates.map((candidate) => candidate.id);
    const [openItems, existingTopics, knownEntities, relatedEntityIds, upcoming] = await Promise.all([
      listOpenItemsForMeetings(db, candidateIds, MEMORY.maxOpenItemsInPrompt),
      listTopTopics(db, MEMORY.topicVocabularySize),
      listKnownEntities(db),
      listEntityIdsForMeetings(db, candidateIds),
      listActiveEvents(db, {
        from: meeting.createdAt,
        to: meeting.createdAt + MEMORY.upcomingEventDays * DAY_MS,
        excludeMeetingId: meetingId,
      }),
    ]);
    // Only the people and plans this meeting likely refers to, picked locally, so the prompt stays small.
    const promptEntities = selectEntitiesForPrompt(knownEntities, compact, relatedEntityIds, MEMORY.entitiesInPrompt);
    const promptEvents = selectEventsForPrompt(
      upcoming,
      new Set(promptEntities.map((entity) => entity.id)),
      MEMORY.eventsInPrompt,
    );

    const result = await generateMinutes(
      {
        meetingDate: meeting.createdAt,
        durationMs: meeting.durationMs,
        userTitle: meeting.titleLocked ? meeting.title : null,
        ownerName: settings.ownerName.trim() || null,
        speakers: meeting.speakers,
        transcript: compact,
        existingTopics,
        relatedMeetings: candidates,
        openActionItems: openItems,
        knownEntities: promptEntities,
        upcomingEvents: promptEvents,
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
      memory: buildMeetingMemory(result.minutes, knownEntities),
    });

    // 4. Free storage: audio is only needed until the transcript exists.
    if (!settings.keepAudio && meeting.audioUri) {
      deleteRecording(meeting.audioUri);
      await setMeetingAudio(db, meetingId, null);
    }

    // 5. Check this meeting's plans against all others. The minutes are saved
    // already, so a failure here never fails the meeting.
    try {
      const newClashes = await detectScheduleConflicts(db, meetingId, Date.now());
      if (newClashes.length > 0) await explainConflicts(db, meetingId, newClashes, llm);
    } catch (scheduleError) {
      if (__DEV__) console.warn(`Schedule check for meeting ${meetingId} failed`, scheduleError);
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
