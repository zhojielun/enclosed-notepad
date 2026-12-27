import type { SettingsStore } from '../settings/settings';
import type { Storage } from '../storage/storage.types';
import { createKeyedMutex } from '../shared/concurrency/mutex';
import { createErrorFactory } from '../shared/errors/errors';
import { formatRange, getIpBucket, isIpInRange, isPrivateIp, parseRange } from './ip.models';

export { createIpAccess };

const BANS_KEY = 'admin:bans';

export const createIpBannedError = createErrorFactory({
  message: 'This IP address is not allowed to create notes',
  code: 'ip.banned',
  statusCode: 403,
});

export const createInvalidIpRangeError = createErrorFactory({
  message: 'Invalid IP address or range',
  code: 'ip.invalid_range',
  statusCode: 400,
});

export type Ban = { range: string; reason: 'manual' | 'auto'; createdAt: string; expirationDate: string | null };
export type IpAccess = ReturnType<typeof createIpAccess>;

// The bans are kept in memory, this must be created once per storage
function createIpAccess({ storage, settingsStore }: { storage: Storage; settingsStore: SettingsStore }) {
  const mutex = createKeyedMutex();
  const recentCreations = new Map<string, number[]>();
  let state: Promise<{ bans: Ban[] }> | undefined;

  async function loadState() {
    return { bans: await storage.getItem<Ban[]>(BANS_KEY) ?? [] };
  }

  async function getState() {
    state ??= loadState();

    try {
      return await state;
    } catch (error) {
      state = undefined;
      throw error;
    }
  }

  const isActive = ({ ban, now }: { ban: Ban; now: Date }) => ban.expirationDate === null || new Date(ban.expirationDate) > now;

  async function updateBans({ update, now }: { update: (bans: Ban[]) => Ban[]; now: Date }) {
    await mutex.runExclusive({
      key: 'bans',
      task: async () => {
        const current = await getState();
        const bans = update(current.bans.filter(ban => isActive({ ban, now })));
        await storage.setItem(BANS_KEY, bans);
        current.bans = bans;
      },
    });
  }

  async function addBan({ range: text, durationMinutes, reason, now = new Date() }: { range: string; durationMinutes: number | null; reason: Ban['reason']; now?: Date }) {
    const { settings: { ipv4PrefixLength, ipv6PrefixLength } } = await settingsStore.getSettings();
    const parsedRange = parseRange({ text, ipv4PrefixLength, ipv6PrefixLength });

    if (!parsedRange) {
      throw createInvalidIpRangeError();
    }

    const range = formatRange({ range: parsedRange });
    const expirationDate = durationMinutes === null ? null : new Date(now.getTime() + durationMinutes * 60_000).toISOString();

    await updateBans({
      now,
      update: bans => [{ range, reason, createdAt: now.toISOString(), expirationDate }, ...bans.filter(ban => ban.range !== range)],
    });

    return { range };
  }

  async function getBans({ now = new Date() }: { now?: Date } = {}) {
    return { bans: (await getState()).bans.filter(ban => isActive({ ban, now })) };
  }

  const isInAnyRange = ({ ip, ranges }: { ip: string; ranges: string[] }) => ranges.some((text) => {
    const range = parseRange({ text });
    return range !== null && isIpInRange({ ip, range });
  });

  async function getIsAllowed({ ip }: { ip: string }) {
    const { settings: { allowedIpRanges } } = await settingsStore.getSettings();

    return isInAnyRange({ ip, ranges: allowedIpRanges });
  }

  async function getIsBanned({ ip, now = new Date() }: { ip: string; now?: Date }) {
    const { bans } = await getBans({ now });

    return isInAnyRange({ ip, ranges: bans.map(({ range }) => range) }) && !await getIsAllowed({ ip });
  }

  return {
    // When the storage was changed by something else
    reset() {
      state = undefined;
    },

    addBan,
    getBans,
    getIsBanned,

    async removeBan({ range }: { range: string }) {
      await updateBans({ now: new Date(), update: bans => bans.filter(ban => ban.range !== range) });
    },

    // To call before each creation: refuses the banned clients, and bans the ones creating too much
    async ensureCanCreate({ ip, now = new Date() }: { ip: string | undefined; now?: Date }) {
      if (!ip) {
        return;
      }

      if (await getIsBanned({ ip, now })) {
        throw createIpBannedError();
      }

      const { settings } = await settingsStore.getSettings();

      // Behind a proxy whose client IP header is not configured, everyone has the same private address: never ban it automatically
      if (!settings.isAutoBanEnabled || isPrivateIp({ ip }) || await getIsAllowed({ ip })) {
        return;
      }

      const windowStart = now.getTime() - settings.autoBanWindowMinutes * 60_000;
      const bucket = getIpBucket({ ip, ...settings });

      for (const [key, dates] of recentCreations) {
        if (dates.every(date => date <= windowStart)) {
          recentCreations.delete(key);
        }
      }

      // Nothing asynchronous between reading and updating, so that simultaneous creations are all counted
      const creations = (recentCreations.get(bucket) ?? []).filter(date => date > windowStart);

      if (creations.length < settings.autoBanMaxCreations) {
        recentCreations.set(bucket, [...creations, now.getTime()]);
        return;
      }

      await addBan({ range: bucket, durationMinutes: settings.autoBanDurationMinutes, reason: 'auto', now });
      recentCreations.delete(bucket);

      throw createIpBannedError();
    },
  };
}
