import { MEMORY } from '@/config/constants';
import type { TermVector } from '@/domain/types';

import { tokenize } from './text';

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Builds a compact, sublinear term-frequency vector, keeping only the top
 * `maxTerms` terms. IDF is applied at comparison time (see {@link computeIdf})
 * so stored vectors never go stale as the corpus grows.
 */
export function buildTermVector(text: string, maxTerms: number = MEMORY.vectorTerms): TermVector {
  const counts = new Map<string, number>();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) ?? 0) + 1);
  if (counts.size === 0) return {};

  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxTerms);
  const maxWeight = 1 + Math.log(top[0][1]);

  const vector: TermVector = {};
  for (const [term, count] of top) vector[term] = round3((1 + Math.log(count)) / maxWeight);
  return vector;
}

export interface IdfTable {
  get(term: string): number;
}

/** Smoothed inverse document frequency over a set of document vectors. */
export function computeIdf(vectors: readonly TermVector[]): IdfTable {
  const documentFrequency = new Map<string, number>();
  for (const vector of vectors) {
    for (const term of Object.keys(vector)) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const n = vectors.length;
  const idf = (df: number) => Math.log((n + 1) / (df + 1)) + 1;
  return { get: (term) => idf(documentFrequency.get(term) ?? 0) };
}

/** Cosine similarity of two TF vectors after IDF weighting. Returns 0..1. */
export function cosineSimilarity(a: TermVector, b: TermVector, idf?: IdfTable): number {
  const weight = (term: string, value: number) => value * (idf ? idf.get(term) : 1);

  let dot = 0;
  let normA = 0;
  for (const [term, value] of Object.entries(a)) {
    const wa = weight(term, value);
    normA += wa * wa;
    const vb = b[term];
    if (vb !== undefined) dot += wa * weight(term, vb);
  }
  if (dot === 0) return 0;

  let normB = 0;
  for (const [term, value] of Object.entries(b)) {
    const wb = weight(term, value);
    normB += wb * wb;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function parseTermVector(json: string | null): TermVector {
  if (!json) return {};
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const vector: TermVector = {};
    for (const [term, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) vector[term] = value;
    }
    return vector;
  } catch {
    return {};
  }
}
