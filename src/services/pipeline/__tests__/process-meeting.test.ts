import type { SQLiteDatabase } from 'expo-sqlite';

import { createTestDatabase } from '@/data/__tests__/test-db';
import { listActionItemsForMeeting, listOpenActionItems } from '@/data/action-items-repo';
import { initDatabase } from '@/data/db';
import { createMeeting, deleteMeeting, getMeeting, getRelatedMeetings, getTranscript } from '@/data/meetings-repo';
import { listEventsForMeeting, listKnownEntities, listOpenInsights } from '@/data/memory-repo';
import { updateSettings } from '@/data/settings-repo';
import type { Transcript } from '@/domain/types';
import { AppError } from '@/lib/errors';
import { deleteRecording } from '@/services/audio/storage';
import { adviseOnConflict } from '@/services/llm/advice';
import type { MinutesPromptInput, NormalizedEntity, NormalizedEvent, NormalizedMinutes } from '@/services/llm/prompts';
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
jest.mock('@/services/llm/advice', () => ({ adviseOnConflict: jest.fn() }));
jest.mock('@/services/audio/storage', () => ({ deleteRecording: jest.fn() }));

const mockedGenerateMinutes = jest.mocked(generateMinutes);
const mockedAdvise = jest.mocked(adviseOnConflict);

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
    actionItems: [{ text: 'Send revised forecast to finance', owner: 'Sam', ownerSpeaker: null, dueDate: null, priority: 'high' }],
    openQuestions: [],
    topics: ['apollo', 'budget'],
    participants: [{ speakerLabel: 'S1', name: 'Sam', evidence: null }],
    digest: 'Apollo marketing budget approved by finance; Sam sends revised forecast.',
    relatedMeetingIds: [],
    resolvedActionItemIds: [],
    continuityNotes: null,
    entities: [],
    events: [],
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
    mockedAdvise.mockReset();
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
        actionItems: [{ text: 'Present forecast to the board', owner: 'Sam', ownerSpeaker: null, dueDate: null, priority: 'medium' }],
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
      contextTokens: 16_384,
      timeoutMs: 30 * 60 * 1000,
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

  describe('memory layer', () => {
    const tomorrow = (hours: number, minutes = 0) => {
      const date = new Date();
      date.setDate(date.getDate() + 1);
      date.setHours(hours, minutes, 0, 0);
      return date.getTime();
    };
    const acme: NormalizedEntity = { existingId: null, name: 'Acme Corp', type: 'organization', aliases: ['Acme'], speakerLabel: null };
    const planned = (title: string, startAt: number, overrides: Partial<NormalizedEvent> = {}): NormalizedEvent => ({
      title,
      kind: 'work',
      status: 'planned',
      startAt,
      endAt: startAt + 60 * 60_000,
      allDay: false,
      endAssumed: true,
      involvesMe: true,
      owner: null,
      location: null,
      saidAt: 12,
      involved: ['Acme'],
      supersedesId: null,
      ...overrides,
    });

    /** Meeting 1 plans the migration for 1:00 pm tomorrow; meeting 2 plans a demo at 1:05 pm. */
    async function recordTheClash({ adviceFails = false } = {}) {
      await record(db, 'm1', Date.now() - 60_000);
      mockTranscribe.mockResolvedValueOnce(transcriptOf('Acme wants the migration to start tomorrow at 1 pm.'));
      mockedGenerateMinutes.mockResolvedValueOnce(
        result({ title: 'Acme sync', entities: [acme], events: [planned('Start migration', tomorrow(13))] }),
      );
      await processMeeting(db, 'm1');

      await record(db, 'm2', Date.now());
      mockTranscribe.mockResolvedValueOnce(transcriptOf('Acme also asked for a demo tomorrow at 1:05.'));
      mockedGenerateMinutes.mockImplementationOnce(async (input: MinutesPromptInput) => {
        // The known organization and its upcoming plan are offered so the model can link to them.
        expect(input.knownEntities.map((entity) => entity.name)).toEqual(['Acme Corp']);
        expect(input.upcomingEvents.map((event) => event.title)).toEqual(['Start migration']);
        return result({
          title: 'Acme follow-up',
          entities: [{ ...acme, name: 'ACME', existingId: input.knownEntities[0].id }],
          events: [planned('Demo for Acme', tomorrow(13, 5))],
        });
      });
      if (adviceFails) {
        mockedAdvise.mockRejectedValueOnce(new AppError('network', 'offline'));
      } else {
        mockedAdvise.mockResolvedValueOnce({
          advice: { summary: 'Both are tomorrow at 1 pm.', keyPoints: ['Acme expects both'], suggestions: ['Move the demo to 2:05 pm'] },
          inputTokens: 300,
          outputTokens: 80,
        });
      }
      await processMeeting(db, 'm2');
    }

    it('links the same organization across meetings and flags the 1:00 vs 1:05 pm clash with advice', async () => {
      await recordTheClash();

      expect(await listKnownEntities(db)).toHaveLength(1);
      const [insight, ...others] = await listOpenInsights(db, { now: Date.now() });
      expect(others).toEqual([]);
      expect(insight).toMatchObject({
        kind: 'clash',
        first: { title: 'Start migration', meetingId: 'm1', meetingTitle: 'Acme sync', involved: ['Acme Corp'] },
        second: { title: 'Demo for Acme', meetingId: 'm2' },
        sharedNames: ['Acme Corp'],
        advice: { suggestions: ['Move the demo to 2:05 pm'] },
      });
      expect(mockedAdvise).toHaveBeenCalledTimes(1);
      expect(mockedAdvise.mock.calls[0][0].first.meeting).toMatchObject({ title: 'Acme sync', summary: expect.any(String) });
      // Explaining the clash is billed to the meeting that caused it.
      expect(await getMeeting(db, 'm2')).toMatchObject({ inputTokens: 1300, outputTokens: 280 });
    });

    it('clears the clash when a later meeting moves a plan, and restores it if that meeting is deleted', async () => {
      await recordTheClash();
      const [demo] = await listEventsForMeeting(db, 'm2');

      await record(db, 'm3', Date.now());
      mockTranscribe.mockResolvedValueOnce(transcriptOf('Let us move the Acme demo to 3 pm.'));
      mockedGenerateMinutes.mockResolvedValueOnce(
        result({ title: 'Acme demo moved', entities: [acme], events: [planned('Demo for Acme', tomorrow(15), { supersedesId: demo.id })] }),
      );
      await processMeeting(db, 'm3');

      expect(await listOpenInsights(db, { now: Date.now() })).toEqual([]);
      expect((await listEventsForMeeting(db, 'm2'))[0].supersededBy).toMatchObject({ meetingId: 'm3', startAt: tomorrow(15) });

      await deleteMeeting(db, 'm3');
      expect((await listOpenInsights(db, { now: Date.now() })).map((insight) => insight.second.title)).toEqual(['Demo for Acme']);
    });

    it('still saves the minutes when explaining a clash fails', async () => {
      await recordTheClash({ adviceFails: true });
      expect((await getMeeting(db, 'm2'))?.status).toBe('ready');
      expect(await listOpenInsights(db, { now: Date.now() })).toMatchObject([{ kind: 'clash', advice: null }]);
    });
  });

  it('rejects recordings with no speech', async () => {
    await record(db, 'm1', 1000);
    mockTranscribe.mockResolvedValue({ provider: 'deepgram', language: 'en', segments: [] });
    await processMeeting(db, 'm1');
    expect(await getMeeting(db, 'm1')).toMatchObject({ status: 'failed', error: 'No speech was detected in this recording.' });
    expect(mockedGenerateMinutes).not.toHaveBeenCalled();
  });
});
