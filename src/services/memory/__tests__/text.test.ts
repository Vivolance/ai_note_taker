import { containsCjk, stem, tokenize, toFtsQuery } from '../text';

describe('tokenize', () => {
  it('drops stopwords, fillers and short numbers', () => {
    expect(tokenize('Um, so we just need to like finalize the budget for 10 people in 2026')).toEqual([
      'finalize',
      'budget',
      'people',
      '2026',
    ]);
  });

  it('stems simple English suffixes consistently', () => {
    expect(tokenize('budgets budgeting')).toEqual(['budget', 'budget']);
    expect(stem('priorities')).toBe('priority');
    expect(stem('boxes')).toBe('box');
    expect(stem('status')).toBe('status');
    expect(stem('analysis')).toBe('analysis');
  });

  it('handles possessives and contractions', () => {
    expect(tokenize("Sarah's roadmap isn't ready")).toEqual(['sarah', 'roadmap', 'ready']);
  });

  it('splits CJK text into bigrams', () => {
    expect(tokenize('预算会议')).toEqual(['预算', '算会', '会议']);
    expect(containsCjk('hello 会议')).toBe(true);
    expect(containsCjk('hello')).toBe(false);
  });
});

describe('toFtsQuery', () => {
  it('builds a prefix AND query for search-as-you-type', () => {
    expect(toFtsQuery('budget rev', 'all')).toBe('"budget" "rev"*');
  });

  it('builds an OR query without stopwords for questions', () => {
    expect(toFtsQuery('What did we decide about the budget?', 'any')).toBe('"decide" OR "budget"');
  });

  it('cannot be used to inject FTS syntax', () => {
    const query = toFtsQuery('budget" OR meeting_id:* NEAR(', 'all');
    // Every token is quoted, so operators like OR / NEAR and column filters become plain words.
    expect(query).toBe('"budget" "or" "meeting" "id" "near"*');
  });

  it('returns null when nothing is searchable', () => {
    expect(toFtsQuery('  ?! ', 'all')).toBeNull();
    expect(toFtsQuery('what is the', 'any')).toBeNull();
  });
});
