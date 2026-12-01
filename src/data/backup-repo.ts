import type { SQLiteDatabase } from 'expo-sqlite';

import { AppError } from '@/lib/errors';

import { SCHEMA_VERSION } from './db';

export interface DatabaseSummary {
  /** PRAGMA user_version. */
  schemaVersion: number;
  meetings: number;
}

export async function summarizeDatabase(db: SQLiteDatabase): Promise<DatabaseSummary> {
  const version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const count = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM meetings');
  return { schemaVersion: version?.user_version ?? 0, meetings: count?.count ?? 0 };
}

/**
 * Checks a decrypted snapshot before it replaces the live database: intact,
 * made by Mething, and not from a newer app version whose schema this one
 * can't read. Older snapshots are fine; restoring runs the newer migrations.
 */
export async function checkSnapshot(snapshot: SQLiteDatabase): Promise<DatabaseSummary> {
  const integrity = await snapshot.getFirstAsync<{ quick_check: string }>('PRAGMA quick_check');
  if (integrity?.quick_check !== 'ok') {
    throw new AppError('invalid_backup', 'This backup is damaged and can’t be restored.');
  }
  const version = (await snapshot.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new AppError('invalid_backup', 'This backup was made by a newer version of Mething. Update the app, then restore it.');
  }
  const meetingsTable = await snapshot.getFirstAsync(
    "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'meetings'",
  );
  if (version < 1 || !meetingsTable) throw new AppError('invalid_backup', 'This file isn’t a Mething backup.');
  return summarizeDatabase(snapshot);
}
