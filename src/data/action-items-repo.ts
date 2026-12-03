import type { SQLiteDatabase } from 'expo-sqlite';

import type { ActionItem, ActionItemWithMeeting, ActionStatus, Priority } from '@/domain/types';

import { notifyChange } from './events';

interface ActionItemRow {
  id: string;
  meeting_id: string;
  text: string;
  owner: string | null;
  owner_speaker: string | null;
  due_date: string | null;
  priority: Priority;
  status: ActionStatus;
  completed_at: number | null;
  resolved_by_meeting_id: string | null;
  created_at: number;
}

type ActionItemWithMeetingRow = ActionItemRow & { meeting_title: string; meeting_created_at: number };

const PRIORITY_RANK = `CASE a.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END`;
const WITH_MEETING = `SELECT a.*, m.title AS meeting_title, m.created_at AS meeting_created_at
  FROM action_items a JOIN meetings m ON m.id = a.meeting_id`;

function toActionItem(row: ActionItemRow): ActionItem {
  return {
    id: row.id,
    meetingId: row.meeting_id,
    text: row.text,
    owner: row.owner,
    ownerSpeaker: row.owner_speaker,
    dueDate: row.due_date,
    priority: row.priority,
    status: row.status,
    completedAt: row.completed_at,
    resolvedByMeetingId: row.resolved_by_meeting_id,
    createdAt: row.created_at,
  };
}

function toWithMeeting(row: ActionItemWithMeetingRow): ActionItemWithMeeting {
  return { ...toActionItem(row), meetingTitle: row.meeting_title, meetingCreatedAt: row.meeting_created_at };
}

/** Open items: dated ones first (soonest due), then by priority and recency. */
export async function listOpenActionItems(db: SQLiteDatabase): Promise<ActionItemWithMeeting[]> {
  const rows = await db.getAllAsync<ActionItemWithMeetingRow>(
    `${WITH_MEETING} WHERE a.status = 'open'
      ORDER BY a.due_date IS NULL, a.due_date ASC, ${PRIORITY_RANK}, a.created_at DESC`,
  );
  return rows.map(toWithMeeting);
}

export async function listRecentlyCompleted(db: SQLiteDatabase, limit = 20): Promise<ActionItemWithMeeting[]> {
  const rows = await db.getAllAsync<ActionItemWithMeetingRow>(
    `${WITH_MEETING} WHERE a.status = 'done' ORDER BY a.completed_at DESC LIMIT ?`,
    limit,
  );
  return rows.map(toWithMeeting);
}

export async function listActionItemsForMeeting(db: SQLiteDatabase, meetingId: string): Promise<ActionItem[]> {
  const rows = await db.getAllAsync<ActionItemRow>(
    `SELECT a.* FROM action_items a WHERE a.meeting_id = ? ORDER BY a.status = 'done', ${PRIORITY_RANK}, a.created_at`,
    meetingId,
  );
  return rows.map(toActionItem);
}

/** Earlier follow-ups that the given meeting showed were completed. */
export async function listItemsResolvedBy(db: SQLiteDatabase, meetingId: string): Promise<ActionItemWithMeeting[]> {
  const rows = await db.getAllAsync<ActionItemWithMeetingRow>(
    `${WITH_MEETING} WHERE a.resolved_by_meeting_id = ? ORDER BY a.created_at`,
    meetingId,
  );
  return rows.map(toWithMeeting);
}

export async function listOpenItemsForMeetings(
  db: SQLiteDatabase,
  meetingIds: readonly string[],
  limit: number,
): Promise<ActionItem[]> {
  if (meetingIds.length === 0) return [];
  const placeholders = meetingIds.map(() => '?').join(', ');
  const rows = await db.getAllAsync<ActionItemRow>(
    `SELECT a.* FROM action_items a WHERE a.status = 'open' AND a.meeting_id IN (${placeholders})
      ORDER BY ${PRIORITY_RANK}, a.created_at DESC LIMIT ?`,
    ...meetingIds,
    limit,
  );
  return rows.map(toActionItem);
}

export async function setActionItemStatus(db: SQLiteDatabase, id: string, status: ActionStatus): Promise<void> {
  const now = Date.now();
  await db.runAsync(
    `UPDATE action_items SET status = ?, completed_at = ?, updated_at = ?,
       resolved_by_meeting_id = CASE WHEN ? = 'open' THEN NULL ELSE resolved_by_meeting_id END
     WHERE id = ?`,
    status,
    status === 'done' ? now : null,
    now,
    status,
    id,
  );
  notifyChange('action_items', 'meetings');
}

export async function countOpenActionItems(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM action_items WHERE status = 'open'");
  return row?.count ?? 0;
}
