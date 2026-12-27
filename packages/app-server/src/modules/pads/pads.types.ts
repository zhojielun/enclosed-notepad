import type { createPadRepository } from './pads.repository';

export type PadRepository = ReturnType<typeof createPadRepository>;

export type DatabasePad = {
  // Plain text for open pads, "iv:ciphertext" for encrypted ones
  content: string;
  encryption: {
    salt: string;
    tokenHash: string;
    // The pad key and password, encrypted in the browser for the admin public key
    sealedKey: string;
  } | null;
  // The beginning of an encrypted pad, encrypted on its own for the admin page
  encryptedPreview?: string | null;
  version: number;
  // Missing on the pads created by the first versions
  createdAt?: string;
  creatorIp?: string | null;
  updatedAt: string;
  // Of the read-only link, if there is one
  readId?: string;
  ttlInSeconds: number | null;
  expirationDate: string | null;
};
