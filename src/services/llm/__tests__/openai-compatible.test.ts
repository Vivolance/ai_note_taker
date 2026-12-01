import { AskOutputSchema } from '../schemas';
import { detectContextTokens, listModels, requestChatJson, requestChatText } from '../openai-compatible';
import type { CompatibleTarget } from '../target';

jest.mock('@/data/secrets', () => ({ getSecret: async () => null }));

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const reply = (status: number, body: unknown) =>
  ({ ok: status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }) as Response;

const completion = (content: string) =>
  reply(200, {
    object: 'chat.completion',
    model: 'served-model',
    choices: [{ index: 0, message: { content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 8 },
  });

const request = { system: 'Answer.', user: 'Q?', schemaName: 'meeting_answer', schema: AskOutputSchema };
const sentBody = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body as string);

let targetCounter = 0;
/** A distinct base URL per test, so the remembered request format doesn't leak between tests. */
const target = (patch: Partial<CompatibleTarget> = {}): CompatibleTarget => ({
  provider: 'openai-compatible',
  connection: { baseUrl: `https://api${++targetCounter}.example.com/v1`, token: 'sk-test' },
  label: 'Example AI',
  model: 'chat-model',
  ...patch,
});

describe('requestChatJson', () => {
  it('posts to {base}/chat/completions with the key and returns validated output', async () => {
    const chosen = target();
    fetchMock.mockResolvedValueOnce(completion('{"answer":"March 3","citedMeetingRefs":["M1"]}'));

    const result = await requestChatJson(chosen, request);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${chosen.connection.baseUrl}/chat/completions`);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer sk-test', 'Content-Type': 'application/json' });
    expect(sentBody(0)).toMatchObject({ model: 'chat-model', stream: true, response_format: { type: 'json_schema' } });
    expect(result).toEqual({
      output: { answer: 'March 3', citedMeetingRefs: ['M1'] },
      model: 'served-model',
      inputTokens: 30,
      outputTokens: 8,
    });
  });

  it('steps down to JSON mode and then a plain request when the format is rejected, and remembers it', async () => {
    const chosen = target();
    fetchMock
      .mockResolvedValueOnce(reply(422, { detail: 'response_format: unknown variant `json_schema`' }))
      .mockResolvedValueOnce(reply(400, { error: { message: 'stream_options is not supported' } }))
      .mockResolvedValueOnce(completion('{"answer":"ok","citedMeetingRefs":[]}'));

    await expect(requestChatJson(chosen, request)).resolves.toMatchObject({ output: { answer: 'ok' } });
    expect(sentBody(0).response_format.type).toBe('json_schema');
    expect(sentBody(1).response_format.type).toBe('json_object');
    expect(sentBody(2)).not.toHaveProperty('response_format');

    fetchMock.mockResolvedValueOnce(completion('{"answer":"again","citedMeetingRefs":[]}'));
    await requestChatJson(chosen, request);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(sentBody(3)).not.toHaveProperty('response_format');
  });

  it('does not retry a rejected key', async () => {
    fetchMock.mockResolvedValueOnce(reply(401, { error: { message: 'Incorrect API key provided' } }));
    await expect(requestChatJson(target(), request)).rejects.toMatchObject({ code: 'invalid_api_key' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces the last error when every format is rejected', async () => {
    fetchMock.mockResolvedValue(reply(400, { error: { message: 'unsupported parameter' } }));
    await expect(requestChatJson(target(), request)).rejects.toThrow('Example AI returned HTTP 400: unsupported parameter');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not resend a prompt the server refused as too long', async () => {
    fetchMock.mockResolvedValue(
      reply(400, { object: 'error', message: "This model's maximum context length is 8192 tokens.", code: 400 }),
    );
    await expect(requestChatJson(target(), request)).rejects.toMatchObject({ code: 'context_exceeded', contextTokens: 8_192 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses the first listed chat model when none is set', async () => {
    const chosen = target({ model: '', label: 'Your server' });
    fetchMock
      .mockResolvedValueOnce(reply(200, { data: [{ id: 'nomic-embed-text' }, { id: 'deepseek-v4-flash' }] }))
      .mockResolvedValueOnce(completion('{"answer":"ok","citedMeetingRefs":[]}'));

    await requestChatJson(chosen, request);

    expect(fetchMock.mock.calls[0][0]).toBe(`${chosen.connection.baseUrl}/models`);
    expect(sentBody(1).model).toBe('deepseek-v4-flash');
  });
});

describe('unusable replies', () => {
  it('retries once, telling the model what was wrong, and adds up the tokens', async () => {
    fetchMock
      .mockResolvedValueOnce(completion('Sure! The answer is March 3.'))
      .mockResolvedValueOnce(completion('{"answer":"March 3","citedMeetingRefs":["M1"]}'));

    const result = await requestChatJson(target(), request);

    expect(result).toMatchObject({ output: { answer: 'March 3' }, inputTokens: 60, outputTokens: 16 });
    expect(sentBody(0).messages[1].content).toBe('Q?');
    expect(sentBody(1).messages[1].content).toMatch(
      /^Q\?\n\nYour previous reply could not be used because the reply contained no JSON object\. Reply again/,
    );
  });

  it('gives up after the second unusable reply', async () => {
    fetchMock.mockResolvedValue(completion('{"nothing": "useful"}'));
    await expect(requestChatJson(target(), request)).rejects.toMatchObject({ code: 'invalid_model_output' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a reply that was cut off', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(200, { model: 'm', choices: [{ message: { content: '{"answer":"Mar' }, finish_reason: 'length' }] }),
    );
    await expect(requestChatJson(target(), request)).rejects.toMatchObject({ code: 'output_truncated' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('requestChatText', () => {
  it('returns plain text without reasoning and without asking for JSON', async () => {
    fetchMock.mockResolvedValueOnce(completion('Thinking about it...</think>\n[00:10] S1: Migration starts tomorrow 1pm'));
    const result = await requestChatText(target(), { system: 'Condense.', user: 'Part 1' });
    expect(result).toMatchObject({ text: '[00:10] S1: Migration starts tomorrow 1pm', model: 'served-model', inputTokens: 30 });
    expect(sentBody(0)).not.toHaveProperty('response_format');
    expect(sentBody(0).messages).toEqual([
      { role: 'system', content: 'Condense.' },
      { role: 'user', content: 'Part 1' },
    ]);
  });
});

describe('listModels', () => {
  it('names the provider when listing fails', async () => {
    fetchMock.mockResolvedValueOnce(reply(401, ''));
    await expect(listModels(target({ label: 'Mistral' }))).rejects.toThrow(/^Mistral rejected the API key/);
  });
});

describe('detectContextTokens', () => {
  const vllmModels = { object: 'list', data: [{ id: 'deepseek-r1', object: 'model', owned_by: 'vllm', max_model_len: 32_768 }] };

  it('reads vLLM’s max_model_len for the configured model', async () => {
    const chosen = target({ model: 'deepseek-r1' });
    fetchMock.mockResolvedValueOnce(reply(200, vllmModels));
    await expect(detectContextTokens(chosen)).resolves.toBe(32_768);
    expect(fetchMock.mock.calls[0][0]).toBe(`${chosen.connection.baseUrl}/models`);
  });

  it('returns null, never throws, when the server says nothing or is unreachable', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { data: [{ id: 'deepseek-r1' }] }));
    await expect(detectContextTokens(target({ model: 'deepseek-r1' }))).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(reply(404, { detail: 'Not Found' }));
    await expect(detectContextTokens(target())).resolves.toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    await expect(detectContextTokens(target())).resolves.toBeNull();
  });
});
