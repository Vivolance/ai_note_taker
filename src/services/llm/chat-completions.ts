import { z } from 'zod';

import { AppError } from '@/lib/errors';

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

/** Finds the JSON object in a model reply and validates it. Returns null when it doesn't fit the schema. */
export function parseJsonContent<T>(content: string, schema: z.ZodType<T>): T | null {
  // Some providers leave the model's reasoning inline instead of in a separate field.
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Turns a finished completion into validated output, or a user-presentable error. */
export function completionOutput<T>(completion: ChatCompletion, schema: z.ZodType<T>, label: string): T {
  if (completion.finishReason === 'length') {
    throw new AppError('output_truncated', `${label} cut the reply off. Try again, or use a model with a larger context.`);
  }
  const output = parseJsonContent(completion.content, schema);
  if (!output) {
    throw new AppError(
      'invalid_model_output',
      `${label} replied in an unexpected format. Try again, or use a model that supports structured output.`,
    );
  }
  return output;
}

const ModelListSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });
/** Embedding, speech, image and other models that can't write minutes. */
const NON_CHAT_MODEL = /embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|image|sora|davinci|babbage|rerank/i;

/** Chat-capable model ids from a `/models` response, in the provider's order. */
export function parseModelIds(json: unknown): string[] {
  const parsed = ModelListSchema.safeParse(json);
  return parsed.success ? parsed.data.data.map((model) => model.id).filter((id) => !NON_CHAT_MODEL.test(id)) : [];
}

/** Maps an HTTP error from an OpenAI-compatible API into an AppError. */
export function chatHttpError(status: number, body: string, label: string): AppError {
  let detail: string | null = null;
  try {
    detail = extractErrorMessage(JSON.parse(body));
  } catch {
    // Not JSON.
  }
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
