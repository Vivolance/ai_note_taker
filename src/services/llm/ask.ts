import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { LLM } from '@/config/constants';
import type { ClaudeModelId } from '@/domain/types';
import { AppError } from '@/lib/errors';

import { assertCompleted, createClaudeClient, fallbackParams, toClaudeAppError } from './client';
import { ASK_SYSTEM_PROMPT, type AskContextMeeting, buildAskPrompt, normalizeAskOutput } from './prompts';
import { AskOutputSchema } from './schemas';

export interface AskResult {
  answer: string;
  citedMeetingIds: string[];
  inputTokens: number;
  outputTokens: number;
}

/**
 * Answers a question from compact meeting memories (summaries, key points,
 * decisions, open items) rather than full transcripts, which keeps each
 * question to a few thousand tokens regardless of how many meetings exist.
 */
export async function askAcrossMeetings(
  question: string,
  meetings: readonly AskContextMeeting[],
  options: { apiKey: string; model: ClaudeModelId },
): Promise<AskResult> {
  const { text, meetingRefs } = buildAskPrompt(question, meetings);
  const client = createClaudeClient(options.apiKey);

  try {
    const response = await client.beta.messages.parse({
      model: options.model,
      max_tokens: LLM.maxTokens,
      system: ASK_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: text }],
      output_config: {
        effort: LLM.askEffort,
        format: betaZodOutputFormat(AskOutputSchema),
      },
      ...fallbackParams(options.model),
    });

    assertCompleted(response);
    if (!response.parsed_output) {
      throw new AppError('invalid_model_output', 'Claude returned an answer in an unexpected format.');
    }

    return {
      ...normalizeAskOutput(response.parsed_output, meetingRefs),
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (error) {
    throw toClaudeAppError(error);
  }
}
