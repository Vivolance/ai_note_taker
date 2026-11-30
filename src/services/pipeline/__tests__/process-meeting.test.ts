import type { SQLiteDatabase } from 'expo-sqlite';

import { createTestDatabase } from '@/data/__tests__/test-db';
import { listActionItemsForMeeting, listOpenActionItems } from '@/data/action-items-repo';
import { initDatabase } from '@/data/db';
import { createMeeting, getMeeting, getRelatedMeetings, getTranscript } from '@/data/meetings-repo';
import { updateSettings } from '@/data/settings-repo';
import type { Transcript } from '@/domain/types';
import { AppError } from '@/lib/errors';
import { deleteRecording } from '@/services/audio/storage';
import type { MinutesPromptInput, NormalizedMinutes } from '@/services/llm/prompts';
import { generateMinutes, type MinutesResult } from '@/services/llm/minutes';

import { processMeeting } from '../process-meeting';

let mockIdCounter = 0;
const mockTranscribe = jest.fn<Promise<Transcript>, [string, string, { language: string }]>();
let mockSecrets: Record<string, string | null> = {};

jest.mock('@/lib/id', () => ({ newId: () => `id-${++mockIdCounter}` }));
jest.mock('@/data/secrets', () => ({ getSecret: async (name: string) => mockSecrets[name] ?? null }));
jest.mock('@/services/transcription', () => ({
  getTranscriptionProvider: () => ({ id: 'deepgram', transcribe: (...args: [string, string, { language: string }]) => mockTranscribe(...args) }),
}));
jest.mock('@/services/llm/minutes', () => ({ generateMinutes: jest.fn() }));
jest.mock('@/services/audio/storage', () => ({ deleteRecording: jest.fn() }));

const mockedGenerateMinutes = jest.mocked(generateMinutes);

const transcriptOf = (...lines: string[]): Transcript => ({
  provider: 'deepgram',
  language: 'en',
  segments: lines.map((text, index) => ({ start: index * 5, end: index * 5 + 4, speaker: 'S1', text })),
});

const result = (minutes: Partial<NormalizedMinutes>): MinutesResult => ({
  model: 'claude-opus-5-5',
  inputTokens: 1000,
  outputTokens: 200,
  minutes: {
    title: 'Apollo budget review',
    summary: 'Finance approved the Apollo marketing budget.',
    keyPoints: [{ text: 'Marketing budget approved', importance: 'high', at: 0 }],
    decisions: ['Approve Q1 marketing budget'],
    actionItems: [{ text: 'Send revised forecast to finance', owner: 'Sam', dueDate: null, priority: 'high' }],
    openQuestions: [],
    topics: ['apollo', 'budget'],
    participants: [{ speakerLabel: 'S1', name: 'Sam' }],
    digest: 'Apollo marketing budget approved by finance; Sam sends revised forecast.',
    relatedMeetingIds: [],
    resolvedActionItemIds: [],
    continuityNotes: null,
    ...minutes,
  },
});

async function record(db: SQLiteDatabase, id: string, createdAt: number) {
  await createMeeting(db, { id, title: `Meeting ${id}`, titleLocked: false, createdAt, durationMs: 600_000, audioUri: `file:///${id}.m4a` });
}

describe('processMeeting', () => {
  let db: SQLiteDatabase;

  beforeEach(async () => {
    mockIdCounter = 0;
    mockSecrets = { anthropic: 'sk-ant-test', deepgram: 'dg-test' };
    mockTranscribe.mockReset();
    mockedGenerateMinutes.mockReset();
    jest.mocked(deleteRecording).mockReset();
    // Failures are logged in development builds; keep test output clean.
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    db = createTestDatabase();
    await initDatabase(db);
  });

  it('transcribes, summarizes, stores follow-ups and deletes the audio', async () => {
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue(transcriptOf('Um, the Apollo marketing budget is approved.', 'Sam will send the revised forecast.'));
    mockedGenerateMinutes.mockResolvedValue(result({}));

    await processMeeting(db, 'm1');

    expect(mockTranscribe).toHaveBeenCalledWith('file:///m1.m4a', 'dg-test', { language: 'en' });
    const input = mockedGenerateMinutes.mock.calls[0][0];
    expect(input.transcript).toBe('[00:00] S1: the Apollo marketing budget is approved. Sam will send the revised forecast.');
    expect(input.relatedMeetings).toEqual([]);

    const meeting = await getMeeting(db, 'm1');
    expect(meeting).toMatchObject({ status: 'ready', title: 'Apollo budget review', seriesId: 'm1', audioUri: null });
    expect(deleteRecording).toHaveBeenCalledWith('file:///m1.m4a');
    expect((await listOpenActionItems(db)).map((item) => item.text)).toEqual(['Send revised forecast to finance']);
  });

  it('feeds earlier memories into a related meeting, closes resolved follow-ups and joins the series', async () => {
    await updateSettings(db, { keepAudio: true });
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValueOnce(transcriptOf('The Apollo marketing budget is approved by finance.'));
    mockedGenerateMinutes.mockResolvedValueOnce(result({}));
    await processMeeting(db, 'm1');
    const [forecastItem] = await listActionItemsForMeeting(db, 'm1');

    await record(db, 'm2', 2000);
    mockTranscribe.mockResolvedValueOnce(
      transcriptOf('Follow-up on the Apollo marketing budget.', 'Sam sent the revised forecast to finance.', 'Next we present it to the board.'),
    );
    mockedGenerateMinutes.mockImplementationOnce(async (input: MinutesPromptInput) => {
      // The earlier meeting's digest and its open follow-up must be in the prompt context.
      expect(input.relatedMeetings.map((meeting) => meeting.id)).toEqual(['m1']);
      expect(input.openActionItems.map((item) => item.id)).toEqual([forecastItem.id]);
      expect(input.existingTopics).toEqual(['apollo', 'budget']);
      return result({
        title: 'Apollo budget follow-up',
        actionItems: [{ text: 'Present forecast to the board', owner: 'Sam', dueDate: null, priority: 'medium' }],
        relatedMeetingIds: ['m1'],
        resolvedActionItemIds: [forecastItem.id],
        continuityNotes: 'Follows up the budget approval.',
      });
    });
    await processMeeting(db, 'm2');

    const followUp = await getMeeting(db, 'm2');
    expect(followUp).toMatchObject({ status: 'ready', seriesId: 'm1', audioUri: 'file:///m2.m4a' });
    expect(deleteRecording).not.toHaveBeenCalled();
    expect((await getRelatedMeetings(db, 'm2')).map((meeting) => meeting.id)).toEqual(['m1']);
    expect((await listOpenActionItems(db)).map((item) => item.text)).toEqual(['Present forecast to the board']);
    expect((await listActionItemsForMeeting(db, 'm1'))[0]).toMatchObject({ status: 'done', resolvedByMeetingId: 'm2' });
  });

  it('records a missing key as a retryable failure', async () => {
    mockSecrets = { anthropic: 'sk-ant-test', deepgram: null };
    await record(db, 'm1', 1000);
    await processMeeting(db, 'm1');
    expect(await getMeeting(db, 'm1')).toMatchObject({ status: 'failed', error: expect.stringMatching(/Deepgram API key/) });
    expect(mockTranscribe).not.toHaveBeenCalled();
  });

  it('summarizes with a self-hosted model without an Anthropic key', async () => {
    mockSecrets = { deepgram: 'dg-test', server: 'tok' };
    await updateSettings(db, { llmProvider: 'server', serverUrl: 'http://192.168.0.60:8038', serverModel: '' });
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue(transcriptOf('Apollo budget approved.'));
    mockedGenerateMinutes.mockResolvedValue({ ...result({}), model: 'deepseek-v4-flash' });

    await processMeeting(db, 'm1');

    expect(mockedGenerateMinutes.mock.calls[0][1]).toEqual({
      provider: 'openai-compatible',
      connection: { baseUrl: 'http://192.168.0.60:8038/v1', token: 'tok' },
      label: 'Your server',
      model: '',
    });
    expect(await getMeeting(db, 'm1')).toMatchObject({ status: 'ready', model: 'deepseek-v4-flash' });
  });

  it('summarizes with another AI service using its API key', async () => {
    mockSecrets = { deepgram: 'dg-test', llm: 'sk-or-test' };
    await updateSettings(db, { llmProvider: 'api', apiBaseUrl: 'https://openrouter.ai/api/v1', apiModel: 'vendor/model' });
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue(transcriptOf('Apollo budget approved.'));
    mockedGenerateMinutes.mockResolvedValue(result({}));

    await processMeeting(db, 'm1');

    expect(mockedGenerateMinutes.mock.calls[0][1]).toEqual({
      provider: 'openai-compatible',
      connection: { baseUrl: 'https://openrouter.ai/api/v1', token: 'sk-or-test' },
      label: 'OpenRouter',
      model: 'vendor/model',
    });
    expect((await getMeeting(db, 'm1'))?.status).toBe('ready');
  });

  it.each([
    [{ llmProvider: 'server' as const }, {}, /server address/],
    [{ llmProvider: 'api' as const, apiBaseUrl: 'https://api.openai.com/v1', apiModel: 'gpt-test' }, {}, /Add your OpenAI API key/],
    [{ llmProvider: 'api' as const, apiBaseUrl: 'https://api.openai.com/v1', apiModel: '' }, { llm: 'sk' }, /Choose which OpenAI model/],
  ])('explains missing model setup (%o) and keeps the transcript', async (patch, secrets, message) => {
    mockSecrets = { deepgram: 'dg-test', ...secrets };
    await updateSettings(db, patch);
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue(transcriptOf('Apollo budget approved.'));

    await processMeeting(db, 'm1');

    expect(await getMeeting(db, 'm1')).toMatchObject({ status: 'failed', error: expect.stringMatching(message) });
    expect(await getTranscript(db, 'm1')).not.toBeNull();
    expect(mockedGenerateMinutes).not.toHaveBeenCalled();
  });

  it('reuses the transcript on retry so speech-to-text is never paid twice', async () => {
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue(transcriptOf('Apollo budget approved.'));
    mockedGenerateMinutes.mockRejectedValueOnce(new AppError('network', 'Could not reach Claude.'));

    await processMeeting(db, 'm1');
    expect(await getMeeting(db, 'm1')).toMatchObject({ status: 'failed', error: 'Could not reach Claude.' });
    expect(await getTranscript(db, 'm1')).not.toBeNull();

    mockedGenerateMinutes.mockResolvedValueOnce(result({}));
    await processMeeting(db, 'm1');
    expect(mockTranscribe).toHaveBeenCalledTimes(1);
    expect((await getMeeting(db, 'm1'))?.status).toBe('ready');
  });

  it('rejects recordings with no speech', async () => {
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue({ provider: 'deepgram', language: 'en', segments: [] });
    await processMeeting(db, 'm1');
    expect(await getMeeting(db, 'm1')).toMatchObject({ status: 'failed', error: 'No speech was detected in this recording.' });
    expect(mockedGenerateMinutes).not.toHaveBeenCalled();
  });
});
