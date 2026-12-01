import type { SQLiteDatabase } from 'expo-sqlite';
import { z } from 'zod';

import { DEFAULT_SETTINGS } from '@/config/constants';
import type { AppSettings } from '@/domain/types';

import { notifyChange } from './events';

const SettingsSchema = z.object({
  ownerName: z.string().max(80),
  llmProvider: z.enum(['claude', 'api', 'server']),
  model: z.enum(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']),
  apiBaseUrl: z.string(),
  apiModel: z.string(),
  serverModel: z.string(),
  serverContextTokens: z.number().int().min(2_048).max(2_000_000),
  transcriptionProvider: z.enum(['deepgram', 'openai']),
  language: z.string().min(1),
  keepAudio: z.boolean(),
  serverUrl: z.string(),
  lastBackupAt: z.number().int().nonnegative().nullable(),
});

/** Reads settings, falling back to defaults for anything missing or invalid. */
export async function getSettings(db: SQLiteDatabase): Promise<AppSettings> {
  const rows = await db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM settings');
  const stored: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      stored[row.key] = JSON.parse(row.value);
    } catch {
      // Ignore a corrupt value; the default is used instead.
    }
  }

  const settings: AppSettings = { ...DEFAULT_SETTINGS };
  for (const key of Object.keys(SettingsSchema.shape) as (keyof AppSettings)[]) {
    const result = SettingsSchema.shape[key].safeParse(stored[key]);
    if (result.success) (settings as Record<keyof AppSettings, unknown>)[key] = result.data;
  }
  return settings;
}

export async function updateSettings(db: SQLiteDatabase, patch: Partial<AppSettings>): Promise<void> {
  const valid = SettingsSchema.partial().parse(patch);
  await db.withTransactionAsync(async () => {
    for (const [key, value] of Object.entries(valid)) {
      if (value === undefined) continue;
      await db.runAsync(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        key,
        JSON.stringify(value),
      );
    }
  });
  notifyChange('settings');
}
