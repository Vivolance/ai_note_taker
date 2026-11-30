import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { LLM } from '@/config/constants';
import type { ClaudeModelId } from '@/domain/types';
import { AppError } from '@/lib/errors';
import { estimateTokens } from '@/services/memory/transcript';

import { assertCompleted, createClaudeClient, fallbackParams, toClaudeAppError } from './client';
import { buildMinutesPrompt, MINUTES_SYSTEM_PROMPT, type MinutesPromptInput, normalizeMinutes, type NormalizedMinutes } from './prompts';
import { MinutesOutputSchema } from './schemas';

export interface MinutesResult {
  minutes: NormalizedMinutes;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * One structured-output request per meeting. Prompt caching is deliberately
 * not used: meetings are processed hours apart, so a cache write (1.25x input
 * price) would almost never be read back and would raise cost.
 */
export async function generateMinutes(
  input: MinutesPromptInput,
  options: { apiKey: string; model: ClaudeModelId },
): Promise<MinutesResult> {
  if (estimateTokens(input.transcript) > LLM.maxTranscriptTokens) {
    throw new AppError('transcript_too_long', 'This transcript is too long to summarize in one request.');
  }

  const { text, refs } = buildMinutesPrompt(input);
  const client = createClaudeClient(options.apiKey);

  try {
    const response = await client.beta.messages.parse({
      model: options.model,
      max_tokens: LLM.maxTokens,
      system: MINUTES_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: text }],
      output_config: {
        effort: LLM.minutesEffort,
        format: betaZodOutputFormat(MinutesOutputSchema),
      },
      ...fallbackParams(options.model),
    });

    assertCompleted(response);
    if (!response.parsed_output) {
      throw new AppError('invalid_model_output', 'Claude returned minutes in an unexpected format. Try regenerating.');
    }

    return {
      minutes: normalizeMinutes(response.parsed_output, refs, input.userTitle),
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (error) {
    throw toClaudeAppError(error);
  }
}
