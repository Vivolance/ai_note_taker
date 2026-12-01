import { z } from 'zod';

import { AppError } from '@/lib/errors';

import { parseModelJson, type RepairOptions } from './json-repair';

/*
 * OpenAI-compatible chat completions: OpenAI, Gemini, DeepSeek, OpenRouter,
 * Groq, Mistral, and self-hosted vLLM, Ollama, LM Studio, llama.cpp… Pure:
 * builds requests and parses replies so it is unit-tested. The network calls
 * live in openai-compatible.ts.
 *
 * `label` names the provider in user-facing messages ("OpenAI", "Your server")
 * and always starts a sentence.
 */

/**
 * How much of the OpenAI request format to rely on. Providers differ, so a
 * request that is rejected (HTTP 400/422) is retried one level down:
 * 0 = JSON schema (structured outputs) + usage in the stream,
 * 1 = JSON mode, 2 = plain request (the schema is still in the prompt).
 */
export type CompatLevel = 0 | 1 | 2;
export const COMPAT_LEVELS: readonly CompatLevel[] = [0, 1, 2];

export interface ChatJsonRequest {
  model: string;
  system: string;
  user: string;
  /** Name for the schema in `response_format`; letters, digits, underscores. */
  schemaName: string;
  schema: z.ZodType;
}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema) };
  delete json.$schema;
  return json;
}

/** A plain-text request (no JSON), e.g. to condense part of a long transcript. */
export function buildChatTextBody(
  request: { model: string; system: string; user: string },
  level: CompatLevel = 0,
): Record<string, unknown> {
  return {
    model: request.model,
    stream: true,
    ...(level === 0 ? { stream_options: { include_usage: true } } : {}),
    messages: [
      { role: 'system', content: request.system },
      { role: 'user', content: request.user },
    ],
  };
}

export function buildChatRequestBody(request: ChatJsonRequest, level: CompatLevel = 0): Record<string, unknown> {
  const schema = jsonSchemaOf(request.schema);
  // The schema is in the prompt too, so providers that ignore `response_format` still know the shape.
  const system = `${request.system}\n\nReply with a single JSON object, and nothing else, that matches this JSON Schema:\n${JSON.stringify(schema)}`;
  return {
    model: request.model,
    // No max_tokens: newer OpenAI models reject it, and every provider has a sensible default.
    // Streaming keeps bytes arriving while the model works, so a long summary
    // never trips the iOS networking stack's 60 s idle timeout.
    stream: true,
    ...(level === 0 ? { stream_options: { include_usage: true } } : {}),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: request.user },
    ],
    ...(level === 0
      ? { response_format: { type: 'json_schema', json_schema: { name: request.schemaName, strict: true, schema } } }
      : level === 1
        ? { response_format: { type: 'json_object' } }
        : {}),
  };
}

export interface ChatCompletion {
  content: string;
  finishReason: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
}

/** One schema for both a stream chunk (`delta`) and a whole completion (`message`). */
const CompletionPartSchema = z.object({
  model: z.string().nullish(),
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }).nullish(),
        message: z.object({ content: z.string().nullish() }).nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .nullish(),
  usage: z
    .object({ prompt_tokens: z.number().nullish(), completion_tokens: z.number().nullish() })
    .nullish(),
});

function sseDataPayloads(body: string): string[] {
  const payloads: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data && data !== '[DONE]') payloads.push(data);
  }
  return payloads;
}

/**
 * Reads a chat completion response body: a server-sent event stream, or a
 * single JSON object from providers that ignore `stream`. Reasoning deltas are
 * ignored; only the answer content is kept.
 */
export function parseChatCompletionBody(body: string, label: string): ChatCompletion {
  const payloads = body.trimStart().startsWith('{') ? [body] : sseDataPayloads(body);
  const result: ChatCompletion = { content: '', finishReason: null, model: null, inputTokens: 0, outputTokens: 0 };
  let recognized = false;

  for (const payload of payloads) {
    let json: unknown;
    try {
      json = JSON.parse(payload);
    } catch (error) {
      throw new AppError('provider_error', `${label} returned an unreadable response.`, { cause: error });
    }
    const failure = extractErrorMessage(json);
    if (failure) throw new AppError('provider_error', `${label} stopped with an error: ${failure}`);

    const parsed = CompletionPartSchema.safeParse(json);
    if (!parsed.success || (!parsed.data.choices && !parsed.data.usage)) continue;
    recognized = true;
    const part = parsed.data;
    if (part.model) result.model = part.model;
    for (const choice of part.choices ?? []) {
      result.content += choice.delta?.content ?? choice.message?.content ?? '';
      if (choice.finish_reason) result.finishReason = choice.finish_reason;
    }
    if (part.usage) {
      result.inputTokens = part.usage.prompt_tokens ?? result.inputTokens;
      result.outputTokens = part.usage.completion_tokens ?? result.outputTokens;
    }
  }

  if (!recognized) {
    throw new AppError('provider_error', `${label}’s reply isn’t an OpenAI-compatible chat completion.`);
  }
  return result;
}

/**
 * Finds the JSON object in a model reply (skipping inline reasoning and prose)
 * and fits it to the schema. Returns null when too little of it matches.
 */
export function parseJsonContent<T>(content: string, schema: z.ZodType<T>, options?: RepairOptions): T | null {
  const parsed = parseModelJson(content, schema, options);
  return parsed.ok ? parsed.value : null;
}

/** Throws when the model ran out of room; a retry would be cut off the same way. */
export function assertNotTruncated(completion: ChatCompletion, label: string): void {
  if (completion.finishReason === 'length') {
    throw new AppError('output_truncated', `${label} cut the reply off. Try again, or use a model with a larger context.`);
  }
}

export function invalidOutputError(label: string): AppError {
  return new AppError(
    'invalid_model_output',
    `${label} replied in an unexpected format twice. Try again, or use a model that supports structured output.`,
  );
}

/** Appended to the request when a reply couldn't be used, so the retry knows what to fix. */
export function repairInstruction(reason: string): string {
  return `Your previous reply could not be used because ${reason}. Reply again with only one JSON object that matches the schema, with every field present. No other text.`;
}

/** A model a `/models` endpoint lists, with its context window when the server reports one. */
export interface ModelCard {
  id: string;
  contextTokens: number | null;
}

const ModelListSchema = z.object({ data: z.array(z.looseObject({ id: z.string().min(1) })) });
/** Embedding, speech, image and other models that can't write minutes. */
const NON_CHAT_MODEL = /embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|sora|davinci|babbage|rerank/i;
/**
 * Where servers put the context window in a model card: vLLM `max_model_len`,
 * OpenRouter `context_length`, Groq `context_window`, LM Studio `max_context_length`.
 */
const CONTEXT_FIELDS = ['max_model_len', 'context_length', 'context_window', 'max_context_length'] as const;

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

/** Chat-capable models from a `/models` response, in the provider's order. */
export function parseModelCards(json: unknown): ModelCard[] {
  const parsed = ModelListSchema.safeParse(json);
  if (!parsed.success) return [];
  return parsed.data.data
    .filter((model) => !NON_CHAT_MODEL.test(model.id))
    .map((model) => ({
      id: model.id,
      contextTokens: CONTEXT_FIELDS.map((field) => positiveInteger(model[field])).find((value) => value !== null) ?? null,
    }));
}

/** Chat-capable model ids from a `/models` response, in the provider's order. */
export function parseModelIds(json: unknown): string[] {
  return parseModelCards(json).map((model) => model.id);
}

/**
 * The card for `model`, or for the model the server would use when none is
 * set (the first one). A server that serves a single model under another name
 * still matches.
 */
export function findModelCard(cards: ModelCard[], model: string): ModelCard | null {
  const wanted = model.trim();
  if (!wanted) return cards[0] ?? null;
  return cards.find((card) => card.id === wanted) ?? (cards.length === 1 ? cards[0] : null);
}

/** The request was longer than the model's context window. */
export class ContextExceededError extends AppError {
  /** The model's context window in tokens, when the server said. */
  readonly contextTokens: number | null;

  constructor(label: string, contextTokens: number | null) {
    super(
      'context_exceeded',
      `${label} can’t take this much text at once${contextTokens ? ` (its limit is ${contextTokens.toLocaleString()} tokens)` : ''}. ` +
        'Use a model with a larger context, or raise the context length on your server.',
    );
    this.name = 'ContextExceededError';
    this.contextTokens = contextTokens;
  }
}

const CONTEXT_OVERFLOW =
  /maximum (?:context|model) length|context (?:length|window|size)[^.]*(?:exceed|not enough|too (?:long|small))|exceeds? (?:the )?(?:available )?context|longer than the maximum model length/i;
const CONTEXT_LIMIT = [
  /maximum (?:context|model) length (?:is|of) (\d+)/i, // vLLM, OpenAI
  /context length of (?:only )?(\d+)/i, // LM Studio
];

/** Recognizes "prompt too long" errors from vLLM, llama.cpp, LM Studio and OpenAI, with the limit when given. */
export function contextOverflow(detail: string | null, json: unknown): { contextTokens: number | null } | null {
  if (!detail || !CONTEXT_OVERFLOW.test(detail)) return null;
  for (const pattern of CONTEXT_LIMIT) {
    const match = pattern.exec(detail);
    if (match) return { contextTokens: Number(match[1]) };
  }
  // llama.cpp: {"error":{"type":"exceed_context_size_error","n_ctx":4096,...}}
  const error = json && typeof json === 'object' ? (json as Record<string, unknown>).error : null;
  const nCtx = error && typeof error === 'object' ? positiveInteger((error as Record<string, unknown>).n_ctx) : null;
  return { contextTokens: nCtx };
}

/** Maps an HTTP error from an OpenAI-compatible API into an AppError. */
export function chatHttpError(status: number, body: string, label: string): AppError {
  let detail: string | null = null;
  let json: unknown = null;
  try {
    json = JSON.parse(body);
    detail = extractErrorMessage(json);
  } catch {
    // Not JSON.
  }
  const overflow = status === 400 || status === 413 || status === 422 ? contextOverflow(detail ?? body.slice(0, 500), json) : null;
  if (overflow) return new ContextExceededError(label, overflow.contextTokens);
  // Gemini reports a bad key as HTTP 400.
  if (status === 401 || status === 403 || (detail && /api[ _-]?key/i.test(detail))) {
    return new AppError('invalid_api_key', `${label} rejected the API key or access token. Check it in Settings.`);
  }
  if (status === 404 && (!detail || detail === 'Not Found')) {
    return new AppError('provider_error', `${label} has no OpenAI-compatible API at this address. Check the address in Settings.`);
  }
  if (status === 429) {
    return new AppError('rate_limited', `${label} is rate limiting requests or is out of credit. Retry in a minute.`);
  }
  return new AppError('provider_error', `${label} returned HTTP ${status}${detail ? `: ${detail}` : '.'}`);
}

/** Whether a failed request should be retried with a simpler request format. */
export function isFormatRejection(status: number, error: AppError): boolean {
  return (status === 400 || status === 422) && error.code === 'provider_error';
}

/**
 * Error text from the shapes OpenAI-compatible APIs use: {error:{message}},
 * {error:"…"}, {object:"error",message}, {detail}, or a one-element array of those (Gemini).
 */
function extractErrorMessage(json: unknown): string | null {
  const value = Array.isArray(json) ? json[0] : json;
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const nested = record.error;
  const message =
    (nested && typeof nested === 'object' ? (nested as Record<string, unknown>).message : nested) ??
    (record.object === 'error' ? record.message : null) ??
    (typeof record.detail === 'string' ? record.detail : null);
  return typeof message === 'string' && message ? message.slice(0, 300) : null;
}
