import { scryptAsync } from '@noble/hashes/scrypt';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { z } from 'zod';

import { AppError } from '@/lib/errors';

/*
 * The encrypted backup file. Pure (no native modules), so it is unit-tested;
 * the AES-GCM cipher is passed in: expo-crypto on the phone, WebCrypto in tests.
 *
 *   "MTHGBAK1" | header length (uint32, big-endian) | header (ASCII JSON) | IV (12) | ciphertext | tag (16)
 *
 * The plaintext is a snapshot of the SQLite database. The magic, length and
 * header are authenticated as AES-GCM additional data, so the header can be
 * read before decrypting (to know the key-derivation salt) but not altered.
 * The key is derived from the user's passphrase with scrypt.
 */

/** File signature. It predates the name Writ and never changes, so every backup ever made can still be restored. */
const MAGIC = 'MTHGBAK1';
export const BACKUP_FORMAT = 1;
export const BACKUP_EXTENSION = 'writ';
export const MIN_PASSPHRASE_LENGTH = 10;
const MAX_HEADER_BYTES = 4_096;
/** IV (12) + tag (16): the smallest possible sealed payload. */
const MIN_SEALED_BYTES = 28;

/** scrypt cost N = 2^16 (64 MB, a few seconds on a phone): paid when the passphrase is set and on restore. */
export const DEFAULT_KDF_COST = { logN: 16, r: 8, p: 1 } as const;

const KdfSchema = z.object({
  name: z.literal('scrypt'),
  // Bounded so a crafted file can't make the phone allocate gigabytes.
  logN: z.number().int().min(10).max(18),
  r: z.number().int().min(1).max(16),
  p: z.number().int().min(1).max(4),
  salt: z.string().regex(/^[0-9a-f]{32,128}$/),
});
export type KdfParams = z.infer<typeof KdfSchema>;

const HeaderSchema = z.object({
  format: z.number().int().min(1),
  createdAt: z.number().int().nonnegative(),
  /** PRAGMA user_version of the snapshot: a newer app's backup can't be restored into an older app. */
  schemaVersion: z.number().int().nonnegative(),
  meetings: z.number().int().nonnegative(),
  kdf: KdfSchema,
});
export type BackupHeader = z.infer<typeof HeaderSchema>;

/** A key derived from the passphrase, with the parameters that reproduce it. */
export interface BackupKey {
  kdf: KdfParams;
  /** 32 bytes, AES-256. */
  key: Uint8Array;
}

export interface AeadCipher {
  /** AES-256-GCM. Returns IV | ciphertext | tag. */
  seal(key: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array): Promise<Uint8Array>;
  /** Throws when the key is wrong or the data was altered. */
  open(key: Uint8Array, sealed: Uint8Array, additionalData: Uint8Array): Promise<Uint8Array>;
}

export interface ParsedBackup {
  header: BackupHeader;
  /** Magic, length and header: the additional data the payload is authenticated with. */
  prefix: Uint8Array;
  sealed: Uint8Array;
}

function asciiToBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code > 0x7e) throw new Error('Backup header must be ASCII.');
    bytes[index] = code;
  }
  return bytes;
}

function bytesToAscii(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** A user-facing problem with the passphrase, or null when it's acceptable. */
export function passphraseProblem(passphrase: string, confirmation?: string): string | null {
  if (passphrase.trim().length < MIN_PASSPHRASE_LENGTH) {
    return `Use at least ${MIN_PASSPHRASE_LENGTH} characters. A few unrelated words are easy to remember and hard to guess.`;
  }
  if (confirmation !== undefined && confirmation !== passphrase) return 'The two passphrases don’t match.';
  return null;
}

export function newKdfParams(salt: Uint8Array): KdfParams {
  if (salt.length < 16) throw new Error('Salt must be at least 16 bytes.');
  return { name: 'scrypt', ...DEFAULT_KDF_COST, salt: bytesToHex(salt) };
}

export function sameKdf(a: KdfParams, b: KdfParams): boolean {
  return a.salt === b.salt && a.logN === b.logN && a.r === b.r && a.p === b.p;
}

const KeyRecordSchema = z.object({ kdf: KdfSchema, key: z.string().regex(/^[0-9a-f]{64}$/) });

/** The derived key as stored in SecureStore, so later backups don't ask for the passphrase. */
export function encodeKeyRecord(key: BackupKey): string {
  return JSON.stringify({ kdf: key.kdf, key: bytesToHex(key.key) });
}

export function decodeKeyRecord(record: string | null): BackupKey | null {
  if (!record) return null;
  try {
    const parsed = KeyRecordSchema.safeParse(JSON.parse(record));
    return parsed.success ? { kdf: parsed.data.kdf, key: hexToBytes(parsed.data.key) } : null;
  } catch {
    return null;
  }
}

/** Derives the AES-256 key from the passphrase. Yields to the UI while it works. */
export async function deriveBackupKey(
  passphrase: string,
  kdf: KdfParams,
  onProgress?: (fraction: number) => void,
): Promise<BackupKey> {
  const key = await scryptAsync(passphrase.normalize('NFKC'), hexToBytes(kdf.salt), {
    N: 2 ** kdf.logN,
    r: kdf.r,
    p: kdf.p,
    dkLen: 32,
    asyncTick: 10,
    onProgress,
  });
  return { kdf, key };
}

function encodePrefix(header: BackupHeader): Uint8Array {
  const json = asciiToBytes(JSON.stringify(header));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, json.length);
  return concat(asciiToBytes(MAGIC), length, json);
}

/** Encrypts a database snapshot into a backup file. */
export async function sealBackup(
  snapshot: Uint8Array,
  meta: Pick<BackupHeader, 'createdAt' | 'schemaVersion' | 'meetings'>,
  key: BackupKey,
  cipher: AeadCipher,
): Promise<Uint8Array> {
  const prefix = encodePrefix({ format: BACKUP_FORMAT, ...meta, kdf: key.kdf });
  return concat(prefix, await cipher.seal(key.key, snapshot, prefix));
}

const notABackup = () => new AppError('invalid_backup', 'This file isn’t a Writ backup.');
const damaged = () => new AppError('invalid_backup', 'This backup file is damaged or incomplete.');

/** Reads the header of a backup file without decrypting it. */
export function parseBackupFile(bytes: Uint8Array): ParsedBackup {
  if (bytes.length < MAGIC.length + 4 || bytesToAscii(bytes.subarray(0, MAGIC.length)) !== MAGIC) throw notABackup();
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.length);
  const headerEnd = MAGIC.length + 4 + headerLength;
  if (headerLength > MAX_HEADER_BYTES || bytes.length < headerEnd + MIN_SEALED_BYTES) throw damaged();

  let json: unknown;
  try {
    json = JSON.parse(bytesToAscii(bytes.subarray(MAGIC.length + 4, headerEnd)));
  } catch {
    throw damaged();
  }
  const format = (json as { format?: unknown } | null)?.format;
  if (typeof format === 'number' && format > BACKUP_FORMAT) {
    throw new AppError('invalid_backup', 'This backup was made by a newer version of Writ. Update the app, then restore it.');
  }
  const header = HeaderSchema.safeParse(json);
  if (!header.success) throw damaged();
  return { header: header.data, prefix: bytes.subarray(0, headerEnd), sealed: bytes.subarray(headerEnd) };
}

/** Decrypts a parsed backup. A wrong passphrase and a tampered file look the same to AES-GCM. */
export async function openBackup(backup: ParsedBackup, key: BackupKey, cipher: AeadCipher): Promise<Uint8Array> {
  if (!sameKdf(key.kdf, backup.header.kdf)) throw wrongPassphrase();
  try {
    return await cipher.open(key.key, backup.sealed, backup.prefix);
  } catch {
    throw wrongPassphrase();
  }
}

function wrongPassphrase(): AppError {
  return new AppError('wrong_passphrase', 'That passphrase doesn’t open this backup, or the file is damaged.');
}

const SQLITE_MAGIC = 'SQLite format 3\0';

/**
 * Prepares a database image for sqlite3_deserialize, which can't open a
 * WAL-mode image: setting the file format bytes (18 and 19) to 1, rollback
 * journal, is SQLite's documented workaround. Changes `image` in place.
 */
export function asRollbackJournalImage(image: Uint8Array): Uint8Array {
  if (image.length < 100 || bytesToAscii(image.subarray(0, SQLITE_MAGIC.length)) !== SQLITE_MAGIC) throw damaged();
  image[18] = 1;
  image[19] = 1;
  return image;
}

/** "writ-backup-2026-12-01-0930.writ", in local time. */
export function backupFileName(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `writ-backup-${stamp}.${BACKUP_EXTENSION}`;
}
