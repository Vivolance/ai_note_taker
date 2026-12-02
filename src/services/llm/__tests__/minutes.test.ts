import { estimateTokens } from '@/services/memory/transcript';

import { ContextExceededError } from '../chat-completions';
import { generateMinutes } from '../minutes';
import { detectContextTokens, requestChatText } from '../openai-compatible';
import type { MinutesPromptInput } from '../prompts';
import type { MinutesOutput } from '../schemas';
import { requestStructured } from '../structured';
import type { CompatibleTarget } from '../target';

jest.mock('../openai-compatible', () => ({ requestChatText: jest.fn(), detectContextTokens: jest.fn() }));
jest.mock('../structured', () => ({ requestStructured: jest.fn() }));

const mockedText = jest.mocked(requestChatText);
const mockedStructured = jest.mocked(requestStructured);
const mockedDetect = jest.mocked(detectContextTokens);

const output: MinutesOutput = {
  title: 'Long planning meeting',
  summary: 'Planned the quarter.',
  keyPoints: [],
  decisions: [],
  actionItems: [],
  openQuestions: [],
  topics: [],
  participants: [],
  memoryDigest: 'Quarter planned.',
  relatedMeetingRefs: [],
  resolvedActionItemRefs: [],
  continuityNotes: null,
  entities: [],
  events: [],
};

const transcript = Array.from(
  { length: 400 },
  (_, index) => `[${String(Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}] S${(index % 3) + 1}: We discussed item ${index} of the plan in some detail today.`,
).join('\n');

const input: MinutesPromptInput = {
  meetingDate: new Date(2026, 10, 30, 10).getTime(),
  durationMs: 3 * 3_600_000,
  userTitle: null,
  ownerName: null,
  transcript,
  existingTopics: [],
  relatedMeetings: [],
  openActionItems: [],
  knownEntities: [],
  upcomingEvents: [],
};

const server = (contextTokens?: number): CompatibleTarget => ({
  provider: 'openai-compatible',
  connection: { baseUrl: 'http://192.168.1.20:8038/v1', token: null },
  label: 'Your server',
  model: 'deepseek-r1',
  contextTokens,
});

beforeEach(() => {
  mockedText.mockReset();
  mockedStructured.mockReset();
  mockedDetect.mockReset();
  mockedDetect.mockResolvedValue(null);
  mockedStructured.mockResolvedValue({ output, model: 'deepseek-r1', inputTokens: 3_000, outputTokens: 500 });
  mockedText.mockImplementation(async (_target, request) => ({
    text: `[00:00] S1: notes for ${/number="(\d+)"/.exec(request.user)?.[1]}`,
    model: 'deepseek-r1',
    inputTokens: 1_000,
    outputTokens: 50,
  }));
});

describe('generateMinutes with a small-context model', () => {
  it('sends the whole transcript when it fits', async () => {
    await generateMinutes(input, server(131_072));
    expect(mockedText).not.toHaveBeenCalled();
    expect(mockedStructured.mock.calls[0][1].user).toContain('<transcript>');
  });

  it('condenses a transcript that does not fit, part by part, and writes the minutes from the notes', async () => {
    expect(estimateTokens(transcript)).toBeGreaterThan(4_000);
    const result = await generateMinutes(input, server(4_096));

    const parts = mockedText.mock.calls.length;
    expect(parts).toBeGreaterThan(1);
    expect(mockedText.mock.calls[0][1].user).toContain(`<transcript_part number="1" of="${parts}">`);
    // Each part gets a word limit, so the notes together fit the minutes request.
    const words = mockedText.mock.calls.map((call) => Number(/at most (\d+) words\.$/.exec(call[1].user)?.[1]));
    expect(new Set(words).size).toBe(1);
    expect(words[0] * parts).toBeLessThan(4_096 - 1_024);
    const finalPrompt = mockedStructured.mock.calls[0][1].user;
    expect(finalPrompt).toContain('<transcript_notes>');
    expect(finalPrompt).toContain('[00:00] S1: notes for 1');
    expect(finalPrompt).not.toContain('<transcript>');
    // Condensing is billed with the minutes.
    expect(result.inputTokens).toBe(3_000 + parts * 1_000);
    expect(result.outputTokens).toBe(500 + parts * 50);
    // Missing involvesMe means "assume it's mine", so clashes aren't missed.
    expect(mockedStructured.mock.calls[0][1].repair).toEqual({ booleanDefaults: { involvesMe: true } });
  });

  it('stops after one round, with advice, when the model does not shorten the transcript', async () => {
    mockedText.mockImplementation(async (_target, request) => ({
      text: request.user, // A model that doesn't condense at all.
      model: 'deepseek-r1',
      inputTokens: 0,
      outputTokens: 0,
    }));
    await expect(generateMinutes(input, server(4_096))).rejects.toMatchObject({
      code: 'transcript_too_long',
      message: expect.stringMatching(/4,096-token context, and the model didn’t shorten it\. Raise the context size/),
    });
    const firstRoundParts = mockedText.mock.calls.filter((call) => call[1].user.includes('number="1"')).length;
    expect(firstRoundParts).toBe(1);
    expect(mockedStructured).not.toHaveBeenCalled();
  });

  it('gives up when the context is too small to hold even one part', async () => {
    await expect(generateMinutes(input, server(2_048))).rejects.toMatchObject({
      code: 'transcript_too_long',
      message: expect.stringMatching(
        /2,048-token context is too small to write minutes\. It needs at least [\d,]+ tokens\. Raise the context size on your server and under Settings/,
      ),
    });
    expect(mockedText).not.toHaveBeenCalled();
  });
});

describe('the context size a server reports (vLLM --max-model-len)', () => {
  it('overrides the setting', async () => {
    mockedDetect.mockResolvedValue(4_096);
    await generateMinutes(input, server(131_072));
    expect(mockedText.mock.calls.length).toBeGreaterThan(1);
    expect(mockedStructured.mock.calls[0][1].user).toContain('<transcript_notes>');
  });

  it('points at the server, not the setting, when the reported context is too small', async () => {
    mockedDetect.mockResolvedValue(2_048);
    await expect(generateMinutes(input, server(131_072))).rejects.toMatchObject({
      message: expect.stringMatching(/Raise the model’s context length on your server \(vLLM: --max-model-len\)\.$/),
    });
  });

  it('is not asked for when the target has no context size (cloud APIs, Claude)', async () => {
    await generateMinutes(input, server(undefined));
    expect(mockedDetect).not.toHaveBeenCalled();
  });
});

describe('a server that refuses the prompt as too long', () => {
  it('retries once within the limit it names, and condenses to fit', async () => {
    mockedStructured.mockRejectedValueOnce(new ContextExceededError('Your server', 4_096));
    const result = await generateMinutes(input, server(131_072));

    expect(mockedStructured).toHaveBeenCalledTimes(2);
    expect(mockedStructured.mock.calls[0][1].user).toContain('<transcript>');
    expect(mockedStructured.mock.calls[1][1].user).toContain('<transcript_notes>');
    expect(result.minutes.title).toBe('Long planning meeting');
  });

  it('retries with more room when the limit is unknown, then gives up', async () => {
    mockedStructured.mockRejectedValue(new ContextExceededError('Your server', null));
    await expect(generateMinutes(input, server(131_072))).rejects.toMatchObject({ code: 'context_exceeded' });
    expect(mockedStructured).toHaveBeenCalledTimes(2);
  });

  it('does not retry other errors', async () => {
    mockedStructured.mockRejectedValue(new Error('boom'));
    await expect(generateMinutes(input, server(131_072))).rejects.toThrow('boom');
    expect(mockedStructured).toHaveBeenCalledTimes(1);
  });
});
