import { MEMORY } from '@/config/constants';
import type {
  EntityType,
  EventKind,
  EventStatus,
  InsightKind,
  KeyPoint,
  Participant,
  Priority,
  SpeakerAnswers,
} from '@/domain/types';
import { toSpeakerLabel } from '@/lib/speakers';
import {
  formatDuration,
  isIsoDate,
  localDateTimeToMs,
  nextLocalMidnight,
  parseClock,
  parseTimeOfDay,
  toIsoDate,
  toLocalDateTime,
  weekdayName,
} from '@/lib/time';

import type { AskOutput, ConflictAdviceOutput, MinutesOutput } from './schemas';

/*
 * Prompts are built from short aliases ("M1", "A3") instead of UUIDs. That
 * saves ~20 tokens per reference and makes hallucinated ids easy to drop:
 * anything Claude returns that is not in the alias map is ignored.
 */

export const MINUTES_SYSTEM_PROMPT = `You are an experienced meeting secretary. You turn a machine-generated meeting transcript into accurate, concise minutes that a busy reader can act on.

Ground everything in the transcript. Speech-to-text errors are common: fix obvious mis-hearings of names and terms when context makes them clear, but never invent facts, owners or deadlines. If something is uncertain, leave it out or list it as an open question.

Speaker labels (S1, S2…) come from machine voice separation: they tell voices apart, not who anyone is, and they are sometimes wrong. recorded_by is the user who recorded the meeting; nothing says which label is theirs. Write as an observer: report what was said, agreed and planned. In the text of the minutes, name people only when the transcript names them, and never mention speaker labels. If a speakers section is given, the user has confirmed those names for those labels: use them.

Field guidance:
- title: if a user_title is given, return it unchanged.
- keyPoints: what a reader must know, most important first; mark only the few that matter most as "high". timestamp is the [mm:ss] or [h:mm:ss] of the transcript line where it was discussed.
- decisions: agreements actually reached, not proposals.
- actionItems: concrete follow-ups someone committed to or was asked to do. owner is a name only when the words say who will do it ("Priya will send it", "Daniel, can you…?" answered with yes), or when the speakers section names that speaker; otherwise null. ownerSpeaker is the label of the speaker who took it on in their own words ("I'll send it") when owner is null; otherwise null. Resolve relative deadlines ("next Friday") against the meeting date.
- topics: reuse tags from existing_topics whenever they fit, so related meetings group together; create new tags only when none fit.
- participants: who a speaker label probably is, only when the transcript shows it: they are greeted, addressed or introduced by name, or name themselves. evidence says where, e.g. "addressed as Priya at 00:01". The user confirms these, so leave a speaker out rather than guess.
- memoryDigest: self-contained facts (people, projects, numbers, decisions) that would help find and recall this meeting months later.
- relatedMeetingRefs: refs from earlier_meetings that this meeting genuinely continues or discusses.
- resolvedActionItemRefs: refs from open_action_items that this transcript shows were completed.
- continuityNotes: one or two sentences on how this meeting follows up the related meetings, or null.
- entities: the people, organizations and projects that matter, including participants. If one is in known_entities, set ref to its ref (match nicknames and short forms too); otherwise null. Set speakerLabel only as in participants.
- events: plans with a date made or changed in this meeting: meetings, work sessions, deadlines. Include plans pencilled in but not confirmed, with tentative true. Resolve relative dates and times ("tomorrow 1pm", "next Friday morning") against the meeting date and start time. startTime and endTime are 24-hour HH:MM; leave endTime and durationMinutes null unless a time or length was stated. involved uses names exactly as in entities. involvesMe is true when the person recording (recorded_by, if given) takes part or has to act, or when that is unclear. change is "new" for a new plan, even one at a similar time to an upcoming event; use "moves", "cancels" or "repeats" with existingEventRef only when the transcript clearly reschedules, cancels or restates that upcoming event.

In the text people read (summary, keyPoints, decisions, actionItems text, openQuestions), write dates the way a person would ("Thursday, Dec 10"), never as YYYY-MM-DD. The date fields (dueDate, events) stay in their formats.

Write in the language that dominates the transcript.`;

export const NOTES_SYSTEM_PROMPT = `You condense one part of a long meeting transcript into short notes for whoever writes the minutes from them.

Keep in full:
- decisions, and proposals that were rejected or put off (say so);
- commitments and requests: who will do what, and by when;
- plans with a date or time, with dates and times exactly as said;
- open questions;
- every clue to who a speaker is: lines where someone is greeted, addressed or introduced by name, or names their own role. Keep these nearly word for word, like "[00:01] S1: Priya, do you want to start?", because they are how the minutes writer tells the speakers apart.

Everything else (background, status updates, opinions, small talk) shrinks to one short line per topic, or goes.

Start each note with the [mm:ss] timestamp and speaker label it came from, like "[12:30] S2: ...". Keep speaker labels as they are; don't replace them with names you are guessing. Write in the language of the transcript. Reply with the notes only.`;

export function buildNotesPrompt(part: string, index: number, total: number, meetingDate: number, maxWords: number): string {
  return [
    `<meeting_context>\ndate: ${weekdayName(meetingDate)}, ${toIsoDate(meetingDate)}\nstart_time: ${toLocalDateTime(meetingDate).slice(11)}\n</meeting_context>`,
    `<transcript_part number="${index + 1}" of="${total}">\n${escapeBody(part)}\n</transcript_part>`,
    `Write the notes for this part in at most ${maxWords} words.`,
  ].join('\n\n');
}

export const ASK_SYSTEM_PROMPT = `You answer questions about the user's meetings using only the records provided: meeting notes, upcoming plans agreed in meetings, and schedule clashes found between them. Be direct and brief; use short bullet points when listing several items. Mention any relevant clash. Cite every meeting record you relied on in citedMeetingRefs. If the records do not contain the answer, say so plainly.`;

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

export interface PromptEntity {
  id: string;
  name: string;
  type: EntityType;
  aliases: readonly string[];
}

export interface PromptEvent {
  id: string;
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  involved: readonly string[];
}

export interface MinutesPromptInput {
  meetingDate: number;
  durationMs: number;
  userTitle: string | null;
  /** The user's name, so the model can tell which plans are theirs. */
  ownerName: string | null;
  /** Names the user confirmed for this meeting's voices ("Who's who"), used when the minutes are regenerated. */
  speakers?: SpeakerAnswers;
  /** Already compacted transcript text, or notes condensed from it for a small-context model. */
  transcript: string;
  transcriptKind?: 'full' | 'notes';
  existingTopics: readonly string[];
  relatedMeetings: readonly PromptMeetingRef[];
  openActionItems: readonly PromptActionItem[];
  knownEntities: readonly PromptEntity[];
  upcomingEvents: readonly PromptEvent[];
}

export interface RefMaps {
  meetings: ReadonlyMap<string, string>;
  actionItems: ReadonlyMap<string, string>;
  entities: ReadonlyMap<string, string>;
  events: ReadonlyMap<string, string>;
}

/** "2026-12-02 13:00-14:00", or "2026-12-02 (all day)". */
function promptWhen(event: { startAt: number; endAt: number; allDay: boolean }): string {
  if (event.allDay) return `${toIsoDate(event.startAt)} (all day)`;
  const end = toLocalDateTime(event.endAt);
  const sameDay = end.slice(0, 10) === toIsoDate(event.startAt);
  return `${toLocalDateTime(event.startAt)}-${sameDay ? end.slice(11) : end}`;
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
    `start_time: ${toLocalDateTime(input.meetingDate).slice(11)}`,
    `duration: ${formatDuration(input.durationMs)}`,
  ];
  if (input.userTitle) context.push(`user_title: ${escapeBody(input.userTitle)}`);
  if (input.ownerName) context.push(`recorded_by: ${escapeBody(input.ownerName)}`);
  sections.push(`<meeting_context>\n${context.join('\n')}\n</meeting_context>`);

  const speakers = Object.entries(input.speakers ?? {});
  if (speakers.length > 0) {
    const lines = speakers.map(
      ([label, answer]) => `${label}: ${escapeBody(answer.name)}${answer.isMe ? ' (the user, who recorded this meeting)' : ''}`,
    );
    sections.push(`<speakers confirmed_by="user">\n${lines.join('\n')}\n</speakers>`);
  }

  const entityRefs = new Map<string, string>();
  if (input.knownEntities.length > 0) {
    const lines = input.knownEntities.map((entity, index) => {
      const ref = `E${index + 1}`;
      entityRefs.set(ref, entity.id);
      const others = entity.aliases.filter((alias) => alias !== entity.name.toLowerCase());
      const also = others.length > 0 ? ` (also: ${others.slice(0, 4).map(escapeBody).join(', ')})` : '';
      return `<entity ref="${ref}" type="${entity.type}">${escapeBody(entity.name)}${also}</entity>`;
    });
    sections.push(`<known_entities>\n${lines.join('\n')}\n</known_entities>`);
  }

  const eventRefs = new Map<string, string>();
  if (input.upcomingEvents.length > 0) {
    const lines = input.upcomingEvents.map((event, index) => {
      const ref = `V${index + 1}`;
      eventRefs.set(ref, event.id);
      const people = event.involved.length > 0 ? ` with="${escapeAttr(event.involved.join(', '))}"` : '';
      return `<event ref="${ref}" when="${promptWhen(event)}"${people}>${escapeBody(event.title)}</event>`;
    });
    sections.push(`<upcoming_events>\n${lines.join('\n')}\n</upcoming_events>`);
  }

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

  if (input.transcriptKind === 'notes') {
    sections.push(
      `<transcript_notes>\n${escapeBody(input.transcript)}\n</transcript_notes>`,
      'The transcript was too long for one request, so it was condensed into these notes in order. Timestamps refer to the recording.',
    );
  } else {
    sections.push(`<transcript>\n${escapeBody(input.transcript)}\n</transcript>`);
  }
  sections.push('Write the minutes for this meeting.');

  return {
    text: sections.join('\n\n'),
    refs: { meetings: meetingRefs, actionItems: actionRefs, entities: entityRefs, events: eventRefs },
  };
}

export interface NormalizedMinutes {
  title: string;
  summary: string;
  keyPoints: KeyPoint[];
  decisions: string[];
  actionItems: { text: string; owner: string | null; ownerSpeaker: string | null; dueDate: string | null; priority: Priority }[];
  openQuestions: string[];
  topics: string[];
  participants: Participant[];
  digest: string;
  relatedMeetingIds: string[];
  resolvedActionItemIds: string[];
  continuityNotes: string | null;
  entities: NormalizedEntity[];
  events: NormalizedEvent[];
}

export interface NormalizedEntity {
  /** The known entity the model linked this to, or null. */
  existingId: string | null;
  name: string;
  type: EntityType;
  aliases: string[];
  speakerLabel: string | null;
}

export interface NormalizedEvent {
  title: string;
  kind: EventKind;
  status: EventStatus;
  startAt: number;
  endAt: number;
  allDay: boolean;
  endAssumed: boolean;
  involvesMe: boolean;
  owner: string | null;
  location: string | null;
  saidAt: number | null;
  involved: string[];
  /** The upcoming event this one moves or cancels. */
  supersedesId: string | null;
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

const resolveRef = (ref: string | null, map: ReadonlyMap<string, string>) =>
  ref ? (map.get(ref.trim().toUpperCase()) ?? null) : null;

function normalizeEntities(output: MinutesOutput, refs: RefMaps): NormalizedEntity[] {
  return output.entities
    .map((entity) => ({
      existingId: resolveRef(entity.ref, refs.entities),
      name: clean(entity.name),
      type: entity.type,
      aliases: [...new Set(cleanList(entity.aliases))].filter((alias) => alias !== clean(entity.name)),
      speakerLabel: nullable(entity.speakerLabel),
    }))
    .filter((entity) => entity.name)
    .slice(0, MEMORY.maxEntitiesPerMeeting);
}

/**
 * Turns the model's dates and times into exact local times. Plans without a
 * time are all-day; meetings and work without an end get a default length
 * (flagged as assumed). Plans already over when the meeting happened, and
 * unresolvable "moves"/"cancels"/"repeats", are dropped.
 */
function normalizeEvents(output: MinutesOutput, refs: RefMaps, meetingDate: number): NormalizedEvent[] {
  const events: NormalizedEvent[] = [];
  for (const event of output.events) {
    const title = clean(event.title);
    const startMinutes = parseTimeOfDay(event.startTime);
    const startAt = localDateTimeToMs(event.date.trim(), startMinutes);
    if (!title || startAt === null) continue;

    const supersedesId = resolveRef(event.existingEventRef, refs.events);
    if (event.change === 'repeats') continue; // Already known; nothing new to store.
    if (event.change === 'cancels' && !supersedesId) continue;

    const allDay = startMinutes === null;
    let endAt: number;
    let endAssumed = false;
    const endMinutes = parseTimeOfDay(event.endTime);
    const duration = event.durationMinutes;
    if (allDay) {
      endAt = nextLocalMidnight(startAt);
    } else if (endMinutes !== null) {
      endAt = localDateTimeToMs(event.date.trim(), endMinutes) ?? startAt;
      if (endAt <= startAt) endAt = nextLocalMidnight(startAt) + endMinutes * 60_000; // Ends after midnight.
    } else if (duration !== null && duration > 0 && duration <= 24 * 60) {
      endAt = startAt + Math.round(duration) * 60_000;
    } else if (event.kind === 'deadline') {
      endAt = startAt;
    } else {
      endAt = startAt + MEMORY.defaultEventMinutes * 60_000;
      endAssumed = true;
    }
    if (endAt < meetingDate) continue;

    events.push({
      title,
      kind: event.kind,
      status: event.change === 'cancels' ? 'cancelled' : event.tentative ? 'tentative' : 'planned',
      startAt,
      endAt,
      allDay,
      endAssumed,
      involvesMe: event.involvesMe,
      owner: nullable(event.owner),
      location: nullable(event.location),
      saidAt: parseClock(event.timestamp),
      involved: [...new Set(cleanList(event.involved))],
      supersedesId: event.change === 'moves' || event.change === 'cancels' ? supersedesId : null,
    });
  }
  return events.slice(0, MEMORY.maxEventsPerMeeting);
}

/** Validates and cleans the model's output and maps aliases back to real ids. */
export function normalizeMinutes(
  output: MinutesOutput,
  refs: RefMaps,
  userTitle: string | null,
  meetingDate: number,
): NormalizedMinutes {
  return {
    entities: normalizeEntities(output, refs),
    events: normalizeEvents(output, refs, meetingDate),
    title: userTitle ?? (clean(output.title) || 'Untitled meeting'),
    summary: clean(output.summary),
    keyPoints: output.keyPoints
      .map((point) => ({ text: clean(point.text), importance: point.importance, at: parseClock(point.timestamp) }))
      .filter((point) => point.text),
    decisions: cleanList(output.decisions),
    actionItems: output.actionItems
      .map((item) => {
        // A speaker label written as the owner ("S3") is a voice, not a name.
        const owner = nullable(item.owner);
        const ownerIsLabel = toSpeakerLabel(owner);
        return {
          text: clean(item.text),
          owner: ownerIsLabel ? null : owner,
          ownerSpeaker: ownerIsLabel ?? (owner ? null : toSpeakerLabel(item.ownerSpeaker)),
          dueDate: isIsoDate(item.dueDate?.trim()) ? item.dueDate!.trim() : null,
          priority: item.priority,
        };
      })
      .filter((item) => item.text),
    openQuestions: cleanList(output.openQuestions),
    topics: normalizeTopics(output.topics),
    // A suggestion that only repeats the label ("S3" is "S3") says nothing.
    participants: output.participants
      .map((participant) => ({
        speakerLabel: toSpeakerLabel(participant.speakerLabel) ?? nullable(participant.speakerLabel),
        name: clean(participant.name),
        evidence: nullable(participant.evidence),
      }))
      .filter((participant) => participant.name && !toSpeakerLabel(participant.name)),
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

export interface AskSchedule {
  events: readonly (PromptEvent & { status: EventStatus; meetingTitle: string })[];
  clashes: readonly { kind: InsightKind; first: string; second: string }[];
}

export function buildAskPrompt(
  question: string,
  meetings: readonly AskContextMeeting[],
  schedule: AskSchedule = { events: [], clashes: [] },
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

  const sections = [`<meeting_records>\n${blocks.join('\n') || '(no meetings recorded yet)'}\n</meeting_records>`];
  if (schedule.events.length > 0) {
    const lines = schedule.events.map((event) => {
      const people = event.involved.length > 0 ? ` with="${escapeAttr(event.involved.join(', '))}"` : '';
      const tentative = event.status === 'tentative' ? ' tentative="true"' : '';
      return `<plan when="${promptWhen(event)}"${people}${tentative} from="${escapeAttr(event.meetingTitle)}">${escapeBody(event.title)}</plan>`;
    });
    sections.push(`<upcoming_plans>\n${lines.join('\n')}\n</upcoming_plans>`);
  }
  if (schedule.clashes.length > 0) {
    const lines = schedule.clashes.map(
      (clash) =>
        `- ${clash.kind === 'duplicate' ? 'possibly the same plan twice' : 'clash'}: ${escapeBody(clash.first)} / ${escapeBody(clash.second)}`,
    );
    sections.push(`<schedule_clashes>\n${lines.join('\n')}\n</schedule_clashes>`);
  }
  sections.push(`<now>${toLocalDateTime(Date.now())}</now>`, `<question>${escapeBody(question.trim())}</question>`);
  return { text: sections.join('\n\n'), meetingRefs };
}

export const CONFLICT_SYSTEM_PROMPT = `You help a busy person handle a scheduling conflict found across their meetings. Use only the information given; never invent facts, times or people. Be brief and practical.
- summary: one sentence stating the conflict and when it is.
- keyPoints: up to 4 facts from the two meetings that matter for resolving it, such as who expects what, deadlines or priorities.
- suggestions: 1 to 3 concrete options, such as moving one plan to a stated free time, delegating, or confirming whether both are the same plan.
If a plan's length was assumed, say that the overlap depends on it.
Write in the language of the meeting notes.`;

export interface ConflictPromptPlan {
  title: string;
  startAt: number;
  endAt: number;
  allDay: boolean;
  endAssumed: boolean;
  involved: readonly string[];
  owner: string | null;
  location: string | null;
  meeting: { title: string; createdAt: number; summary: string | null; keyPoints: readonly string[]; decisions: readonly string[] };
}

function conflictPlanBlock(label: string, plan: ConflictPromptPlan): string {
  const attrs = [`when="${promptWhen(plan)}${plan.endAssumed ? ' (length assumed)' : ''}"`];
  if (plan.involved.length > 0) attrs.push(`with="${escapeAttr(plan.involved.join(', '))}"`);
  if (plan.owner) attrs.push(`owner="${escapeAttr(plan.owner)}"`);
  if (plan.location) attrs.push(`location="${escapeAttr(plan.location)}"`);
  const notes = [plan.meeting.summary ?? ''];
  if (plan.meeting.keyPoints.length) notes.push(`Key points:\n${plan.meeting.keyPoints.map((p) => `- ${p}`).join('\n')}`);
  if (plan.meeting.decisions.length) notes.push(`Decisions:\n${plan.meeting.decisions.map((d) => `- ${d}`).join('\n')}`);
  return [
    `<${label} ${attrs.join(' ')}>${escapeBody(plan.title)}</${label}>`,
    `<${label}_meeting date="${toLocalDateTime(plan.meeting.createdAt)}" title="${escapeAttr(plan.meeting.title)}">\n${escapeBody(notes.filter(Boolean).join('\n'))}\n</${label}_meeting>`,
  ].join('\n');
}

export function buildConflictPrompt(
  kind: InsightKind,
  first: ConflictPromptPlan,
  second: ConflictPromptPlan,
  sharedNames: readonly string[],
): string {
  const finding =
    kind === 'duplicate'
      ? 'These two plans start at almost the same time with similar titles. They may be the same plan mentioned in two meetings.'
      : 'These two plans overlap in time.';
  const shared = sharedNames.length > 0 ? ` Both involve ${sharedNames.join(', ')}.` : ' Both need the user.';
  return [
    conflictPlanBlock('plan_a', first),
    conflictPlanBlock('plan_b', second),
    `<finding>${finding}${escapeBody(shared)}</finding>`,
    `<now>${toLocalDateTime(Date.now())}</now>`,
  ].join('\n\n');
}

export function normalizeConflictAdvice(output: ConflictAdviceOutput) {
  return {
    summary: clean(output.summary),
    keyPoints: cleanList(output.keyPoints).slice(0, 4),
    suggestions: cleanList(output.suggestions).slice(0, 3),
  };
}

export function normalizeAskOutput(output: AskOutput, meetingRefs: ReadonlyMap<string, string>) {
  return {
    answer: output.answer.trim(),
    citedMeetingIds: resolveRefs(output.citedMeetingRefs, meetingRefs),
  };
}
