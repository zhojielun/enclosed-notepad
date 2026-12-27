import type { Storage } from '../storage/storage.types';
import { createKeyedMutex } from '../shared/concurrency/mutex';
import { createSessionStore } from '../shared/sessions/sessions';
import { hashToken } from '../shared/utils/tokens';
import { createUserAlreadyExistsError, createUserNotFoundError } from './users.errors';
import { isSameUsername } from './users.models';

export { createUserAccounts };

const USERS_KEY = 'users:accounts';
const SESSIONS_KEY = 'users:sessions';

type Credentials = { salt: string; token: string };
// The accounts of the first version have no salt nor token, they need a new password
type User = { username: string; salt?: string; tokenHash?: string; createdAt: string; lastLoginAt: string | null };
export type UserAccounts = ReturnType<typeof createUserAccounts>;

// The accounts created by the admin. They only allow creating notes, and give no access to the content of the others.
function createUserAccounts({ storage }: { storage: Storage }) {
  const mutex = createKeyedMutex();
  const sessions = createSessionStore({ storage, storageKey: SESSIONS_KEY });

  const getUsers = async () => await storage.getItem<User[]>(USERS_KEY) ?? [];

  const updateUsers = async (update: (users: User[]) => User[]) => mutex.runExclusive({
    key: 'users',
    task: async () => storage.setItem(USERS_KEY, update(await getUsers())),
  });

  const updateUser = async ({ username, changes }: { username: string; changes: Partial<User> }) => updateUsers((users) => {
    if (!users.some(user => user.username === username)) {
      throw createUserNotFoundError();
    }

    return users.map(user => user.username === username ? { ...user, ...changes } : user);
  });

  return {
    async getUsers() {
      return { users: (await getUsers()).map(({ username, createdAt, lastLoginAt, tokenHash }) => ({ username, createdAt, lastLoginAt, isPasswordMissing: !tokenHash })) };
    },

    async getUser({ username }: { username: string }) {
      return { user: (await getUsers()).find(user => isSameUsername(user.username, username)) ?? null };
    },

    async getIsUsernameTaken({ username }: { username: string }) {
      return (await getUsers()).some(user => isSameUsername(user.username, username));
    },

    async createUser({ username, salt, token, now = new Date() }: Credentials & { username: string; now?: Date }) {
      await updateUsers((users) => {
        if (users.some(user => isSameUsername(user.username, username))) {
          throw createUserAlreadyExistsError();
        }

        return [...users, { username, salt, tokenHash: hashToken({ token }), createdAt: now.toISOString(), lastLoginAt: null }];
      });
    },

    async changePassword({ username, salt, token }: Credentials & { username: string }) {
      await updateUser({ username, changes: { salt, tokenHash: hashToken({ token }) } });
      await sessions.deleteUserSessions({ username });
    },

    async deleteUser({ username }: { username: string }) {
      await updateUsers(users => users.filter(user => user.username !== username));
      await sessions.deleteUserSessions({ username });
    },

    async createSession({ user, durationDays, now = new Date() }: { user: User; durationDays: number; now?: Date }) {
      const { username, tokenHash } = user;
      const session = await sessions.createSession({ username, durationHours: durationDays * 24, now });

      // The account may have been deleted or its password changed while checking it
      const isUnchanged = (await getUsers()).some(user => user.username === username && user.tokenHash === tokenHash);

      if (!isUnchanged) {
        await sessions.deleteSession(session);
        return { session: null };
      }

      await updateUser({ username, changes: { lastLoginAt: now.toISOString() } });

      return { session };
    },

    getIsLoggedIn: sessions.getIsValid,
    deleteSession: sessions.deleteSession,
  };
}
