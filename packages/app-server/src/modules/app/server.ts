import type { PadRepository } from '../pads/pads.types';
import type { AccessGuard } from '../settings/access-guard';
import type { SettingsStore } from '../settings/settings';
import type { BindableStorageFactory, Storage } from '../storage/storage.types';
import type { Config } from './config/config.types';
import type { ServerInstance, ServerInstanceGenerics } from './server.types';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { registerAdminRoutes } from '../admin/admin.routes';
import { createLoginLog } from '../admin/login-log';
import { createIpAccess } from '../ip-access/ip-access';
import { createSharingDisabledError } from '../notes/notes.errors';
import { registerNotesRoutes } from '../notes/notes.routes';
import { createPadRepository } from '../pads/pads.repository';
import { registerPadsRoutes } from '../pads/pads.routes';
import { createAccessGuard } from '../settings/access-guard';
import { createSettingsStore } from '../settings/settings';
import { registerSiteRoutes } from '../settings/site.routes';
import { createMaintenance } from '../shared/concurrency/maintenance';
import { createSessionStore } from '../shared/sessions/sessions';
import { createDecoySalts } from '../users/decoy-salts';
import { createUserAccounts } from '../users/user-accounts';
import { registerUsersRoutes } from '../users/users.routes';
import { createConfigMiddleware } from './middlewares/config.middleware';
import { registerErrorMiddleware } from './middlewares/errors.middleware';
import { loggerMiddleware } from './middlewares/logger.middleware';
import { createStorageMiddleware } from './middlewares/storage.middleware';
import { timeoutMiddleware } from './middlewares/timeout.middleware';

export { createServer };

function createServer({
  config,
  storageFactory,
  notepad,
}: {
  config?: Config;
  storageFactory: BindableStorageFactory;
  // Pads have their own storage, so that they can't be reached through the notes routes
  notepad?: { storage: Storage; setupCode: string; padRepository?: PadRepository; settingsStore?: SettingsStore };
}) {
  const app = new Hono<ServerInstanceGenerics>({ strict: true });

  app.use(loggerMiddleware);
  app.use(createConfigMiddleware({ config }));
  app.use(timeoutMiddleware);
  app.use(createStorageMiddleware({ storageFactory }));
  app.use(secureHeaders());

  registerErrorMiddleware({ app });

  const maintenance = createMaintenance();

  app.use(async (context, next) => {
    const { method, path } = context.req;
    const isUsingData = (path.startsWith('/api/') || method === 'POST') && path !== '/api/admin/restore';

    await (isUsingData ? maintenance.handleRequest(next) : next());
  });

  if (notepad) {
    const { storage, setupCode, padRepository = createPadRepository({ storage }), settingsStore = createSettingsStore({ storage }) } = notepad;
    const ipAccess = createIpAccess({ storage, settingsStore });
    const adminSessions = createSessionStore({ storage, storageKey: 'admin:sessions' });
    const userAccounts = createUserAccounts({ storage });
    const decoySalts = createDecoySalts({ storage });
    const loginLog = createLoginLog({ storage });
    const accessGuard = createAccessGuard({ settingsStore, ipAccess, adminSessions, userAccounts });

    const onRestored = () => [padRepository, settingsStore, ipAccess, decoySalts].forEach(store => store.reset());

    registerSharingRestrictions({ app, settingsStore, accessGuard });
    registerSiteRoutes({ app, settingsStore });
    registerAdminRoutes({ app, storage, setupCode, padRepository, settingsStore, ipAccess, adminSessions, userAccounts, accessGuard, loginLog, maintenance, onRestored });
    registerUsersRoutes({ app, storage, userAccounts, settingsStore, adminSessions, accessGuard, decoySalts, loginLog });
    registerPadsRoutes({ app, storage, padRepository, settingsStore, accessGuard });
  }

  registerNotesRoutes({ app });

  app.get('/api/ping', context => context.json({ status: 'ok' }));

  return {
    app,
  };
}

// The settings of the notepad also apply to the one-time notes
function registerSharingRestrictions({ app, settingsStore, accessGuard }: { app: ServerInstance; settingsStore: SettingsStore; accessGuard: AccessGuard }) {
  app.post('/api/notes', async (context, next) => {
    const { settings: { isSharingEnabled, maxShareSizeMb, isShareNoExpirationAllowed } } = await settingsStore.getSettings();

    if (!isSharingEnabled) {
      throw createSharingDisabledError();
    }

    await accessGuard.ensureCanCreate({ context });

    context.set('config', {
      ...context.get('config'),
      notes: { maxEncryptedPayloadLength: maxShareSizeMb * 1024 * 1024, isNoExpirationAllowed: isShareNoExpirationAllowed },
    });

    await next();
  });

  app.get('/api/notes/*', async (context, next) => {
    await accessGuard.ensureCanUse({ context, action: 'read' });
    await next();
  });
}
