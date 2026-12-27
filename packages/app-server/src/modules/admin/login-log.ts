import type { Storage } from '../storage/storage.types';
import { createKeyedMutex } from '../shared/concurrency/mutex';

export { createLoginLog };

const KEY = 'admin:login-log';
// Counted apart, for an attack not to hide who logged in
const MAX_ENTRIES = { success: 200, failure: 300 };
const GROUPED_WITHIN_MS = 60 * 60_000;

type Entry = {
  result: 'success' | 'failure';
  // Null when there is no such account: what was typed may be a password in the wrong field
  username: string | null;
  isAdmin: boolean;
  ip: string | null;
  // Of the last attempt, similar ones being grouped
  date: string;
  count: number;
  // The address could not try again for a while
  isLocked: boolean;
};

export type LoginLog = ReturnType<typeof createLoginLog>;

function createLoginLog({ storage }: { storage: Storage }) {
  const mutex = createKeyedMutex();

  const getEntries = async () => ({ entries: await storage.getItem<Entry[]>(KEY) ?? [] });

  return {
    getEntries,

    async add({ now = new Date(), ...attempt }: Omit<Entry, 'date' | 'count'> & { now?: Date }) {
      await mutex.runExclusive({
        key: 'log',
        task: async () => {
          const { entries } = await getEntries();
          const similar = attempt.result === 'success'
            ? undefined
            : entries.find(({ result, username, ip, date }) => result === 'failure' && username === attempt.username && ip === attempt.ip && now.getTime() - new Date(date).getTime() < GROUPED_WITHIN_MS);
          const entry = { ...attempt, isLocked: attempt.isLocked || Boolean(similar?.isLocked), date: now.toISOString(), count: (similar?.count ?? 0) + 1 };
          const newEntries = [entry, ...entries.filter(entry => entry !== similar)];
          const counts = { success: 0, failure: 0 };

          await storage.setItem(KEY, newEntries.filter(({ result }) => ++counts[result] <= MAX_ENTRIES[result]));
        },
      });
    },
  };
}
