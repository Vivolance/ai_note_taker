import { AppError } from '@/lib/errors';

import { serverFetch, testServerConnection } from '../client';

jest.mock('@/data/secrets', () => ({ getSecret: async () => null }));

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit]>();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const response = (status: number) => ({ status }) as Response;

describe('serverFetch', () => {
  it('joins the path and sends the bearer token', async () => {
    fetchMock.mockResolvedValue(response(200));
    await serverFetch({ baseUrl: 'http://192.168.1.20:8038/api', token: 'abc' }, '/meetings', { method: 'POST', body: '{}' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://192.168.1.20:8038/api/meetings');
    expect(init).toMatchObject({ method: 'POST', body: '{}', headers: { Accept: 'application/json', Authorization: 'Bearer abc' } });
  });

  it('omits the Authorization header without a token', async () => {
    fetchMock.mockResolvedValue(response(200));
    await serverFetch({ baseUrl: 'http://h:1', token: null });
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Accept: 'application/json' });
  });

  it('turns network failures into actionable errors', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    await expect(serverFetch({ baseUrl: 'http://192.168.1.20:8038', token: null })).rejects.toThrow(
      /listening on all interfaces \(0\.0\.0\.0/,
    );
    await expect(serverFetch({ baseUrl: 'http://localhost:8038', token: null })).rejects.toThrow(/is the phone itself/);
    await expect(serverFetch({ baseUrl: 'https://api.openai.com/v1', token: 'sk' })).rejects.toThrow(
      'Couldn’t reach api.openai.com. Check the phone’s internet connection and that the address is correct.',
    );
  });

  it('times out instead of hanging', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const error = await serverFetch({ baseUrl: 'http://h:1', token: null }, '', { timeoutMs: 20 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).message).toMatch(/didn’t respond/);
  });
});

describe('testServerConnection', () => {
  const connection = { baseUrl: 'http://192.168.1.20:8038', token: null };

  it('treats any HTTP response as reachable', async () => {
    fetchMock.mockResolvedValue(response(404));
    expect(await testServerConnection(connection)).toMatchObject({ ok: true, status: 404 });
  });

  it('flags rejected credentials', async () => {
    fetchMock.mockResolvedValue(response(401));
    const result = await testServerConnection(connection);
    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(result.message).toMatch(/access token/);
  });

  it('reports unreachable servers without throwing', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    expect(await testServerConnection(connection)).toMatchObject({ ok: false, status: null });
  });
});
