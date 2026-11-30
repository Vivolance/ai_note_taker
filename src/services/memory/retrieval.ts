import type { SQLiteDatabase } from 'expo-sqlite';

import { MEMORY } from '@/config/constants';
import { listMemoryIndex, listRecentReadyMeetingIds, type MemoryIndexEntry, searchMeetingIds } from '@/data/meetings-repo';

import { normalizeParticipantNames, rankBySimilarity, reciprocalRankFusion, type SimilarityDoc } from './similarity';
import { toFtsQuery } from './text';
import { buildTermVector } from './vectors';

export function toSimilarityDoc(entry: MemoryIndexEntry): SimilarityDoc {
  return {
    id: entry.id,
    vector: entry.vector,
    topics: entry.topics,
    participants: normalizeParticipantNames(entry.participants),
  };
}

/**
 * Before summarizing, find the few earlier meetings this transcript most
 * likely continues. Only their ~60-word digests are sent to Claude, which is
 * how memory is correlated without re-sending old transcripts.
 */
export async function findCandidateMeetings(
  db: SQLiteDatabase,
  meetingId: string,
  transcriptText: string,
): Promise<{ candidates: MemoryIndexEntry[]; index: MemoryIndexEntry[] }> {
  const index = (await listMemoryIndex(db)).filter((entry) => entry.id !== meetingId);
  const target: SimilarityDoc = {
    id: meetingId,
    vector: buildTermVector(transcriptText),
    topics: [],
    participants: [],
  };
  const ranked = rankBySimilarity(target, index.map(toSimilarityDoc), {
    limit: MEMORY.candidateLimit,
    minScore: MEMORY.candidateMinScore,
  });
  const byId = new Map(index.map((entry) => [entry.id, entry]));
  return { candidates: ranked.flatMap((entry) => byId.get(entry.id) ?? []), index };
}

/**
 * Hybrid retrieval for a free-text question: FTS5/bm25 keyword search fused
 * with local vector similarity, padded with the most recent meetings so
 * time-based questions ("last week") still get context.
 */
export async function retrieveMeetingsForQuestion(db: SQLiteDatabase, question: string): Promise<string[]> {
  const limit = MEMORY.askContextMeetings;
  const ftsQuery = toFtsQuery(question, 'any');
  const keywordIds = ftsQuery ? await searchMeetingIds(db, ftsQuery, limit * 2) : [];

  const index = await listMemoryIndex(db);
  const vectorIds = rankBySimilarity(
    { id: '__question__', vector: buildTermVector(question), topics: [], participants: [] },
    index.map(toSimilarityDoc),
    { limit: limit * 2, minScore: 0.05 },
  ).map((entry) => entry.id);

  const fused = reciprocalRankFusion([keywordIds, vectorIds]).slice(0, limit);
  if (fused.length >= limit) return fused;

  const recent = await listRecentReadyMeetingIds(db, limit);
  return [...new Set([...fused, ...recent])].slice(0, limit);
}
