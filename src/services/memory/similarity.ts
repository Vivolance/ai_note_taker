import { MEMORY } from '@/config/constants';
import type { TermVector } from '@/domain/types';

import { computeIdf, cosineSimilarity } from './vectors';

export interface SimilarityDoc {
  id: string;
  vector: TermVector;
  topics: readonly string[];
  participants: readonly string[];
}

export interface ScoredId {
  id: string;
  score: number;
}

const GENERIC_SPEAKER = /^(?:speaker\s*\d+|s\d+|unknown|me|you)$/i;

/** Lowercased, de-duplicated participant names with generic labels removed. */
export function normalizeParticipantNames(names: readonly string[]): string[] {
  const result = new Set<string>();
  for (const name of names) {
    const clean = name.trim().toLowerCase();
    if (clean && !GENERIC_SPEAKER.test(clean)) result.add(clean);
  }
  return [...result];
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const value of setA) if (setB.has(value)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

/**
 * Hybrid similarity: IDF-weighted cosine of term vectors, plus overlap of
 * LLM-normalized topics and participants. When the target has no topics or
 * participants yet (before summarization) only the vector signal is used.
 */
export function hybridScore(target: SimilarityDoc, other: SimilarityDoc, idf: ReturnType<typeof computeIdf>): number {
  const vectorScore = cosineSimilarity(target.vector, other.vector, idf);
  const hasStructure = target.topics.length > 0 || target.participants.length > 0;
  if (!hasStructure) return vectorScore;

  const topicScore = jaccard(target.topics, other.topics);
  const participantScore = jaccard(target.participants, other.participants);
  return 0.6 * vectorScore + 0.3 * topicScore + 0.1 * participantScore;
}

export function rankBySimilarity(
  target: SimilarityDoc,
  corpus: readonly SimilarityDoc[],
  options: { limit: number; minScore: number },
): ScoredId[] {
  const others = corpus.filter((doc) => doc.id !== target.id);
  if (others.length === 0) return [];
  const idf = computeIdf([...others.map((doc) => doc.vector), target.vector]);

  return others
    .map((doc) => ({ id: doc.id, score: hybridScore(target, doc, idf) }))
    .filter((entry) => entry.score >= options.minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, options.limit);
}

export interface LinkDecision {
  links: ScoredId[];
  /** Id of the meeting whose series this one joins, or null to start a new series. */
  joinSeriesOf: string | null;
}

/**
 * Decides which meetings to link to a freshly summarized meeting and whether
 * it belongs to an existing series. Meetings Claude confirmed as related get a
 * boost, so local and LLM signals reinforce each other.
 */
export function decideLinks(
  target: SimilarityDoc,
  corpus: readonly SimilarityDoc[],
  llmConfirmedIds: ReadonlySet<string>,
): LinkDecision {
  const others = corpus.filter((doc) => doc.id !== target.id);
  if (others.length === 0) return { links: [], joinSeriesOf: null };
  const idf = computeIdf([...others.map((doc) => doc.vector), target.vector]);

  const scored = others
    .map((doc) => {
      const base = hybridScore(target, doc, idf);
      const boosted = llmConfirmedIds.has(doc.id) ? base + MEMORY.llmConfirmedBoost : base;
      return { id: doc.id, score: Math.min(1, Math.round(boosted * 1000) / 1000) };
    })
    .filter((entry) => entry.score >= MEMORY.linkMinScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, MEMORY.maxLinks);

  const best = scored[0];
  const joinSeriesOf = best && best.score >= MEMORY.seriesMinScore ? best.id : null;
  return { links: scored, joinSeriesOf };
}

/** Reciprocal-rank fusion of several ranked id lists (higher = better). */
export function reciprocalRankFusion(lists: readonly (readonly string[])[], k = 60): string[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
