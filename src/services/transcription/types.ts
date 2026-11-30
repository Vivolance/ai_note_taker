import type { Transcript, TranscriptionProviderId } from '@/domain/types';

export interface TranscribeOptions {
  /** BCP-47 code ("en", "zh") or "auto" for provider-side detection. */
  language: string;
}

/**
 * Speech-to-text is behind this interface so providers can be swapped (or an
 * on-device engine such as whisper.cpp added) without touching the pipeline.
 */
export interface TranscriptionProvider {
  readonly id: TranscriptionProviderId;
  transcribe(audioUri: string, apiKey: string, options: TranscribeOptions): Promise<Transcript>;
}
