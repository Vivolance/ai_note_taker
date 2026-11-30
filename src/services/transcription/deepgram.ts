import { File, UploadType } from 'expo-file-system';

import { AppError } from '@/lib/errors';

import { buildQuery, parseJsonBody, providerHttpError } from './http';
import { parseDeepgramResponse } from './parsers';
import type { TranscriptionProvider } from './types';

const ENDPOINT = 'https://api.deepgram.com/v1/listen';

export function buildDeepgramUrl(language: string): string {
  const params: Record<string, string> = {
    model: 'nova-3',
    smart_format: 'true',
    punctuate: 'true',
    diarize: 'true',
    utterances: 'true',
  };
  if (language === 'auto') params.detect_language = 'true';
  else params.language = language;
  return `${ENDPOINT}?${buildQuery(params)}`;
}

export const deepgramProvider: TranscriptionProvider = {
  id: 'deepgram',

  async transcribe(audioUri, apiKey, { language }) {
    const file = new File(audioUri);
    if (!file.exists) throw new AppError('audio_missing', 'The audio file for this meeting no longer exists.');

    // Streams the file from disk (no base64 copy in JS memory). A background
    // session lets iOS finish the upload if the user leaves the app.
    const result = await file.upload(buildDeepgramUrl(language), {
      httpMethod: 'POST',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'audio/mp4' },
      sessionType: 'background',
    });

    if (result.status < 200 || result.status >= 300) {
      throw providerHttpError('Deepgram', result.status, result.body);
    }
    return parseDeepgramResponse(parseJsonBody('Deepgram', result.body), language);
  },
};
