import type { Storage } from '../storage/storage.types';
import { createReadStream, createWriteStream } from 'node:fs';
import { rename } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { z } from 'zod';
import { createErrorFactory } from '../shared/errors/errors';

export { createBackupStream, restoreBackup, writeBackup };

const FORMAT = 'enclosed-notepad-backup';
const FORMAT_VERSION = 1;
const ADMIN_KEY = 'admin:config';
// Restoring must not log anyone in
const EXCLUDED_KEYS = ['admin:sessions', 'users:sessions'];

export type BackupStorages = { notepad: Storage; notes: Storage };

export const createInvalidBackupError = createErrorFactory({
  message: 'This file is not a complete backup',
  code: 'backup.invalid',
  statusCode: 400,
});

const headerSchema = z.object({ format: z.literal(FORMAT), version: z.literal(FORMAT_VERSION) });
const itemSchema = z.object({
  store: z.enum(['notepad', 'notes']),
  key: z.string().max(300).regex(/^[\w-]+(?::[\w-]+)*$/),
  value: z.unknown().refine(value => value !== null && value !== undefined),
});
const endSchema = z.object({ isEnd: z.literal(true), itemCount: z.number() });

// One JSON text per line, for neither the backup nor the restoration to hold everything in memory
async function* createLines({ storages, now }: { storages: BackupStorages; now: Date }) {
  yield `${JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, createdAt: now.toISOString() })}\n`;
  let itemCount = 0;

  for (const store of ['notepad', 'notes'] as const) {
    for (const key of await storages[store].getKeys()) {
      const value = EXCLUDED_KEYS.includes(key) ? null : await storages[store].getItem(key);

      // Null when deleted in the meantime
      if (value !== null) {
        yield `${JSON.stringify({ store, key, value })}\n`;
        itemCount++;
      }
    }
  }

  // Its absence reveals an incomplete file
  yield `${JSON.stringify({ isEnd: true, itemCount })}\n`;
}

function createBackupStream({ storages, now = new Date() }: { storages: BackupStorages; now?: Date }) {
  const gzip = createGzip();
  // On error the download gets interrupted, instead of looking complete
  pipeline(Readable.from(createLines({ storages, now })), gzip).catch(() => {});

  return gzip;
}

async function writeBackup({ storages, path }: { storages: BackupStorages; path: string }) {
  await pipeline(createBackupStream({ storages }), createWriteStream(`${path}.tmp`));
  await rename(`${path}.tmp`, path);
}

async function* readItems({ path }: { path: string }) {
  const file = createReadStream(path);
  const gunzip = createGunzip();
  // The errors are thrown while reading the lines
  const copy = pipeline(file, gunzip);
  copy.catch(() => {});
  let lineCount = 0;
  let itemCount = 0;
  let isEnded = false;

  for await (const line of createInterface({ input: gunzip, crlfDelay: Number.POSITIVE_INFINITY })) {
    const content: unknown = JSON.parse(line);

    if (isEnded) {
      throw createInvalidBackupError();
    }

    if (lineCount++ === 0) {
      headerSchema.parse(content);
      continue;
    }

    const end = endSchema.safeParse(content);

    if (end.success && end.data.itemCount === itemCount) {
      isEnded = true;
      continue;
    }

    itemCount++;
    yield itemSchema.parse(content);
  }

  await copy;

  if (!isEnded) {
    throw createInvalidBackupError();
  }
}

async function ensureIsValid({ path }: { path: string }) {
  let hasAdmin = false;

  try {
    for await (const { store, key } of readItems({ path })) {
      hasAdmin ||= store === 'notepad' && key === ADMIN_KEY;
    }
  } catch {
    throw createInvalidBackupError();
  }

  // Without admin, whoever has the setup code could take the server over
  if (!hasAdmin) {
    throw createInvalidBackupError();
  }
}

// Replaces everything. The file is entirely checked before, and the current data is written in `previousDataPath`.
async function restoreBackup({ storages, path, previousDataPath }: { storages: BackupStorages; path: string; previousDataPath: string }) {
  await ensureIsValid({ path });
  await writeBackup({ storages, path: previousDataPath });

  for (const storage of [storages.notepad, storages.notes]) {
    for (const key of await storage.getKeys()) {
      await storage.removeItem(key);
    }
  }

  for await (const { store, key, value } of readItems({ path })) {
    await storages[store].setItem(key, value as object);
  }
}
