import { MEMORY } from '@/config/constants';
import type { KeyPoint, Participant, Priority } from '@/domain/types';
import { formatDuration, isIsoDate, parseClock, toIsoDate, weekdayName } from '@/lib/time';

import type { AskOutput, MinutesOutput } from './schemas';

/*
 * Prompts are built from short aliases ("M1", "A3") instead of UUIDs. That
 * saves ~20 tokens per reference and makes hallucinated ids easy to drop:
 * anything Claude returns that is not in the alias map is ignored.
 */

export const MINUTES_SYSTEM_PROMPT = `You are an experienced meeting secretary. You turn a machine-generated meeting transcript into accurate, concise minutes that a busy reader can act on.

Ground everything in the transcript. Speech-to-text errors are common: fix obvious mis-hearings of names and terms when context makes them clear, but never invent facts, owners or deadlines. If something is uncertain, leave it out or list it as an open question.

Field guidance:
- title: if a user_title is given, return it unchanged.
- keyPoints: what a reader must know, most important first; mark only the few that matter most as "high". timestamp is the [mm:ss] or [h:mm:ss] of the transcript line where it was discussed.
- decisions: agreements actually reached, not proposals.
- actionItems: concrete follow-ups someone committed to or was asked to do. owner is the person's name (or speaker label if unnamed). Resolve relative deadlines ("next Friday") against the meeting date.
- topics: reuse tags from existing_topics whenever they fit, so related meetings group together; create new tags only when none fit.
- participants: map speaker labels to names when introductions or forms of address make it clear.
- memoryDigest: self-contained facts (people, projects, numbers, decisions) that would help find and recall this meeting months later.
- relatedMeetingRefs: refs from earlier_meetings that this meeting genuinely continues or discusses.
- resolvedActionItemRefs: refs from open_action_items that this transcript shows were completed.
- continuityNotes: one or two sentences on how this meeting follows up the related meetings, or null.

Write in the language that dominates the transcript.`;

export const ASK_SYSTEM_PROMPT = `You answer questions about the user's past meetings using only the meeting records provided. Be direct and brief; use short bullet points when listing several items. Cite every meeting you relied on in citedMeetingRefs. If the records do not contain the answer, say so plainly.`;

export interface PromptMeetingRef {
  id: string;
  title: string;
  createdAt: number;
  digest: string | null;
}

export interface PromptActionItem {
  id: string;
  meetingId: string;
  text: string;
  owner: string | null;
  dueDate: string | null;
}

export interface MinutesPromptInput {
  meetingDate: number;
  durationMs: number;
  userTitle: string | null;
  /** Already compacted transcript text. */
  transcript: string;
  existingTopics: readonly string[];
  relatedMeetings: readonly PromptMeetingRef[];
  openActionItems: readonly PromptActionItem[];
}

export interface RefMaps {
  meetings: ReadonlyMap<string, string>;
  actionItems: ReadonlyMap<string, string>;
}

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** Prevents user/transcript content from closing our XML-style section tags. */
const escapeBody = (value: string) => value.replace(/<\//g, '< /');

export function buildMinutesPrompt(input: MinutesPromptInput): { text: string; refs: RefMaps } {
  const meetingRefs = new Map<string, string>();
  const idToRef = new Map<string, string>();
  input.relatedMeetings.forEach((meeting, index) => {
    const ref = `M${index + 1}`;
    meetingRefs.set(ref, meeting.id);
    idToRef.set(meeting.id, ref);
  });

  const actionRefs = new Map<string, string>();
  const items = input.openActionItems.slice(0, MEMORY.maxOpenItemsInPrompt);
  items.forEach((item, index) => actionRefs.set(`A${index + 1}`, item.id));

  const sections: string[] = [];
  const context = [
    `date: ${weekdayName(input.meetingDate)}, ${toIsoDate(input.meetingDate)}`,
    `duration: ${formatDuration(input.durationMs)}`,
  ];
  if (input.userTitle) context.push(`user_title: ${escapeBody(input.userTitle)}`);
  sections.push(`<meeting_context>\n${context.join('\n')}\n</meeting_context>`);

  if (input.existingTopics.length > 0) {
    sections.push(`<existing_topics>${input.existingTopics.map(escapeBody).join(', ')}</existing_topics>`);
  }

  if (input.relatedMeetings.length > 0) {
    const lines = input.relatedMeetings.map(
      (meeting) =>
        `<meeting ref="${idToRef.get(meeting.id)}" date="${toIsoDate(meeting.createdAt)}" title="${escapeAttr(meeting.title)}">${escapeBody(meeting.digest ?? '')}</meeting>`,
    );
    sections.push(`<earlier_meetings>\n${lines.join('\n')}\n</earlier_meetings>`);
  }

  if (items.length > 0) {
    const lines = items.map((item, index) => {
      const attrs = [`ref="A${index + 1}"`];
      const from = idToRef.get(item.meetingId);
      if (from) attrs.push(`from="${from}"`);
      if (item.owner) attrs.push(`owner="${escapeAttr(item.owner)}"`);
      if (item.dueDate) attrs.push(`due="${item.dueDate}"`);
      return `<item ${attrs.join(' ')}>${escapeBody(item.text)}</item>`;
    });
    sections.push(`<open_action_items>\n${lines.join('\n')}\n</open_action_items>`);
  }

  sections.push(`<transcript>\n${escapeBody(input.transcript)}\n</transcript>`);
  sections.push('Write the minutes for this meeting.');

  return { text: sections.join('\n\n'), refs: { meetings: meetingRefs, actionItems: actionRefs } };
}

export interface NormalizedMinutes {
  title: string;
  summary: string;
  keyPoints: KeyPoint[];
  decisions: string[];
  actionItems: { text: string; owner: string | null; dueDate: string | null; priority: Priority }[];
  openQuestions: string[];
  topics: string[];
  participants: Participant[];
  digest: string;
  relatedMeetingIds: string[];
  resolvedActionItemIds: string[];
  continuityNotes: string | null;
}

const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
const cleanList = (values: readonly string[]) => values.map(clean).filter(Boolean);
const nullable = (value: string | null) => {
  const trimmed = value ? clean(value) : '';
  return trimmed || null;
};

export function normalizeTopics(topics: readonly string[]): string[] {
  const result = new Set<string>();
  for (const topic of topics) {
    const normalized = topic
      .toLowerCase()
      .replace(/^#/, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 40);
    if (normalized) result.add(normalized);
  }
  return [...result].slice(0, MEMORY.maxTopicsPerMeeting);
}

function resolveRefs(refs: readonly string[], map: ReadonlyMap<string, string>): string[] {
  const ids = new Set<string>();
  for (const ref of refs) {
    const id = map.get(ref.trim().toUpperCase());
    if (id) ids.add(id);
  }
  return [...ids];
}

/** Validates and cleans Claude's output and maps aliases back to real ids. */
export function normalizeMinutes(output: MinutesOutput, refs: RefMaps, userTitle: string | null): NormalizedMinutes {
  return {
    title: userTitle ?? (clean(output.title) || 'Untitled meeting'),
    summary: clean(output.summary),
    keyPoints: output.keyPoints
      .map((point) => ({ text: clean(point.text), importance: point.importance, at: parseClock(point.timestamp) }))
      .filter((point) => point.text),
    decisions: cleanList(output.decisions),
    actionItems: output.actionItems
      .map((item) => ({
        text: clean(item.text),
        owner: nullable(item.owner),
        dueDate: isIsoDate(item.dueDate?.trim()) ? item.dueDate!.trim() : null,
        priority: item.priority,
      }))
      .filter((item) => item.text),
    openQuestions: cleanList(output.openQuestions),
    topics: normalizeTopics(output.topics),
    participants: output.participants
      .map((participant) => ({ speakerLabel: nullable(participant.speakerLabel), name: clean(participant.name) }))
      .filter((participant) => participant.name),
    digest: clean(output.memoryDigest),
    relatedMeetingIds: resolveRefs(output.relatedMeetingRefs, refs.meetings),
    resolvedActionItemIds: resolveRefs(output.resolvedActionItemRefs, refs.actionItems),
    continuityNotes: nullable(output.continuityNotes),
  };
}

export interface AskContextMeeting {
  id: string;
  title: string;
  createdAt: number;
  digest: string | null;
  summary: string | null;
  keyPoints: readonly string[];
  decisions: readonly string[];
  openActionItems: readonly string[];
}

export function buildAskPrompt(
  question: string,
  meetings: readonly AskContextMeeting[],
): { text: string; meetingRefs: ReadonlyMap<string, string> } {
  const meetingRefs = new Map<string, string>();
  const blocks = meetings.map((meeting, index) => {
    const ref = `M${index + 1}`;
    meetingRefs.set(ref, meeting.id);
    const parts = [meeting.summary ?? meeting.digest ?? ''];
    if (meeting.keyPoints.length) parts.push(`Key points:\n${meeting.keyPoints.map((p) => `- ${p}`).join('\n')}`);
    if (meeting.decisions.length) parts.push(`Decisions:\n${meeting.decisions.map((d) => `- ${d}`).join('\n')}`);
    if (meeting.openActionItems.length) {
      parts.push(`Open action items:\n${meeting.openActionItems.map((a) => `- ${a}`).join('\n')}`);
    }
    return `<meeting ref="${ref}" date="${toIsoDate(meeting.createdAt)}" title="${escapeAttr(meeting.title)}">\n${escapeBody(parts.filter(Boolean).join('\n'))}\n</meeting>`;
  });

  const text = [
    `<meeting_records>\n${blocks.join('\n') || '(no meetings recorded yet)'}\n</meeting_records>`,
    `<today>${toIsoDate(Date.now())}</today>`,
    `<question>${escapeBody(question.trim())}</question>`,
  ].join('\n\n');
  return { text, meetingRefs };
}

export function normalizeAskOutput(output: AskOutput, meetingRefs: ReadonlyMap<string, string>) {
  return {
    answer: output.answer.trim(),
    citedMeetingIds: resolveRefs(output.citedMeetingRefs, meetingRefs),
  };
}
