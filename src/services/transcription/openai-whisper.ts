import { File, UploadType } from 'expo-file-system';

import { OPENAI_MAX_UPLOAD_BYTES } from '@/config/constants';
import { AppError } from '@/lib/errors';

import { parseJsonBody, providerHttpError } from './http';
import { parseWhisperResponse } from './parsers';
import type { TranscriptionProvider } from './types';

const ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';

export const openAiWhisperProvider: TranscriptionProvider = {
  id: 'openai',

  async transcribe(audioUri, apiKey, { language }) {
    const file = new File(audioUri);
    if (!file.exists) throw new AppError('audio_missing', 'The audio file for this meeting no longer exists.');
    if (file.size > OPENAI_MAX_UPLOAD_BYTES) {
      throw new AppError(
        'audio_too_large',
        'This recording is larger than OpenAI’s 25 MB limit. Switch to Deepgram in Settings and retry.',
      );
    }

    // verbose_json returns per-segment timestamps, used for key-point highlights.
    const parameters: Record<string, string> = { model: 'whisper-1', response_format: 'verbose_json' };
    if (language !== 'auto') parameters.language = language.split('-')[0];

    const result = await file.upload(ENDPOINT, {
      httpMethod: 'POST',
      uploadType: UploadType.MULTIPART,
      fieldName: 'file',
      mimeType: 'audio/m4a',
      parameters,
      headers: { Authorization: `Bearer ${apiKey}` },
      sessionType: 'background',
    });

    if (result.status < 200 || result.status >= 300) {
      throw providerHttpError('OpenAI', result.status, result.body);
    }
    return parseWhisperResponse(parseJsonBody('OpenAI', result.body));
  },
};
