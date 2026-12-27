import type { Storage } from '../storage/storage.types';
import { randomBytes } from 'node:crypto';

export { createReadLinks, READ_ID_REGEX };

const READ_ID_REGEX = /^[0-9a-f]{20}$/;

const buildKey = (readId: string) => `read-links:${readId}`;

// From the identifier of a read-only link to the name of its pad. The pad has the identifier too, which makes the link valid.
function createReadLinks({ storage }: { storage: Storage }) {
  return {
    async create({ name }: { name: string }) {
      const readId = randomBytes(10).toString('hex');
      await storage.setItem(buildKey(readId), { name });

      return { readId };
    },

    async getName({ readId }: { readId: string }) {
      const link = READ_ID_REGEX.test(readId) ? await storage.getItem<{ name: string }>(buildKey(readId)) : null;

      return { name: link?.name ?? null };
    },

    async remove({ readId }: { readId: string | undefined }) {
      if (readId) {
        await storage.removeItem(buildKey(readId));
      }
    },
  };
}
