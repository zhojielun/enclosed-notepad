import type { Context } from '../app/server.types';
import type { IpAccess } from '../ip-access/ip-access';
import type { SessionStore } from '../shared/sessions/sessions';
import type { UserAccounts } from '../users/user-accounts';
import type { SettingsStore } from './settings';
import { createIpBannedError } from '../ip-access/ip-access';
import { createErrorFactory } from '../shared/errors/errors';
import { getClientId, getClientIp } from '../shared/utils/client';
import { createUnauthorizedError } from '../users/users.errors';
import { extractSessionToken } from '../users/users.models';

export { createAccessGuard };

export type AccessGuard = ReturnType<typeof createAccessGuard>;

export const createCreationRestrictedError = createErrorFactory({
  message: 'Only the admin can create notes',
  code: 'creation.restricted',
  statusCode: 403,
});

// What a request is allowed to do, whatever the kind of note. The admin is never restricted.
function createAccessGuard({
  settingsStore,
  ipAccess,
  adminSessions,
  userAccounts,
}: {
  settingsStore: SettingsStore;
  ipAccess: IpAccess;
  adminSessions: SessionStore;
  userAccounts: UserAccounts;
}) {
  const getIsAdmin = async ({ context }: { context: Context }) => adminSessions.getIsValid({ sessionToken: context.req.header('X-Admin-Token') });

  return {
    async ensureCanCreate({ context }: { context: Context }) {
      if (await getIsAdmin({ context })) {
        return;
      }

      const { settings: { creationAccess } } = await settingsStore.getSettings();

      if (creationAccess === 'admin') {
        throw createCreationRestrictedError();
      }

      if (creationAccess === 'users' && !await userAccounts.getIsLoggedIn(extractSessionToken({ authorizationHeader: context.req.header('Authorization') }))) {
        throw createUnauthorizedError();
      }

      await ipAccess.ensureCanCreate({ ip: getClientIp({ context }) });
    },

    async ensureCanUse({ context, action }: { context: Context; action: 'read' | 'edit' }) {
      const { settings: { bannedIpAccess } } = await settingsStore.getSettings();
      const ip = getClientIp({ context });

      if (bannedIpAccess === 'edit' || bannedIpAccess === action || !ip) {
        return;
      }

      if (await ipAccess.getIsBanned({ ip }) && !await getIsAdmin({ context })) {
        throw createIpBannedError();
      }
    },

    // For the limiter of failed attempts
    async getAttemptLimits({ context }: { context: Context }) {
      const { settings: { maxFailedAttempts, failedAttemptsWindowMinutes } } = await settingsStore.getSettings();

      return { clientId: getClientId({ context }), maxAttempts: maxFailedAttempts, windowMs: failedAttemptsWindowMinutes * 60_000 };
    },
  };
}
