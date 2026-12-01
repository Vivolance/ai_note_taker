import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, getRandomBytesAsync } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { backupDatabaseAsync, deserializeDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import { checkSnapshot, summarizeDatabase } from '@/data/backup-repo';
import { initDatabase } from '@/data/db';
import { notifyChange } from '@/data/events';
import { getBackupKeyRecord, setBackupKeyRecord } from '@/data/secrets';
import { updateSettings } from '@/data/settings-repo';
import { AppError } from '@/lib/errors';
import { isAnyProcessing } from '@/services/pipeline/process-meeting';

import {
  type AeadCipher,
  asRollbackJournalImage,
  BACKUP_EXTENSION,
  type BackupHeader,
  type BackupKey,
  backupFileName,
  decodeKeyRecord,
  deriveBackupKey,
  encodeKeyRecord,
  newKdfParams,
  openBackup,
  type ParsedBackup,
  parseBackupFile,
  sameKdf,
  sealBackup,
} from './format';

/*
 * Encrypted backups to a file the user saves (Google Drive, Files, email…).
 * The whole SQLite database (meetings, transcripts, minutes, follow-ups,
 * people, plans, settings) is encrypted on the phone with a key derived from
 * the user's passphrase; API keys stay in SecureStore and are not included,
 * and neither is audio. The derived key is kept in SecureStore so later
 * backups don't ask for the passphrase again.
 */

/** AES-256-GCM through expo-crypto (CryptoKit on iOS, the Android Keystore provider on Android). */
const expoCipher: AeadCipher = {
  async seal(key, plaintext, additionalData) {
    const sealed = await aesEncryptAsync(plaintext, await AESEncryptionKey.import(key), { additionalData });
    return sealed.combined();
  },
  async open(key, sealed, additionalData) {
    return aesDecryptAsync(AESSealedData.fromCombined(sealed), await AESEncryptionKey.import(key), {
      additionalData,
      output: 'bytes',
    });
  },
};

export async function getSavedBackupKey(): Promise<BackupKey | null> {
  return decodeKeyRecord(await getBackupKeyRecord());
}

/** Sets (or changes) the passphrase for new backups. Earlier backups still open with their own passphrase. */
export async function setBackupPassphrase(passphrase: string, onProgress?: (fraction: number) => void): Promise<void> {
  const key = await deriveBackupKey(passphrase, newKdfParams(await getRandomBytesAsync(16)), onProgress);
  await setBackupKeyRecord(encodeKeyRecord(key));
}

/** Backup files left in the cache by earlier backups; the share sheet has had its chance to copy them. */
function deleteOldBackupFiles(): void {
  for (const entry of Paths.cache.list()) {
    if (entry instanceof File && entry.uri.endsWith(`.${BACKUP_EXTENSION}`)) {
      try {
        entry.delete();
      } catch {
        // The OS clears the cache eventually.
      }
    }
  }
}

export interface CreatedBackup {
  file: File;
  meetings: number;
  sizeBytes: number;
  createdAt: number;
}

/** Encrypts a snapshot of the database into a file in the cache, ready to share. */
export async function createBackup(db: SQLiteDatabase, now = Date.now()): Promise<CreatedBackup> {
  const key = await getSavedBackupKey();
  if (!key) throw new AppError('not_configured', 'Set a backup passphrase first.');

  deleteOldBackupFiles();
  const summary = await summarizeDatabase(db);
  // serializeAsync reads through SQLite's pager, so changes still in the WAL are included.
  const snapshot = asRollbackJournalImage(await db.serializeAsync());
  const bytes = await sealBackup(snapshot, { createdAt: now, ...summary }, key, expoCipher);

  const file = new File(Paths.cache, backupFileName(now));
  file.create({ overwrite: true });
  await file.write(bytes);
  return { file, meetings: summary.meetings, sizeBytes: bytes.length, createdAt: now };
}

/** Opens the share sheet so the user can save the backup (Drive, Files, email…), then records it. */
export async function shareBackup(db: SQLiteDatabase, backup: CreatedBackup): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new AppError('unknown', 'Sharing isn’t available on this device, so the backup can’t be saved.');
  }
  // iOS ignores application/octet-stream and keeps the .mething extension; Android needs a type for the intent.
  await Sharing.shareAsync(backup.file.uri, { mimeType: 'application/octet-stream', dialogTitle: 'Save your Mething backup' });
  await updateSettings(db, { lastBackupAt: backup.createdAt });
}

/** Lets the user pick a backup file and reads its header. Null when they cancel. */
export async function pickBackupFile(): Promise<ParsedBackup | null> {
  const picked = await File.pickFileAsync({ mimeTypes: '*/*' });
  if (picked.canceled) return null;
  return parseBackupFile(await picked.result.bytes());
}

export interface UnlockedBackup {
  header: BackupHeader;
  snapshot: Uint8Array;
  /** Set when unlocked with a typed passphrase; saved for later backups once the restore succeeds. */
  key: BackupKey | null;
}

/** Opens the backup with the key saved on this phone, when it was made with the same passphrase. */
export async function unlockWithSavedKey(backup: ParsedBackup): Promise<UnlockedBackup | null> {
  const key = await getSavedBackupKey();
  if (!key || !sameKdf(key.kdf, backup.header.kdf)) return null;
  try {
    return { header: backup.header, snapshot: await openBackup(backup, key, expoCipher), key: null };
  } catch {
    return null;
  }
}

export async function unlockWithPassphrase(
  backup: ParsedBackup,
  passphrase: string,
  onProgress?: (fraction: number) => void,
): Promise<UnlockedBackup> {
  const key = await deriveBackupKey(passphrase, backup.header.kdf, onProgress);
  return { header: backup.header, snapshot: await openBackup(backup, key, expoCipher), key };
}

/**
 * Replaces everything in the database with the backup. The snapshot is
 * checked first (intact, not from a newer app); nothing changes if it fails.
 * An older backup is brought up to date by the normal migrations.
 */
export async function restoreBackup(db: SQLiteDatabase, unlocked: UnlockedBackup): Promise<void> {
  if (isAnyProcessing()) {
    throw new AppError('not_configured', 'A meeting is being processed. Restore when it has finished.');
  }

  const source = await deserializeDatabaseAsync(asRollbackJournalImage(unlocked.snapshot));
  try {
    await checkSnapshot(source);
    await backupDatabaseAsync({ sourceDatabase: source, sourceDatabaseName: 'main', destDatabase: db, destDatabaseName: 'main' });
  } finally {
    await source.closeAsync();
  }

  await initDatabase(db);
  if (unlocked.key) await setBackupKeyRecord(encodeKeyRecord(unlocked.key));
  await updateSettings(db, { lastBackupAt: unlocked.header.createdAt });
  notifyChange('meetings', 'action_items', 'memory', 'settings');
}
