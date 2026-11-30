import type { TranscriptionProviderId } from '@/domain/types';

import { deepgramProvider } from './deepgram';
import { openAiWhisperProvider } from './openai-whisper';
import type { TranscriptionProvider } from './types';

const PROVIDERS: Record<TranscriptionProviderId, TranscriptionProvider> = {
  deepgram: deepgramProvider,
  openai: openAiWhisperProvider,
};

export function getTranscriptionProvider(id: TranscriptionProviderId): TranscriptionProvider {
  return PROVIDERS[id];
}

export type { TranscribeOptions, TranscriptionProvider } from './types';
