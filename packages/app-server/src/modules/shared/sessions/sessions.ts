import type { Storage } from '../../storage/storage.types';
import { randomBytes } from 'node:crypto';
import { createKeyedMutex } from '../concurrency/mutex';
import { hashToken } from '../utils/tokens';

export { createSessionStore };

// The username is null for the admin
type Session = { tokenHash: string; expirationDate: string; username?: string | null };
export type SessionStore = ReturnType<typeof createSessionStore>;

// Kept by the server, so that a session can be closed before its expiration
function createSessionStore({ storage, storageKey }: { storage: Storage; storageKey: string }) {
  const mutex = createKeyedMutex();

  async function getActiveSessions({ now }: { now: Date }) {
    const sessions = await storage.getItem<Session[]>(storageKey) ?? [];

    return sessions.filter(({ expirationDate }) => new Date(expirationDate) > now);
  }

  const update = async (updateSessions: (sessions: Session[]) => Session[], now: Date) => mutex.runExclusive({
    key: 'sessions',
    task: async () => storage.setItem(storageKey, updateSessions(await getActiveSessions({ now }))),
  });

  return {
    async createSession({ durationHours, username = null, now = new Date() }: { durationHours: number; username?: string | null; now?: Date }) {
      const sessionToken = randomBytes(32).toString('base64url');
      const expirationDate = new Date(now.getTime() + durationHours * 3_600_000).toISOString();
      await update(sessions => [...sessions, { tokenHash: hashToken({ token: sessionToken }), expirationDate, username }], now);

      return { sessionToken, expirationDate };
    },

    async getIsValid({ sessionToken, now = new Date() }: { sessionToken: string | undefined; now?: Date }) {
      if (!sessionToken) {
        return false;
      }

      const tokenHash = hashToken({ token: sessionToken });

      return (await getActiveSessions({ now })).some(session => session.tokenHash === tokenHash);
    },

    async deleteAllSessions() {
      await update(() => [], new Date());
    },

    async deleteUserSessions({ username }: { username: string }) {
      await update(sessions => sessions.filter(session => session.username !== username), new Date());
    },

    async deleteSession({ sessionToken }: { sessionToken: string }) {
      const tokenHash = hashToken({ token: sessionToken });
      await update(sessions => sessions.filter(session => session.tokenHash !== tokenHash), new Date());
    },
  };
}
