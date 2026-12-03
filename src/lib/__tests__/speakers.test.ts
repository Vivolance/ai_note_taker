import type { TranscriptSegment } from '@/domain/types';

import { ownerText, resolveOwner, speakerName, speakerTitle, summarizeSpeakers, toSpeakerLabel } from '../speakers';

describe('speaker labels', () => {
  it('reads the forms models write', () => {
    expect(toSpeakerLabel('S2')).toBe('S2');
    expect(toSpeakerLabel(' s2 ')).toBe('S2');
    expect(toSpeakerLabel('Speaker 3')).toBe('S3');
    expect(toSpeakerLabel('Priya')).toBeNull();
    expect(toSpeakerLabel(null)).toBeNull();
  });

  it('shows a voice nobody has named as "Speaker n"', () => {
    expect(speakerTitle('S2')).toBe('Speaker 2');
    expect(speakerName('S2', {})).toBe('Speaker 2');
    expect(speakerName('S2', { S2: { name: 'Priya', isMe: false } })).toBe('Priya');
  });
});

describe('owners', () => {
  const answers = { S1: { name: 'Sam', isMe: true } };

  it('prefers a name said in the meeting over the voice', () => {
    expect(resolveOwner('Priya', 'S1', answers)).toBe('Priya');
  });

  it('uses the name the user gave the voice that took the task on', () => {
    expect(resolveOwner(null, 'S1', answers)).toBe('Sam');
    expect(resolveOwner(null, 'S2', answers)).toBeNull();
    expect(resolveOwner(null, null, answers)).toBeNull();
  });

  it('shows the voice until someone names it', () => {
    expect(ownerText({ owner: null, ownerSpeaker: 'S2' })).toBe('Speaker 2');
    expect(ownerText({ owner: 'Priya', ownerSpeaker: null })).toBe('Priya');
    expect(ownerText({ owner: null, ownerSpeaker: null })).toBeNull();
  });
});

describe('summarizeSpeakers', () => {
  const line = (start: number, speaker: string | null, text: string): TranscriptSegment => ({ start, end: start + 2, speaker, text });

  it('lists voices in label order with their longest lines, in order', () => {
    const segments = [
      line(0, 'S10', 'Late joiner.'),
      line(1, 'S2', 'Short.'),
      line(2, 'S1', 'Morning, everyone, let us keep this quick.'),
      line(3, 'S2', 'I will send the revised copy to legal by Wednesday.'),
      line(4, 'S2', 'It is blocking the release.'),
      line(5, 'S2', 'Yes.'),
      line(6, null, 'Unlabelled text.'),
    ];
    const voices = summarizeSpeakers(segments, 2);
    expect(voices.map((voice) => voice.label)).toEqual(['S1', 'S2', 'S10']);
    expect(voices[1].samples.map((sample) => sample.start)).toEqual([3, 4]);
  });
});
