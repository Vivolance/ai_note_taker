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

  // 2: memory layer (people/organizations, plans with a time, clashes) and sync readiness.
  `
  CREATE TABLE entities (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('person', 'organization', 'project', 'place', 'other')),
    last_seen_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- Normalized names an entity is known by ("acme", "acme corp", "john tan").
  CREATE TABLE entity_aliases (
    alias TEXT NOT NULL,
    entity_id TEXT NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
    PRIMARY KEY (alias, entity_id)
  );
  CREATE INDEX idx_entity_aliases_entity ON entity_aliases (entity_id);

  CREATE TABLE entity_mentions (
    meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    entity_id TEXT NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
    speaker_label TEXT,
    PRIMARY KEY (meeting_id, entity_id)
  );
  CREATE INDEX idx_entity_mentions_entity ON entity_mentions (entity_id);

  -- A plan stated in a meeting. Rows are never edited when plans change: a later
  -- meeting adds a row that supersedes this one, so the history is kept and
  -- deleting that later meeting brings the original plan back.
  CREATE TABLE events (
    id TEXT PRIMARY KEY NOT NULL,
    meeting_id TEXT NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('meeting', 'work', 'deadline', 'other')),
    status TEXT NOT NULL CHECK (status IN ('planned', 'tentative', 'cancelled')),
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    all_day INTEGER NOT NULL DEFAULT 0,
    end_assumed INTEGER NOT NULL DEFAULT 0,
    involves_me INTEGER NOT NULL DEFAULT 1,
    owner TEXT,
    location TEXT,
    said_at REAL,
    supersedes_id TEXT REFERENCES events (id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_events_time ON events (start_at, end_at);
  CREATE INDEX idx_events_meeting ON events (meeting_id);
  CREATE INDEX idx_events_supersedes ON events (supersedes_id);

  CREATE TABLE event_entities (
    event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    entity_id TEXT NOT NULL REFERENCES entities (id) ON DELETE CASCADE,
    PRIMARY KEY (event_id, entity_id)
  );
  CREATE INDEX idx_event_entities_entity ON event_entities (entity_id);

  -- Clashes found between plans. Whether one still applies is decided when it
  -- is read (both plans still current and not over), so nothing goes stale.
  CREATE TABLE insights (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('clash', 'duplicate')),
    first_event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    second_event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    advice_json TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (first_event_id, second_event_id)
  );
  CREATE INDEX idx_insights_second ON insights (second_event_id);

  -- Sync readiness: every record has a last-changed time, and deletions leave a
  -- tombstone so a future sync can propagate them.
  ALTER TABLE action_items ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
  UPDATE action_items SET updated_at = COALESCE(completed_at, created_at);

  CREATE TABLE tombstones (
    entity TEXT NOT NULL,
    id TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,
    PRIMARY KEY (entity, id)
  );
  CREATE TRIGGER tombstone_meetings AFTER DELETE ON meetings BEGIN
    INSERT OR REPLACE INTO tombstones VALUES ('meetings', OLD.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
  END;
  CREATE TRIGGER tombstone_action_items AFTER DELETE ON action_items BEGIN
    INSERT OR REPLACE INTO tombstones VALUES ('action_items', OLD.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
  END;
  CREATE TRIGGER tombstone_entities AFTER DELETE ON entities BEGIN
    INSERT OR REPLACE INTO tombstones VALUES ('entities', OLD.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
  END;
  CREATE TRIGGER tombstone_events AFTER DELETE ON events BEGIN
    INSERT OR REPLACE INTO tombstones VALUES ('events', OLD.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
  END;
  CREATE TRIGGER tombstone_insights AFTER DELETE ON insights BEGIN
    INSERT OR REPLACE INTO tombstones VALUES ('insights', OLD.id, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
  END;
  `,
  `
  -- "Who's who": the names the user gives a meeting's voices, and the voice
  -- that took on each task when no name said who.
  ALTER TABLE meetings ADD COLUMN speakers_json TEXT;
  ALTER TABLE action_items ADD COLUMN owner_speaker TEXT;
  -- Older minutes wrote a speaker label as the owner; that is a voice, not a name.
  UPDATE action_items SET owner_speaker = upper(owner), owner = NULL
   WHERE owner GLOB '[Ss][0-9]' OR owner GLOB '[Ss][0-9][0-9]';
  `,
];

/** The schema version (PRAGMA user_version) this app's migrations produce. */
export const SCHEMA_VERSION = MIGRATIONS.length;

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
