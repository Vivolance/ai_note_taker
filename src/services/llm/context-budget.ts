import { LLM } from '@/config/constants';
import { estimateTokens } from '@/services/memory/transcript';

/*
 * Context budgeting for models with a small context window (typically
 * self-hosted). Pure. Token counts are estimates (see estimateTokens), so the
 * reply reserve also acts as a safety margin.
 */

/** Tokens to keep free for the reply, including a reasoning model's thinking. */
export function replyReserve(contextTokens: number, cap: number = LLM.maxReplyReserveTokens): number {
  return Math.min(cap, Math.floor(contextTokens * LLM.replyReserveShare));
}

/** Whether a prompt leaves enough room in the context for the reply. */
export function fitsContext(promptTokens: number, contextTokens: number): boolean {
  return promptTokens <= contextTokens - replyReserve(contextTokens);
}

/**
 * The most words to ask for in each part's notes, so that the notes of all
 * parts together fit the room the minutes request leaves for them. English
 * runs about 0.75 words per estimated token; 0.6 leaves a margin. Notes that
 * still don't fit are condensed again in the next round.
 */
export function notesWordLimit(roomTokens: number, parts: number): number {
  return Math.max(LLM.minNotesWords, Math.floor((roomTokens / Math.max(1, parts)) * 0.6));
}

/** Pieces of at most `maxTokens`: whole sentences where possible, else a hard cut. */
function splitLongLine(line: string, maxTokens: number): string[] {
  const sentences = line.match(/[^.!?。！？]+[.!?。！？]*\s*/g) ?? [line];
  const pieces: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) pieces.push(current.trim());
    current = '';
  };
  for (const sentence of sentences) {
    if (estimateTokens(current + sentence) <= maxTokens) {
      current += sentence;
      continue;
    }
    flush();
    if (estimateTokens(sentence) <= maxTokens) {
      current = sentence;
      continue;
    }
    // A single sentence longer than a part: cut it by length, shrinking each
    // piece until it fits (mixed Latin and CJK text has uneven token density).
    let index = 0;
    while (index < sentence.length) {
      let length = Math.max(1, Math.floor((sentence.length - index) * (maxTokens / estimateTokens(sentence.slice(index)))));
      while (length > 1 && estimateTokens(sentence.slice(index, index + length)) > maxTokens) {
        length = Math.max(1, Math.floor(length * 0.9));
      }
      pieces.push(sentence.slice(index, index + length).trim());
      index += length;
    }
  }
  flush();
  return pieces.filter(Boolean);
}

/**
 * Splits transcript text into consecutive parts of at most `maxTokens`,
 * breaking between lines (speaker turns) where possible.
 */
export function splitTranscript(text: string, maxTokens: number): string[] {
  const parts: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const line of text.split('\n').filter((entry) => entry.trim())) {
    const pieces = estimateTokens(line) > maxTokens ? splitLongLine(line, maxTokens) : [line];
    for (const piece of pieces) {
      const tokens = estimateTokens(piece) + 1;
      if (currentTokens + tokens > maxTokens && current.length > 0) {
        parts.push(current.join('\n'));
        current = [];
        currentTokens = 0;
      }
      current.push(piece);
      currentTokens += tokens;
    }
  }
  if (current.length > 0) parts.push(current.join('\n'));
  return parts;
}
