import type { SQLiteDatabase } from 'expo-sqlite';
import { z } from 'zod';

import type {
  Meeting,
  MeetingListItem,
  MeetingStatus,
  MinutesDetail,
  RelatedMeeting,
  SpeakerAnswer,
  SpeakerAnswers,
  TermVector,
  Transcript,
} from '@/domain/types';
import { newId } from '@/lib/id';
import { resolveOwner } from '@/lib/speakers';
import type { AskContextMeeting, NormalizedMinutes } from '@/services/llm/prompts';
import type { MeetingMemory } from '@/services/memory/meeting-memory';
import { containsCjk, toFtsQuery } from '@/services/memory/text';
import { parseTermVector } from '@/services/memory/vectors';

import { notifyChange } from './events';
import { pruneOrphanEntities, writeMeetingMemory } from './memory-repo';

interface MeetingRow {
  id: string;
  title: string;
  title_locked: number;
  created_at: number;
  duration_ms: number;
  status: MeetingStatus;
  error: string | null;
  audio_uri: string | null;
  summary: string | null;
  digest: string | null;
  continuity_notes: string | null;
  minutes_json: string | null;
  series_id: string | null;
  term_vector: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  speakers_json: string | null;
  updated_at: number;
  topics: string | null;
}

const MinutesDetailSchema = z.object({
  keyPoints: z.array(
    z.object({ text: z.string(), importance: z.enum(['high', 'medium', 'low']), at: z.number().nullable() }),
  ),
  decisions: z.array(z.string()),
  openQuestions: z.array(z.string()),
  participants: z.array(
    // Minutes saved before suggestions carried their evidence have none.
    z.object({ speakerLabel: z.string().nullable(), name: z.string(), evidence: z.string().nullable().default(null) }),
  ),
});

const SpeakerAnswersSchema = z.record(z.string(), z.object({ name: z.string(), isMe: z.boolean() }));

function parseSpeakers(json: string | null): SpeakerAnswers {
  if (!json) return {};
  try {
    const result = SpeakerAnswersSchema.safeParse(JSON.parse(json));
    return result.success ? result.data : {};
  } catch {
    return {};
  }
}

const TranscriptSegmentsSchema = z.array(
  z.object({ start: z.number(), end: z.number(), speaker: z.string().nullable(), text: z.string() }),
);

const TOPICS_COLUMN = `(SELECT group_concat(topic, '|') FROM meeting_topics t WHERE t.meeting_id = m.id) AS topics`;

function parseDetail(json: string | null): MinutesDetail | null {
  if (!json) return null;
  try {
    const result = MinutesDetailSchema.safeParse(JSON.parse(json));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

const splitTopics = (value: string | null) => (value ? value.split('|').filter(Boolean) : []);

function toMeeting(row: MeetingRow): Meeting {
  return {
    id: row.id,
    title: row.title,
    titleLocked: row.title_locked === 1,
    createdAt: row.created_at,
    durationMs: row.duration_ms,
    status: row.status,
    error: row.error,
    audioUri: row.audio_uri,
    summary: row.summary,
    digest: row.digest,
    continuityNotes: row.continuity_notes,
    detail: parseDetail(row.minutes_json),
    seriesId: row.series_id,
    topics: splitTopics(row.topics),
    model: row.model,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    speakers: parseSpeakers(row.speakers_json),
    updatedAt: row.updated_at,
  };
}

export interface NewMeeting {
  id: string;
  title: string;
  titleLocked: boolean;
  createdAt: number;
  durationMs: number;
  audioUri: string;
}

export async function createMeeting(db: SQLiteDatabase, input: NewMeeting): Promise<void> {
  await db.runAsync(
    `INSERT INTO meetings (id, title, title_locked, created_at, duration_ms, status, audio_uri, updated_at)
     VALUES (?, ?, ?, ?, ?, 'recorded', ?, ?)`,
    input.id,
    input.title,
    input.titleLocked ? 1 : 0,
    input.createdAt,
    input.durationMs,
    input.audioUri,
    Date.now(),
  );
  notifyChange('meetings');
}

export async function getMeeting(db: SQLiteDatabase, id: string): Promise<Meeting | null> {
  const row = await db.getFirstAsync<MeetingRow>(`SELECT m.*, ${TOPICS_COLUMN} FROM meetings m WHERE m.id = ?`, id);
  return row ? toMeeting(row) : null;
}

type ListRow = Pick<
  MeetingRow,
  'id' | 'title' | 'created_at' | 'duration_ms' | 'status' | 'summary' | 'series_id' | 'topics'
> & { open_actions: number };

const LIST_COLUMNS = `m.id, m.title, m.created_at, m.duration_ms, m.status, m.summary, m.series_id, ${TOPICS_COLUMN},
  (SELECT COUNT(*) FROM action_items a WHERE a.meeting_id = m.id AND a.status = 'open') AS open_actions`;

export async function listMeetings(db: SQLiteDatabase, search = '', limit = 200): Promise<MeetingListItem[]> {
  const term = search.trim();
  let rows: ListRow[];

  if (!term) {
    rows = await db.getAllAsync<ListRow>(`SELECT ${LIST_COLUMNS} FROM meetings m ORDER BY m.created_at DESC LIMIT ?`, limit);
  } else if (containsCjk(term)) {
    // FTS5's unicode61 tokenizer does not segment CJK text, so use substring matching.
    const like = `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    rows = await db.getAllAsync<ListRow>(
      `SELECT ${LIST_COLUMNS} FROM meetings m
        WHERE m.title LIKE ? ESCAPE '\\' OR m.summary LIKE ? ESCAPE '\\' OR m.digest LIKE ? ESCAPE '\\'
        ORDER BY m.created_at DESC LIMIT ?`,
      like,
      like,
      like,
      limit,
    );
  } else {
    const query = toFtsQuery(term, 'all');
    if (!query) return [];
    rows = await db.getAllAsync<ListRow>(
      `SELECT ${LIST_COLUMNS} FROM meeting_search JOIN meetings m ON m.id = meeting_search.meeting_id
        WHERE meeting_search MATCH ? ORDER BY bm25(meeting_search) LIMIT ?`,
      query,
      limit,
    );
  }

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    durationMs: row.duration_ms,
    status: row.status,
    summary: row.summary,
    seriesId: row.series_id,
    topics: splitTopics(row.topics),
    openActionCount: row.open_actions,
  }));
}

export async function setMeetingStatus(
  db: SQLiteDatabase,
  id: string,
  status: MeetingStatus,
  error: string | null = null,
): Promise<void> {
  await db.runAsync('UPDATE meetings SET status = ?, error = ?, updated_at = ? WHERE id = ?', status, error, Date.now(), id);
  notifyChange('meetings');
}

export async function renameMeeting(db: SQLiteDatabase, id: string, title: string): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE meetings SET title = ?, title_locked = 1, updated_at = ? WHERE id = ?', title, Date.now(), id);
    await db.runAsync('UPDATE meeting_search SET title = ? WHERE meeting_id = ?', title, id);
  });
  notifyChange('meetings', 'action_items');
}

export async function setMeetingAudio(db: SQLiteDatabase, id: string, audioUri: string | null): Promise<void> {
  await db.runAsync('UPDATE meetings SET audio_uri = ?, updated_at = ? WHERE id = ?', audioUri, Date.now(), id);
  notifyChange('meetings');
}

/** Deletes a meeting and everything derived from it. Returns its audio URI so the caller can delete the file. */
export async function deleteMeeting(db: SQLiteDatabase, id: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ audio_uri: string | null }>('SELECT audio_uri FROM meetings WHERE id = ?', id);
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync('DELETE FROM meeting_search WHERE meeting_id = ?', id);
    await txn.runAsync('DELETE FROM meetings WHERE id = ?', id);
    // Its plans and mentions are gone (cascade); drop people no other meeting mentions.
    await pruneOrphanEntities(txn);
  });
  notifyChange('meetings', 'action_items', 'memory');
  return row?.audio_uri ?? null;
}

export async function getTranscript(db: SQLiteDatabase, meetingId: string): Promise<Transcript | null> {
  const row = await db.getFirstAsync<{ provider: Transcript['provider']; language: string | null; segments_json: string }>(
    'SELECT provider, language, segments_json FROM transcripts WHERE meeting_id = ?',
    meetingId,
  );
  if (!row) return null;
  try {
    const segments = TranscriptSegmentsSchema.parse(JSON.parse(row.segments_json));
    return { provider: row.provider, language: row.language, segments };
  } catch {
    return null;
  }
}

export async function saveTranscript(db: SQLiteDatabase, meetingId: string, transcript: Transcript): Promise<void> {
  await db.runAsync(
    `INSERT INTO transcripts (meeting_id, provider, language, segments_json, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (meeting_id) DO UPDATE SET provider = excluded.provider, language = excluded.language,
       segments_json = excluded.segments_json, created_at = excluded.created_at`,
    meetingId,
    transcript.provider,
    transcript.language,
    JSON.stringify(transcript.segments),
    Date.now(),
  );
}

export async function listTopTopics(db: SQLiteDatabase, limit: number): Promise<string[]> {
  const rows = await db.getAllAsync<{ topic: string }>(
    'SELECT topic, COUNT(*) AS uses FROM meeting_topics GROUP BY topic ORDER BY uses DESC, topic ASC LIMIT ?',
    limit,
  );
  return rows.map((row) => row.topic);
}

export interface MemoryIndexEntry {
  id: string;
  title: string;
  createdAt: number;
  digest: string | null;
  seriesId: string | null;
  vector: TermVector;
  topics: string[];
  participants: string[];
}

/** Everything the similarity engine needs about every processed meeting, and nothing more. */
export async function listMemoryIndex(db: SQLiteDatabase): Promise<MemoryIndexEntry[]> {
  const rows = await db.getAllAsync<
    Pick<MeetingRow, 'id' | 'title' | 'created_at' | 'digest' | 'series_id' | 'term_vector' | 'minutes_json' | 'topics'>
  >(
    `SELECT m.id, m.title, m.created_at, m.digest, m.series_id, m.term_vector, m.minutes_json, ${TOPICS_COLUMN}
       FROM meetings m WHERE m.status = 'ready' ORDER BY m.created_at DESC`,
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    digest: row.digest,
    seriesId: row.series_id,
    vector: parseTermVector(row.term_vector),
    topics: splitTopics(row.topics),
    participants: parseDetail(row.minutes_json)?.participants.map((participant) => participant.name) ?? [],
  }));
}

export async function getRelatedMeetings(db: SQLiteDatabase, id: string): Promise<RelatedMeeting[]> {
  const rows = await db.getAllAsync<{ id: string; title: string; created_at: number; score: number }>(
    `SELECT m.id, m.title, m.created_at, l.score FROM meeting_links l JOIN meetings m ON m.id = l.related_id
      WHERE l.meeting_id = ? ORDER BY l.score DESC`,
    id,
  );
  return rows.map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at, score: row.score }));
}

export async function getSeriesMeetings(
  db: SQLiteDatabase,
  seriesId: string,
): Promise<{ id: string; title: string; createdAt: number }[]> {
  const rows = await db.getAllAsync<{ id: string; title: string; created_at: number }>(
    'SELECT id, title, created_at FROM meetings WHERE series_id = ? ORDER BY created_at ASC',
    seriesId,
  );
  return rows.map((row) => ({ id: row.id, title: row.title, createdAt: row.created_at }));
}

export interface SaveMinutesInput {
  meetingId: string;
  minutes: NormalizedMinutes;
  vector: TermVector;
  links: readonly { id: string; score: number }[];
  seriesId: string;
  /** When joining an existing series whose root has no series id yet. */
  seriesRootId: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** People and plans for the memory layer. */
  memory?: MeetingMemory;
}

/** Persists generated minutes and all derived memory in one atomic transaction. */
export async function saveMinutes(db: SQLiteDatabase, input: SaveMinutesInput): Promise<void> {
  const { meetingId, minutes } = input;
  const now = Date.now();
  const detail: MinutesDetail = {
    keyPoints: minutes.keyPoints,
    decisions: minutes.decisions,
    openQuestions: minutes.openQuestions,
    participants: minutes.participants,
  };

  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      `UPDATE meetings SET
         title = CASE WHEN title_locked = 1 THEN title ELSE ? END,
         summary = ?, digest = ?, continuity_notes = ?, minutes_json = ?, series_id = ?, term_vector = ?,
         model = ?, input_tokens = ?, output_tokens = ?, status = 'ready', error = NULL, updated_at = ?
       WHERE id = ?`,
      minutes.title,
      minutes.summary,
      minutes.digest,
      minutes.continuityNotes,
      JSON.stringify(detail),
      input.seriesId,
      JSON.stringify(input.vector),
      input.model,
      input.inputTokens,
      input.outputTokens,
      now,
      meetingId,
    );

    if (input.seriesRootId) {
      await txn.runAsync(
        'UPDATE meetings SET series_id = ? WHERE id = ? AND series_id IS NULL',
        input.seriesId,
        input.seriesRootId,
      );
    }

    // Regenerating replaces this meeting's own action items. Voices the user already named keep their names.
    const answers = parseSpeakers(
      (await txn.getFirstAsync<{ speakers_json: string | null }>('SELECT speakers_json FROM meetings WHERE id = ?', meetingId))
        ?.speakers_json ?? null,
    );
    await txn.runAsync('DELETE FROM action_items WHERE meeting_id = ?', meetingId);
    for (const item of minutes.actionItems) {
      await txn.runAsync(
        `INSERT INTO action_items (id, meeting_id, text, owner, owner_speaker, due_date, priority, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
        newId(),
        meetingId,
        item.text,
        resolveOwner(item.owner, item.ownerSpeaker, answers),
        item.ownerSpeaker,
        item.dueDate,
        item.priority,
        now,
        now,
      );
    }

    // Close earlier follow-ups that this meeting showed were completed.
    for (const itemId of minutes.resolvedActionItemIds) {
      await txn.runAsync(
        `UPDATE action_items SET status = 'done', completed_at = ?, updated_at = ?, resolved_by_meeting_id = ?
          WHERE id = ? AND status = 'open' AND meeting_id != ?`,
        now,
        now,
        meetingId,
        itemId,
        meetingId,
      );
    }

    await txn.runAsync('DELETE FROM meeting_topics WHERE meeting_id = ?', meetingId);
    for (const topic of minutes.topics) {
      await txn.runAsync('INSERT OR IGNORE INTO meeting_topics (meeting_id, topic) VALUES (?, ?)', meetingId, topic);
    }

    // Links are symmetric and stored in both directions for simple lookups.
    await txn.runAsync('DELETE FROM meeting_links WHERE meeting_id = ? OR related_id = ?', meetingId, meetingId);
    for (const link of input.links) {
      await txn.runAsync(
        'INSERT OR REPLACE INTO meeting_links (meeting_id, related_id, score) VALUES (?, ?, ?), (?, ?, ?)',
        meetingId,
        link.id,
        link.score,
        link.id,
        meetingId,
        link.score,
      );
    }

    const searchBody = [
      minutes.summary,
      minutes.digest,
      ...minutes.keyPoints.map((point) => point.text),
      ...minutes.decisions,
      ...minutes.actionItems.map((item) => item.text),
      minutes.topics.join(' '),
      minutes.participants.map((participant) => participant.name).join(' '),
    ].join('\n');
    await txn.runAsync('DELETE FROM meeting_search WHERE meeting_id = ?', meetingId);
    await txn.runAsync(
      'INSERT INTO meeting_search (meeting_id, title, body) SELECT id, title, ? FROM meetings WHERE id = ?',
      searchBody,
      meetingId,
    );

    if (input.memory) await writeMeetingMemory(txn, meetingId, input.memory, now);
  });

  notifyChange('meetings', 'action_items', 'memory');
}

/**
 * Records who a voice is ("Who's who"), or forgets it with null. Tasks that
 * voice took on get that name as their owner at once; no model call is needed.
 * Several labels may get the same name: voice separation sometimes splits one
 * person in two.
 */
export async function setSpeakerAnswer(
  db: SQLiteDatabase,
  meetingId: string,
  label: string,
  answer: SpeakerAnswer | null,
): Promise<void> {
  const now = Date.now();
  await db.withExclusiveTransactionAsync(async (txn) => {
    const row = await txn.getFirstAsync<{ speakers_json: string | null }>('SELECT speakers_json FROM meetings WHERE id = ?', meetingId);
    if (!row) return;
    const speakers: Record<string, SpeakerAnswer> = { ...parseSpeakers(row.speakers_json) };
    if (answer) speakers[label] = answer;
    else delete speakers[label];
    await txn.runAsync('UPDATE meetings SET speakers_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(speakers), now, meetingId);
    await txn.runAsync(
      'UPDATE action_items SET owner = ?, updated_at = ? WHERE meeting_id = ? AND owner_speaker = ?',
      answer?.name ?? null,
      now,
      meetingId,
      label,
    );
  });
  notifyChange('meetings', 'action_items');
}

/** Adds tokens spent after the minutes (e.g. explaining a clash) to the meeting's usage. */
export async function addMeetingUsage(db: SQLiteDatabase, id: string, inputTokens: number, outputTokens: number): Promise<void> {
  await db.runAsync(
    `UPDATE meetings SET input_tokens = COALESCE(input_tokens, 0) + ?, output_tokens = COALESCE(output_tokens, 0) + ?,
       updated_at = ? WHERE id = ?`,
    inputTokens,
    outputTokens,
    Date.now(),
    id,
  );
  notifyChange('meetings');
}

export async function searchMeetingIds(db: SQLiteDatabase, ftsQuery: string, limit: number): Promise<string[]> {
  const rows = await db.getAllAsync<{ meeting_id: string }>(
    'SELECT meeting_id FROM meeting_search WHERE meeting_search MATCH ? ORDER BY bm25(meeting_search) LIMIT ?',
    ftsQuery,
    limit,
  );
  return rows.map((row) => row.meeting_id);
}

export async function listRecentReadyMeetingIds(db: SQLiteDatabase, limit: number): Promise<string[]> {
  const rows = await db.getAllAsync<{ id: string }>(
    "SELECT id FROM meetings WHERE status = 'ready' ORDER BY created_at DESC LIMIT ?",
    limit,
  );
  return rows.map((row) => row.id);
}

/** Loads the compact memory of the given meetings, preserving the order of `ids`. */
export async function getAskContext(db: SQLiteDatabase, ids: readonly string[]): Promise<AskContextMeeting[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await db.getAllAsync<
    Pick<MeetingRow, 'id' | 'title' | 'created_at' | 'digest' | 'summary' | 'minutes_json'> & { open_items: string | null }
  >(
    `SELECT m.id, m.title, m.created_at, m.digest, m.summary, m.minutes_json,
            (SELECT group_concat(a.text || CASE WHEN a.owner IS NULL THEN '' ELSE ' (' || a.owner || ')' END, char(10))
               FROM action_items a WHERE a.meeting_id = m.id AND a.status = 'open') AS open_items
       FROM meetings m WHERE m.id IN (${placeholders}) AND m.status = 'ready'`,
    ...ids,
  );
  const byId = new Map(rows.map((row) => [row.id, row]));

  return ids.flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    const detail = parseDetail(row.minutes_json);
    return [
      {
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        digest: row.digest,
        summary: row.summary,
        // Only the more important points, to keep each question cheap.
        keyPoints: (detail?.keyPoints ?? [])
          .filter((point) => point.importance !== 'low')
          .slice(0, 8)
          .map((point) => point.text),
        decisions: detail?.decisions ?? [],
        openActionItems: row.open_items ? row.open_items.split('\n') : [],
      },
    ];
  });
}

/** Audio files that are safe to delete because the meeting already has a transcript. */
export async function listDeletableAudio(db: SQLiteDatabase): Promise<{ id: string; audioUri: string }[]> {
  const rows = await db.getAllAsync<{ id: string; audio_uri: string }>(
    `SELECT m.id, m.audio_uri FROM meetings m JOIN transcripts t ON t.meeting_id = m.id
      WHERE m.audio_uri IS NOT NULL AND m.status NOT IN ('transcribing', 'summarizing')`,
  );
  return rows.map((row) => ({ id: row.id, audioUri: row.audio_uri }));
}

export async function getStorageStats(db: SQLiteDatabase): Promise<{ meetingCount: number; transcriptBytes: number }> {
  const row = await db.getFirstAsync<{ meetings: number; transcript_bytes: number | null }>(
    `SELECT (SELECT COUNT(*) FROM meetings) AS meetings,
            (SELECT SUM(LENGTH(segments_json)) FROM transcripts) AS transcript_bytes`,
  );
  return { meetingCount: row?.meetings ?? 0, transcriptBytes: row?.transcript_bytes ?? 0 };
}
