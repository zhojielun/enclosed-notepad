import type { Context, ServerInstance, ServerInstanceGenerics } from '../app/server.types';
import type { IpAccess } from '../ip-access/ip-access';
import type { PadSummary } from '../pads/pads.repository';
import type { PadRepository } from '../pads/pads.types';
import type { AccessGuard } from '../settings/access-guard';
import type { Settings, SettingsStore } from '../settings/settings';
import type { Maintenance } from '../shared/concurrency/maintenance';
import type { SessionStore } from '../shared/sessions/sessions';
import type { Storage } from '../storage/storage.types';
import type { UserAccounts } from '../users/user-accounts';
import type { LoginLog } from './login-log';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { registerBackupRoutes } from '../backup/backup.routes';
import { formatRange, getIpBucket, isIpInRange, isPrivateIp, parseRange } from '../ip-access/ip.models';
import { createInvalidIpRangeError } from '../ip-access/ip-access';
import { createNoteRepository } from '../notes/notes.repository';
import { deleteExpiredNotes } from '../notes/notes.usecases';
import { createPadNotFoundError } from '../pads/pads.errors';
import { createPadPreview } from '../pads/pads.models';
import { deleteExpiredPads, deletePad } from '../pads/pads.usecases';
import { settingsSchema } from '../settings/settings';
import { createKeyedMutex } from '../shared/concurrency/mutex';
import { createLogger } from '../shared/logger/logger';
import { createFailedAttemptsLimiter } from '../shared/rate-limit/failed-attempts';
import { getClientIp } from '../shared/utils/client';
import { hashToken, isTokenMatchingHash } from '../shared/utils/tokens';
import { validateJsonBody, validateQuery } from '../shared/validation/validation';
import { createUserAlreadyExistsError } from '../users/users.errors';
import { credentialsSchema, isSameUsername, usernameSchema } from '../users/users.models';
import { createAdminAlreadyConfiguredError, createAdminUnauthorizedError, createWrongSetupCodeError } from './admin.errors';
import { createAdminRepository } from './admin.repository';
import { registerAdminPadsRoutes } from './admin-pads.routes';

export { registerAdminRoutes };

// Of the logins and the IP addresses
const LIST_PAGE_SIZE = 50;

const logger = createLogger({ namespace: 'admin' });

const base64UrlSchema = z.string().regex(/^[\w-]+$/).max(4096);

const wrappedPrivateKeySchema = z.string().regex(/^[\w-]+:[\w-]+$/).max(8192);
// Browsers convert the chosen image to a small PNG
const pngSchema = z.string().regex(/^iVBORw0KGgo[\w+/]+={0,2}$/).max(300_000);

const byText = (getText: (pad: PadSummary) => string | null) => (a: PadSummary, b: PadSummary) => (getText(b) ?? '').localeCompare(getText(a) ?? '');

// Most recent or largest first, except for the names
const PAD_SORTERS: Record<Settings['adminSort'], (a: PadSummary, b: PadSummary) => number> = {
  updated: byText(pad => pad.updatedAt),
  created: byText(pad => pad.createdAt),
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
  size: (a, b) => b.size - a.size,
};

function registerAdminRoutes({
  app,
  storage,
  setupCode,
  padRepository,
  settingsStore,
  ipAccess,
  adminSessions,
  userAccounts,
  accessGuard,
  loginLog,
  maintenance,
  onRestored,
}: {
  app: ServerInstance;
  storage: Storage;
  setupCode: string;
  padRepository: PadRepository;
  settingsStore: SettingsStore;
  ipAccess: IpAccess;
  adminSessions: SessionStore;
  userAccounts: UserAccounts;
  accessGuard: AccessGuard;
  loginLog: LoginLog;
  maintenance: Maintenance;
  onRestored: () => void;
}) {
  const adminRepository = createAdminRepository({ storage });
  const limiter = createFailedAttemptsLimiter();
  const mutex = createKeyedMutex();

  // Throws when it is not the token derived from the admin password
  const getAdminWithToken = async ({ context, token }: { context: Context; token: string }) => {
    const { admin } = await adminRepository.getAdmin();
    const { clientId, ...limits } = await accessGuard.getAttemptLimits({ context });

    if (!admin || !limiter.check({ ...limits, key: `admin:${clientId}`, isValid: () => isTokenMatchingHash({ token, tokenHash: admin.tokenHash }) })) {
      throw createAdminUnauthorizedError();
    }

    return { admin };
  };

  const createSession = async () => {
    const { settings } = await settingsStore.getSettings();

    return adminSessions.createSession({ durationHours: settings.adminSessionHours });
  };

  const adminMiddleware = createMiddleware<ServerInstanceGenerics>(async (context, next) => {
    if (!await adminSessions.getIsValid({ sessionToken: context.req.header('X-Admin-Token') })) {
      throw createAdminUnauthorizedError();
    }

    await next();
  });

  app.use('/api/admin/*', async (context, next) => {
    context.header('Cache-Control', 'no-store');
    await next();
  });

  // Public: the browser needs the public key to protect a pad. The salt is not there, it would tell which username is the admin's.
  app.get('/api/admin/status', async (context) => {
    const { admin } = await adminRepository.getAdmin();

    return context.json(admin
      ? { isConfigured: true, publicKey: admin.publicKey }
      : { isConfigured: false });
  });

  app.post(
    '/api/admin/setup',
    validateJsonBody(z.object({
      setupCode: z.string(),
      username: usernameSchema,
      salt: base64UrlSchema,
      token: base64UrlSchema.min(43),
      publicKey: base64UrlSchema,
      wrappedPrivateKey: wrappedPrivateKeySchema,
    })),
    async (context) => {
      const { setupCode: providedCode, token, ...admin } = context.req.valid('json');

      const { clientId, ...limits } = await accessGuard.getAttemptLimits({ context });

      if (!limiter.check({
        ...limits,
        key: `setup:${clientId}`,
        isValid: () => isTokenMatchingHash({ token: providedCode.trim(), tokenHash: hashToken({ token: setupCode }) }),
      })) {
        throw createWrongSetupCodeError();
      }

      await mutex.runExclusive({
        key: 'setup',
        task: async () => {
          // Replacing the key pair would make the existing sealed keys unreadable
          if ((await adminRepository.getAdmin()).admin) {
            throw createAdminAlreadyConfiguredError();
          }

          await adminRepository.saveAdmin({ admin: { ...admin, tokenHash: hashToken({ token }) } });
        },
      });

      return context.json({ isConfigured: true });
    },
  );

  // To change the password. Even with a session, the encrypted private key is only given to who knows the password.
  app.get('/api/admin/salt', adminMiddleware, async (context) => {
    const { admin } = await adminRepository.getAdmin();

    return context.json({ salt: admin!.salt });
  });

  app.post('/api/admin/wrapped-key', adminMiddleware, validateJsonBody(z.object({ token: base64UrlSchema })), async (context) => {
    const { admin } = await getAdminWithToken({ context, token: context.req.valid('json').token });

    return context.json({ wrappedPrivateKey: admin.wrappedPrivateKey });
  });

  // The key pair stays the same, only its private key gets encrypted again by the browser
  app.post(
    '/api/admin/password',
    adminMiddleware,
    validateJsonBody(z.object({
      currentToken: base64UrlSchema,
      salt: base64UrlSchema,
      token: base64UrlSchema.min(43),
      wrappedPrivateKey: wrappedPrivateKeySchema,
    })),
    async (context) => {
      const { currentToken, salt, token, wrappedPrivateKey } = context.req.valid('json');

      await mutex.runExclusive({
        key: 'setup',
        task: async () => {
          const { admin } = await getAdminWithToken({ context, token: currentToken });
          await adminRepository.saveAdmin({ admin: { ...admin, salt, wrappedPrivateKey, tokenHash: hashToken({ token }) } });
        },
      });

      // Whoever logged in with the previous password is out
      await adminSessions.deleteAllSessions();

      return context.json(await createSession());
    },
  );

  app.put('/api/admin/username', adminMiddleware, validateJsonBody(z.object({ username: usernameSchema })), async (context) => {
    const { username } = context.req.valid('json');

    if (await userAccounts.getIsUsernameTaken({ username })) {
      throw createUserAlreadyExistsError();
    }

    await mutex.runExclusive({
      key: 'setup',
      task: async () => {
        const { admin } = await adminRepository.getAdmin();
        await adminRepository.saveAdmin({ admin: { ...admin!, username } });
      },
    });

    return context.json({ username });
  });

  // Also done by the scheduled tasks
  app.post('/api/admin/cleanup', adminMiddleware, async (context) => {
    const [{ expiredPadCount }, { expiredNoteCount }] = await Promise.all([
      deleteExpiredPads({ padRepository }),
      deleteExpiredNotes({ notesRepository: createNoteRepository({ storage: context.get('storage') }), logger }),
    ]);

    return context.json({ padCount: expiredPadCount, shareCount: expiredNoteCount });
  });

  app.post('/api/admin/logout', adminMiddleware, async (context) => {
    await adminSessions.deleteSession({ sessionToken: context.req.header('X-Admin-Token')! });

    return context.json({ isLoggedOut: true });
  });

  app.get(
    '/api/admin/pads',
    adminMiddleware,
    validateQuery(z.object({
      search: z.string().optional().default(''),
      range: z.string().optional(),
      page: z.coerce.number().int().min(1).optional().default(1),
    })),
    async (context) => {
      const { search, range: rangeText, page } = context.req.valid('query');
      const [{ summaries }, { settings }] = await Promise.all([padRepository.getSummaries(), settingsStore.getSettings()]);
      const { adminPageSize: pageSize, adminSort, previewLength } = settings;
      const range = rangeText ? parseRange({ text: rangeText }) : null;

      const matchingPads = summaries
        .filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()))
        .filter(({ creatorIp }) => !rangeText || (range !== null && creatorIp !== null && isIpInRange({ ip: creatorIp, range })))
        .sort(PAD_SORTERS[adminSort]);

      return context.json({
        pads: matchingPads
          .slice((page - 1) * pageSize, page * pageSize)
          .map(pad => pad.isEncrypted ? pad : { ...pad, preview: createPadPreview({ content: pad.preview, length: previewLength }) }),
        total: matchingPads.length,
        pageSize,
      });
    },
  );

  const accessQuerySchema = z.object({
    bansPage: z.coerce.number().int().min(1).optional().default(1),
    creatorsPage: z.coerce.number().int().min(1).optional().default(1),
  });

  app.get('/api/admin/access', adminMiddleware, validateQuery(accessQuerySchema), async (context) => {
    const { bansPage, creatorsPage } = context.req.valid('query');
    const [{ settings }, { bans }, { summaries }, { icon }] = await Promise.all([
      settingsStore.getSettings(),
      ipAccess.getBans(),
      padRepository.getSummaries(),
      settingsStore.getSiteIcon(),
    ]);
    const creators = new Map<string, { range: string; padCount: number; lastCreatedAt: string | null }>();

    for (const { creatorIp, createdAt } of summaries) {
      if (creatorIp === null) {
        continue;
      }

      const range = getIpBucket({ ip: creatorIp, ...settings });
      const { padCount = 0, lastCreatedAt = null } = creators.get(range) ?? {};
      const isMoreRecent = createdAt !== null && (lastCreatedAt === null || createdAt > lastCreatedAt);
      creators.set(range, { range, padCount: padCount + 1, lastCreatedAt: isMoreRecent ? createdAt : lastCreatedAt });
    }

    const listedCreators = [...creators.values()]
      .sort((a, b) => b.padCount - a.padCount)
      .slice((creatorsPage - 1) * LIST_PAGE_SIZE, creatorsPage * LIST_PAGE_SIZE);
    const clientIp = getClientIp({ context }) ?? null;

    return context.json({
      clientIp,
      // Most likely a proxy whose client IP header is not configured, when the admin is not on the same network
      isClientIpPrivate: clientIp !== null && isPrivateIp({ ip: clientIp }),
      creators: await Promise.all(listedCreators.map(async creator => ({
        ...creator,
        isBanned: await ipAccess.getIsBanned({ ip: creator.range.split('/')[0]! }),
      }))),
      creatorCount: creators.size,
      bans: bans.slice((bansPage - 1) * LIST_PAGE_SIZE, bansPage * LIST_PAGE_SIZE),
      banCount: bans.length,
      pageSize: LIST_PAGE_SIZE,
      settings,
      siteIconHash: icon?.hash ?? null,
    });
  });

  app.put('/api/admin/settings', adminMiddleware, validateJsonBody(settingsSchema.partial()), async (context) => {
    const { allowedIpRanges, ...changes } = context.req.valid('json');
    const { settings: { ipv4PrefixLength, ipv6PrefixLength } } = await settingsStore.getSettings();

    const ranges = allowedIpRanges?.map((text) => {
      const range = parseRange({ text, ipv4PrefixLength, ipv6PrefixLength, ...changes });

      if (!range) {
        throw createInvalidIpRangeError();
      }

      return formatRange({ range });
    });

    return context.json(await settingsStore.updateSettings({ settings: { ...changes, ...(ranges ? { allowedIpRanges: [...new Set(ranges)] } : {}) } }));
  });

  app.put('/api/admin/site-icon', adminMiddleware, validateJsonBody(z.object({ png: pngSchema.nullable() })), async (context) => {
    await settingsStore.setSiteIcon({ png: context.req.valid('json').png });

    return context.json({ isUpdated: true });
  });

  app.post(
    '/api/admin/bans',
    adminMiddleware,
    validateJsonBody(z.object({
      range: z.string().max(100),
      durationMinutes: z.number().int().min(1).max(10 * 365 * 24 * 60).nullable(),
    })),
    async (context) => {
      const { range, durationMinutes } = context.req.valid('json');

      return context.json(await ipAccess.addBan({ range, durationMinutes, reason: 'manual' }));
    },
  );

  app.delete('/api/admin/bans', adminMiddleware, validateQuery(z.object({ range: z.string() })), async (context) => {
    await ipAccess.removeBan({ range: context.req.valid('query').range });

    return context.json({ isDeleted: true });
  });

  app.get('/api/admin/pads/:name/key', adminMiddleware, async (context) => {
    const { pad } = await padRepository.getPad({ name: context.req.param('name') });

    if (!pad?.encryption) {
      throw createPadNotFoundError();
    }

    return context.json({ sealedKey: pad.encryption.sealedKey });
  });

  app.delete('/api/admin/pads/:name', adminMiddleware, async (context) => {
    const { settings: { trashDays } } = await settingsStore.getSettings();
    await deletePad({ name: context.req.param('name'), access: 'admin', trashDays, padRepository });

    return context.json({ isDeleted: true });
  });

  registerAdminPadsRoutes({ app, adminMiddleware, padRepository, settingsStore });
  registerBackupRoutes({ app, storage, maintenance, adminMiddleware, ensureIsAdminPassword: getAdminWithToken, onRestored });

  app.get(
    '/api/admin/logins',
    adminMiddleware,
    validateQuery(z.object({
      page: z.coerce.number().int().min(1).optional().default(1),
      withinHours: z.coerce.number().int().min(1).optional(),
    })),
    async (context) => {
      const { page, withinHours } = context.req.valid('query');
      const { entries } = await loginLog.getEntries({ withinHours });

      return context.json({
        entries: entries.slice((page - 1) * LIST_PAGE_SIZE, page * LIST_PAGE_SIZE),
        total: entries.length,
        pageSize: LIST_PAGE_SIZE,
      });
    },
  );

  app.get('/api/admin/users', adminMiddleware, async (context) => {
    const [{ admin }, { users }] = await Promise.all([adminRepository.getAdmin(), userAccounts.getUsers()]);

    return context.json({ adminUsername: admin!.username, users });
  });

  app.post('/api/admin/users', adminMiddleware, validateJsonBody(credentialsSchema.extend({ username: usernameSchema })), async (context) => {
    const { admin } = await adminRepository.getAdmin();

    if (isSameUsername(admin!.username, context.req.valid('json').username)) {
      throw createUserAlreadyExistsError();
    }

    await userAccounts.createUser(context.req.valid('json'));

    return context.json({ isCreated: true });
  });

  app.put('/api/admin/users/:username/password', adminMiddleware, validateJsonBody(credentialsSchema), async (context) => {
    await userAccounts.changePassword({ username: context.req.param('username'), ...context.req.valid('json') });

    return context.json({ isUpdated: true });
  });

  app.delete('/api/admin/users/:username', adminMiddleware, async (context) => {
    await userAccounts.deleteUser({ username: context.req.param('username') });

    return context.json({ isDeleted: true });
  });

  // One-time shares: only their metadata, the key is in the link
  app.get('/api/admin/shares', adminMiddleware, async (context) => {
    const { getNotesIds, getNoteById } = createNoteRepository({ storage: context.get('storage') });
    const { noteIds } = await getNotesIds();
    const shares = [];

    for (const noteId of noteIds) {
      const { note } = await getNoteById({ noteId });
      shares.push({
        noteId,
        size: note.payload.length,
        expirationDate: note.expirationDate?.toISOString() ?? null,
        deleteAfterReading: note.deleteAfterReading,
      });
    }

    return context.json({ shares });
  });

  app.delete('/api/admin/shares/:noteId', adminMiddleware, async (context) => {
    const { deleteNoteById } = createNoteRepository({ storage: context.get('storage') });
    await deleteNoteById({ noteId: context.req.param('noteId') });

    return context.json({ isDeleted: true });
  });
}
