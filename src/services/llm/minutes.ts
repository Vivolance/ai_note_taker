import { z } from 'zod';

import { LLM } from '@/config/constants';
import { AppError } from '@/lib/errors';
import { estimateTokens } from '@/services/memory/transcript';

import { ContextExceededError } from './chat-completions';
import { fitsContext, notesWordLimit, replyReserve, splitTranscript } from './context-budget';
import { detectContextTokens, requestChatText } from './openai-compatible';
import {
  buildMinutesPrompt,
  buildNotesPrompt,
  MINUTES_SYSTEM_PROMPT,
  type MinutesPromptInput,
  normalizeMinutes,
  type NormalizedMinutes,
  NOTES_SYSTEM_PROMPT,
} from './prompts';
import { MinutesOutputSchema } from './schemas';
import { requestStructured } from './structured';
import type { CompatibleTarget, LlmTarget } from './target';

export interface MinutesResult {
  minutes: NormalizedMinutes;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** The context window to fit, and where it came from (for advice when it's too small). */
interface ContextBudget {
  tokens: number;
  reportedByServer: boolean;
}

let minutesOverheadTokens: number | null = null;
/** The system prompt plus the JSON schema that is added to it for OpenAI-compatible models. */
function minutesOverhead(): number {
  minutesOverheadTokens ??=
    estimateTokens(MINUTES_SYSTEM_PROMPT) + estimateTokens(JSON.stringify(z.toJSONSchema(MinutesOutputSchema)));
  return minutesOverheadTokens;
}

const notesOverhead = () => estimateTokens(NOTES_SYSTEM_PROMPT) + 150;

function raiseContextAdvice(budget: ContextBudget): string {
  return budget.reportedByServer
    ? 'Raise the model’s context length on your server (vLLM: --max-model-len).'
    : 'Raise the context size on your server and under Settings → Minutes & Ask model.';
}

/**
 * Makes the minutes prompt fit a small context window: while it doesn't fit,
 * the transcript (or the notes from the previous round) is split into parts
 * and each part is condensed into notes by the same model, with a word limit
 * so the notes together fit. Notes keep timestamps, speaker labels and the
 * lines that show who a speaker is, decisions, commitments and plans, so the
 * minutes written from them lose little.
 */
async function fitToContext(
  input: MinutesPromptInput,
  target: CompatibleTarget,
  budget: ContextBudget,
  usage: Usage,
): Promise<MinutesPromptInput> {
  const contextTokens = budget.tokens;
  const size = contextTokens.toLocaleString();

  // If the request is too big even without a transcript, condensing can't help.
  const fixedTokens = minutesOverhead() + estimateTokens(buildMinutesPrompt({ ...input, transcript: '' }).text) + 200;
  if (!fitsContext(fixedTokens, contextTokens)) {
    const needed = Math.ceil(fixedTokens / (1 - LLM.replyReserveShare) / 1024) * 1024;
    throw new AppError(
      'transcript_too_long',
      `The model’s ${size}-token context is too small to write minutes. It needs at least ${needed.toLocaleString()} tokens. ${raiseContextAdvice(budget)}`,
    );
  }

  // What the notes may take up in the minutes request.
  const roomTokens = contextTokens - replyReserve(contextTokens) - fixedTokens;

  let current = input;
  for (let round = 0; ; round += 1) {
    const promptTokens = minutesOverhead() + estimateTokens(buildMinutesPrompt(current).text);
    if (fitsContext(promptTokens, contextTokens)) return current;

    const partTokens = contextTokens - replyReserve(contextTokens, LLM.maxNotesReserveTokens) - notesOverhead();
    if (round >= LLM.maxCondenseRounds || partTokens < 500) {
      throw new AppError(
        'transcript_too_long',
        `This meeting is too long for the model’s ${size}-token context. ${raiseContextAdvice(budget)}`,
      );
    }

    const parts = splitTranscript(current.transcript, partTokens);
    const maxWords = notesWordLimit(roomTokens, parts.length);
    const notes: string[] = [];
    for (const [index, part] of parts.entries()) {
      const result = await requestChatText(target, {
        system: NOTES_SYSTEM_PROMPT,
        user: buildNotesPrompt(part, index, parts.length, input.meetingDate, maxWords),
      });
      notes.push(result.text);
      usage.inputTokens += result.inputTokens;
      usage.outputTokens += result.outputTokens;
    }
    const condensed = notes.join('\n');
    if (estimateTokens(condensed) >= estimateTokens(current.transcript)) {
      throw new AppError(
        'transcript_too_long',
        `This meeting is too long for the model’s ${size}-token context, and the model didn’t shorten it. ${raiseContextAdvice(budget)}`,
      );
    }
    current = { ...current, transcript: condensed, transcriptKind: 'notes' };
  }
}

async function writeMinutes(input: MinutesPromptInput, target: LlmTarget, usage: Usage): Promise<MinutesResult> {
  const { text, refs } = buildMinutesPrompt(input);
  const raw = await requestStructured(target, {
    system: MINUTES_SYSTEM_PROMPT,
    user: text,
    schemaName: 'meeting_minutes',
    schema: MinutesOutputSchema,
    effort: LLM.minutesEffort,
    // When a model leaves it out, assume a plan involves the user, so clashes aren't missed.
    repair: { booleanDefaults: { involvesMe: true } },
  });

  return {
    minutes: normalizeMinutes(raw.output, refs, input.userTitle, input.meetingDate),
    model: raw.model,
    inputTokens: usage.inputTokens + raw.inputTokens,
    outputTokens: usage.outputTokens + raw.outputTokens,
  };
}

/**
 * One structured-output request per meeting, to Claude or to an
 * OpenAI-compatible model (another AI service or a self-hosted one). It
 * returns the title, summary, key points, decisions, action items, topics,
 * participants, memory digest, and the people and plans for the memory layer
 * together. A self-hosted model with a small context first condenses a long
 * transcript in parts. Prompt caching is deliberately not used: meetings are
 * processed hours apart, so a cache write (1.25x input price) would almost
 * never be read back and would raise cost.
 */
export async function generateMinutes(input: MinutesPromptInput, target: LlmTarget): Promise<MinutesResult> {
  if (estimateTokens(input.transcript) > LLM.maxTranscriptTokens) {
    throw new AppError('transcript_too_long', 'This transcript is too long to summarize in one request.');
  }

  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  if (target.provider !== 'openai-compatible' || !target.contextTokens) return writeMinutes(input, target, usage);

  // vLLM (and some other servers) report the model's real context window; the setting is the fallback.
  const reported = await detectContextTokens(target);
  let budget: ContextBudget = { tokens: reported ?? target.contextTokens, reportedByServer: reported !== null };

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await writeMinutes(await fitToContext(input, target, budget, usage), target, usage);
    } catch (error) {
      if (!(error instanceof ContextExceededError) || attempt > 0) throw error;
      // The server counts tokens exactly and ours is an estimate, so it can still refuse. Retry
      // once: within the limit it named when that is smaller, otherwise with more room to spare.
      const limit = error.contextTokens;
      budget =
        limit && limit < budget.tokens
          ? { tokens: limit, reportedByServer: true }
          : { ...budget, tokens: Math.floor(budget.tokens * 0.75) };
    }
  }
}
