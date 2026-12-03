import type { SQLiteDatabase } from 'expo-sqlite';
import { z } from 'zod';

import type { ConflictAdvice, EntityType, EventKind, EventStatus, Insight, InsightKind, ScheduledEvent } from '@/domain/types';
import { newId } from '@/lib/id';
import type { KnownEntity } from '@/services/memory/entities';
import type { MeetingMemory } from '@/services/memory/meeting-memory';
import type { DetectedConflict } from '@/services/memory/schedule';

import { notifyChange } from './events';

/*
 * The memory layer's storage: people/organizations (entities), plans with a
 * time (events) and clashes between plans (insights). Whether a plan is still
 * current is derived when reading (nothing supersedes it and it isn't
 * cancelled), so moving, cancelling, regenerating or deleting meetings never
 * leaves stale state behind.
 */

const UNIT = '\u001f';
const PAIR = '\u001e';

interface EventRow {
  id: string;
  meeting_id: string;
  meeting_title: string;
  title: string;
  kind: EventKind;
  status: EventStatus;
  start_at: number;
  end_at: number;
  all_day: number;
  end_assumed: number;
  involves_me: number;
  owner: string | null;
  location: string | null;
  said_at: number | null;
  people: string | null;
  sup_meeting_id: string | null;
  sup_meeting_title: string | null;
  sup_status: EventStatus | null;
  sup_start_at: number | null;
}

const EVENT_SELECT = `
  SELECT e.id, e.meeting_id, m.title AS meeting_title, e.title, e.kind, e.status, e.start_at, e.end_at, e.all_day,
         e.end_assumed, e.involves_me, e.owner, e.location, e.said_at,
         (SELECT group_concat(ee.entity_id || char(30) || en.name, char(31))
            FROM event_entities ee JOIN entities en ON en.id = ee.entity_id WHERE ee.event_id = e.id) AS people,
         s.meeting_id AS sup_meeting_id, sm.title AS sup_meeting_title, s.status AS sup_status, s.start_at AS sup_start_at
    FROM events e
    JOIN meetings m ON m.id = e.meeting_id
    LEFT JOIN events s ON s.id = (SELECT x.id FROM events x WHERE x.supersedes_id = e.id ORDER BY x.created_at DESC LIMIT 1)
    LEFT JOIN meetings sm ON sm.id = s.meeting_id`;

/** A plan is current when it isn't cancelled and no later meeting moved or cancelled it. */
const CURRENT = `e.status != 'cancelled' AND NOT EXISTS (SELECT 1 FROM events x WHERE x.supersedes_id = e.id)`;

function toEvent(row: EventRow): ScheduledEvent {
  const people = (row.people ? row.people.split(UNIT) : []).map((pair) => pair.split(PAIR));
  return {
    id: row.id,
    meetingId: row.meeting_id,
    meetingTitle: row.meeting_title,
    title: row.title,
    kind: row.kind,
    status: row.status,
    startAt: row.start_at,
    endAt: row.end_at,
    allDay: row.all_day === 1,
    endAssumed: row.end_assumed === 1,
    involvesMe: row.involves_me === 1,
    owner: row.owner,
    location: row.location,
    saidAt: row.said_at,
    // Same order as entityIds, so a shared id maps to its name by index.
    entityIds: people.map(([id]) => id),
    involved: people.map(([, name]) => name ?? ''),
    supersededBy:
      row.sup_meeting_id && row.sup_status && row.sup_start_at !== null
        ? {
            meetingId: row.sup_meeting_id,
            meetingTitle: row.sup_meeting_title ?? '',
            status: row.sup_status,
            startAt: row.sup_start_at,
          }
        : null,
  };
}

// --- Entities ---------------------------------------------------------------

/** Known entities with their aliases, most recently seen first. */
export async function listKnownEntities(db: SQLiteDatabase, limit = 500): Promise<KnownEntity[]> {
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    type: EntityType;
    last_seen_at: number;
    aliases: string | null;
    mentions: number;
  }>(
    `SELECT en.id, en.name, en.type, en.last_seen_at,
            (SELECT group_concat(a.alias, char(31)) FROM entity_aliases a WHERE a.entity_id = en.id) AS aliases,
            (SELECT COUNT(*) FROM entity_mentions em WHERE em.entity_id = en.id) AS mentions
       FROM entities en ORDER BY en.last_seen_at DESC LIMIT ?`,
    limit,
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    aliases: row.aliases ? row.aliases.split(UNIT) : [],
    lastSeenAt: row.last_seen_at,
    mentionCount: row.mentions,
  }));
}

export async function listEntityIdsForMeetings(db: SQLiteDatabase, meetingIds: readonly string[]): Promise<Set<string>> {
  if (meetingIds.length === 0) return new Set();
  const rows = await db.getAllAsync<{ entity_id: string }>(
    `SELECT DISTINCT entity_id FROM entity_mentions WHERE meeting_id IN (${meetingIds.map(() => '?').join(', ')})`,
    ...meetingIds,
  );
  return new Set(rows.map((row) => row.entity_id));
}

/** Names of the people a meeting mentions, offered as quick answers to "who is this voice?". */
export async function listPeopleInMeeting(db: SQLiteDatabase, meetingId: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    `SELECT en.name FROM entity_mentions em JOIN entities en ON en.id = em.entity_id
      WHERE em.meeting_id = ? AND en.type = 'person' ORDER BY en.name`,
    meetingId,
  );
  return rows.map((row) => row.name);
}

/** Entities no meeting or plan refers to any more (after a delete or regenerate). */
export async function pruneOrphanEntities(db: SQLiteDatabase): Promise<void> {
  await db.runAsync(
    `DELETE FROM entities WHERE NOT EXISTS (SELECT 1 FROM entity_mentions em WHERE em.entity_id = entities.id)
       AND NOT EXISTS (SELECT 1 FROM event_entities ee WHERE ee.entity_id = entities.id)`,
  );
}

/**
 * Replaces a meeting's people and plans. Call inside the transaction that
 * saves the minutes, so the memory is always consistent with them.
 */
export async function writeMeetingMemory(
  txn: SQLiteDatabase,
  meetingId: string,
  memory: MeetingMemory,
  now: number,
): Promise<void> {
  const meeting = await txn.getFirstAsync<{ created_at: number }>('SELECT created_at FROM meetings WHERE id = ?', meetingId);
  const seenAt = meeting?.created_at ?? now;

  // Regenerating replaces this meeting's own plans (and their clashes) and mentions.
  await txn.runAsync('DELETE FROM events WHERE meeting_id = ?', meetingId);
  await txn.runAsync('DELETE FROM entity_mentions WHERE meeting_id = ?', meetingId);

  const entityIds: string[] = [];
  for (const entity of memory.entities) {
    let id = entity.entityId;
    if (id) {
      const updated = await txn.runAsync(
        'UPDATE entities SET last_seen_at = MAX(last_seen_at, ?), updated_at = ? WHERE id = ?',
        seenAt,
        now,
        id,
      );
      if (updated.changes === 0) id = null; // Deleted in the meantime: store it as new.
    }
    if (!id) {
      id = newId();
      await txn.runAsync(
        'INSERT INTO entities (id, name, type, last_seen_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        entity.name,
        entity.type,
        seenAt,
        now,
        now,
      );
    }
    for (const key of entity.keys) {
      await txn.runAsync('INSERT OR IGNORE INTO entity_aliases (alias, entity_id) VALUES (?, ?)', key, id);
    }
    await txn.runAsync(
      'INSERT OR IGNORE INTO entity_mentions (meeting_id, entity_id, speaker_label) VALUES (?, ?, ?)',
      meetingId,
      id,
      entity.speakerLabel,
    );
    entityIds.push(id);
  }

  for (const event of memory.events) {
    const eventId = newId();
    await txn.runAsync(
      `INSERT INTO events (id, meeting_id, title, kind, status, start_at, end_at, all_day, end_assumed, involves_me,
                           owner, location, said_at, supersedes_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
               (SELECT id FROM events WHERE id = ? AND meeting_id != ?), ?, ?)`,
      eventId,
      meetingId,
      event.title,
      event.kind,
      event.status,
      event.startAt,
      event.endAt,
      event.allDay ? 1 : 0,
      event.endAssumed ? 1 : 0,
      event.involvesMe ? 1 : 0,
      event.owner,
      event.location,
      event.saidAt,
      event.supersedesId,
      meetingId,
      now,
      now,
    );
    for (const index of event.entityIndexes) {
      const entityId = entityIds[index];
      if (entityId) {
        await txn.runAsync('INSERT OR IGNORE INTO event_entities (event_id, entity_id) VALUES (?, ?)', eventId, entityId);
      }
    }
  }

  await pruneOrphanEntities(txn);
}

// --- Plans ------------------------------------------------------------------

/** Current plans overlapping [from, to], soonest first. */
export async function listActiveEvents(
  db: SQLiteDatabase,
  options: { from: number; to: number; meetingId?: string; excludeMeetingId?: string; limit?: number },
): Promise<ScheduledEvent[]> {
  const filters = [CURRENT, 'e.end_at >= ?', 'e.start_at <= ?'];
  const params: (string | number)[] = [options.from, options.to];
  if (options.meetingId) {
    filters.push('e.meeting_id = ?');
    params.push(options.meetingId);
  }
  if (options.excludeMeetingId) {
    filters.push('e.meeting_id != ?');
    params.push(options.excludeMeetingId);
  }
  const rows = await db.getAllAsync<EventRow>(
    `${EVENT_SELECT} WHERE ${filters.join(' AND ')} ORDER BY e.start_at ASC LIMIT ?`,
    ...params,
    options.limit ?? 500,
  );
  return rows.map(toEvent);
}

/** Every plan a meeting made, including ones later moved or cancelled. */
export async function listEventsForMeeting(db: SQLiteDatabase, meetingId: string): Promise<ScheduledEvent[]> {
  const rows = await db.getAllAsync<EventRow>(`${EVENT_SELECT} WHERE e.meeting_id = ? ORDER BY e.start_at ASC`, meetingId);
  return rows.map(toEvent);
}

// --- Insights ---------------------------------------------------------------

const AdviceSchema = z.object({
  summary: z.string(),
  keyPoints: z.array(z.string()),
  suggestions: z.array(z.string()),
});

function parseAdvice(json: string | null): ConflictAdvice | null {
  if (!json) return null;
  try {
    const parsed = AdviceSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Stores newly found conflicts and returns the ids of the ones not seen before. */
export async function saveConflicts(db: SQLiteDatabase, conflicts: readonly DetectedConflict[]): Promise<string[]> {
  const created: string[] = [];
  const now = Date.now();
  for (const conflict of conflicts) {
    const id = newId();
    const result = await db.runAsync(
      `INSERT OR IGNORE INTO insights (id, kind, first_event_id, second_event_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?)`,
      id,
      conflict.kind,
      conflict.firstId,
      conflict.secondId,
      now,
      now,
    );
    if (result.changes > 0) created.push(id);
  }
  if (created.length > 0) notifyChange('memory');
  return created;
}

export async function setInsightAdvice(db: SQLiteDatabase, id: string, advice: ConflictAdvice): Promise<void> {
  await db.runAsync('UPDATE insights SET advice_json = ?, updated_at = ? WHERE id = ?', JSON.stringify(advice), Date.now(), id);
  notifyChange('memory');
}

export async function dismissInsight(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync("UPDATE insights SET status = 'dismissed', updated_at = ? WHERE id = ?", Date.now(), id);
  notifyChange('memory');
}

const OPEN_INSIGHTS = `
  FROM insights i
  JOIN events a ON a.id = i.first_event_id
  JOIN events b ON b.id = i.second_event_id
 WHERE i.status = 'open'
   AND a.status != 'cancelled' AND b.status != 'cancelled'
   AND NOT EXISTS (SELECT 1 FROM events x WHERE x.supersedes_id = a.id OR x.supersedes_id = b.id)
   AND MIN(a.end_at, b.end_at) > ?`;

/**
 * Clashes that still apply: open, between two current plans, and not over.
 * Optionally only those involving a meeting's plans, or with the given ids.
 */
export async function listOpenInsights(
  db: SQLiteDatabase,
  options: { now: number; meetingId?: string; ids?: readonly string[] },
): Promise<Insight[]> {
  let filter = '';
  const params: (string | number)[] = [options.now];
  if (options.meetingId) {
    filter += ' AND (a.meeting_id = ? OR b.meeting_id = ?)';
    params.push(options.meetingId, options.meetingId);
  }
  if (options.ids) {
    if (options.ids.length === 0) return [];
    filter += ` AND i.id IN (${options.ids.map(() => '?').join(', ')})`;
    params.push(...options.ids);
  }
  const rows = await db.getAllAsync<{
    id: string;
    kind: InsightKind;
    first_event_id: string;
    second_event_id: string;
    advice_json: string | null;
    created_at: number;
  }>(
    `SELECT i.id, i.kind, i.first_event_id, i.second_event_id, i.advice_json, i.created_at
     ${OPEN_INSIGHTS}${filter} ORDER BY a.start_at ASC`,
    ...params,
  );
  if (rows.length === 0) return [];

  const eventIds = [...new Set(rows.flatMap((row) => [row.first_event_id, row.second_event_id]))];
  const events = await db.getAllAsync<EventRow>(
    `${EVENT_SELECT} WHERE e.id IN (${eventIds.map(() => '?').join(', ')})`,
    ...eventIds,
  );
  const byId = new Map(events.map((row) => [row.id, toEvent(row)]));

  return rows.flatMap((row) => {
    const first = byId.get(row.first_event_id);
    const second = byId.get(row.second_event_id);
    if (!first || !second) return [];
    const sharedNames = first.entityIds.flatMap((id, index) => (second.entityIds.includes(id) ? [first.involved[index]] : []));
    return [
      {
        id: row.id,
        kind: row.kind,
        first,
        second,
        sharedNames: sharedNames.filter(Boolean),
        advice: parseAdvice(row.advice_json),
        createdAt: row.created_at,
      },
    ];
  });
}

export async function countOpenInsights(db: SQLiteDatabase, now: number): Promise<number> {
  const row = await db.getFirstAsync<{ count: number }>(`SELECT COUNT(*) AS count ${OPEN_INSIGHTS}`, now);
  return row?.count ?? 0;
}
