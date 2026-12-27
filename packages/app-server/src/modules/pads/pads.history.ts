import type { Storage } from '../storage/storage.types';
import type { DatabasePad } from './pads.types';
import { createLogger } from '../shared/logger/logger';
import { sealForAdmin } from './pads.sealing';

export { createPadHistory, selectVersionToDrop };

const logger = createLogger({ namespace: 'pads:history' });

// Pads are saved while typing: a version is kept from time to time, and before a large deletion
const KEPT_EVERY_MS = 5 * 60_000;
const LARGE_DELETION_RATIO = 0.7;
const LARGE_DELETION_LENGTH = 20;
const MAX_TOTAL_SIZE = 20_000_000;

export type PadVersion = {
  version: number;
  updatedAt: string;
  size: number;
  // The one of that time, the password may have changed since
  encryption: DatabasePad['encryption'];
};

const buildIndexKey = (name: string) => `history-index:${name}`;
const buildContentKey = (name: string, version: number) => `history:${name}:${version}`;

// Drops the version closest to its neighbours relatively to its age: recent versions stay close to each other, old ones get spaced out.
// The oldest and the latest ones are kept.
function selectVersionToDrop({ versions, now }: { versions: PadVersion[]; now: Date }) {
  const times = versions.map(({ updatedAt }) => new Date(updatedAt).getTime());
  const scores = times.slice(1, -1).map((time, index) => (times[index + 2]! - times[index]!) / Math.max(1, now.getTime() - time));

  return scores.length === 0 ? versions[0]! : versions[scores.indexOf(Math.min(...scores)) + 1]!;
}

// The previous contents of the pads, oldest first. The index avoids listing the files, which reads the whole directory.
function createPadHistory({ storage }: { storage: Storage }) {
  const getVersions = async ({ name }: { name: string }) => ({ versions: await storage.getItem<PadVersion[]>(buildIndexKey(name)) ?? [] });

  async function setVersions({ name, versions }: { name: string; versions: PadVersion[] }) {
    if (versions.length === 0) {
      await storage.removeItem(buildIndexKey(name));
      return;
    }

    await storage.setItem(buildIndexKey(name), versions);
  }

  async function getContent({ name, version }: { name: string; version: number }) {
    const item = await storage.getItem<{ content: string }>(buildContentKey(name, version));

    return { content: item?.content ?? null };
  }

  async function removeContents({ name, versions }: { name: string; versions: PadVersion[] }) {
    for (const { version } of versions) {
      await storage.removeItem(buildContentKey(name, version));
    }
  }

  return {
    getVersions,
    setVersions,
    getContent,
    removeContents,

    async remove({ name }: { name: string }) {
      const { versions } = await getVersions({ name });

      if (versions.length > 0) {
        await setVersions({ name, versions: [] });
        await removeContents({ name, versions });
      }
    },

    // To call before replacing the content of a pad
    async keep({ name, pad, newContent, maxVersions, isForced = false, now }: { name: string; pad: DatabasePad; newContent: string; maxVersions: number; isForced?: boolean; now: Date }) {
      const { versions } = await getVersions({ name });
      const lastKeptAt = versions.at(-1)?.updatedAt ?? pad.createdAt ?? pad.updatedAt;
      const getIsOld = (date: string) => now.getTime() - new Date(date).getTime() >= KEPT_EVERY_MS;
      const isLargeDeletion = newContent.length < pad.content.length * LARGE_DELETION_RATIO && pad.content.length - newContent.length >= LARGE_DELETION_LENGTH;
      const isWorthKeeping = pad.content !== '' && pad.content !== newContent && (isForced || isLargeDeletion || getIsOld(lastKeptAt) || getIsOld(pad.updatedAt));

      if (maxVersions > 0 && isWorthKeeping && !versions.some(({ version }) => version === pad.version)) {
        await storage.setItem(buildContentKey(name, pad.version), { content: pad.content });
        versions.push({ version: pad.version, updatedAt: pad.updatedAt, size: pad.content.length, encryption: pad.encryption });
      } else if (versions.length <= maxVersions) {
        return;
      }

      const dropped: PadVersion[] = [];

      while (versions.length > maxVersions || (versions.length > 1 && versions.reduce((total, { size }) => total + size, 0) > MAX_TOTAL_SIZE)) {
        const version = selectVersionToDrop({ versions, now });
        versions.splice(versions.indexOf(version), 1);
        dropped.push(version);
      }

      await setVersions({ name, versions });
      await removeContents({ name, versions: dropped });
    },

    // When an open pad gets a password, its open versions must not stay readable on the server. Only the admin can still open them.
    async sealOpenVersions({ name, publicKey }: { name: string; publicKey: string }) {
      const { versions } = await getVersions({ name });

      if (versions.every(({ encryption }) => encryption)) {
        return;
      }

      const newVersions: PadVersion[] = [];

      for (const version of versions) {
        if (version.encryption) {
          newVersions.push(version);
          continue;
        }

        try {
          const { content: openContent } = await getContent({ name, version: version.version });
          const { content, encryption } = sealForAdmin({ content: openContent ?? '', name, publicKey });
          await storage.setItem(buildContentKey(name, version.version), { content });
          newVersions.push({ ...version, size: content.length, encryption });
        } catch (error) {
          logger.error({ error, name }, 'Unable to seal a version, it gets deleted');
          await removeContents({ name, versions: [version] });
        }
      }

      await setVersions({ name, versions: newVersions });
    },
  };
}
