import { scryptSync, webcrypto } from 'node:crypto';

import {
  type AeadCipher,
  asRollbackJournalImage,
  type BackupKey,
  backupFileName,
  decodeKeyRecord,
  deriveBackupKey,
  encodeKeyRecord,
  type KdfParams,
  newKdfParams,
  openBackup,
  parseBackupFile,
  passphraseProblem,
  sealBackup,
} from '../format';

/** WebCrypto wants arrays backed by a plain ArrayBuffer. */
const own = (bytes: Uint8Array) => new Uint8Array(bytes);

/** AES-256-GCM through Node's WebCrypto, standing in for expo-crypto: IV (12) | ciphertext | tag (16). */
const webCipher: AeadCipher = {
  async seal(key, plaintext, additionalData) {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const cryptoKey = await webcrypto.subtle.importKey('raw', own(key), 'AES-GCM', false, ['encrypt']);
    const sealed = new Uint8Array(
      await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: own(additionalData) }, cryptoKey, own(plaintext)),
    );
    const out = new Uint8Array(iv.length + sealed.length);
    out.set(iv);
    out.set(sealed, iv.length);
    return out;
  },
  async open(key, sealed, additionalData) {
    const cryptoKey = await webcrypto.subtle.importKey('raw', own(key), 'AES-GCM', false, ['decrypt']);
    const params = { name: 'AES-GCM', iv: own(sealed.subarray(0, 12)), additionalData: own(additionalData) };
    return new Uint8Array(await webcrypto.subtle.decrypt(params, cryptoKey, own(sealed.subarray(12))));
  },
};

/** Cheap scrypt settings so tests are fast; the app uses logN 16. */
const testKdf = (saltByte = 7): KdfParams => ({ ...newKdfParams(new Uint8Array(16).fill(saltByte)), logN: 10 });
const snapshot = new TextEncoder().encode('SQLite format 3\0 pretend this is a database');
const meta = { createdAt: 1_764_576_000_000, schemaVersion: 2, meetings: 42 };

let key: BackupKey;
beforeAll(async () => {
  key = await deriveBackupKey('correct horse battery staple', testKdf());
});

describe('sealBackup / parseBackupFile / openBackup', () => {
  it('round-trips a snapshot, with the header readable before decrypting', async () => {
    const file = await sealBackup(snapshot, meta, key, webCipher);
    const parsed = parseBackupFile(file);

    expect(parsed.header).toEqual({ format: 1, ...meta, kdf: key.kdf });
    expect(new TextDecoder().decode(file.subarray(0, 8))).toBe('MTHGBAK1');
    // The snapshot is not in the file in the clear.
    expect(Buffer.from(file).includes(Buffer.from('pretend this is a database'))).toBe(false);
    await expect(openBackup(parsed, key, webCipher)).resolves.toEqual(snapshot);
  });

  it('rejects a wrong passphrase', async () => {
    const parsed = parseBackupFile(await sealBackup(snapshot, meta, key, webCipher));
    const wrong = await deriveBackupKey('correct horse battery stapler', parsed.header.kdf);
    await expect(openBackup(parsed, wrong, webCipher)).rejects.toMatchObject({ code: 'wrong_passphrase' });
  });

  it('detects a changed header or payload, since both are authenticated', async () => {
    const file = await sealBackup(snapshot, meta, key, webCipher);
    const headerEdit = Buffer.from(file);
    const at = headerEdit.indexOf('"meetings":42');
    headerEdit[at + '"meetings":'.length] = '9'.charCodeAt(0); // 42 -> 92, still valid JSON
    const parsedEdit = parseBackupFile(new Uint8Array(headerEdit));
    expect(parsedEdit.header.meetings).toBe(92);
    await expect(openBackup(parsedEdit, key, webCipher)).rejects.toMatchObject({ code: 'wrong_passphrase' });

    const payloadEdit = new Uint8Array(file);
    payloadEdit[payloadEdit.length - 20] ^= 1;
    await expect(openBackup(parseBackupFile(payloadEdit), key, webCipher)).rejects.toMatchObject({ code: 'wrong_passphrase' });
  });

  it('explains files that are not backups, damaged, or from a newer app', async () => {
    expect(() => parseBackupFile(new TextEncoder().encode('just some text file'))).toThrow('This file isn’t a Mething backup.');

    const file = await sealBackup(snapshot, meta, key, webCipher);
    expect(() => parseBackupFile(file.subarray(0, 60))).toThrow('This backup file is damaged or incomplete.');

    const newer = Buffer.from(file);
    newer[newer.indexOf('"format":1') + '"format":'.length] = '2'.charCodeAt(0);
    expect(() => parseBackupFile(new Uint8Array(newer))).toThrow(/made by a newer version of Mething/);
  });

  it('refuses scrypt settings that would exhaust the phone’s memory', async () => {
    const file = Buffer.from(await sealBackup(snapshot, meta, key, webCipher));
    file[file.indexOf('"logN":10') + '"logN":'.length + 1] = '9'.charCodeAt(0); // logN 19
    expect(() => parseBackupFile(new Uint8Array(file))).toThrow('This backup file is damaged or incomplete.');
  });
});

describe('deriveBackupKey', () => {
  it('is standard scrypt, with the passphrase NFKC-normalized so any keyboard produces the same key', async () => {
    const kdf = testKdf(3);
    const derived = await deriveBackupKey('café au lait', kdf);
    const expected = scryptSync('café au lait', Buffer.from(kdf.salt, 'hex'), 32, { N: 1024, r: 8, p: 1 });
    expect(Buffer.from(derived.key).equals(expected)).toBe(true);
    // "e" + combining acute accent, as some keyboards type it.
    expect((await deriveBackupKey('café au lait', kdf)).key).toEqual(derived.key);
  });

  it('uses a strong cost by default', () => {
    expect(newKdfParams(new Uint8Array(16))).toMatchObject({ name: 'scrypt', logN: 16, r: 8, p: 1 });
    expect(() => newKdfParams(new Uint8Array(8))).toThrow();
  });
});

describe('passphraseProblem', () => {
  it('asks for a long enough passphrase, typed the same twice', () => {
    expect(passphraseProblem('short')).toMatch(/at least 10 characters/);
    expect(passphraseProblem('          ')).toMatch(/at least 10 characters/);
    expect(passphraseProblem('purple tractor sings', 'purple tractor sing')).toBe('The two passphrases don’t match.');
    expect(passphraseProblem('purple tractor sings', 'purple tractor sings')).toBeNull();
  });
});

describe('key records', () => {
  it('round-trip through SecureStore text and ignore anything malformed', () => {
    expect(decodeKeyRecord(encodeKeyRecord(key))).toEqual(key);
    expect(decodeKeyRecord(null)).toBeNull();
    expect(decodeKeyRecord('not json')).toBeNull();
    expect(decodeKeyRecord(JSON.stringify({ kdf: key.kdf, key: 'abc' }))).toBeNull();
  });
});

describe('asRollbackJournalImage', () => {
  it('marks a WAL-mode database image as rollback-journal so it can be deserialized', () => {
    const image = new Uint8Array(4096);
    image.set(new TextEncoder().encode('SQLite format 3\0'));
    image[18] = 2;
    image[19] = 2;
    expect(asRollbackJournalImage(image).subarray(18, 20)).toEqual(new Uint8Array([1, 1]));
    expect(() => asRollbackJournalImage(new Uint8Array(4096))).toThrow('damaged');
  });
});

it('names backup files by local date and time', () => {
  expect(backupFileName(new Date(2026, 11, 1, 9, 5).getTime())).toBe('mething-backup-2026-12-01-0905.mething');
});
