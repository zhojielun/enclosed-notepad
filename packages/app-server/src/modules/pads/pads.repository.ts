import type { Storage } from '../storage/storage.types';
import type { DatabasePad } from './pads.types';
import { createPadHistory } from './pads.history';
import { createPadPreview, isPadExpired } from './pads.models';
import { createReadLinks } from './pads.read-links';
import { createPadTrash } from './pads.trash';

export { createPadRepository, summarizePad };

const KEY_PREFIX = 'pads:';
// The longest one the settings allow
const MAX_PREVIEW_LENGTH = 300;
const buildKey = (name: string) => `${KEY_PREFIX}${name}`;

function summarizePad({ name, pad }: { name: string; pad: DatabasePad }) {
  const { content, encryption, updatedAt, expirationDate, createdAt = null, creatorIp = null, encryptedPreview = null } = pad;

  return {
    name,
    size: content.length,
    updatedAt,
    expirationDate,
    createdAt,
    creatorIp,
    ...(encryption
      ? { isEncrypted: true as const, preview: encryptedPreview, salt: encryption.salt, sealedKey: encryption.sealedKey }
      : { isEncrypted: false as const, preview: createPadPreview({ content, length: MAX_PREVIEW_LENGTH }) }),
  };
}

export type PadSummary = ReturnType<typeof summarizePad>;

// Must be created once per storage: the summaries are kept in memory to list the pads without reading all their contents
function createPadRepository({ storage }: { storage: Storage }) {
  const summaries = new Map<string, PadSummary>();
  const changedNames = new Set<string>();
  let summariesLoading: Promise<void> | undefined;

  async function getPad({ name, now = new Date() }: { name: string; now?: Date }) {
    const pad = await storage.getItem<DatabasePad>(buildKey(name));

    return { pad: pad && !isPadExpired({ pad, now }) ? pad : null };
  }

  async function getPadNames() {
    const keys = await storage.getKeys(KEY_PREFIX);

    return { names: keys.map(key => key.slice(KEY_PREFIX.length)) };
  }

  async function loadSummaries() {
    const { names } = await getPadNames();

    // Sequential on purpose: only one pad content is held in memory at a time
    for (const name of names) {
      const { pad } = await getPad({ name });

      // The pads saved or deleted since the beginning of the loading are already up to date
      if (pad && !changedNames.has(name)) {
        summaries.set(name, summarizePad({ name, pad }));
      }
    }
  }

  return {
    getPad,
    getPadNames,
    history: createPadHistory({ storage }),
    trash: createPadTrash({ storage }),
    readLinks: createReadLinks({ storage }),

    // When the storage was changed by something else
    reset() {
      summaries.clear();
      changedNames.clear();
      summariesLoading = undefined;
    },

    async getExpiredPad({ name }: { name: string }) {
      return { pad: await storage.getItem<DatabasePad>(buildKey(name)) };
    },

    async savePad({ name, pad }: { name: string; pad: DatabasePad }) {
      await storage.setItem(buildKey(name), pad);
      changedNames.add(name);
      summaries.set(name, summarizePad({ name, pad }));
    },

    async deletePad({ name }: { name: string }) {
      await storage.removeItem(buildKey(name));
      changedNames.add(name);
      summaries.delete(name);
    },

    async getSummaries({ now = new Date() }: { now?: Date } = {}) {
      summariesLoading ??= loadSummaries().catch((error) => {
        summariesLoading = undefined;
        throw error;
      });
      await summariesLoading;

      return { summaries: [...summaries.values()].filter(pad => !isPadExpired({ pad, now })) };
    },
  };
}
