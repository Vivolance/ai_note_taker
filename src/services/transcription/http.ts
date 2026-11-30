import { AppError } from '@/lib/errors';

export function buildQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

/** Maps an HTTP status from a speech-to-text provider into an AppError. */
export function providerHttpError(provider: string, status: number, body: string): AppError {
  if (status === 401 || status === 403) {
    return new AppError('invalid_api_key', `${provider} rejected the API key. Check it in Settings.`);
  }
  if (status === 413) {
    return new AppError('audio_too_large', `The recording is too large for ${provider}.`);
  }
  if (status === 429) {
    return new AppError('rate_limited', `${provider} is rate limiting requests. Retry in a minute.`);
  }
  const detail = extractErrorMessage(body);
  return new AppError(
    'provider_error',
    `${provider} transcription failed (HTTP ${status})${detail ? `: ${detail}` : '.'}`,
  );
}

function extractErrorMessage(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const nested = record.error;
      const message =
        (typeof nested === 'object' && nested && (nested as Record<string, unknown>).message) ||
        record.err_msg ||
        record.message ||
        (typeof nested === 'string' ? nested : null);
      if (typeof message === 'string') return message.slice(0, 200);
    }
  } catch {
    // Not JSON; fall through.
  }
  return null;
}

export function parseJsonBody(provider: string, body: string): unknown {
  try {
    return JSON.parse(body);
  } catch (error) {
    throw new AppError('provider_error', `${provider} returned an unreadable response.`, { cause: error });
  }
}
