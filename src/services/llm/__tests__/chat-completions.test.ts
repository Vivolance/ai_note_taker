import { z } from 'zod';

import { AppError } from '@/lib/errors';

import {
  assertNotTruncated,
  buildChatRequestBody,
  chatHttpError,
  ContextExceededError,
  findModelCard,
  isFormatRejection,
  parseChatCompletionBody,
  parseJsonContent,
  parseModelCards,
  parseModelIds,
} from '../chat-completions';
import { AskOutputSchema } from '../schemas';

const sse = (...events: unknown[]) =>
  [...events.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}`), 'data: [DONE]', ''].join('\n\n');

const chunk = (delta: Record<string, string>, finish: string | null = null) => ({
  object: 'chat.completion.chunk',
  model: 'deepseek-v4-flash',
  choices: [{ index: 0, delta, finish_reason: finish }],
});

const request = {
  model: 'gpt-test',
  system: 'You answer questions.',
  user: 'What was decided?',
  schemaName: 'meeting_answer',
  schema: AskOutputSchema,
};

describe('buildChatRequestBody', () => {
  it('streams, puts the schema in the prompt and asks for structured output', () => {
    const body = buildChatRequestBody(request);

    expect(body).toMatchObject({ model: 'gpt-test', stream: true, stream_options: { include_usage: true } });
    expect(body).not.toHaveProperty('max_tokens');
    const [system, user] = body.messages as { role: string; content: string }[];
    expect(system.content).toMatch(/^You answer questions\.\n\nReply with a single JSON object/);
    expect(system.content).toContain('"citedMeetingRefs"');
    expect(user).toEqual({ role: 'user', content: 'What was decided?' });

    const format = body.response_format as { type: string; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
    expect(format.type).toBe('json_schema');
    expect(format.json_schema).toMatchObject({ name: 'meeting_answer', strict: true });
    expect(format.json_schema.schema).toMatchObject({
      type: 'object',
      required: ['answer', 'citedMeetingRefs'],
      additionalProperties: false,
    });
    expect(format.json_schema.schema).not.toHaveProperty('$schema');
  });

  it('falls back to JSON mode, then to a plain request', () => {
    const jsonMode = buildChatRequestBody(request, 1);
    expect(jsonMode.response_format).toEqual({ type: 'json_object' });
    expect(jsonMode).not.toHaveProperty('stream_options');

    const plain = buildChatRequestBody(request, 2);
    expect(plain).not.toHaveProperty('response_format');
    expect(plain).not.toHaveProperty('stream_options');
    expect(plain.stream).toBe(true);
  });
});

describe('parseChatCompletionBody', () => {
  it('joins streamed content, skips reasoning and reads usage from the last event', () => {
    const body = sse(
      chunk({ role: 'assistant', content: '' }),
      chunk({ reasoning: 'Need to extract the answer.' }),
      chunk({ content: '{"answer":' }),
      chunk({ content: ' "Ship v2"}' }),
      chunk({}, 'stop'),
      { object: 'chat.completion.chunk', model: 'deepseek-v4-flash', choices: [], usage: { prompt_tokens: 120, completion_tokens: 40 } },
    );

    expect(parseChatCompletionBody(body, 'Your server')).toEqual({
      content: '{"answer": "Ship v2"}',
      finishReason: 'stop',
      model: 'deepseek-v4-flash',
      inputTokens: 120,
      outputTokens: 40,
    });
  });

  it('accepts a non-streamed completion from providers that ignore `stream`', () => {
    const body = JSON.stringify({
      object: 'chat.completion',
      model: 'llama3.1',
      choices: [{ index: 0, message: { role: 'assistant', content: '{"answer":"x"}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
    expect(parseChatCompletionBody(body, 'Your server')).toMatchObject({
      content: '{"answer":"x"}',
      model: 'llama3.1',
      inputTokens: 10,
      outputTokens: 5,
    });
  });

  it('surfaces an error event sent mid-stream, naming the provider', () => {
    const body = sse(chunk({ content: '{' }), { error: { message: 'CUDA out of memory', code: 500 } });
    expect(() => parseChatCompletionBody(body, 'Your server')).toThrow('Your server stopped with an error: CUDA out of memory');
  });

  it('rejects replies that are not chat completions', () => {
    expect(() => parseChatCompletionBody('<html>Not Found</html>', 'OpenAI')).toThrow(/OpenAI’s reply isn’t an OpenAI-compatible/);
    expect(() => parseChatCompletionBody('data: {oops', 'OpenAI')).toThrow(/unreadable/);
  });
});

describe('parseJsonContent', () => {
  const schema = z.object({ answer: z.string() });

  it('finds the JSON object around fences and inline reasoning', () => {
    expect(parseJsonContent('<think>{"draft":1}</think>\n```json\n{"answer":"yes"}\n```', schema)).toEqual({ answer: 'yes' });
  });

  it('repairs small slips but returns null for unusable output', () => {
    expect(parseJsonContent('{"answer": 42}', schema)).toEqual({ answer: '42' });
    expect(parseJsonContent('no json here', schema)).toBeNull();
    expect(parseJsonContent('{"unrelated": true}', schema)).toBeNull();
    expect(parseJsonContent('{"answer": "unterminated', schema)).toBeNull();
  });
});

describe('assertNotTruncated', () => {
  const base = { model: 'm', inputTokens: 0, outputTokens: 0, content: '{"answer":"x' };

  it('reports a truncated reply', () => {
    expect(() => assertNotTruncated({ ...base, finishReason: 'length' }, 'Groq')).toThrow(
      new AppError('output_truncated', 'Groq cut the reply off. Try again, or use a model with a larger context.'),
    );
    expect(() => assertNotTruncated({ ...base, finishReason: 'stop' }, 'Groq')).not.toThrow();
  });
});

describe('parseModelIds', () => {
  it('lists chat models in the provider’s order, without embedding or speech models', () => {
    const json = {
      object: 'list',
      data: [{ id: 'gpt-chat-1' }, { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'tts-1' }, { id: 'gpt-chat-mini' }],
    };
    expect(parseModelIds(json)).toEqual(['gpt-chat-1', 'gpt-chat-mini']);
    expect(parseModelIds({ data: [] })).toEqual([]);
    expect(parseModelIds(null)).toEqual([]);
  });
});

describe('parseModelCards', () => {
  it('reads the context window from vLLM, OpenRouter, Groq and LM Studio model cards', () => {
    const json = {
      object: 'list',
      data: [
        { id: 'deepseek-r1', object: 'model', owned_by: 'vllm', root: '/models/deepseek', max_model_len: 32_768 },
        { id: 'or-model', context_length: 131_072 },
        { id: 'groq-model', context_window: 8_192 },
        { id: 'lms-model', max_context_length: 4_096 },
        { id: 'plain-model' },
        { id: 'odd-model', max_model_len: '32k' },
      ],
    };
    expect(parseModelCards(json)).toEqual([
      { id: 'deepseek-r1', contextTokens: 32_768 },
      { id: 'or-model', contextTokens: 131_072 },
      { id: 'groq-model', contextTokens: 8_192 },
      { id: 'lms-model', contextTokens: 4_096 },
      { id: 'plain-model', contextTokens: null },
      { id: 'odd-model', contextTokens: null },
    ]);
  });
});

describe('findModelCard', () => {
  const cards = [
    { id: 'deepseek-r1', contextTokens: 32_768 },
    { id: 'qwen3', contextTokens: 40_960 },
  ];

  it('finds the configured model, or the first one when none is set', () => {
    expect(findModelCard(cards, 'qwen3')?.contextTokens).toBe(40_960);
    expect(findModelCard(cards, '  ')?.id).toBe('deepseek-r1');
    expect(findModelCard([], '')).toBeNull();
  });

  it('matches a single served model even under another name, but never guesses between several', () => {
    expect(findModelCard([cards[0]], 'DeepSeek-R1-Distill-Qwen-32B')?.id).toBe('deepseek-r1');
    expect(findModelCard(cards, 'llama')).toBeNull();
  });
});

describe('context overflow', () => {
  it('recognizes vLLM, OpenAI, llama.cpp and LM Studio errors, with the limit when given', () => {
    const vllm =
      '{"object":"error","message":"This model\'s maximum context length is 16384 tokens. However, your request has 20313 input tokens. Please reduce the length of the input messages.","type":"BadRequestError","param":null,"code":400}';
    const vllmV1 =
      '{"object":"error","message":"The decoder prompt (length 20313) is longer than the maximum model length of 16384. Make sure that `max_model_len` is no smaller than the number of text tokens.","code":400}';
    const llamaCpp =
      '{"error":{"code":400,"message":"the request exceeds the available context size, try increasing it","type":"exceed_context_size_error","n_prompt_tokens":5000,"n_ctx":4096}}';
    const lmStudio =
      '{"error":"Trying to keep the first 5000 tokens when context the overflows. However, the model is loaded with context length of only 4096 tokens, which is not enough."}';

    for (const [body, limit] of [
      [vllm, 16_384],
      [vllmV1, 16_384],
      [llamaCpp, 4_096],
      [lmStudio, 4_096],
    ] as const) {
      const error = chatHttpError(400, body, 'Your server');
      expect(error).toBeInstanceOf(ContextExceededError);
      expect(error).toMatchObject({ code: 'context_exceeded', contextTokens: limit });
    }
    expect(chatHttpError(400, vllm, 'Your server').message).toBe(
      'Your server can’t take this much text at once (its limit is 16,384 tokens). Use a model with a larger context, or raise the context length on your server.',
    );
  });

  it('is not a request-format rejection, so the request is not resent in a simpler format', () => {
    const error = chatHttpError(400, '{"error":{"message":"maximum context length exceeded"}}', 'X');
    expect(error).toMatchObject({ code: 'context_exceeded', contextTokens: null });
    expect(isFormatRejection(400, error)).toBe(false);
  });

  it('leaves other errors that mention the context alone', () => {
    expect(chatHttpError(400, '{"error":{"message":"context must be a string"}}', 'X').code).toBe('provider_error');
    expect(chatHttpError(500, '{"error":{"message":"maximum context length is 4096"}}', 'X').code).toBe('provider_error');
  });
});

describe('chatHttpError', () => {
  it('maps rejected keys, including Gemini’s HTTP 400 array reply', () => {
    expect(chatHttpError(401, '', 'OpenAI')).toMatchObject({
      code: 'invalid_api_key',
      message: 'OpenAI rejected the API key or access token. Check it in Settings.',
    });
    const gemini = '[{"error":{"code":400,"message":"Please pass a valid API key","status":"INVALID_ARGUMENT"}}]';
    expect(chatHttpError(400, gemini, 'Google Gemini').code).toBe('invalid_api_key');
  });

  it('explains a missing endpoint, but passes through the provider’s own 404 message', () => {
    expect(chatHttpError(404, '{"detail":"Not Found"}', 'Your server').message).toMatch(/has no OpenAI-compatible API/);
    expect(chatHttpError(404, '{"error":{"message":"The model `x` does not exist.","code":404}}', 'Your server').message).toBe(
      'Your server returned HTTP 404: The model `x` does not exist.',
    );
  });

  it('includes the provider’s message for other failures', () => {
    expect(chatHttpError(400, '{"object":"error","message":"temperature must be at most 2"}', 'Your server').message).toBe(
      'Your server returned HTTP 400: temperature must be at most 2',
    );
    expect(chatHttpError(502, 'Bad gateway', 'Your server').message).toBe('Your server returned HTTP 502.');
    expect(chatHttpError(429, '', 'OpenRouter').code).toBe('rate_limited');
  });
});

describe('isFormatRejection', () => {
  it('retries only request-format rejections, never auth or missing models', () => {
    expect(isFormatRejection(400, chatHttpError(400, '{"error":{"message":"response_format not supported"}}', 'X'))).toBe(true);
    expect(isFormatRejection(422, chatHttpError(422, '{"detail":"extra field"}', 'X'))).toBe(true);
    expect(isFormatRejection(400, chatHttpError(400, '{"error":{"message":"invalid api key"}}', 'X'))).toBe(false);
    expect(isFormatRejection(404, chatHttpError(404, '', 'X'))).toBe(false);
  });
});
