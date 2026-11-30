import { z } from 'zod';

import type { Transcript, TranscriptSegment } from '@/domain/types';
import { AppError } from '@/lib/errors';

/*
 * Provider responses are untrusted external data, so they are validated with
 * zod before use. Parsers are pure functions to keep them unit-testable.
 */

const DeepgramResponseSchema = z.object({
  results: z.object({
    utterances: z
      .array(
        z.object({
          start: z.number(),
          end: z.number(),
          speaker: z.number().optional(),
          transcript: z.string(),
        }),
      )
      .optional(),
    channels: z
      .array(
        z.object({
          detected_language: z.string().optional(),
          alternatives: z.array(z.object({ transcript: z.string() })),
        }),
      )
      .default([]),
  }),
});

export function parseDeepgramResponse(json: unknown, requestedLanguage: string): Transcript {
  const parsed = DeepgramResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AppError('provider_error', 'Deepgram returned an unexpected response.', { cause: parsed.error });
  }
  const { utterances, channels } = parsed.data.results;
  const channel = channels[0];

  let segments: TranscriptSegment[];
  if (utterances && utterances.length > 0) {
    segments = utterances.map((utterance) => ({
      start: utterance.start,
      end: utterance.end,
      speaker: utterance.speaker === undefined ? null : `S${utterance.speaker + 1}`,
      text: utterance.transcript.trim(),
    }));
  } else {
    const text = channel?.alternatives[0]?.transcript.trim() ?? '';
    segments = text ? [{ start: 0, end: 0, speaker: null, text }] : [];
  }

  return {
    provider: 'deepgram',
    language: channel?.detected_language ?? (requestedLanguage === 'auto' ? null : requestedLanguage),
    segments: segments.filter((segment) => segment.text.length > 0),
  };
}

const WhisperResponseSchema = z.object({
  text: z.string(),
  language: z.string().optional(),
  segments: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        text: z.string(),
      }),
    )
    .optional(),
});

export function parseWhisperResponse(json: unknown): Transcript {
  const parsed = WhisperResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new AppError('provider_error', 'OpenAI returned an unexpected response.', { cause: parsed.error });
  }
  const { text, language, segments } = parsed.data;

  const mapped: TranscriptSegment[] =
    segments && segments.length > 0
      ? segments.map((segment) => ({ start: segment.start, end: segment.end, speaker: null, text: segment.text.trim() }))
      : [{ start: 0, end: 0, speaker: null, text: text.trim() }];

  return {
    provider: 'openai',
    language: language ?? null,
    segments: mapped.filter((segment) => segment.text.length > 0),
  };
}
