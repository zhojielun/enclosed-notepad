import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { compress } from 'hono/compress';
import { memoize } from 'lodash-es';
import { createAdminRepository } from './modules/admin/admin.repository';
import { getConfig } from './modules/app/config/config';
import { createServer } from './modules/app/server';
import { deleteExpiredNotesTask } from './modules/notes/tasks/delete-expired-notes.tasks';
import { createPadRepository } from './modules/pads/pads.repository';
import { createDeleteExpiredPadsTask } from './modules/pads/tasks/delete-expired-pads.tasks';
import { createSettingsStore } from './modules/settings/settings';
import { renderIndexHtml } from './modules/settings/site.models';
import { createLogger } from './modules/shared/logger/logger';
import { createFsLiteStorage } from './modules/storage/factories/fs-lite.storage';
import { createTaskScheduler } from './modules/tasks/task-scheduler';

const logger = createLogger({ namespace: 'app-server' });

const config = getConfig();

const { storage } = createFsLiteStorage({ path: config.storage.notesPath });
const { storage: padStorage } = createFsLiteStorage({ path: config.storage.notepadPath });

const padRepository = createPadRepository({ storage: padStorage });

// Prepares the list of the admin page in the background
padRepository.getSummaries().catch(error => logger.error({ error }, 'Unable to read the pads'));

const setupCode = randomBytes(9).toString('base64url');

createAdminRepository({ storage: padStorage }).getAdmin().then(({ admin }) => {
  if (!admin) {
    logger.info(`Open /admin to set the admin password, setup code: ${setupCode}`);
  }
});

const settingsStore = createSettingsStore({ storage: padStorage });

const { app } = createServer({ config, storageFactory: () => ({ storage }), notepad: { storage: padStorage, setupCode, padRepository, settingsStore } });

const getIndexContent = memoize(async () => {
  const index = await readFile('public/index.html', 'utf-8');

  return index;
});

app
  .use('*', compress())
  .use(
    '*',
    serveStatic({
      root: 'public',
      onFound: (path, context) => {
        // The names of the assets contain a hash of their content
        context.header('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
      },
      index: 'unexisting-file', // Disable index.html fallback to let the next middleware handle it
    }),
  )
  .use(
    '*',
    async (context, next) => {
      if (context.req.path.includes('/api/')) {
        return next();
      }

      const [indexHtmlContent, { settings }, { publicSettings }, { icon }] = await Promise.all([
        getIndexContent(),
        settingsStore.getSettings(),
        settingsStore.getPublicSettings(),
        settingsStore.getSiteIcon(),
      ]);

      const indexWithConfig = renderIndexHtml({
        indexHtmlContent,
        settings,
        // The admin page must stay usable to fix a broken code, and holds the keys of all the pads
        isCustomCodeIncluded: !/^\/admin(?:\/|$)/i.test(context.req.path),
        publicSettings,
        iconHash: icon?.hash,
      });

      // Always up to date, as it refers to the current assets
      context.header('Cache-Control', 'no-cache');

      return context.html(indexWithConfig);
    },
  );

const taskScheduler = createTaskScheduler({
  config,
  taskDefinitions: [
    deleteExpiredNotesTask,
    createDeleteExpiredPadsTask({ padRepository, settingsStore }),
  ],
  tasksArgs: { storage },
});

taskScheduler.start();

const server = serve(
  {
    fetch: app.fetch,
    port: config.server.port,
  },
  ({ port }) => logger.info({ port }, 'Server started'),
);

process.on('SIGINT', async () => {
  await Promise.all([storage.dispose(), padStorage.dispose()]);
  server.close();

  process.exit(0);
});
