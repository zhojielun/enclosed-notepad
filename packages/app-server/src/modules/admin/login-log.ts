import type { Storage } from '../storage/storage.types';
import { createKeyedMutex } from '../shared/concurrency/mutex';

export { createLoginLog, groupEntries };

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

// From the last to the first. An entry joins the similar one that follows it by less than an hour.
function groupEntries({ entries }: { entries: Entry[] }) {
  const groups: Entry[] = [];
  const lastGroups = new Map<string, Entry>();

  for (const entry of entries) {
    const key = JSON.stringify([entry.result, entry.username, entry.isAdmin, entry.ip]);
    const group = lastGroups.get(key);

    if (group && new Date(group.date).getTime() - new Date(entry.date).getTime() < GROUPED_WITHIN_MS) {
      group.count += entry.count;
      group.isLocked ||= entry.isLocked;
    } else {
      const newGroup = { ...entry };
      groups.push(newGroup);
      lastGroups.set(key, newGroup);
    }
  }

  return { entries: groups };
}

function createLoginLog({ storage }: { storage: Storage }) {
  const mutex = createKeyedMutex();

  const getEntries = async () => groupEntries({ entries: await storage.getItem<Entry[]>(KEY) ?? [] });

  return {
    async getEntries({ withinHours, now = new Date() }: { withinHours?: number; now?: Date } = {}) {
      const { entries } = await getEntries();

      return { entries: withinHours === undefined ? entries : entries.filter(({ date }) => now.getTime() - new Date(date).getTime() < withinHours * 60 * 60_000) };
    },

    async add({ now = new Date(), ...attempt }: Omit<Entry, 'date' | 'count'> & { now?: Date }) {
      await mutex.runExclusive({
        key: 'log',
        task: async () => {
          const { entries } = await getEntries();
          const { entries: newEntries } = groupEntries({ entries: [{ ...attempt, date: now.toISOString(), count: 1 }, ...entries] });
          const counts = { success: 0, failure: 0 };

          await storage.setItem(KEY, newEntries.filter(({ result }) => ++counts[result] <= MAX_ENTRIES[result]));
        },
      });
    },
  };
}
