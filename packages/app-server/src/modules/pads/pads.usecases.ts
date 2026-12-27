import type { createFailedAttemptsLimiter } from '../shared/rate-limit/failed-attempts';
import type { DatabasePad, PadRepository } from './pads.types';
import { addSeconds } from 'date-fns';
import { createKeyedMutex } from '../shared/concurrency/mutex';
import { hashToken, isTokenMatchingHash } from '../shared/utils/tokens';
import { createPadConflictError, createPadInvalidExpirationError, createPadNameTakenError, createPadNotFoundError, createPadPasswordRequiredError, createPadWrongPasswordError } from './pads.errors';
import { getFixedExpirationDate } from './pads.models';
import { summarizePad } from './pads.repository';

export { createReadLink, deleteExpiredPads, deletePad, emptyTrash, ensureCanAccessPad, getVisibleVersions, removeReadLink, removeTrashedPad, restoreTrashedPad, writePad };

const mutex = createKeyedMutex();

type Access = {
  token: string | undefined;
  clientId: string;
  limiter: ReturnType<typeof createFailedAttemptsLimiter>;
  maxAttempts: number;
  windowMs: number;
};

function ensureCanAccessPad({ name, pad, access: { token, clientId, limiter, maxAttempts, windowMs } }: { name: string; pad: DatabasePad; access: Access }) {
  const { encryption } = pad;

  if (!encryption) {
    return;
  }

  // Asking without a token is not a guess, it does not count as a failed attempt
  if (!token || !limiter.check({ key: `pad:${clientId}:${name}`, maxAttempts, windowMs, isValid: () => isTokenMatchingHash({ token, tokenHash: encryption.tokenHash }) })) {
    throw createPadWrongPasswordError();
  }
}

async function writePad({
  name,
  content,
  encryption,
  ttlInSeconds,
  fixedExpirationDate,
  baseVersion,
  access,
  encryptedPreview = null,
  creatorIp = null,
  defaultTtlInSeconds = null,
  isPasswordRequired = false,
  maxVersions = 0,
  shouldKeepPrevious = false,
  adminPublicKey,
  ensureCanCreate,
  padRepository,
  now = new Date(),
}: {
  name: string;
  content: string;
  encryption: { salt: string; token: string; sealedKey: string } | 'unchanged' | null;
  // undefined keeps the current value
  ttlInSeconds?: number | null;
  // Only without ttlInSeconds, which counts from the last change. undefined keeps the current value.
  fixedExpirationDate?: string | null;
  // undefined overwrites whatever is there, 0 means the pad must not exist
  baseVersion?: number;
  access: Access;
  encryptedPreview?: string | null;
  creatorIp?: string | null;
  // For a new pad, when ttlInSeconds is undefined
  defaultTtlInSeconds?: number | null;
  // Existing open pads stay editable
  isPasswordRequired?: boolean;
  maxVersions?: number;
  // To be able to undo the restoration of a version
  shouldKeepPrevious?: boolean;
  // For the open versions of a pad that gets protected
  adminPublicKey?: string;
  ensureCanCreate: () => Promise<void>;
  padRepository: PadRepository;
  now?: Date;
}) {
  return mutex.runExclusive({
    key: name,
    task: async () => {
      const { pad: existingPad } = await padRepository.getPad({ name, now });

      if (!existingPad) {
        if (baseVersion) {
          throw createPadNotFoundError();
        }

        if (isPasswordRequired && !encryption) {
          throw createPadPasswordRequiredError();
        }

        await ensureCanCreate();
      }

      if (existingPad) {
        if (baseVersion === 0) {
          throw createPadConflictError();
        }

        ensureCanAccessPad({ name, pad: existingPad, access });

        if (baseVersion !== undefined && baseVersion !== existingPad.version) {
          throw createPadConflictError();
        }
      }

      if (isPasswordRequired && !encryption && existingPad?.encryption) {
        throw createPadPasswordRequiredError();
      }

      if (encryption === 'unchanged' && !existingPad?.encryption) {
        throw createPadConflictError();
      }

      const newEncryption = encryption === 'unchanged'
        ? existingPad!.encryption
        : encryption && {
          salt: encryption.salt,
          tokenHash: hashToken({ token: encryption.token }),
          sealedKey: encryption.sealedKey,
        };

      const newTtlInSeconds = ttlInSeconds === undefined ? (existingPad ? existingPad.ttlInSeconds : defaultTtlInSeconds) : ttlInSeconds;
      const newFixedExpirationDate = fixedExpirationDate === undefined ? existingPad && getFixedExpirationDate({ pad: existingPad }) : fixedExpirationDate;

      if (newTtlInSeconds === null && newFixedExpirationDate && new Date(newFixedExpirationDate) <= now) {
        throw createPadInvalidExpirationError();
      }

      const isKeySame = encryption === 'unchanged' || (!encryption && !existingPad?.encryption);

      if (existingPad) {
        await padRepository.history.keep({ name, pad: existingPad, newContent: content, maxVersions, isForced: shouldKeepPrevious, now });

        if (newEncryption && !existingPad.encryption) {
          await padRepository.history.sealOpenVersions({ name, publicKey: adminPublicKey ?? '' });
        }

        if (!isKeySame) {
          // The link of a protected pad contains its previous key, and the one of an open pad must not show a protected one
          await padRepository.readLinks.remove({ readId: existingPad.readId });
        }
      } else {
        // What an expired pad left
        await padRepository.history.remove({ name });
      }

      // Clock based, so a pad deleted then created again does not reuse a version
      const version = Math.max(now.getTime(), (existingPad?.version ?? 0) + 1);

      await padRepository.savePad({
        name,
        pad: {
          content,
          encryption: newEncryption,
          encryptedPreview: newEncryption && encryptedPreview,
          version,
          createdAt: existingPad ? existingPad.createdAt : now.toISOString(),
          creatorIp: existingPad ? existingPad.creatorIp : creatorIp,
          readId: isKeySame ? existingPad?.readId : undefined,
          updatedAt: now.toISOString(),
          ttlInSeconds: newTtlInSeconds,
          expirationDate: newTtlInSeconds === null ? newFixedExpirationDate : addSeconds(now, newTtlInSeconds).toISOString(),
        },
      });

      return { version };
    },
  });
}

// Kept in the trash for the admin, unless it is disabled
async function deletePad({ name, access, trashDays, padRepository, now = new Date() }: { name: string; access: Access | 'admin'; trashDays: number; padRepository: PadRepository; now?: Date }) {
  await mutex.runExclusive({
    key: name,
    task: async () => {
      const { pad } = await padRepository.getPad({ name });

      if (!pad) {
        throw createPadNotFoundError();
      }

      if (access !== 'admin') {
        ensureCanAccessPad({ name, pad, access });
      }

      if (trashDays === 0) {
        await removePad({ name, pad, padRepository });
        return;
      }

      // A new pad with this name must not show the versions of this one
      const { versions } = await padRepository.history.getVersions({ name });
      await padRepository.trash.add({ pad, summary: summarizePad({ name, pad }), versions, now });
      await padRepository.history.setVersions({ name, versions: [] });
      await padRepository.deletePad({ name });
    },
  });
}

async function removePad({ name, pad, padRepository }: { name: string; pad: DatabasePad | null; padRepository: PadRepository }) {
  await padRepository.deletePad({ name });
  await padRepository.history.remove({ name });
  await padRepository.readLinks.remove({ readId: pad?.readId });
}

async function restoreTrashedPad({ id, padRepository, now = new Date() }: { id: string; padRepository: PadRepository; now?: Date }) {
  const { trashedPad, pad } = await padRepository.trash.getItem({ id });

  if (!trashedPad || !pad) {
    throw createPadNotFoundError();
  }

  const { summary: { name }, versions } = trashedPad;

  await mutex.runExclusive({
    key: name,
    task: async () => {
      // An encrypted pad cannot be renamed, its name is part of the encryption
      if ((await padRepository.getPad({ name, now })).pad) {
        throw createPadNameTakenError();
      }

      await padRepository.history.remove({ name });

      const { ttlInSeconds } = pad;
      const fixedExpirationDate = getFixedExpirationDate({ pad });
      const isFixedDatePassed = fixedExpirationDate !== null && new Date(fixedExpirationDate) <= now;

      await padRepository.savePad({
        name,
        pad: {
          ...pad,
          version: Math.max(now.getTime(), pad.version + 1),
          expirationDate: ttlInSeconds === null ? (isFixedDatePassed ? null : fixedExpirationDate) : addSeconds(now, ttlInSeconds).toISOString(),
        },
      });
      await padRepository.history.setVersions({ name, versions });
      await padRepository.trash.remove({ id });
    },
  });

  return { name };
}

async function removeTrashedPad({ id, padRepository }: { id: string; padRepository: PadRepository }) {
  const { trashedPad, pad } = await padRepository.trash.getItem({ id });

  if (!trashedPad) {
    return;
  }

  await padRepository.trash.remove({ id });
  await padRepository.history.removeContents({ name: trashedPad.summary.name, versions: trashedPad.versions });
  await padRepository.readLinks.remove({ readId: pad?.readId });
}

async function emptyTrash({ maxDays = 0, padRepository, now = new Date() }: { maxDays?: number; padRepository: PadRepository; now?: Date }) {
  const { trashedPads } = await padRepository.trash.getOutdated({ maxDays, now });

  for (const { id } of trashedPads) {
    await removeTrashedPad({ id, padRepository });
  }

  return { trashedPadCount: trashedPads.length };
}

// Those encrypted with another password cannot be opened with the current one
async function getVisibleVersions({ name, pad, padRepository }: { name: string; pad: DatabasePad; padRepository: PadRepository }) {
  const { versions } = await padRepository.history.getVersions({ name });

  return { versions: versions.filter(({ encryption }) => encryption?.tokenHash === pad.encryption?.tokenHash) };
}

async function updateReadId({ name, access, padRepository, getReadId }: { name: string; access: Access; padRepository: PadRepository; getReadId: (pad: DatabasePad) => Promise<string | undefined> }) {
  return mutex.runExclusive({
    key: name,
    task: async () => {
      const { pad } = await padRepository.getPad({ name });

      if (!pad) {
        throw createPadNotFoundError();
      }

      ensureCanAccessPad({ name, pad, access });
      const readId = await getReadId(pad);

      // Not a change of the content: the version stays the same
      await padRepository.savePad({ name, pad: { ...pad, readId } });

      return { readId };
    },
  });
}

async function createReadLink({ name, access, padRepository }: { name: string; access: Access; padRepository: PadRepository }) {
  return updateReadId({ name, access, padRepository, getReadId: async pad => pad.readId ?? (await padRepository.readLinks.create({ name })).readId });
}

async function removeReadLink({ name, access, padRepository }: { name: string; access: Access; padRepository: PadRepository }) {
  await updateReadId({
    name,
    access,
    padRepository,
    getReadId: async (pad) => {
      await padRepository.readLinks.remove({ readId: pad.readId });

      return undefined;
    },
  });
}

async function deleteExpiredPads({ padRepository, now = new Date() }: { padRepository: PadRepository; now?: Date }) {
  const { names } = await padRepository.getPadNames();
  let expiredPadCount = 0;

  for (const name of names) {
    await mutex.runExclusive({
      key: name,
      task: async () => {
        // getPad does not return expired pads
        const { pad } = await padRepository.getPad({ name, now });

        if (!pad) {
          const { pad: expiredPad } = await padRepository.getExpiredPad({ name });
          await removePad({ name, pad: expiredPad, padRepository });
          expiredPadCount++;
        }
      },
    });
  }

  return { padCount: names.length, expiredPadCount };
}
