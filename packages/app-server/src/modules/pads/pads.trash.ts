import type { Storage } from '../storage/storage.types';
import type { PadVersion } from './pads.history';
import type { PadSummary } from './pads.repository';
import type { DatabasePad } from './pads.types';
import { randomBytes } from 'node:crypto';
import { createKeyedMutex } from '../shared/concurrency/mutex';

export { createPadTrash };

const INDEX_KEY = 'trash:index';
const buildItemKey = (id: string) => `trash:item-${id}`;

const DAY_IN_MS = 24 * 60 * 60 * 1000;

export type TrashedPad = {
  id: string;
  deletedAt: string;
  summary: PadSummary;
  // Their contents stay where they were
  versions: PadVersion[];
};

// The deleted pads, latest first. The same name can be there several times.
function createPadTrash({ storage }: { storage: Storage }) {
  const mutex = createKeyedMutex();

  const getTrashedPads = async () => ({ trashedPads: await storage.getItem<TrashedPad[]>(INDEX_KEY) ?? [] });

  const update = async (updatePads: (pads: TrashedPad[]) => TrashedPad[]) => mutex.runExclusive({
    key: 'index',
    task: async () => storage.setItem(INDEX_KEY, updatePads((await getTrashedPads()).trashedPads)),
  });

  return {
    getTrashedPads,

    async add({ pad, summary, versions, now }: { pad: DatabasePad; summary: PadSummary; versions: PadVersion[]; now: Date }) {
      const id = randomBytes(10).toString('hex');
      await storage.setItem(buildItemKey(id), pad);
      await update(pads => [{ id, deletedAt: now.toISOString(), summary, versions }, ...pads]);
    },

    async getItem({ id }: { id: string }) {
      const trashedPad = (await getTrashedPads()).trashedPads.find(pad => pad.id === id) ?? null;

      return { trashedPad, pad: trashedPad && await storage.getItem<DatabasePad>(buildItemKey(id)) };
    },

    async remove({ id }: { id: string }) {
      await update(pads => pads.filter(pad => pad.id !== id));
      await storage.removeItem(buildItemKey(id));
    },

    async getOutdated({ maxDays, now }: { maxDays: number; now: Date }) {
      const { trashedPads } = await getTrashedPads();

      return { trashedPads: trashedPads.filter(({ deletedAt }) => new Date(deletedAt).getTime() + maxDays * DAY_IN_MS <= now.getTime()) };
    },
  };
}
