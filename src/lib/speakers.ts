import type { SpeakerAnswers, TranscriptSegment } from '@/domain/types';

/*
 * Speaker labels ("S1", "S2"…) come from the speech-to-text service's voice
 * separation. They tell voices apart within one recording; they don't say who
 * anyone is, and S2 in one meeting has nothing to do with S2 in the next.
 * Names for voices come from the user ("Who's who"); the model only suggests
 * them. Pure: no native imports.
 */

const labelNumber = (label: string) => Number(/^S(\d+)$/.exec(label)?.[1] ?? Number.MAX_SAFE_INTEGER);

/** "s2", "S2" or "Speaker 2" → "S2"; anything else → null. */
export function toSpeakerLabel(value: string | null | undefined): string | null {
  const match = /^\s*(?:s|speaker\s*)(\d{1,3})\s*$/i.exec(value ?? '');
  return match ? `S${Number(match[1])}` : null;
}

/** "S2" → "Speaker 2". */
export function speakerTitle(label: string): string {
  const number = /^S(\d+)$/.exec(label)?.[1];
  return number ? `Speaker ${number}` : label;
}

/** The name the user gave a voice, or "Speaker 2" until they give one. */
export function speakerName(label: string, answers: SpeakerAnswers): string {
  return answers[label]?.name ?? speakerTitle(label);
}

/** An action item's owner: a name said in the meeting, else the name the user gave the voice that took it on. */
export function resolveOwner(owner: string | null, ownerSpeaker: string | null, answers: SpeakerAnswers): string | null {
  return owner ?? (ownerSpeaker ? (answers[ownerSpeaker]?.name ?? null) : null);
}

/** What to show as an owner: the name, else "Speaker 2" for a voice nobody has named yet. */
export function ownerText(item: { owner: string | null; ownerSpeaker: string | null }): string | null {
  return item.owner ?? (item.ownerSpeaker ? speakerTitle(item.ownerSpeaker) : null);
}

export interface SpeakerSummary {
  label: string;
  /** A few of the voice's longest lines, in order, to recognise it by. */
  samples: { start: number; text: string }[];
}

/** The voices in a transcript, in label order, each with a few lines to recognise it by. */
export function summarizeSpeakers(segments: readonly TranscriptSegment[], samplesPerSpeaker = 3): SpeakerSummary[] {
  const bySpeaker = new Map<string, TranscriptSegment[]>();
  for (const segment of segments) {
    if (!segment.speaker || !segment.text.trim()) continue;
    bySpeaker.set(segment.speaker, [...(bySpeaker.get(segment.speaker) ?? []), segment]);
  }
  return [...bySpeaker.entries()]
    .map(([label, lines]) => ({
      label,
      samples: [...lines]
        .sort((a, b) => b.text.length - a.text.length)
        .slice(0, samplesPerSpeaker)
        .sort((a, b) => a.start - b.start)
        .map((line) => ({ start: line.start, text: line.text.trim() })),
    }))
    .sort((a, b) => labelNumber(a.label) - labelNumber(b.label) || a.label.localeCompare(b.label));
}
