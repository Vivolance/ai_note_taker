import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';

import { LLM } from '@/config/constants';
import { AppError } from '@/lib/errors';

import { assertCompleted, createClaudeClient, fallbackParams, toClaudeAppError } from './client';
import type { RepairOptions } from './json-repair';
import { requestChatJson } from './openai-compatible';
import type { ClaudeTarget, LlmTarget } from './target';

export interface StructuredRequest<T> {
  system: string;
  user: string;
  /** Name for the schema in OpenAI-style `response_format`; letters, digits, underscores. */
  schemaName: string;
  schema: z.ZodType<T>;
  effort: 'low' | 'medium' | 'high';
  /** How to fill fields a non-structured-output model leaves out (see json-repair.ts). */
  repair?: RepairOptions;
}

export interface StructuredResult<T> {
  output: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * One structured-output request to whichever model the user chose: Claude
 * (structured outputs with server-side fallbacks), or an OpenAI-compatible
 * service or self-hosted model (JSON schema, with simpler fallbacks).
 */
export async function requestStructured<T>(target: LlmTarget, request: StructuredRequest<T>): Promise<StructuredResult<T>> {
  if (target.provider === 'openai-compatible') {
    return requestChatJson(target, {
      system: request.system,
      user: request.user,
      schemaName: request.schemaName,
      schema: request.schema,
      repair: request.repair,
    });
  }
  return requestFromClaude(target, request);
}

async function requestFromClaude<T>(target: ClaudeTarget, request: StructuredRequest<T>): Promise<StructuredResult<T>> {
  const client = createClaudeClient(target.apiKey);
  try {
    const response = await client.beta.messages.parse({
      model: target.model,
      max_tokens: LLM.maxTokens,
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
      output_config: { effort: request.effort, format: betaZodOutputFormat(request.schema) },
      ...fallbackParams(target.model),
    });

    assertCompleted(response);
    if (!response.parsed_output) {
      throw new AppError('invalid_model_output', 'Claude replied in an unexpected format. Try again.');
    }
    return {
      output: response.parsed_output as T,
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (error) {
    throw toClaudeAppError(error);
  }
}
