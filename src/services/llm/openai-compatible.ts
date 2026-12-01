import type { z } from 'zod';

import { LLM, OPENAI_COMPATIBLE } from '@/config/constants';
import { AppError } from '@/lib/errors';
import { serverFetch } from '@/services/server/client';

import {
  assertNotTruncated,
  buildChatRequestBody,
  buildChatTextBody,
  type ChatCompletion,
  chatHttpError,
  COMPAT_LEVELS,
  type CompatLevel,
  findModelCard,
  invalidOutputError,
  isFormatRejection,
  type ModelCard,
  parseChatCompletionBody,
  parseModelCards,
  repairInstruction,
} from './chat-completions';
import { parseModelJson, type RepairOptions, stripReasoning } from './json-repair';
import type { CompatibleEndpoint, CompatibleTarget } from './target';

export interface ChatJsonResult<T> {
  output: T;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export interface ChatTextResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** The request format each endpoint + model last accepted, so a rejected format isn't retried every time. */
const acceptedLevel = new Map<string, CompatLevel>();

/** Chat-capable models the endpoint lists at /models, with their context windows when reported. */
export async function listModelCards(endpoint: CompatibleEndpoint, timeoutMs?: number): Promise<ModelCard[]> {
  const response = await serverFetch(endpoint.connection, OPENAI_COMPATIBLE.modelsPath, { timeoutMs });
  const body = await response.text();
  if (!response.ok) throw chatHttpError(response.status, body, endpoint.label);
  try {
    return parseModelCards(JSON.parse(body));
  } catch {
    return [];
  }
}

/** Chat-capable model ids the endpoint lists at /models. */
export async function listModels(endpoint: CompatibleEndpoint): Promise<string[]> {
  return (await listModelCards(endpoint)).map((card) => card.id);
}

/**
 * The context window the server reports for the target's model (vLLM's
 * --max-model-len, for example), or null when it doesn't say or can't be
 * reached. Never throws: the configured context size is the fallback.
 */
export async function detectContextTokens(target: CompatibleTarget): Promise<number | null> {
  try {
    return findModelCard(await listModelCards(target, 8_000), target.model)?.contextTokens ?? null;
  } catch {
    return null;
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
 * Sends one chat completion. If the provider rejects the request format
 * (HTTP 400/422), retries with a simpler one (see CompatLevel) and remembers
 * what worked for this endpoint and model.
 */
async function sendChat(
  target: CompatibleTarget,
  model: string,
  buildBody: (level: CompatLevel) => Record<string, unknown>,
): Promise<ChatCompletion> {
  const cacheKey = `${target.connection.baseUrl} ${model}`;
  const start = acceptedLevel.get(cacheKey) ?? 0;
  let lastError: AppError | null = null;

  for (const level of COMPAT_LEVELS.filter((candidate) => candidate >= start)) {
    const response = await serverFetch(target.connection, OPENAI_COMPATIBLE.chatPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
      body: JSON.stringify(buildBody(level)),
      timeoutMs: target.timeoutMs ?? LLM.requestTimeoutMs,
    });
    const body = await response.text();

    if (response.ok) {
      acceptedLevel.set(cacheKey, level);
      return parseChatCompletionBody(body, target.label);
    }
    lastError = chatHttpError(response.status, body, target.label);
    if (!isFormatRejection(response.status, lastError)) throw lastError;
  }
  throw lastError ?? new AppError('unknown', `${target.label} could not be reached.`);
}

/**
 * Asks an OpenAI-compatible model for a JSON object matching `schema`. Small
 * slips in the reply are repaired (see json-repair.ts); a reply that still
 * can't be used is retried once, telling the model what was wrong.
 */
export async function requestChatJson<T>(
  target: CompatibleTarget,
  request: { system: string; user: string; schemaName: string; schema: z.ZodType<T>; repair?: RepairOptions },
): Promise<ChatJsonResult<T>> {
  const model = await resolveModel(target);
  let inputTokens = 0;
  let outputTokens = 0;
  let user = request.user;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const completion = await sendChat(target, model, (level) => buildChatRequestBody({ ...request, user, model }, level));
    inputTokens += completion.inputTokens;
    outputTokens += completion.outputTokens;
    assertNotTruncated(completion, target.label);

    const parsed = parseModelJson(completion.content, request.schema, request.repair);
    if (parsed.ok) {
      return { output: parsed.value, model: completion.model ?? model, inputTokens, outputTokens };
    }
    if (__DEV__) console.warn(`${target.label} reply unusable (${parsed.reason}); retrying once.`);
    user = `${request.user}\n\n${repairInstruction(parsed.reason)}`;
  }
  throw invalidOutputError(target.label);
}

/** A plain-text reply (reasoning removed), e.g. notes condensing part of a long transcript. */
export async function requestChatText(
  target: CompatibleTarget,
  request: { system: string; user: string },
): Promise<ChatTextResult> {
  const model = await resolveModel(target);
  const completion = await sendChat(target, model, (level) => buildChatTextBody({ ...request, model }, level));
  const text = stripReasoning(completion.content);
  if (!text) {
    assertNotTruncated(completion, target.label);
    throw new AppError('invalid_model_output', `${target.label} returned an empty reply. Try again.`);
  }
  return { text, model: completion.model ?? model, inputTokens: completion.inputTokens, outputTokens: completion.outputTokens };
}
