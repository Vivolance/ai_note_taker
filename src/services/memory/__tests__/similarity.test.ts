import { MEMORY } from '@/config/constants';

import {
  decideLinks,
  jaccard,
  normalizeParticipantNames,
  rankBySimilarity,
  reciprocalRankFusion,
  type SimilarityDoc,
} from '../similarity';
import { buildTermVector, computeIdf, cosineSimilarity, parseTermVector } from '../vectors';

const doc = (id: string, text: string, topics: string[] = [], participants: string[] = []): SimilarityDoc => ({
  id,
  vector: buildTermVector(text),
  topics,
  participants,
});

describe('term vectors', () => {
  it('keeps only the top terms with weights in (0, 1]', () => {
    const vector = buildTermVector('budget budget budget hiring roadmap', 2);
    expect(Object.keys(vector)).toEqual(['budget', 'hiring']);
    expect(vector.budget).toBe(1);
    expect(vector.hiring).toBeGreaterThan(0);
    expect(vector.hiring).toBeLessThan(1);
  });

  it('gives identical texts similarity 1 and disjoint texts 0', () => {
    const a = buildTermVector('quarterly budget review with finance');
    const b = buildTermVector('mobile release checklist');
    expect(cosineSimilarity(a, a)).toBeCloseTo(1);
    expect(cosineSimilarity(a, b)).toBe(0);
  });

  it('down-weights terms that appear in every document', () => {
    const docs = [
      buildTermVector('project apollo launch'),
      buildTermVector('project hermes budget'),
      buildTermVector('project zeus hiring'),
    ];
    const idf = computeIdf(docs);
    expect(idf.get('project')).toBeLessThan(idf.get('apollo'));
  });

  it('parses stored vectors defensively', () => {
    expect(parseTermVector('{"budget":0.5,"bad":"x"}')).toEqual({ budget: 0.5 });
    expect(parseTermVector('not json')).toEqual({});
    expect(parseTermVector(null)).toEqual({});
  });
});

describe('rankBySimilarity', () => {
  const corpus = [
    doc('budget-1', 'Quarterly budget review. Finance approved the marketing budget increase for Apollo.'),
    doc('hiring', 'Hiring plan for two backend engineers and interview loop changes.'),
    doc('budget-2', 'Apollo budget follow-up: finance wants a revised marketing forecast.'),
  ];

  it('ranks the most similar meetings first and excludes the target', () => {
    const target = doc('new', 'We revisited the Apollo marketing budget with finance and the forecast.');
    const ranked = rankBySimilarity(target, [...corpus, target], { limit: 3, minScore: 0.05 });
    expect(ranked.map((entry) => entry.id).slice(0, 2).sort()).toEqual(['budget-1', 'budget-2']);
    expect(ranked.find((entry) => entry.id === 'new')).toBeUndefined();
  });

  it('respects the minimum score', () => {
    const target = doc('new', 'Office party catering menu');
    expect(rankBySimilarity(target, corpus, { limit: 3, minScore: 0.1 })).toEqual([]);
  });
});

describe('decideLinks', () => {
  it('joins the series of a strongly similar meeting', () => {
    const previous = doc('weekly-1', 'Weekly Apollo standup: launch checklist, QA status, release date', ['apollo', 'standup'], [
      'sam',
      'priya',
    ]);
    const target = doc('weekly-2', 'Weekly Apollo standup: QA status and launch checklist review', ['apollo', 'standup'], [
      'sam',
      'priya',
    ]);
    const decision = decideLinks(target, [previous], new Set());
    expect(decision.links[0].id).toBe('weekly-1');
    expect(decision.joinSeriesOf).toBe('weekly-1');
  });

  it('boosts meetings Claude confirmed as related', () => {
    const previous = doc('kickoff', 'Kickoff for the vendor migration project', ['vendor-migration']);
    const target = doc('followup', 'Status of moving invoices to the new supplier', ['vendor-migration']);
    const withoutLlm = decideLinks(target, [previous], new Set());
    const withLlm = decideLinks(target, [previous], new Set(['kickoff']));
    const base = withoutLlm.links[0]?.score ?? 0;
    expect(withLlm.links[0].score).toBeCloseTo(Math.min(1, base + MEMORY.llmConfirmedBoost), 2);
  });

  it('starts a new series for unrelated meetings', () => {
    const decision = decideLinks(doc('a', 'Garden landscaping quote', ['garden']), [doc('b', 'Database sharding plan', ['db'])], new Set());
    expect(decision).toEqual({ links: [], joinSeriesOf: null });
  });
});

describe('helpers', () => {
  it('computes jaccard overlap', () => {
    expect(jaccard(['a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3);
    expect(jaccard([], ['a'])).toBe(0);
  });

  it('filters generic speaker names', () => {
    expect(normalizeParticipantNames(['Sam ', 'Speaker 2', 'S1', 'sam', 'Priya'])).toEqual(['sam', 'priya']);
  });

  it('fuses rankings, rewarding ids that rank well in both lists', () => {
    expect(reciprocalRankFusion([['a', 'b', 'c'], ['b', 'a', 'd']]).slice(0, 2).sort()).toEqual(['a', 'b']);
    expect(reciprocalRankFusion([['x'], []])).toEqual(['x']);
  });
});
