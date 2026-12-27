import { apiClient } from '../shared/http/http-client';

export { fetchSalt, login, logout };

export type UserSession = { username: string; sessionToken: string; expirationDate: string };

async function fetchSalt({ username }: { username: string }) {
  return apiClient<{ salt: string }>({ path: '/api/auth/salt', method: 'POST', body: { username } });
}

async function login(body: { username: string; token: string; isAdminOnly: boolean }) {
  return apiClient<UserSession & { role: 'admin' | 'user'; wrappedPrivateKey?: string }>({ path: '/api/auth/login', method: 'POST', body });
}

// With the token of the current session, which the api client sends
async function logout() {
  await apiClient({ path: '/api/auth/logout', method: 'POST' });
}
