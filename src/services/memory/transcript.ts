import type { TranscriptSegment } from '@/domain/types';
import { formatClock } from '@/lib/time';

import { countCjkChars } from './text';

const FILLERS = /\b(?:u+m+|u+h+|uhm+|e+r+m+|hmm+|mm-?hmm|uh-huh)\b[,.…]?\s*/gi;
const REPEATED_WORDS = /\b(\w+)(?:[\s,]+\1\b)+/gi;

/** Removes disfluencies ("um", "uh", "I I I") that cost tokens but carry no meaning. */
export function cleanUtterance(text: string): string {
  return text
    .replace(FILLERS, '')
    .replace(REPEATED_WORDS, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.?!])/g, '$1')
    .trim();
}

export interface CompactOptions {
  /** Start a new timestamped line once a single speaker's turn exceeds this. */
  maxTurnSeconds?: number;
}

/**
 * Converts provider segments into a token-efficient transcript:
 * consecutive segments from the same speaker are merged into one turn with a
 * single timestamp, and fillers are stripped. Typical savings are 15-30% versus
 * sending raw segments, while keeping timestamps for highlight linking.
 */
export function compactTranscript(segments: readonly TranscriptSegment[], options: CompactOptions = {}): string {
  const maxTurnSeconds = options.maxTurnSeconds ?? 90;
  const lines: string[] = [];
  let current: { start: number; speaker: string | null; parts: string[] } | null = null;

  const flush = () => {
    if (!current) return;
    const speaker = current.speaker ? `${current.speaker}: ` : '';
    lines.push(`[${formatClock(current.start)}] ${speaker}${current.parts.join(' ')}`);
  };

  for (const segment of segments) {
    const text = cleanUtterance(segment.text);
    if (!text) continue;
    if (current && current.speaker === segment.speaker && segment.start - current.start < maxTurnSeconds) {
      current.parts.push(text);
    } else {
      flush();
      current = { start: segment.start, speaker: segment.speaker, parts: [text] };
    }
  }
  flush();
  return lines.join('\n');
}

/** Rough token estimate (≈4 chars/token for Latin text, ≈1 token per CJK char). */
export function estimateTokens(text: string): number {
  const cjk = countCjkChars(text);
  return Math.ceil((text.length - cjk) / 4 + cjk);
}

export function transcriptPlainText(segments: readonly TranscriptSegment[]): string {
  return segments.map((segment) => segment.text).join(' ');
}
