import { z } from 'zod';

import { parseModelJson, stripReasoning } from '../json-repair';
import { AskOutputSchema, MinutesOutputSchema } from '../schemas';

const ok = <T>(result: ReturnType<typeof parseModelJson<T>>): T => {
  if (!result.ok) throw new Error(result.reason);
  return result.value;
};

describe('stripReasoning', () => {
  it('removes reasoning blocks, a reasoning tail without its opening tag, and fences', () => {
    expect(stripReasoning('<think>plan {x}</think>\n```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripReasoning('The schema wants {"answer": string}.\n</think>\n\n{"a":1}')).toBe('{"a":1}');
    expect(stripReasoning('<thinking>a</thinking> b </thinking> {"a":1}')).toBe('{"a":1}');
  });
});

describe('parseModelJson', () => {
  it('reads the answer after DeepSeek R1-style reasoning that mentions braces', () => {
    const reply = 'Okay, the user wants {"answer": ..., "citedMeetingRefs": [...]}. M1 says March.\n</think>\n{"answer":"March 3","citedMeetingRefs":["M1"]}';
    expect(ok(parseModelJson(reply, AskOutputSchema))).toEqual({ answer: 'March 3', citedMeetingRefs: ['M1'] });
  });

  it('finds the object inside prose, tolerating trailing commas and braces in strings', () => {
    const reply = 'Here you go:\n{"answer": "Use {curly} braces, ok", "citedMeetingRefs": ["M1",],}\nHope that helps!';
    expect(ok(parseModelJson(reply, AskOutputSchema))).toEqual({ answer: 'Use {curly} braces, ok', citedMeetingRefs: ['M1'] });
  });

  it('unwraps an answer nested under a single key', () => {
    expect(ok(parseModelJson('{"result": {"answer": "yes", "citedMeetingRefs": []}}', AskOutputSchema))).toEqual({
      answer: 'yes',
      citedMeetingRefs: [],
    });
  });

  it('fits the minutes schema: case, snake_case keys, strings for numbers, missing lists, bad items', () => {
    const reply = JSON.stringify({
      title: 'Acme sync',
      summary: ['Agreed the migration.', 'Demo next.'],
      key_points: [
        { text: 'Migration starts tomorrow', importance: 'HIGH', timestamp: '01:10' },
        'Demo is at 1:05',
        42,
        { text: 'Budget is fine', importance: 'critical', timestamp: 'N/A' },
      ],
      decisions: ['Start migration', { text: 'Demo at 1:05' }],
      actionItems: [{ text: 'Send plan', owner: 'none', dueDate: null, priority: 'Low' }],
      topics: ['acme'],
      participants: [],
      memoryDigest: 'Acme migration agreed.',
      events: [
        {
          title: 'Demo',
          kind: 'Meeting',
          date: '2026-12-01',
          startTime: '13:05',
          endTime: null,
          durationMinutes: '30 minutes',
          tentative: 'no',
          owner: null,
          involved: 'Acme',
          location: null,
          timestamp: null,
          change: 'brand new',
          existingEventRef: null,
        },
      ],
    });

    const minutes = ok(parseModelJson(reply, MinutesOutputSchema, { booleanDefaults: { involvesMe: true } }));
    expect(minutes.summary).toBe('Agreed the migration.; Demo next.');
    // A plain-string key point is kept as its text; junk becomes an empty one, which the minutes drop.
    expect(minutes.keyPoints).toEqual([
      { text: 'Migration starts tomorrow', importance: 'high', timestamp: '01:10' },
      { text: 'Demo is at 1:05', importance: 'medium', timestamp: null },
      { text: '', importance: 'medium', timestamp: null },
      { text: 'Budget is fine', importance: 'medium', timestamp: null },
    ]);
    expect(minutes.decisions).toEqual(['Start migration', 'Demo at 1:05']);
    expect(minutes.actionItems).toEqual([{ text: 'Send plan', owner: null, ownerSpeaker: null, dueDate: null, priority: 'low' }]);
    expect(minutes).toMatchObject({ openQuestions: [], entities: [], relatedMeetingRefs: [], continuityNotes: null });
    expect(minutes.events[0]).toMatchObject({
      kind: 'meeting',
      durationMinutes: 30,
      tentative: false,
      involvesMe: true,
      involved: ['Acme'],
      change: 'new',
    });
  });

  it('rejects replies that miss most of the schema, saying why', () => {
    const result = parseModelJson('{"title": "Only a title"}', MinutesOutputSchema);
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/^the JSON object was missing most fields \(summary, keyPoints/) });
    expect(parseModelJson('Sorry, I cannot help.', AskOutputSchema)).toEqual({
      ok: false,
      reason: 'the reply contained no JSON object',
    });
    expect(parseModelJson('{"answer": "cut off', AskOutputSchema)).toEqual({ ok: false, reason: 'the reply contained no JSON object' });
  });

  it('keeps nullable fields null when the value is unusable', () => {
    const schema = z.object({ when: z.number().nullable(), label: z.string() });
    expect(ok(parseModelJson('{"when": "soon", "label": "x"}', schema))).toEqual({ when: null, label: 'x' });
  });
});
