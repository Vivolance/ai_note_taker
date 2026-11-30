import Anthropic from '@anthropic-ai/sdk';

import { getModelInfo, LLM } from '@/config/constants';
import type { ClaudeModelId } from '@/domain/types';
import { AppError } from '@/lib/errors';

/**
 * The API key comes from the device keychain (see data/secrets.ts) and is only
 * ever sent to api.anthropic.com. For distribution beyond a trusted team, put a
 * small backend proxy in front of the API instead of shipping user keys.
 */
export function createClaudeClient(apiKey: string): Anthropic {
  if (!apiKey) throw new AppError('missing_api_key', 'Add your Anthropic API key in Settings.');
  return new Anthropic({ apiKey, maxRetries: 2, timeout: LLM.requestTimeoutMs });
}

/**
 * Opt into server-side refusal fallbacks where the model supports them, so a
 * false-positive safety decline is retried on Anthropic's recommended model
 * inside the same request instead of failing the meeting.
 */
export function fallbackParams(model: ClaudeModelId) {
  return getModelInfo(model)?.supportsServerFallback
    ? { betas: [LLM.serverFallbackBeta], fallbacks: 'default' as const }
    : {};
}

/** Maps SDK errors (most specific first) to user-presentable AppErrors. */
export function toClaudeAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new AppError('invalid_api_key', 'Claude rejected the API key. Check it in Settings.', { cause: error });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AppError('rate_limited', 'Claude is rate limiting requests. Wait a minute and retry.', { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new AppError('network', 'The request to Claude timed out. Check your connection and retry.', { cause: error });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AppError('network', 'Could not reach Claude. Check your connection and retry.', { cause: error });
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new AppError('provider_error', `Claude rejected the request: ${error.message}`, { cause: error });
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new AppError('provider_error', 'Claude is temporarily unavailable. Retry in a few minutes.', { cause: error });
  }
  if (error instanceof Anthropic.APIError) {
    return new AppError('provider_error', `Claude API error (${error.status ?? 'unknown'}).`, { cause: error });
  }
  return new AppError('unknown', 'Unexpected error while talking to Claude.', { cause: error });
}

interface StopInfo {
  stop_reason: string | null;
}

/** Converts non-success stop reasons into AppErrors. Call before reading content. */
export function assertCompleted(response: StopInfo): void {
  if (response.stop_reason === 'refusal') {
    throw new AppError('model_refused', 'Claude declined to process this content.');
  }
  if (response.stop_reason === 'max_tokens') {
    throw new AppError('output_truncated', 'The response was cut off. Try regenerating, or a different model.');
  }
}
