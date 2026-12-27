import type { MiddlewareHandler } from 'hono';
import type { Context, ServerInstance, ServerInstanceGenerics } from '../app/server.types';
import type { Maintenance } from '../shared/concurrency/maintenance';
import type { Storage } from '../storage/storage.types';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBackupStream, createInvalidBackupError, restoreBackup } from './backup';

export { registerBackupRoutes };

// Both need the admin password on top of the session, as a backup contains the encrypted key that opens every pad
function registerBackupRoutes({
  app,
  storage,
  maintenance,
  adminMiddleware,
  ensureIsAdminPassword,
  onRestored,
}: {
  app: ServerInstance;
  storage: Storage;
  maintenance: Maintenance;
  adminMiddleware: MiddlewareHandler<ServerInstanceGenerics>;
  ensureIsAdminPassword: (args: { context: Context; token: string }) => Promise<unknown>;
  // What is kept in memory is outdated
  onRestored: () => void;
}) {
  const ensureIsConfirmed = async (context: Context) => ensureIsAdminPassword({ context, token: context.req.header('X-Admin-Password-Token') ?? '' });

  app.post('/api/admin/backup', adminMiddleware, async (context) => {
    await ensureIsConfirmed(context);
    const stream = createBackupStream({ storages: { notepad: storage, notes: context.get('storage') } });

    return context.body(Readable.toWeb(stream) as ReadableStream, 200, { 'Content-Type': 'application/gzip' });
  });

  app.post('/api/admin/restore', adminMiddleware, async (context) => {
    await ensureIsConfirmed(context);

    const { body } = context.req.raw;

    if (!body) {
      throw createInvalidBackupError();
    }

    const { backupsPath } = context.get('config').storage;
    await mkdir(backupsPath, { recursive: true });
    const path = join(backupsPath, `upload-${randomBytes(8).toString('hex')}.tmp`);

    try {
      await pipeline(Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(path));

      await maintenance.run(async () => {
        try {
          await restoreBackup({
            storages: { notepad: storage, notes: context.get('storage') },
            path,
            previousDataPath: join(backupsPath, 'before-restore.ndjson.gz'),
          });
        } finally {
          onRestored();
        }
      });
    } finally {
      await rm(path, { force: true });
    }

    return context.json({ isRestored: true });
  });
}
