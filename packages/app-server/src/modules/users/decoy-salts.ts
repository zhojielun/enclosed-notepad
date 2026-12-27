import type { Storage } from '../storage/storage.types';
import { createHmac, randomBytes } from 'node:crypto';
import { normalizeUsername } from './users.models';

export { createDecoySalts };

export type DecoySalts = ReturnType<typeof createDecoySalts>;

const SECRET_KEY = 'users:decoy-secret';

// Unknown accounts get a salt as well, always the same one, otherwise asking for a salt would tell which accounts exist
function createDecoySalts({ storage }: { storage: Storage }) {
  let secret: Promise<string> | undefined;

  async function loadSecret() {
    const existingSecret = await storage.getItem<string>(SECRET_KEY);

    if (existingSecret) {
      return existingSecret;
    }

    // The prefix keeps the storage from reading it as a number
    const newSecret = `secret-${randomBytes(32).toString('base64url')}`;
    await storage.setItem(SECRET_KEY, newSecret);

    return newSecret;
  }

  return {
    reset() {
      secret = undefined;
    },

    async getSalt({ username }: { username: string }) {
      secret ??= loadSecret().catch((error) => {
        secret = undefined;
        throw error;
      });
      const digest = createHmac('sha256', await secret).update(normalizeUsername(username)).digest();

      // Same length as those of the browsers
      return { salt: digest.subarray(0, 16).toString('base64url') };
    },
  };
}
