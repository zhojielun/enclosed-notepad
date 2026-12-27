import type { UserSession } from './auth.services';
import { makePersisted } from '@solid-primitives/storage';
import { createRoot, createSignal } from 'solid-js';

// The account of the visitor, created by the admin. The admin has a separate session, see adminStore.
export const authStore = createRoot(() => {
  const [getStoredSession, setSession] = makePersisted(createSignal<UserSession | null>(null), { name: 'notepad_user_session', storage: localStorage });
  const [getRedirectUrl, setRedirectUrl] = makePersisted(createSignal<string | null>(null), { name: 'enclosed_redirect_url', storage: localStorage });

  const getSession = () => {
    const session = getStoredSession();

    return session && new Date(session.expirationDate) > new Date() ? session : null;
  };

  return {
    getSession,
    setSession,
    getAccessToken: () => getSession()?.sessionToken,
    getIsAuthenticated: () => getSession() !== null,
    getRedirectUrl,
    setRedirectUrl,
  };
});
