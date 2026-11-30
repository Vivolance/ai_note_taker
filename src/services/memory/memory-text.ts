import type { NormalizedMinutes } from '@/services/llm/prompts';

/**
 * The text a meeting is indexed by for similarity. It is built from the
 * distilled minutes rather than the full transcript, so the stored vector is
 * small and dominated by the meeting's actual subject matter.
 */
export function memoryTextFromMinutes(minutes: NormalizedMinutes): string {
  return [
    minutes.title,
    minutes.digest,
    minutes.summary,
    ...minutes.keyPoints.map((point) => point.text),
    ...minutes.decisions,
    ...minutes.actionItems.map((item) => item.text),
    minutes.topics.map((topic) => topic.replace(/-/g, ' ')).join(' '),
  ].join('\n');
}
