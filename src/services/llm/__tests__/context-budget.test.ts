import { estimateTokens } from '@/services/memory/transcript';

import { fitsContext, notesWordLimit, replyReserve, splitTranscript } from '../context-budget';

describe('reply reserve', () => {
  it('keeps a quarter of the context free for the reply, capped', () => {
    expect(replyReserve(8_192)).toBe(2_048);
    expect(replyReserve(131_072)).toBe(8_192);
    expect(replyReserve(131_072, 4_096)).toBe(4_096);
  });

  it('checks whether a prompt leaves that room', () => {
    expect(fitsContext(6_000, 8_192)).toBe(true);
    expect(fitsContext(6_200, 8_192)).toBe(false);
  });
});

describe('notes word limit', () => {
  it('shares the room between the parts, in words, with a margin', () => {
    expect(notesWordLimit(1_000, 1)).toBe(600);
    expect(notesWordLimit(1_000, 2)).toBe(300);
  });

  it('never asks for notes too short to keep the commitments', () => {
    expect(notesWordLimit(1_000, 20)).toBe(80);
    expect(notesWordLimit(0, 1)).toBe(80);
  });
});

describe('splitTranscript', () => {
  const line = (index: number) => `[${String(index).padStart(2, '0')}:00] S1: ${'word '.repeat(40).trim()}`;
  const transcript = Array.from({ length: 30 }, (_, index) => line(index)).join('\n');

  it('splits between speaker turns, in order, within the budget', () => {
    const parts = splitTranscript(transcript, 300);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join('\n')).toBe(transcript);
    for (const part of parts) expect(estimateTokens(part)).toBeLessThanOrEqual(300);
  });

  it('splits a single very long turn at sentence ends', () => {
    const long = `[00:00] S1: ${Array.from({ length: 50 }, (_, index) => `Sentence number ${index} is here.`).join(' ')}`;
    const parts = splitTranscript(long, 60);
    expect(parts.length).toBeGreaterThan(3);
    for (const part of parts) expect(estimateTokens(part)).toBeLessThanOrEqual(60);
    expect(parts[1]).toMatch(/^Sentence number \d+ is here\./);
  });

  it('cuts CJK text without punctuation by length', () => {
    const parts = splitTranscript(`[00:00] S1: ${'会议讨论预算'.repeat(100)}`, 100);
    for (const part of parts) expect(estimateTokens(part)).toBeLessThanOrEqual(100);
    expect(parts.join('')).toContain('会议讨论预算');
  });
});
