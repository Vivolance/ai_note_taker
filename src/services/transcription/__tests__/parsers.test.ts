import { AppError } from '@/lib/errors';

import { buildQuery, providerHttpError } from '../http';
import { parseDeepgramResponse, parseWhisperResponse } from '../parsers';

describe('parseDeepgramResponse', () => {
  it('maps diarized utterances to 1-based speaker labels', () => {
    const transcript = parseDeepgramResponse(
      {
        results: {
          channels: [{ detected_language: 'en', alternatives: [{ transcript: 'Hello there. Hi.' }] }],
          utterances: [
            { start: 0.2, end: 1.4, speaker: 0, transcript: 'Hello there.' },
            { start: 1.6, end: 2.0, speaker: 1, transcript: ' Hi. ' },
            { start: 2.1, end: 2.2, speaker: 1, transcript: '' },
          ],
        },
      },
      'auto',
    );
    expect(transcript).toEqual({
      provider: 'deepgram',
      language: 'en',
      segments: [
        { start: 0.2, end: 1.4, speaker: 'S1', text: 'Hello there.' },
        { start: 1.6, end: 2.0, speaker: 'S2', text: 'Hi.' },
      ],
    });
  });

  it('falls back to the channel transcript without utterances', () => {
    const transcript = parseDeepgramResponse(
      { results: { channels: [{ alternatives: [{ transcript: 'Only text' }] }] } },
      'en',
    );
    expect(transcript.segments).toEqual([{ start: 0, end: 0, speaker: null, text: 'Only text' }]);
    expect(transcript.language).toBe('en');
  });

  it('rejects malformed responses with an AppError', () => {
    expect(() => parseDeepgramResponse({ nope: true }, 'en')).toThrow(AppError);
  });
});

describe('parseWhisperResponse', () => {
  it('uses verbose_json segments when present', () => {
    const transcript = parseWhisperResponse({
      text: 'A. B.',
      language: 'english',
      segments: [
        { start: 0, end: 2, text: ' A.' },
        { start: 2, end: 4, text: ' B.' },
      ],
    });
    expect(transcript.segments).toEqual([
      { start: 0, end: 2, speaker: null, text: 'A.' },
      { start: 2, end: 4, speaker: null, text: 'B.' },
    ]);
  });

  it('falls back to the full text', () => {
    expect(parseWhisperResponse({ text: 'Just text' }).segments).toEqual([
      { start: 0, end: 0, speaker: null, text: 'Just text' },
    ]);
  });
});

describe('http helpers', () => {
  it('encodes query parameters', () => {
    expect(buildQuery({ model: 'nova-3', language: 'zh-TW' })).toBe('model=nova-3&language=zh-TW');
  });

  it('maps provider HTTP errors to helpful codes', () => {
    expect(providerHttpError('Deepgram', 401, '').code).toBe('invalid_api_key');
    expect(providerHttpError('Deepgram', 429, '').code).toBe('rate_limited');
    const error = providerHttpError('OpenAI', 400, '{"error":{"message":"Invalid file format."}}');
    expect(error.code).toBe('provider_error');
    expect(error.message).toBe('OpenAI transcription failed (HTTP 400): Invalid file format.');
  });
});
