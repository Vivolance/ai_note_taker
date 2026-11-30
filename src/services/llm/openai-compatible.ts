import type { z } from 'zod';

import { LLM, OPENAI_COMPATIBLE } from '@/config/constants';
import { AppError } from '@/lib/errors';
import { serverFetch } from '@/services/server/client';

import {
  buildChatRequestBody,
  chatHttpError,
  COMPAT_LEVELS,
  type CompatLevel,
  completionOutput,
  isFormatRejection,
  parseChatCompletionBody,
  parseModelIds,
} from './chat-completions';
import type { CompatibleEndpoint, CompatibleTarget } from './target';

export interface ChatJsonResult<T> {
  output: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** The request format each endpoint + model last accepted, so a rejected format isn't retried every time. */
const acceptedLevel = new Map<string, CompatLevel>();

/** Chat-capable models the endpoint lists at /models. */
export async function listModels(endpoint: CompatibleEndpoint): Promise<string[]> {
  const response = await serverFetch(endpoint.connection, OPENAI_COMPATIBLE.modelsPath);
  const body = await response.text();
  if (!response.ok) throw chatHttpError(response.status, body, endpoint.label);
  try {
    return parseModelIds(JSON.parse(body));
  } catch {
    return [];
  }
}

async function resolveModel(target: CompatibleTarget): Promise<string> {
  const configured = target.model.trim();
  if (configured) return configured;
  const [first] = await listModels(target);
  if (!first) throw new AppError('not_configured', `${target.label} lists no models. Enter the model name in Settings.`);
  return first;
}

/**
 * Asks an OpenAI-compatible model for a JSON object matching `schema`. If the
 * provider rejects the request format, retries with a simpler one (see CompatLevel).
 */
export async function requestChatJson<T>(
  target: CompatibleTarget,
  request: { system: string; user: string; schemaName: string; schema: z.ZodType<T> },
): Promise<ChatJsonResult<T>> {
  const model = await resolveModel(target);
  const cacheKey = `${target.connection.baseUrl} ${model}`;
  const start = acceptedLevel.get(cacheKey) ?? 0;
  let lastError: AppError | null = null;

  for (const level of COMPAT_LEVELS.filter((candidate) => candidate >= start)) {
    const response = await serverFetch(target.connection, OPENAI_COMPATIBLE.chatPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
      body: JSON.stringify(buildChatRequestBody({ ...request, model }, level)),
      timeoutMs: LLM.requestTimeoutMs,
    });
    const body = await response.text();

    if (response.ok) {
      acceptedLevel.set(cacheKey, level);
      const completion = parseChatCompletionBody(body, target.label);
      return {
        output: completionOutput(completion, request.schema, target.label),
        model: completion.model ?? model,
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
      };
    }

    lastError = chatHttpError(response.status, body, target.label);
    if (!isFormatRejection(response.status, lastError)) throw lastError;
  }
  throw lastError ?? new AppError('unknown', `${target.label} could not be reached.`);
}
