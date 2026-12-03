import type { SQLiteDatabase } from 'expo-sqlite';

import type { NormalizedMinutes } from '@/services/llm/prompts';

import {
  listActionItemsForMeeting,
  listItemsResolvedBy,
  listOpenActionItems,
  setActionItemStatus,
} from '../action-items-repo';
import { initDatabase } from '../db';
import {
  createMeeting,
  deleteMeeting,
  getAskContext,
  getMeeting,
  getRelatedMeetings,
  getSeriesMeetings,
  getTranscript,
  listMeetings,
  listMemoryIndex,
  listTopTopics,
  renameMeeting,
  saveMinutes,
  saveTranscript,
  setMeetingStatus,
  setSpeakerAnswer,
} from '../meetings-repo';
import { listEventsForMeeting, listKnownEntities } from '../memory-repo';
import { getSettings, updateSettings } from '../settings-repo';
import { createTestDatabase } from './test-db';

let mockIdCounter = 0;
jest.mock('@/lib/id', () => ({ newId: () => `id-${++mockIdCounter}` }));

const minutes = (overrides: Partial<NormalizedMinutes> = {}): NormalizedMinutes => ({
  title: 'Apollo budget review',
  summary: 'Finance approved the Apollo marketing budget.',
  keyPoints: [{ text: 'Marketing budget approved', importance: 'high', at: 75 }],
  decisions: ['Approve Q1 budget'],
  actionItems: [
    { text: 'Send revised forecast', owner: 'Sam', ownerSpeaker: null, dueDate: '2026-12-04', priority: 'high' },
    { text: 'Book offsite venue', owner: null, ownerSpeaker: null, dueDate: null, priority: 'low' },
  ],
  openQuestions: [],
  topics: ['apollo', 'budget'],
  participants: [{ speakerLabel: 'S1', name: 'Sam', evidence: null }],
  digest: 'Apollo marketing budget approved; Sam sends forecast.',
  relatedMeetingIds: [],
  resolvedActionItemIds: [],
  continuityNotes: null,
  entities: [],
  events: [],
  ...overrides,
});

async function addMeeting(db: SQLiteDatabase, id: string, createdAt: number, title = `Meeting ${id}`) {
  await createMeeting(db, { id, title, titleLocked: false, createdAt, durationMs: 60_000, audioUri: `file:///${id}.m4a` });
}

describe('repositories (real SQLite schema)', () => {
  let db: SQLiteDatabase;

  beforeEach(async () => {
    mockIdCounter = 0;
    db = createTestDatabase();
    await initDatabase(db);
  });

  it('applies migrations once and is idempotent', async () => {
    await initDatabase(db);
    expect(await db.getFirstAsync('PRAGMA user_version')).toEqual({ user_version: 3 });
  });

  it('recovers meetings interrupted mid-processing on startup', async () => {
    await addMeeting(db, 'm1', 1);
    await setMeetingStatus(db, 'm1', 'summarizing');
    await initDatabase(db);
    const meeting = await getMeeting(db, 'm1');
    expect(meeting?.status).toBe('failed');
    expect(meeting?.error).toMatch(/interrupted/i);
  });

  it('round-trips transcripts', async () => {
    await addMeeting(db, 'm1', 1);
    const transcript = {
      provider: 'deepgram' as const,
      language: 'en',
      segments: [{ start: 0, end: 2, speaker: 'S1', text: 'Hello' }],
    };
    await saveTranscript(db, 'm1', transcript);
    expect(await getTranscript(db, 'm1')).toEqual(transcript);
  });

  it('saves minutes with follow-ups, topics, links, series and search index', async () => {
    await addMeeting(db, 'm1', 1000);
    await saveMinutes(db, {
      meetingId: 'm1',
      minutes: minutes(),
      vector: { apollo: 1, budget: 0.8 },
      links: [],
      seriesId: 'm1',
      seriesRootId: null,
      model: 'claude-opus-5-5',
      inputTokens: 1200,
      outputTokens: 300,
    });
    const firstItems = await listActionItemsForMeeting(db, 'm1');
    expect(firstItems.map((item) => item.text)).toEqual(['Send revised forecast', 'Book offsite venue']);

    // A follow-up meeting resolves one of the earlier items and links back.
    await addMeeting(db, 'm2', 2000);
    const forecastId = firstItems[0].id;
    await saveMinutes(db, {
      meetingId: 'm2',
      minutes: minutes({
        title: 'Apollo budget follow-up',
        actionItems: [{ text: 'Present forecast to board', owner: 'Priya', ownerSpeaker: null, dueDate: null, priority: 'medium' }],
        relatedMeetingIds: ['m1'],
        resolvedActionItemIds: [forecastId],
      }),
      vector: { apollo: 1, forecast: 0.7 },
      links: [{ id: 'm1', score: 0.62 }],
      seriesId: 'm1',
      seriesRootId: null,
      model: 'claude-opus-5-5',
      inputTokens: 900,
      outputTokens: 250,
    });

    const meeting = await getMeeting(db, 'm2');
    expect(meeting).toMatchObject({ status: 'ready', title: 'Apollo budget follow-up', seriesId: 'm1', inputTokens: 900 });
    expect(meeting?.detail?.keyPoints[0]).toEqual({ text: 'Marketing budget approved', importance: 'high', at: 75 });
    expect(meeting?.topics.sort()).toEqual(['apollo', 'budget']);

    expect((await listItemsResolvedBy(db, 'm2')).map((item) => item.id)).toEqual([forecastId]);
    const open = await listOpenActionItems(db);
    // Both are undated, so higher priority (medium) comes before low.
    expect(open.map((item) => item.text)).toEqual(['Present forecast to board', 'Book offsite venue']);
    expect(open.find((item) => item.id === forecastId)).toBeUndefined();

    expect(await getRelatedMeetings(db, 'm1')).toEqual([
      { id: 'm2', title: 'Apollo budget follow-up', createdAt: 2000, score: 0.62 },
    ]);
    expect((await getSeriesMeetings(db, 'm1')).map((entry) => entry.id)).toEqual(['m1', 'm2']);
    expect(await listTopTopics(db, 5)).toEqual(['apollo', 'budget']);

    const index = await listMemoryIndex(db);
    expect(index.map((entry) => entry.id)).toEqual(['m2', 'm1']);
    expect(index[0].participants).toEqual(['Sam']);

    // FTS5 with porter stemming: "forecasts" matches "forecast".
    expect((await listMeetings(db, 'forecasts')).map((entry) => entry.id).sort()).toEqual(['m1', 'm2']);
    expect((await listMeetings(db, 'board')).map((entry) => entry.id)).toEqual(['m2']);
    expect(await listMeetings(db, 'unrelated')).toEqual([]);

    const context = await getAskContext(db, ['m2', 'm1', 'missing']);
    expect(context.map((entry) => entry.id)).toEqual(['m2', 'm1']);
    expect(context[0].openActionItems).toEqual(['Present forecast to board (Priya)']);
  });

  it('never overwrites a title the user set', async () => {
    await addMeeting(db, 'm1', 1);
    await renameMeeting(db, 'm1', 'Board call');
    await saveMinutes(db, {
      meetingId: 'm1',
      minutes: minutes({ title: 'Something else' }),
      vector: {},
      links: [],
      seriesId: 'm1',
      seriesRootId: null,
      model: 'claude-opus-5-5',
      inputTokens: 1,
      outputTokens: 1,
    });
    expect((await getMeeting(db, 'm1'))?.title).toBe('Board call');
    expect((await listMeetings(db, 'board')).map((entry) => entry.id)).toEqual(['m1']);
  });

  it("names a voice's tasks when the user says who it is, and keeps that through a regenerate", async () => {
    await addMeeting(db, 'm1', 1);
    const save = () =>
      saveMinutes(db, {
        meetingId: 'm1',
        minutes: minutes({
          actionItems: [
            { text: 'Send the copy to legal', owner: null, ownerSpeaker: 'S2', dueDate: null, priority: 'high' },
            { text: 'Book the room', owner: 'Daniel', ownerSpeaker: null, dueDate: null, priority: 'low' },
          ],
        }),
        vector: {},
        links: [],
        seriesId: 'm1',
        seriesRootId: null,
        model: 'claude-opus-5-5',
        inputTokens: 1,
        outputTokens: 1,
      });
    const owners = async () => (await listActionItemsForMeeting(db, 'm1')).map((item) => [item.owner, item.ownerSpeaker]);

    await save();
    expect(await owners()).toEqual([
      [null, 'S2'],
      ['Daniel', null],
    ]);

    await setSpeakerAnswer(db, 'm1', 'S2', { name: 'Priya', isMe: false });
    expect((await getMeeting(db, 'm1'))?.speakers).toEqual({ S2: { name: 'Priya', isMe: false } });
    expect(await owners()).toEqual([
      ['Priya', 'S2'],
      ['Daniel', null],
    ]);

    // Regenerating recreates the tasks; the voice keeps the name the user gave it.
    await save();
    expect(await owners()).toEqual([
      ['Priya', 'S2'],
      ['Daniel', null],
    ]);

    await setSpeakerAnswer(db, 'm1', 'S2', null);
    expect((await getMeeting(db, 'm1'))?.speakers).toEqual({});
    expect(await owners()).toEqual([
      [null, 'S2'],
      ['Daniel', null],
    ]);
  });

  it('reopening an item clears its auto-resolution', async () => {
    await addMeeting(db, 'm1', 1);
    await saveMinutes(db, {
      meetingId: 'm1',
      minutes: minutes(),
      vector: {},
      links: [],
      seriesId: 'm1',
      seriesRootId: null,
      model: 'claude-opus-5-5',
      inputTokens: 1,
      outputTokens: 1,
    });
    const [item] = await listActionItemsForMeeting(db, 'm1');
    await setActionItemStatus(db, item.id, 'done');
    expect((await listActionItemsForMeeting(db, 'm1')).find((entry) => entry.id === item.id)?.status).toBe('done');
    await setActionItemStatus(db, item.id, 'open');
    const reopened = (await listActionItemsForMeeting(db, 'm1')).find((entry) => entry.id === item.id);
    expect(reopened).toMatchObject({ status: 'open', completedAt: null, resolvedByMeetingId: null });
  });

  it('deletes a meeting with everything derived from it', async () => {
    await addMeeting(db, 'm1', 1);
    await saveTranscript(db, 'm1', { provider: 'openai', language: null, segments: [] });
    await saveMinutes(db, {
      meetingId: 'm1',
      minutes: minutes(),
      vector: {},
      links: [],
      seriesId: 'm1',
      seriesRootId: null,
      model: 'claude-opus-5-5',
      inputTokens: 1,
      outputTokens: 1,
      memory: {
        entities: [{ entityId: null, name: 'Sam', type: 'person', keys: ['sam'], speakerLabel: 'S1' }],
        events: [
          {
            title: 'Board review',
            kind: 'meeting',
            status: 'planned',
            startAt: 2_000_000_000_000,
            endAt: 2_000_003_600_000,
            allDay: false,
            endAssumed: false,
            involvesMe: true,
            owner: 'Sam',
            location: null,
            saidAt: null,
            involved: ['Sam'],
            supersedesId: null,
            entityIndexes: [0],
          },
        ],
      },
    });
    expect(await listKnownEntities(db)).toMatchObject([{ name: 'Sam', aliases: ['sam'], mentionCount: 1 }]);
    expect(await listEventsForMeeting(db, 'm1')).toMatchObject([{ title: 'Board review', involved: ['Sam'], supersededBy: null }]);

    expect(await deleteMeeting(db, 'm1')).toBe('file:///m1.m4a');
    expect(await getMeeting(db, 'm1')).toBeNull();
    expect(await getTranscript(db, 'm1')).toBeNull();
    expect(await listOpenActionItems(db)).toEqual([]);
    expect(await listMeetings(db, 'apollo')).toEqual([]);
    // People no other meeting mentions are pruned, and every deletion leaves a tombstone for a future sync.
    expect(await listKnownEntities(db)).toEqual([]);
    const tombstones = await db.getAllAsync<{ entity: string }>('SELECT entity FROM tombstones ORDER BY entity');
    expect(tombstones.map((row) => row.entity)).toEqual([
      'action_items',
      'action_items',
      'entities',
      'events',
      'meetings',
    ]);
  });

  it('searches CJK text with substring matching', async () => {
    await addMeeting(db, 'm1', 1, '季度预算会议');
    await addMeeting(db, 'm2', 2, 'Hiring sync');
    expect((await listMeetings(db, '预算')).map((entry) => entry.id)).toEqual(['m1']);
  });

  it('stores settings and ignores invalid values', async () => {
    expect((await getSettings(db)).model).toBe('claude-opus-5-5');
    await updateSettings(db, { model: 'claude-haiku-5-5', keepAudio: true });
    await db.runAsync("INSERT INTO settings (key, value) VALUES ('language', '42')");
    const settings = await getSettings(db);
    expect(settings).toMatchObject({ model: 'claude-haiku-5-5', keepAudio: true, language: 'en' });
  });
});
