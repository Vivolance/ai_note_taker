import type { SQLiteDatabase } from 'expo-sqlite';

import { checkSnapshot, summarizeDatabase } from '../backup-repo';
import { initDatabase, SCHEMA_VERSION } from '../db';
import { createTestDatabase } from './test-db';

let db: SQLiteDatabase;

beforeEach(async () => {
  db = createTestDatabase();
  await initDatabase(db);
});

afterEach(() => db.closeSync());

const addMeeting = (id: string) =>
  db.runAsync(
    "INSERT INTO meetings (id, title, created_at, status, updated_at) VALUES (?, 'Sync', 0, 'ready', 0)",
    id,
  );

describe('summarizeDatabase', () => {
  it('reports the schema version and the number of meetings', async () => {
    await addMeeting('a');
    await addMeeting('b');
    await expect(summarizeDatabase(db)).resolves.toEqual({ schemaVersion: SCHEMA_VERSION, meetings: 2 });
  });
});

describe('checkSnapshot', () => {
  it('accepts an intact Mething database', async () => {
    await addMeeting('a');
    await expect(checkSnapshot(db)).resolves.toEqual({ schemaVersion: SCHEMA_VERSION, meetings: 1 });
  });

  it('accepts an older schema, which the migrations bring up to date', async () => {
    await db.execAsync('PRAGMA user_version = 1');
    await expect(checkSnapshot(db)).resolves.toMatchObject({ schemaVersion: 1 });
  });

  it('refuses a backup from a newer app version', async () => {
    await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
    await expect(checkSnapshot(db)).rejects.toMatchObject({
      code: 'invalid_backup',
      message: expect.stringMatching(/newer version of Mething/),
    });
  });

  it('refuses a database that is not Mething’s', async () => {
    const other = createTestDatabase();
    await other.execAsync('CREATE TABLE notes (id TEXT)');
    await expect(checkSnapshot(other)).rejects.toThrow('This file isn’t a Mething backup.');
    other.closeSync();
  });
});
