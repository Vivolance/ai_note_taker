export type AppErrorCode =
  | 'missing_api_key'
  | 'not_configured'
  | 'invalid_api_key'
  | 'rate_limited'
  | 'network'
  | 'provider_error'
  | 'model_refused'
  | 'output_truncated'
  | 'invalid_model_output'
  | 'empty_transcript'
  | 'audio_missing'
  | 'audio_too_large'
  | 'transcript_too_long'
  | 'context_exceeded'
  | 'invalid_backup'
  | 'wrong_passphrase'
  | 'permission_denied'
  | 'unknown';

/**
 * An error whose message is safe and meaningful to show to the user.
 * Never put secrets (API keys) into the message.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}

export function toUserMessage(error: unknown): string {
  if (error instanceof AppError) return error.message;
  if (error instanceof Error && error.message) return `Unexpected error: ${error.message}`;
  return 'Something went wrong. Please try again.';
}

export function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
