import type { SQLiteDatabase } from 'expo-sqlite';

export const DATABASE_NAME = 'mething.db';

/**
 * Append-only list of schema migrations. Never edit a shipped migration;
 * add a new entry instead. `PRAGMA user_version` tracks the applied count.
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE meetings (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    title_locked INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('recorded', 'transcribing', 'summarizing', 'ready', 'failed')),
    error TEXT,
    audio_uri TEXT,
    summary TEXT,
    digest TEXT,
    continuity_notes TEXT,
    minutes_json TEXT,
    series_id TEXT,
    term_vector TEXT,
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_meetings_created ON meetings (created_at DESC);
  CREATE INDEX idx_meetings_series ON meetings (series_id);

  CREATE TABLE transcripts (
    meeting_id TEXT PRIMARY KEY NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    language TEXT,
    segments_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE action_items (
    id TEXT PRIMARY KEY NOT NULL,
    meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    owner TEXT,
    due_date TEXT,
    priority TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
    completed_at INTEGER,
    resolved_by_meeting_id TEXT REFERENCES meetings (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_action_items_status ON action_items (status, due_date);
  CREATE INDEX idx_action_items_meeting ON action_items (meeting_id);
  CREATE INDEX idx_action_items_resolved_by ON action_items (resolved_by_meeting_id);

  CREATE TABLE meeting_topics (
    meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    PRIMARY KEY (meeting_id, topic)
  );
  CREATE INDEX idx_meeting_topics_topic ON meeting_topics (topic);

  CREATE TABLE meeting_links (
    meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    related_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    score REAL NOT NULL,
    PRIMARY KEY (meeting_id, related_id)
  );
  CREATE INDEX idx_meeting_links_related ON meeting_links (related_id);

  CREATE VIRTUAL TABLE meeting_search USING fts5 (
    meeting_id UNINDEXED,
    title,
    body,
    tokenize = 'porter unicode61'
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
];

export async function initDatabase(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const current = row?.user_version ?? 0;

  for (let version = current; version < MIGRATIONS.length; version += 1) {
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync(MIGRATIONS[version]);
      await txn.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }

  // If the app was killed mid-processing, those meetings would otherwise show
  // a spinner forever. Mark them failed so the user can retry.
  await db.runAsync(
    `UPDATE meetings
        SET status = 'failed', error = 'Processing was interrupted. Tap Retry.', updated_at = ?
      WHERE status IN ('transcribing', 'summarizing')`,
    Date.now(),
  );
}
