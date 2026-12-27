import type { Context, ServerInstance, ServerInstanceGenerics } from '../app/server.types';
import type { AccessGuard } from '../settings/access-guard';
import type { SettingsStore } from '../settings/settings';
import type { Storage } from '../storage/storage.types';
import type { PadRepository } from './pads.types';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { createAdminRepository } from '../admin/admin.repository';
import { createFailedAttemptsLimiter } from '../shared/rate-limit/failed-attempts';
import { getClientIp } from '../shared/utils/client';
import { validateJsonBody } from '../shared/validation/validation';
import { createAdminNotConfiguredError, createPadNotFoundError, createPadTooLargeError, createPadWrongPasswordError } from './pads.errors';
import { getFixedExpirationDate, isValidPadName } from './pads.models';
import { createReadLink, deletePad, ensureCanAccessPad, getVisibleVersions, removeReadLink, writePad } from './pads.usecases';

export { registerPadsRoutes };

const base64UrlSchema = z.string().regex(/^[\w-]+$/).max(1024);

const padBodySchema = z.object({
  content: z.string(),
  // 'unchanged' because a browser remembering only the pad key cannot rebuild the sealed key, which includes the password
  encryption: z.union([
    z.literal('unchanged'),
    z.object({ salt: base64UrlSchema, token: base64UrlSchema.min(43), sealedKey: base64UrlSchema }),
  ]).nullable(),
  encryptedPreview: z.string().regex(/^[\w-]+:[\w-]+$/).max(3000).nullable().optional(),
  ttlInSeconds: z.number().int().min(600).max(365 * 24 * 60 * 60).nullable(),
  expirationDate: z.string().datetime().nullable().optional(),
  baseVersion: z.number().int().min(0),
  shouldKeepPrevious: z.boolean().optional(),
}).refine(({ content, encryption }) => !encryption || /^[\w-]+:[\w-]+$/.test(content), { message: 'Encrypted content expected', path: ['content'] });

const validateNameMiddleware = createMiddleware<ServerInstanceGenerics>(async (context, next) => {
  if (!isValidPadName({ name: context.req.param('name') ?? '' })) {
    throw createPadNotFoundError();
  }

  await next();
});

const isCliRequest = ({ context }: { context: Context }) => /^(?:curl|wget)/i.test(context.req.header('User-Agent') ?? '') || context.req.query('raw') !== undefined;

function registerPadsRoutes({
  app,
  storage,
  padRepository,
  settingsStore,
  accessGuard,
}: {
  app: ServerInstance;
  storage: Storage;
  padRepository: PadRepository;
  settingsStore: SettingsStore;
  accessGuard: AccessGuard;
}) {
  const adminRepository = createAdminRepository({ storage });
  const limiter = createFailedAttemptsLimiter();

  const getAccess = async ({ context }: { context: Context }) => ({
    token: context.req.header('X-Pad-Token'),
    limiter,
    ...await accessGuard.getAttemptLimits({ context }),
  });

  // Rejects oversized bodies before reading them entirely. A JSON-escaped UTF-8 character takes up to 6 bytes.
  const limitBodyMiddleware = createMiddleware<ServerInstanceGenerics>(async (context, next) => {
    const { settings: { maxContentLength } } = await settingsStore.getSettings();

    return bodyLimit({
      maxSize: maxContentLength * 6 + 10_000,
      onError: () => {
        throw createPadTooLargeError();
      },
    })(context, next);
  });

  const writeRequestedPad = async ({ context, content, ...pad }: { context: Context } & Pick<Parameters<typeof writePad>[0], 'name' | 'content' | 'encryption' | 'encryptedPreview' | 'ttlInSeconds' | 'fixedExpirationDate' | 'baseVersion' | 'shouldKeepPrevious' | 'access'>) => {
    const { settings: { maxContentLength, defaultTtlDays, isPasswordRequired, maxVersions } } = await settingsStore.getSettings();

    if (content.length > maxContentLength) {
      throw createPadTooLargeError();
    }

    await accessGuard.ensureCanUse({ context, action: 'edit' });

    return writePad({
      ...pad,
      content,
      defaultTtlInSeconds: defaultTtlDays && defaultTtlDays * 24 * 60 * 60,
      isPasswordRequired,
      maxVersions,
      adminPublicKey: pad.encryption ? (await adminRepository.getAdmin()).admin?.publicKey : undefined,
      creatorIp: getClientIp({ context }),
      ensureCanCreate: async () => accessGuard.ensureCanCreate({ context }),
      padRepository,
    });
  };

  app.get('/api/pads/:name', validateNameMiddleware, async (context) => {
    context.header('Cache-Control', 'no-store');
    await accessGuard.ensureCanUse({ context, action: 'read' });

    const name = context.req.param('name');
    const { pad } = await padRepository.getPad({ name });

    if (!pad) {
      return context.json({ pad: null });
    }

    const { content, encryption, version, ttlInSeconds, readId = null } = pad;
    const access = await getAccess({ context });

    if (encryption && !access.token) {
      return context.json({ pad: { isEncrypted: true, salt: encryption.salt } });
    }

    ensureCanAccessPad({ name, pad, access });

    return context.json({
      pad: {
        isEncrypted: encryption !== null,
        salt: encryption?.salt,
        version,
        ttlInSeconds,
        readId,
        expirationDate: getFixedExpirationDate({ pad }),
        // Lets the client poll for changes cheaply
        content: context.req.query('since') === String(version) ? undefined : content,
      },
    });
  });

  app.put('/api/pads/:name', validateNameMiddleware, limitBodyMiddleware, validateJsonBody(padBodySchema), async (context) => {
    const { expirationDate, ...pad } = context.req.valid('json');

    // Without the admin public key the password could not be recovered from the admin page
    if (pad.encryption && !(await adminRepository.getAdmin()).admin) {
      throw createAdminNotConfiguredError();
    }

    const { version } = await writeRequestedPad({
      ...pad,
      context,
      name: context.req.param('name'),
      fixedExpirationDate: expirationDate,
      access: await getAccess({ context }),
    });

    return context.json({ version });
  });

  app.delete('/api/pads/:name', validateNameMiddleware, async (context) => {
    await accessGuard.ensureCanUse({ context, action: 'edit' });
    const { settings: { trashDays } } = await settingsStore.getSettings();
    await deletePad({ name: context.req.param('name'), access: await getAccess({ context }), trashDays, padRepository });

    return context.json({ isDeleted: true });
  });

  const getAccessiblePad = async ({ context, name }: { context: Context; name: string }) => {
    context.header('Cache-Control', 'no-store');
    await accessGuard.ensureCanUse({ context, action: 'read' });
    const { pad } = await padRepository.getPad({ name });

    if (!pad) {
      throw createPadNotFoundError();
    }

    ensureCanAccessPad({ name, pad, access: await getAccess({ context }) });

    return { pad };
  };

  app.get('/api/pads/:name/history', validateNameMiddleware, async (context) => {
    const name = context.req.param('name');
    const { pad } = await getAccessiblePad({ context, name });
    const { versions } = await getVisibleVersions({ name, pad, padRepository });

    return context.json({ versions: versions.toReversed().map(({ version, updatedAt, size }) => ({ version, updatedAt, size })) });
  });

  app.get('/api/pads/:name/history/:version', validateNameMiddleware, async (context) => {
    const name = context.req.param('name');
    const version = Number(context.req.param('version'));
    const { pad } = await getAccessiblePad({ context, name });
    const { versions } = await getVisibleVersions({ name, pad, padRepository });
    const { content } = versions.some(item => item.version === version) ? await padRepository.history.getContent({ name, version }) : { content: null };

    if (content === null) {
      throw createPadNotFoundError();
    }

    return context.json({ content });
  });

  app.post('/api/pads/:name/read-link', validateNameMiddleware, async (context) => {
    await accessGuard.ensureCanUse({ context, action: 'edit' });

    return context.json(await createReadLink({ name: context.req.param('name'), access: await getAccess({ context }), padRepository }));
  });

  app.delete('/api/pads/:name/read-link', validateNameMiddleware, async (context) => {
    await accessGuard.ensureCanUse({ context, action: 'edit' });
    await removeReadLink({ name: context.req.param('name'), access: await getAccess({ context }), padRepository });

    return context.json({ isDeleted: true });
  });

  const getPadToRead = async ({ context, readId }: { context: Context; readId: string }) => {
    context.header('Cache-Control', 'no-store');
    await accessGuard.ensureCanUse({ context, action: 'read' });
    const { name } = await padRepository.readLinks.getName({ readId });
    const { pad } = name ? await padRepository.getPad({ name }) : { pad: null };

    return name && pad?.readId === readId ? { name, pad } : { name: null, pad: null };
  };

  app.get('/api/read/:readId', async (context) => {
    const { name, pad } = await getPadToRead({ context, readId: context.req.param('readId') });

    if (!pad) {
      return context.json({ pad: null });
    }

    const { content, encryption, version } = pad;

    return context.json({
      pad: {
        isEncrypted: encryption !== null,
        // Needed to decrypt. The name of an open pad would allow editing it.
        name: encryption ? name : undefined,
        version,
        content: context.req.query('since') === String(version) ? undefined : content,
      },
    });
  });

  app.get('/r/:readId', async (context, next) => {
    if (!isCliRequest({ context })) {
      return next();
    }

    const { pad } = await getPadToRead({ context, readId: context.req.param('readId') });

    return pad && !pad.encryption ? context.text(pad.content) : context.text('', 404);
  });

  // Command line access to open pads: `curl host/name` and `curl host/name -d 'text'`
  app.get('/:name', async (context, next) => {
    const name = context.req.param('name');

    if (!isValidPadName({ name }) || !isCliRequest({ context })) {
      return next();
    }

    context.header('Cache-Control', 'no-store');
    await accessGuard.ensureCanUse({ context, action: 'read' });
    const { pad } = await padRepository.getPad({ name });

    if (!pad) {
      return context.text('', 404);
    }

    if (pad.encryption) {
      return context.text('This pad is protected, open it in a browser\n', 403);
    }

    return context.text(pad.content);
  });

  app.post('/:name', validateNameMiddleware, limitBodyMiddleware, async (context) => {
    const name = context.req.param('name');
    const body = await context.req.text();
    const isForm = body.startsWith('text=') && context.req.header('Content-Type')?.startsWith('application/x-www-form-urlencoded');
    const content = isForm ? new URLSearchParams(body).get('text') ?? '' : body;

    const { pad } = await padRepository.getPad({ name });

    if (pad?.encryption) {
      throw createPadWrongPasswordError();
    }

    const access = { ...await getAccess({ context }), token: undefined };

    if (content === '') {
      await accessGuard.ensureCanUse({ context, action: 'edit' });
      const { settings: { trashDays } } = await settingsStore.getSettings();
      await deletePad({ name, access, trashDays, padRepository });
    } else {
      // The absence of token makes this fail if the pad gets protected in the meantime
      await writeRequestedPad({ context, name, content, encryption: null, access });
    }

    return context.body(null, 204);
  });
}
