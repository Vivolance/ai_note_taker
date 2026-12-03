import type { AppSettings, ClaudeModelId, LlmProviderId, TranscriptionProviderId } from '@/domain/types';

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

export interface LlmProviderInfo {
  id: LlmProviderId;
  label: string;
  description: string;
}

export const LLM_PROVIDERS: readonly LlmProviderInfo[] = [
  {
    id: 'claude',
    label: 'Claude (Anthropic)',
    description: 'Best quality. Needs an Anthropic API key.',
  },
  {
    id: 'api',
    label: 'Another AI service',
    description: 'OpenAI, Gemini, DeepSeek, OpenRouter, Groq, Mistral or any OpenAI-compatible API, with your API key.',
  },
  {
    id: 'server',
    label: 'Self-hosted model',
    description: 'A model on your own server (vLLM, Ollama, LM Studio…) at the server address above.',
  },
];

export interface ApiPreset {
  id: string;
  label: string;
  /** OpenAI-compatible API base, including the version path. */
  baseUrl: string;
  /** Where to create an API key, shown in Settings. */
  keyUrl: string;
}

/** Services with an OpenAI-compatible chat completions API. Any other one works via a custom base URL. */
export const API_PRESETS: readonly ApiPreset[] = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyUrl: 'platform.openai.com' },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'aistudio.google.com',
  },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'platform.deepseek.com' },
  { id: 'openrouter', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'openrouter.ai/keys' },
  { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'console.groq.com' },
  { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'console.mistral.ai' },
];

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
  ownerName: '',
  llmProvider: 'claude',
  model: 'claude-opus-5-5',
  apiBaseUrl: 'https://api.openai.com/v1',
  apiModel: '',
  serverModel: '',
  serverContextTokens: 16_384,
  transcriptionProvider: 'deepgram',
  language: 'en',
  keepAudio: false,
  serverUrl: '',
  lastBackupAt: null,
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
  /** Known people/organizations offered to the model so it reuses them instead of creating duplicates. */
  entitiesInPrompt: 30,
  maxEntitiesPerMeeting: 40,
  /** Upcoming plans offered to the model so it can tell when a meeting moves or cancels one. */
  eventsInPrompt: 15,
  upcomingEventDays: 60,
  maxEventsPerMeeting: 20,
  /** Length assumed for a meeting or work session when none was stated. */
  defaultEventMinutes: 60,
  /** Two overlapping plans that start this close together with similar titles are probably the same plan. */
  duplicateWindowMinutes: 30,
  duplicateTitleSimilarity: 0.5,
  /** Clashes explained by the model per processed meeting; the rest are still shown. */
  maxAdvicePerMeeting: 3,
  /** Plans and clashes shown on the Follow-ups tab and passed to Ask. */
  agendaDays: 14,
} as const;

export const LLM = {
  maxTokens: 16000,
  /** Guard against sending absurdly long transcripts; ~600k tokens is well past 24 h of speech. */
  maxTranscriptTokens: 600_000,
  minutesEffort: 'medium',
  askEffort: 'low',
  requestTimeoutMs: 10 * 60 * 1000,
  /** A self-hosted model on a home GPU (or CPU) can take much longer than a cloud API. */
  selfHostedTimeoutMs: 30 * 60 * 1000,
  /**
   * Room kept free in the context for the reply (and a reasoning model's
   * thinking), as a share of the context, capped. Parts of a long transcript
   * are condensed with a smaller reserve, since notes are short.
   */
  replyReserveShare: 0.25,
  maxReplyReserveTokens: 8_192,
  maxNotesReserveTokens: 4_096,
  /** Condense rounds before giving up on an extremely long transcript. */
  maxCondenseRounds: 3,
  /** Shortest notes asked for per part; below this they would lose the commitments. */
  minNotesWords: 80,
  serverFallbackBeta: 'server-side-fallback-2026-07-01',
} as const;

/** OpenAI-compatible endpoints, relative to an API base such as "https://api.openai.com/v1". */
export const OPENAI_COMPATIBLE = {
  chatPath: '/chat/completions',
  modelsPath: '/models',
  /** Appended to a self-hosted server address that doesn't already end in it. */
  selfHostedVersionPath: '/v1',
} as const;

/** OpenAI's documented upload limit for the transcription endpoint. */
export const OPENAI_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Recordings shorter than this are discarded as accidental taps. */
export const MIN_RECORDING_MS = 2000;
