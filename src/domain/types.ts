/**
 * Core domain model. These types are storage- and provider-agnostic: the data
 * layer maps SQLite rows into them and the services consume them.
 */

export type MeetingStatus = 'recorded' | 'transcribing' | 'summarizing' | 'ready' | 'failed';
export type Priority = 'high' | 'medium' | 'low';
export type ActionStatus = 'open' | 'done';

export type TranscriptionProviderId = 'deepgram' | 'openai';
export type ClaudeModelId = 'claude-opus-5-5' | 'claude-sonnet-5-5' | 'claude-haiku-5-5';
/**
 * Who writes the minutes and answers questions: Claude, another AI service
 * with an OpenAI-compatible API and the user's API key, or a self-hosted model
 * on the user's server.
 */
export type LlmProviderId = 'claude' | 'api' | 'server';

export interface TranscriptSegment {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  /** Speaker label such as "S1", or null when the provider has no diarization. */
  speaker: string | null;
  text: string;
}

export interface Transcript {
  provider: TranscriptionProviderId;
  language: string | null;
  segments: TranscriptSegment[];
}

export interface KeyPoint {
  text: string;
  importance: Priority;
  /** Seconds into the recording where this was discussed, if known. */
  at: number | null;
}

/** What the user said about one voice in a meeting ("Who's who"). */
export interface SpeakerAnswer {
  name: string;
  /** The voice is the person using the app. */
  isMe: boolean;
}

/** Speaker label ("S2") → the user's answer, for one meeting. Labels mean nothing across meetings. */
export type SpeakerAnswers = Readonly<Record<string, SpeakerAnswer>>;

/**
 * Who a voice probably is, as the model read it from the transcript. A
 * suggestion: names the user confirms are stored on the meeting (`speakers`).
 */
export interface Participant {
  speakerLabel: string | null;
  name: string;
  /** Where the transcript shows it, e.g. "addressed as Priya at 00:01". */
  evidence: string | null;
}

/** The structured part of the minutes that is stored as one JSON column. */
export interface MinutesDetail {
  keyPoints: KeyPoint[];
  decisions: string[];
  openQuestions: string[];
  participants: Participant[];
}

export interface Meeting {
  id: string;
  title: string;
  /** True when the user named the meeting; the LLM must not rename it. */
  titleLocked: boolean;
  createdAt: number;
  durationMs: number;
  status: MeetingStatus;
  error: string | null;
  audioUri: string | null;
  summary: string | null;
  /** Compact (<= ~60 words) memory used for cross-meeting retrieval. */
  digest: string | null;
  continuityNotes: string | null;
  detail: MinutesDetail | null;
  seriesId: string | null;
  topics: string[];
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Who the voices are, as the user said ("Who's who"). Kept when the minutes are regenerated. */
  speakers: SpeakerAnswers;
  updatedAt: number;
}

export interface MeetingListItem {
  id: string;
  title: string;
  createdAt: number;
  durationMs: number;
  status: MeetingStatus;
  summary: string | null;
  seriesId: string | null;
  topics: string[];
  openActionCount: number;
}

export interface ActionItem {
  id: string;
  meetingId: string;
  text: string;
  /** A name said in the meeting, or the name the user gave the voice that took it on. */
  owner: string | null;
  /** The voice that took it on ("I'll do it") when no name said who; its owner comes from "Who's who". */
  ownerSpeaker: string | null;
  /** ISO date (YYYY-MM-DD) or null. */
  dueDate: string | null;
  priority: Priority;
  status: ActionStatus;
  completedAt: number | null;
  /** Set when a later meeting showed this item was completed. */
  resolvedByMeetingId: string | null;
  createdAt: number;
}

export interface ActionItemWithMeeting extends ActionItem {
  meetingTitle: string;
  meetingCreatedAt: number;
}

export interface RelatedMeeting {
  id: string;
  title: string;
  createdAt: number;
  score: number;
}

/** Sparse bag-of-words vector: term -> normalized weight. */
export type TermVector = Record<string, number>;

/*
 * Memory layer: the people, organizations and projects meetings mention, and
 * the plans with a time that meetings agree on. Plans are compared locally to
 * find clashes; the model only extracts them and explains what it found.
 */

export type EntityType = 'person' | 'organization' | 'project' | 'place' | 'other';
export type EventKind = 'meeting' | 'work' | 'deadline' | 'other';
export type EventStatus = 'planned' | 'tentative' | 'cancelled';
export type InsightKind = 'clash' | 'duplicate';

/** A plan with a date, extracted from a meeting (“demo with Acme tomorrow at 1pm”). */
export interface ScheduledEvent {
  id: string;
  meetingId: string;
  meetingTitle: string;
  title: string;
  kind: EventKind;
  status: EventStatus;
  /** Epoch ms in the device's time zone, as stated in the meeting. */
  startAt: number;
  endAt: number;
  allDay: boolean;
  /** True when no end or length was stated and a default length was assumed. */
  endAssumed: boolean;
  /** Whether the person recording takes part or has to act. */
  involvesMe: boolean;
  owner: string | null;
  location: string | null;
  /** Seconds into the recording where it was agreed. */
  saidAt: number | null;
  /** Names of the people and organizations involved. */
  involved: string[];
  entityIds: string[];
  /** Set when a later meeting moved or cancelled this plan. */
  supersededBy: { meetingId: string; meetingTitle: string; status: EventStatus; startAt: number } | null;
}

export interface ConflictAdvice {
  summary: string;
  keyPoints: string[];
  suggestions: string[];
}

/** Something the memory noticed across meetings, such as two plans at the same time. */
export interface Insight {
  id: string;
  kind: InsightKind;
  /** The plan that starts first. */
  first: ScheduledEvent;
  second: ScheduledEvent;
  /** People and organizations involved in both. */
  sharedNames: string[];
  /** The model's explanation and suggestions; null until generated or if that failed. */
  advice: ConflictAdvice | null;
  createdAt: number;
}

export interface AppSettings {
  /** The user's name, so the model can tell which plans and follow-ups are theirs. Empty when not set. */
  ownerName: string;
  llmProvider: LlmProviderId;
  /** Claude model, used when llmProvider is "claude". */
  model: ClaudeModelId;
  /** API base URL of the AI service, including the version, e.g. "https://api.openai.com/v1". */
  apiBaseUrl: string;
  /** Model id at the AI service, e.g. as listed by its /models endpoint. */
  apiModel: string;
  /** Model id on the user's server; empty means the first model listed at /v1/models. */
  serverModel: string;
  /** Context window of the self-hosted model in tokens; longer meetings are condensed in parts to fit. */
  serverContextTokens: number;
  transcriptionProvider: TranscriptionProviderId;
  /** BCP-47 code such as "en", or "auto" to let the provider detect it. */
  language: string;
  /** Keep the audio file after the minutes are generated. */
  keepAudio: boolean;
  /** Base URL of the user's own server, e.g. "http://192.168.1.20:8038"; empty when not set. */
  serverUrl: string;
  /** When the last encrypted backup was made (or restored from); null when never. */
  lastBackupAt: number | null;
}
