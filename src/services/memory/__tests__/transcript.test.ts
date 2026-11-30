import type { TranscriptSegment } from '@/domain/types';

import { cleanUtterance, compactTranscript, estimateTokens } from '../transcript';

const seg = (start: number, speaker: string | null, text: string): TranscriptSegment => ({
  start,
  end: start + 4,
  speaker,
  text,
});

describe('cleanUtterance', () => {
  it('removes fillers and stutters but keeps meaning', () => {
    expect(cleanUtterance('Um, I I think, uh, we should ship it.')).toBe('I think, we should ship it.');
    expect(cleanUtterance('Hmm. Mm-hmm, agreed')).toBe('agreed');
  });

  it('does not touch real words that start like fillers', () => {
    expect(cleanUtterance('Umbrella budget for the error log')).toBe('Umbrella budget for the error log');
  });
});

describe('compactTranscript', () => {
  it('merges consecutive turns from the same speaker under one timestamp', () => {
    const text = compactTranscript([
      seg(0, 'S1', 'Hi all.'),
      seg(4, 'S1', 'Um, quick update on Apollo.'),
      seg(9, 'S2', 'Go ahead.'),
      seg(12, 'S1', 'We launch Friday.'),
    ]);
    expect(text).toBe('[00:00] S1: Hi all. quick update on Apollo.\n[00:09] S2: Go ahead.\n[00:12] S1: We launch Friday.');
  });

  it('starts a new timestamped line in long monologues', () => {
    const text = compactTranscript([seg(0, null, 'Part one.'), seg(100, null, 'Part two.')], { maxTurnSeconds: 90 });
    expect(text).toBe('[00:00] Part one.\n[01:40] Part two.');
  });

  it('drops segments that are only filler', () => {
    expect(compactTranscript([seg(0, 'S1', 'Uh.'), seg(3, 'S2', 'Yes.')])).toBe('[00:03] S2: Yes.');
  });
});

describe('estimateTokens', () => {
  it('counts ~4 chars per token for Latin text and 1 per CJK char', () => {
    expect(estimateTokens('abcdefgh')).toBe(2);
    expect(estimateTokens('会议')).toBe(2);
  });
});
