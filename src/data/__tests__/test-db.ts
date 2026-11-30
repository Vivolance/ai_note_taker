import type { SQLiteDatabase } from 'expo-sqlite';
// Node's built-in SQLite (Node 22.5+) includes FTS5, so the real schema and
// queries can be exercised in tests without a device.
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

type Params = unknown[];

function normalize(params: Params): SQLInputValue[] {
  const values = params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;
  return values.map((value) => (typeof value === 'boolean' ? Number(value) : value)) as SQLInputValue[];
}

/** Minimal expo-sqlite compatible adapter over node:sqlite, for integration tests. */
export function createTestDatabase(): SQLiteDatabase {
  const raw = new DatabaseSync(':memory:');

  const transaction = async (begin: string, task: () => Promise<void>) => {
    raw.exec(begin);
    try {
      await task();
      raw.exec('COMMIT');
    } catch (error) {
      raw.exec('ROLLBACK');
      throw error;
    }
  };

  const db = {
    execAsync: async (sql: string) => {
      raw.exec(sql);
    },
    runAsync: async (sql: string, ...params: Params) => {
      const result = raw.prepare(sql).run(...normalize(params));
      return { lastInsertRowId: Number(result.lastInsertRowid), changes: Number(result.changes) };
    },
    getFirstAsync: async (sql: string, ...params: Params) => {
      const row = raw.prepare(sql).get(...normalize(params));
      return row ? { ...row } : null;
    },
    getAllAsync: async (sql: string, ...params: Params) =>
      raw
        .prepare(sql)
        .all(...normalize(params))
        .map((row) => ({ ...row })),
    withTransactionAsync: (task: () => Promise<void>) => transaction('BEGIN', task),
    withExclusiveTransactionAsync: (task: (txn: unknown) => Promise<void>) =>
      transaction('BEGIN EXCLUSIVE', () => task(db)),
    closeSync: () => raw.close(),
  };

  return db as unknown as SQLiteDatabase;
}
