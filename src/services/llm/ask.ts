import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';

import { LLM } from '@/config/constants';
import { AppError } from '@/lib/errors';

import { assertCompleted, createClaudeClient, fallbackParams, toClaudeAppError } from './client';
import { ASK_SYSTEM_PROMPT, type AskContextMeeting, buildAskPrompt, normalizeAskOutput } from './prompts';
import { type AskOutput, AskOutputSchema } from './schemas';
import { requestChatJson } from './openai-compatible';
import type { ClaudeTarget, LlmTarget } from './target';

export interface AskResult {
  answer: string;
  citedMeetingIds: string[];
  model: string;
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
  target: LlmTarget,
): Promise<AskResult> {
  const { text, meetingRefs } = buildAskPrompt(question, meetings);
  const raw =
    target.provider === 'openai-compatible'
      ? await requestChatJson(target, {
          system: ASK_SYSTEM_PROMPT,
          user: text,
          schemaName: 'meeting_answer',
          schema: AskOutputSchema,
        })
      : await askClaude(text, target);

  return {
    ...normalizeAskOutput(raw.output, meetingRefs),
    model: raw.model,
    inputTokens: raw.inputTokens,
    outputTokens: raw.outputTokens,
  };
}

async function askClaude(
  text: string,
  target: ClaudeTarget,
): Promise<{ output: AskOutput; model: string; inputTokens: number; outputTokens: number }> {
  const client = createClaudeClient(target.apiKey);
  try {
    const response = await client.beta.messages.parse({
      model: target.model,
      max_tokens: LLM.maxTokens,
      system: ASK_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: text }],
      output_config: {
        effort: LLM.askEffort,
        format: betaZodOutputFormat(AskOutputSchema),
      },
      ...fallbackParams(target.model),
    });

    assertCompleted(response);
    if (!response.parsed_output) {
      throw new AppError('invalid_model_output', 'Claude returned an answer in an unexpected format.');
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
