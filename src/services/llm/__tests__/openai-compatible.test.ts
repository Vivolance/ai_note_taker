import { AskOutputSchema } from '../schemas';
import { listModels, requestChatJson } from '../openai-compatible';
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
    fetchMock.mockResolvedValue(reply(400, { error: { message: 'maximum context length exceeded' } }));
    await expect(requestChatJson(target(), request)).rejects.toThrow('Example AI returned HTTP 400: maximum context length exceeded');
    expect(fetchMock).toHaveBeenCalledTimes(3);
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

describe('listModels', () => {
  it('names the provider when listing fails', async () => {
    fetchMock.mockResolvedValueOnce(reply(401, ''));
    await expect(listModels(target({ label: 'Mistral' }))).rejects.toThrow(/^Mistral rejected the API key/);
  });
});
