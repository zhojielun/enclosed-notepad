import type { LoginLog } from '../admin/login-log';
import type { ServerInstance } from '../app/server.types';
import type { AccessGuard } from '../settings/access-guard';
import type { SettingsStore } from '../settings/settings';
import type { SessionStore } from '../shared/sessions/sessions';
import type { Storage } from '../storage/storage.types';
import type { DecoySalts } from './decoy-salts';
import type { UserAccounts } from './user-accounts';
import { z } from 'zod';
import { createAdminRepository } from '../admin/admin.repository';
import { createLogger } from '../shared/logger/logger';
import { createLoginLimiter } from '../shared/rate-limit/login-limiter';
import { getClientIp } from '../shared/utils/client';
import { hashToken, isTokenMatchingHash } from '../shared/utils/tokens';
import { validateJsonBody } from '../shared/validation/validation';
import { createUnauthorizedError } from './users.errors';
import { credentialsSchema, extractSessionToken, isSameUsername, normalizeUsername } from './users.models';

export { registerUsersRoutes };

const logger = createLogger({ namespace: 'users' });

const UNKNOWN_ACCOUNT_HASH = hashToken({ token: 'unknown account' });

const usernameInputSchema = z.string().max(200);

// The admin and the users log in the same way, and nothing in the answers tells who is the admin nor which accounts exist.
// The accounts themselves are managed in admin.routes.ts.
function registerUsersRoutes({
  app,
  storage,
  userAccounts,
  settingsStore,
  adminSessions,
  accessGuard,
  decoySalts,
  loginLog,
}: {
  app: ServerInstance;
  storage: Storage;
  userAccounts: UserAccounts;
  settingsStore: SettingsStore;
  adminSessions: SessionStore;
  accessGuard: AccessGuard;
  decoySalts: DecoySalts;
  loginLog: LoginLog;
}) {
  const adminRepository = createAdminRepository({ storage });
  const limiter = createLoginLimiter();

  const getAccount = async ({ username }: { username: string }) => {
    const [{ admin }, { user }] = await Promise.all([adminRepository.getAdmin(), userAccounts.getUser({ username })]);

    return admin && isSameUsername(admin.username, username) ? { admin, user: null } : { admin: null, user };
  };

  app.use('/api/auth/*', async (context, next) => {
    context.header('Cache-Control', 'no-store');
    await next();
  });

  // The browser derives a token from the password with it: the passwords are never sent
  app.post('/api/auth/salt', validateJsonBody(z.object({ username: usernameInputSchema })), async (context) => {
    const { username } = context.req.valid('json');
    const [{ admin, user }, { salt: decoySalt }] = await Promise.all([getAccount({ username }), decoySalts.getSalt({ username })]);

    return context.json({ salt: admin?.salt ?? user?.salt ?? decoySalt });
  });

  app.post(
    '/api/auth/login',
    validateJsonBody(z.object({ username: usernameInputSchema, token: credentialsSchema.shape.token, isAdminOnly: z.boolean().optional().default(false) })),
    async (context) => {
      const { username, token, isAdminOnly } = context.req.valid('json');
      const [{ admin, user }, limits, { settings }] = await Promise.all([
        getAccount({ username }),
        accessGuard.getAttemptLimits({ context }),
        settingsStore.getSettings(),
      ]);
      const tokenHash = admin?.tokenHash ?? (isAdminOnly ? undefined : user?.tokenHash);

      const isValid = () => isTokenMatchingHash({ token, tokenHash: tokenHash ?? UNKNOWN_ACCOUNT_HASH }) && tokenHash !== undefined;

      const isSuccess = limiter.check({ ...limits, username: normalizeUsername(username), isValid });

      // Not awaited: a slower answer would tell that the account exists
      loginLog.add({
        result: isSuccess ? 'success' : 'failure',
        username: admin?.username ?? user?.username ?? null,
        isAdmin: admin !== null,
        ip: getClientIp({ context }) ?? null,
        isLocked: limiter.getIsLocked(limits),
      }).catch(error => logger.error({ error }, 'Unable to write the login log'));

      if (!isSuccess) {
        throw createUnauthorizedError();
      }

      if (admin) {
        const session = await adminSessions.createSession({ durationHours: settings.adminSessionHours });

        return context.json({ role: 'admin', username: admin.username, wrappedPrivateKey: admin.wrappedPrivateKey, ...session });
      }

      const { session } = await userAccounts.createSession({ user: user!, durationDays: settings.userSessionDays });

      if (!session) {
        throw createUnauthorizedError();
      }

      return context.json({ role: 'user', username: user!.username, ...session });
    },
  );

  app.post('/api/auth/logout', async (context) => {
    const { sessionToken } = extractSessionToken({ authorizationHeader: context.req.header('Authorization') });

    if (sessionToken) {
      await userAccounts.deleteSession({ sessionToken });
    }

    return context.json({ isLoggedOut: true });
  });
}
