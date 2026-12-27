import { safely } from '@corentinth/chisels';
import { adminStore } from '../admin/admin.store';
import { deriveCredentials } from '../pads/pads.crypto';
import { fetchSalt, login, logout } from './auth.services';
import { authStore } from './auth.store';

export { logIn, logOut };

// The password stays in the browser, for the admin and the users alike. The server only tells who it is once logged in.
async function logIn({ username, password, isAdminOnly = false }: { username: string; password: string; isAdminOnly?: boolean }) {
  const { salt } = await fetchSalt({ username });
  const { key, token } = await deriveCredentials({ password, salt });
  const { role, ...session } = await login({ username, token, isAdminOnly });

  if (role === 'admin') {
    await adminStore.openSession({ ...session, wrappedPrivateKey: session.wrappedPrivateKey!, key });
    return;
  }

  authStore.setSession({ username: session.username, sessionToken: session.sessionToken, expirationDate: session.expirationDate });
}

async function logOut() {
  if (authStore.getSession()) {
    await safely(logout());
    authStore.setSession(null);
  }

  await adminStore.logout();
}
