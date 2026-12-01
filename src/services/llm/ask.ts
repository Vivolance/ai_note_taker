import { LLM } from '@/config/constants';

import { ASK_SYSTEM_PROMPT, type AskContextMeeting, type AskSchedule, buildAskPrompt, normalizeAskOutput } from './prompts';
import { AskOutputSchema } from './schemas';
import { requestStructured } from './structured';
import type { LlmTarget } from './target';

export interface AskResult {
  answer: string;
  citedMeetingIds: string[];
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Answers a question from compact meeting memories (summaries, key points,
 * decisions, open items) and upcoming plans rather than full transcripts,
 * which keeps each question to a few thousand tokens regardless of how many
 * meetings exist.
 */
export async function askAcrossMeetings(
  question: string,
  meetings: readonly AskContextMeeting[],
  target: LlmTarget,
  schedule?: AskSchedule,
): Promise<AskResult> {
  const { text, meetingRefs } = buildAskPrompt(question, meetings, schedule);
  const raw = await requestStructured(target, {
    system: ASK_SYSTEM_PROMPT,
    user: text,
    schemaName: 'meeting_answer',
    schema: AskOutputSchema,
    effort: LLM.askEffort,
  });

  return {
    ...normalizeAskOutput(raw.output, meetingRefs),
    model: raw.model,
    inputTokens: raw.inputTokens,
    outputTokens: raw.outputTokens,
  };
}
