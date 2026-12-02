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
      owner: z.string().nullable().describe('A name, only when the words say who will do it.'),
      ownerSpeaker: z.string().nullable().describe('Speaker label of whoever took it on in their own words, when owner is null.'),
      dueDate: z.string().nullable().describe('YYYY-MM-DD, only if a deadline was stated.'),
      priority,
    }),
  ),
  openQuestions: z.array(z.string()),
  topics: z.array(z.string()).describe('2-6 short lowercase tags.'),
  participants: z
    .array(
      z.object({
        speakerLabel: z.string().nullable(),
        name: z.string(),
        evidence: z.string().describe('Where the transcript shows it, e.g. "addressed as Priya at 00:01".'),
      }),
    )
    .describe('Who speaker labels probably are, only where the transcript shows it.'),
  memoryDigest: z.string().describe('At most 60 words of dense facts for later retrieval.'),
  relatedMeetingRefs: z.array(z.string()),
  resolvedActionItemRefs: z.array(z.string()),
  continuityNotes: z.string().nullable(),
  entities: z
    .array(
      z.object({
        ref: z.string().nullable().describe('ref from known_entities when it is the same one, otherwise null.'),
        name: z.string().describe('Fullest name used, e.g. "John Tan" or "Acme Corp".'),
        type: z.enum(['person', 'organization', 'project', 'place', 'other']),
        aliases: z.array(z.string()).describe('Other names used for it in this meeting.'),
        speakerLabel: z.string().nullable(),
      }),
    )
    .describe('People, organizations and projects that matter in this meeting, including participants.'),
  events: z
    .array(
      z.object({
        title: z.string().describe('What will happen, e.g. "Migration kickoff with Acme".'),
        kind: z.enum(['meeting', 'work', 'deadline', 'other']),
        date: z.string().describe('YYYY-MM-DD, resolved against the meeting date.'),
        startTime: z.string().nullable().describe('24-hour HH:MM, or null when no time was given.'),
        endTime: z.string().nullable().describe('24-hour HH:MM, only if stated.'),
        durationMinutes: z.number().nullable().describe('Only if a length was stated.'),
        tentative: z.boolean().describe('true if proposed but not agreed.'),
        involvesMe: z.boolean(),
        owner: z.string().nullable(),
        involved: z.array(z.string()).describe('Names of the people and organizations involved, as in entities.'),
        location: z.string().nullable(),
        timestamp: z.string().nullable().describe('Transcript timestamp where it was agreed.'),
        change: z.enum(['new', 'moves', 'cancels', 'repeats']),
        existingEventRef: z.string().nullable().describe('ref from upcoming_events for moves, cancels and repeats.'),
      }),
    )
    .describe('Future plans with a date that this meeting made or changed.'),
});

export type MinutesOutput = z.infer<typeof MinutesOutputSchema>;

export const AskOutputSchema = z.object({
  answer: z.string(),
  citedMeetingRefs: z.array(z.string()),
});

export type AskOutput = z.infer<typeof AskOutputSchema>;

export const ConflictAdviceSchema = z.object({
  summary: z.string().describe('One sentence stating the conflict.'),
  keyPoints: z.array(z.string()).describe('Up to 4 facts from the two meetings that matter for resolving it.'),
  suggestions: z.array(z.string()).describe('1 to 3 concrete options.'),
});

export type ConflictAdviceOutput = z.infer<typeof ConflictAdviceSchema>;
