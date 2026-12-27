import type { Storage } from '../storage/storage.types';

export { createAdminRepository };

const ADMIN_KEY = 'admin:config';

export type DatabaseAdmin = {
  username: string;
  salt: string;
  tokenHash: string;
  publicKey: string;
  // The private key, encrypted in the browser with a key derived from the admin password
  wrappedPrivateKey: string;
};

function createAdminRepository({ storage }: { storage: Storage }) {
  return {
    async getAdmin() {
      const admin = await storage.getItem<DatabaseAdmin>(ADMIN_KEY);

      // The first versions had no username
      return { admin: admin && { ...admin, username: admin.username ?? 'admin' } };
    },

    async saveAdmin({ admin }: { admin: DatabaseAdmin }) {
      await storage.setItem(ADMIN_KEY, admin);
    },
  };
}
