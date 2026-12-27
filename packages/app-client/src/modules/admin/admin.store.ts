import type { AdminSession } from './admin-session.storage';
import { createRoot, createSignal } from 'solid-js';
import { createAdminKeys, decryptPad, decryptPadPreview, deriveCredentials, deriveCredentialsFromMasterKey, rewrapAdminPrivateKey, unsealCredentials, unwrapAdminPrivateKey } from '../pads/pads.crypto';
import { isHttpErrorWithStatusCode } from '../shared/http/http-errors';
import { closeAdminSession, fetchAdminSalt, fetchSealedKey, fetchWrappedPrivateKey, saveAdminPassword, saveAdminUsername, setupAdmin } from './admin.services';
import { readSession, writeSession } from './admin-session.storage';

export const adminStore = createRoot(() => {
  const [getSession, setSession] = createSignal<AdminSession | null>(null);
  const [getIsReady, setIsReady] = createSignal(false);

  async function changeSession(session: AdminSession | null) {
    setSession(session);
    await writeSession(session);
  }

  // Sessions survive page reloads until they expire
  const restoration = readSession().then(async (session) => {
    if (session && new Date(session.expirationDate) > new Date()) {
      setSession(session);
    } else if (session) {
      await writeSession(null);
    }

    setIsReady(true);
  });

  // The key is derived from the admin password, which the server does not know
  async function openSession({ username, sessionToken, expirationDate, wrappedPrivateKey, key }: { username?: string; sessionToken: string; expirationDate: string; wrappedPrivateKey: string; key: CryptoKey }) {
    await changeSession({ username, token: sessionToken, expirationDate, privateKey: await unwrapAdminPrivateKey({ wrappedPrivateKey, key }) });
  }

  // Any admin request goes through here, to notice the sessions ended by the server
  async function withSession<T>(task: (session: AdminSession) => Promise<T>): Promise<T | null> {
    await restoration;
    const session = getSession();

    if (!session) {
      return null;
    }

    try {
      return await task(session);
    } catch (error) {
      if (isHttpErrorWithStatusCode({ error, statusCode: 401 })) {
        // The session may have been replaced in the meantime, here or in another tab, by changing the password
        const newerSession = await readSession();

        if (newerSession && newerSession.token !== session.token) {
          setSession(newerSession);
          return task(newerSession);
        }

        if (getSession()?.token === session.token) {
          await changeSession(null);
        }

        return null;
      }

      throw error;
    }
  }

  return {
    getSession,
    getIsReady,
    openSession,
    withSession,

    async logout() {
      const session = getSession();
      await changeSession(null);

      if (session) {
        // Without network the session still ends by itself on the server
        await closeAdminSession({ token: session.token }).catch(() => {});
      }
    },

    // The restrictions of the visitors do not apply to the requests having it
    async getToken() {
      await restoration;
      return getSession()?.token;
    },

    async changePassword({ currentPassword, newPassword }: { currentPassword: string; newPassword: string }) {
      await restoration;
      const currentSession = getSession();

      if (!currentSession) {
        throw new Error('Not logged in');
      }

      const { token: sessionToken, username } = currentSession;
      const { salt: currentSalt } = await fetchAdminSalt({ token: sessionToken });
      const current = await deriveCredentials({ password: currentPassword, salt: currentSalt });
      const { wrappedPrivateKey } = await fetchWrappedPrivateKey({ sessionToken, token: current.token });
      const { key, salt, token } = await deriveCredentials({ password: newPassword });
      const newWrappedPrivateKey = await rewrapAdminPrivateKey({ wrappedPrivateKey, key: current.key, newKey: key });
      const session = await saveAdminPassword({ sessionToken, currentToken: current.token, salt, token, wrappedPrivateKey: newWrappedPrivateKey });

      await openSession({ username, ...session, wrappedPrivateKey: newWrappedPrivateKey, key });
    },

    // To confirm the sensitive actions. A wrong password must not end the session, so these do not go through withSession.
    async getPasswordConfirmation({ password }: { password: string }) {
      await restoration;
      const session = getSession();

      if (!session) {
        throw new Error('Not logged in');
      }

      const { salt } = await fetchAdminSalt({ token: session.token });
      const { token: passwordToken } = await deriveCredentials({ password, salt });

      return { sessionToken: session.token, passwordToken };
    },

    async setup({ username, password, setupCode }: { username: string; password: string; setupCode: string }) {
      const keys = await createAdminKeys({ password });
      await setupAdmin({ setupCode, username, ...keys });
    },

    changeUsername: async ({ username }: { username: string }) => withSession(async (session) => {
      const result = await saveAdminUsername({ token: session.token, username });
      await changeSession({ ...session, username: result.username });

      return result;
    }),

    getPadSecrets: async ({ name }: { name: string }) => withSession(async ({ token, privateKey }) => {
      const { sealedKey } = await fetchSealedKey({ token, name });

      return unsealCredentials({ sealedKey, privateKey, name });
    }),

    unsealPad: async ({ name, sealedKey }: { name: string; sealedKey: string }) => withSession(
      async ({ privateKey }) => unsealCredentials({ sealedKey, privateKey, name }),
    ),

    decryptPadContent: async ({ name, sealedKey, salt, content }: { name: string; sealedKey: string; salt: string; content: string }) => withSession(async ({ privateKey }) => {
      const { masterKey } = await unsealCredentials({ sealedKey, privateKey, name });
      const { key } = await deriveCredentialsFromMasterKey({ masterKey, salt });

      return decryptPad({ encrypted: content, key, name });
    }),

    decryptPreview: async ({ name, sealedKey, salt, preview }: { name: string; sealedKey: string; salt: string; preview: string }) => withSession(async ({ privateKey }) => {
      const { masterKey } = await unsealCredentials({ sealedKey, privateKey, name });
      const { key } = await deriveCredentialsFromMasterKey({ masterKey, salt });

      return decryptPadPreview({ encrypted: preview, key, name });
    }),
  };
});
