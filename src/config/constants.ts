import type { AppSettings, ClaudeModelId, TranscriptionProviderId } from '@/domain/types';

export interface ClaudeModelInfo {
  id: ClaudeModelId;
  label: string;
  description: string;
  /** USD per million tokens, used only for the cost estimate shown in the UI. */
  inputPricePerMTok: number;
  outputPricePerMTok: number;
  /** Whether the server-side refusal fallback (`fallbacks: "default"`) applies. */
  supportsServerFallback: boolean;
}

/** Update the prices here if Anthropic's pricing changes. */
export const CLAUDE_MODELS: readonly ClaudeModelInfo[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    description: 'Highest quality minutes (default)',
    inputPricePerMTok: 4,
    outputPricePerMTok: 20,
    supportsServerFallback: true,
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    description: 'Faster, about half the cost',
    inputPricePerMTok: 2,
    outputPricePerMTok: 10,
    supportsServerFallback: true,
  },
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    description: 'Fastest and cheapest',
    inputPricePerMTok: 0.1,
    outputPricePerMTok: 0.5,
    supportsServerFallback: false,
  },
];

export function getModelInfo(id: string | null | undefined): ClaudeModelInfo | undefined {
  return CLAUDE_MODELS.find((model) => model.id === id);
}

export interface TranscriptionProviderInfo {
  id: TranscriptionProviderId;
  label: string;
  description: string;
  keyLabel: string;
}

export const TRANSCRIPTION_PROVIDERS: readonly TranscriptionProviderInfo[] = [
  {
    id: 'deepgram',
    label: 'Deepgram Nova-3',
    description: 'Identifies speakers. No practical length limit.',
    keyLabel: 'Deepgram API key',
  },
  {
    id: 'openai',
    label: 'OpenAI Whisper',
    description: 'No speaker labels. Max 25 MB (~1.5 h) per recording.',
    keyLabel: 'OpenAI API key',
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  model: 'claude-opus-5-5',
  transcriptionProvider: 'deepgram',
  language: 'en',
  keepAudio: false,
  serverUrl: '',
};

/** Tuning for the local memory / similarity engine. All of this runs on-device at zero token cost. */
export const MEMORY = {
  /** Terms kept per meeting vector. Small vectors keep storage low (~1 KB per meeting). */
  vectorTerms: 60,
  /** Earlier meetings whose digests are passed to Claude as context. */
  candidateLimit: 3,
  candidateMinScore: 0.12,
  /** Minimum hybrid score to show a meeting as "related". */
  linkMinScore: 0.25,
  /** Minimum hybrid score to put two meetings in the same series. */
  seriesMinScore: 0.45,
  /** Added to the score of meetings Claude confirmed as related. */
  llmConfirmedBoost: 0.25,
  maxLinks: 5,
  maxOpenItemsInPrompt: 15,
  topicVocabularySize: 40,
  maxTopicsPerMeeting: 6,
  askContextMeetings: 6,
} as const;

export const LLM = {
  maxTokens: 16000,
  /** Guard against sending absurdly long transcripts; ~600k tokens is well past 24 h of speech. */
  maxTranscriptTokens: 600_000,
  minutesEffort: 'medium',
  askEffort: 'low',
  requestTimeoutMs: 10 * 60 * 1000,
  serverFallbackBeta: 'server-side-fallback-2026-07-01',
} as const;

/** OpenAI's documented upload limit for the transcription endpoint. */
export const OPENAI_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Recordings shorter than this are discarded as accidental taps. */
export const MIN_RECORDING_MS = 2000;
