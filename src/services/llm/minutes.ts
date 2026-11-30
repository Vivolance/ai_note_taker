import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { LLM } from '@/config/constants';
import { AppError } from '@/lib/errors';
import { estimateTokens } from '@/services/memory/transcript';

import { assertCompleted, createClaudeClient, fallbackParams, toClaudeAppError } from './client';
import { buildMinutesPrompt, MINUTES_SYSTEM_PROMPT, type MinutesPromptInput, normalizeMinutes, type NormalizedMinutes } from './prompts';
import { type MinutesOutput, MinutesOutputSchema } from './schemas';
import { requestChatJson } from './openai-compatible';
import type { ClaudeTarget, LlmTarget } from './target';

export interface MinutesResult {
  minutes: NormalizedMinutes;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

interface RawMinutes {
  output: MinutesOutput;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * One structured-output request per meeting, to Claude or to an
 * OpenAI-compatible model (another AI service or a self-hosted one). It
 * returns the title, summary, key points, decisions, action items, topics,
 * participants and memory digest together. Prompt caching is deliberately not used: meetings are
 * processed hours apart, so a cache write (1.25x input price) would almost
 * never be read back and would raise cost.
 */
export async function generateMinutes(input: MinutesPromptInput, target: LlmTarget): Promise<MinutesResult> {
  if (estimateTokens(input.transcript) > LLM.maxTranscriptTokens) {
    throw new AppError('transcript_too_long', 'This transcript is too long to summarize in one request.');
  }

  const { text, refs } = buildMinutesPrompt(input);
  const raw =
    target.provider === 'openai-compatible'
      ? await requestChatJson(target, {
          system: MINUTES_SYSTEM_PROMPT,
          user: text,
          schemaName: 'meeting_minutes',
          schema: MinutesOutputSchema,
        })
      : await minutesFromClaude(text, target);

  return {
    minutes: normalizeMinutes(raw.output, refs, input.userTitle),
    model: raw.model,
    inputTokens: raw.inputTokens,
    outputTokens: raw.outputTokens,
  };
}

async function minutesFromClaude(text: string, target: ClaudeTarget): Promise<RawMinutes> {
  const client = createClaudeClient(target.apiKey);
  try {
    const response = await client.beta.messages.parse({
      model: target.model,
      max_tokens: LLM.maxTokens,
      system: MINUTES_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: text }],
      output_config: {
        effort: LLM.minutesEffort,
        format: betaZodOutputFormat(MinutesOutputSchema),
      },
      ...fallbackParams(target.model),
    });

    assertCompleted(response);
    if (!response.parsed_output) {
      throw new AppError('invalid_model_output', 'Claude returned minutes in an unexpected format. Try regenerating.');
    }

    return {
      output: response.parsed_output,
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (error) {
    throw toClaudeAppError(error);
  }
}
