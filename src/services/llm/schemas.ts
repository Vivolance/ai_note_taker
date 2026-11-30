import { z } from 'zod';

const priority = z.enum(['high', 'medium', 'low']);

/**
 * Structured-output schema for meeting minutes. The API constrains Claude's
 * response to this shape, and the SDK validates it again on the way back.
 */
export const MinutesOutputSchema = z.object({
  title: z.string().describe('Specific, descriptive meeting title (max ~8 words).'),
  summary: z.string().describe('2-4 sentences on purpose and outcome.'),
  keyPoints: z
    .array(
      z.object({
        text: z.string(),
        importance: priority,
        timestamp: z.string().nullable().describe('Transcript timestamp like "12:34", or null.'),
      }),
    )
    .describe('Most important first.'),
  decisions: z.array(z.string()),
  actionItems: z.array(
    z.object({
      text: z.string().describe('Concrete follow-up, starting with a verb.'),
      owner: z.string().nullable(),
      dueDate: z.string().nullable().describe('YYYY-MM-DD, only if a deadline was stated.'),
      priority,
    }),
  ),
  openQuestions: z.array(z.string()),
  topics: z.array(z.string()).describe('2-6 short lowercase tags.'),
  participants: z.array(
    z.object({
      speakerLabel: z.string().nullable(),
      name: z.string(),
    }),
  ),
  memoryDigest: z.string().describe('At most 60 words of dense facts for later retrieval.'),
  relatedMeetingRefs: z.array(z.string()),
  resolvedActionItemRefs: z.array(z.string()),
  continuityNotes: z.string().nullable(),
});

export type MinutesOutput = z.infer<typeof MinutesOutputSchema>;

export const AskOutputSchema = z.object({
  answer: z.string(),
  citedMeetingRefs: z.array(z.string()),
});

export type AskOutput = z.infer<typeof AskOutputSchema>;
