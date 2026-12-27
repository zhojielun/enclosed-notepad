import { authStore } from '@/modules/auth/auth.store';
import { getConfig } from '@/modules/config/config.provider';
import { buildUrl, getBody } from './http-client.models';
import { isHttpErrorWithCode } from './http-errors';

export { apiClient, sendRequest };

async function apiClient<T>({ path, method, body, headers = {} }: { path: string; method: string; body?: unknown; headers?: Record<string, string> }): Promise<T> {
  const response = await sendRequest({ path, method, body: body ? JSON.stringify(body) : undefined, headers: { 'Content-Type': 'application/json', ...headers } });

  return response.json() as Promise<T>;
}

// Throws unless the request succeeded
async function sendRequest({ path, method, body, headers = {} }: { path: string; method: string; body?: BodyInit; headers?: Record<string, string> }) {
  const config = getConfig();
  const url = buildUrl({ path, baseUrl: config.baseApiUrl });

  const accessToken = authStore.getAccessToken();

  const response = await fetch(url, {
    method,
    headers: {
      ...headers,
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body,
  });

  if (!response.ok) {
    const error = new Error(response.statusText);
    Object.assign(error, {
      status: response.status,
      body: await getBody({ response }),
    });

    // Closed by the admin or expired. Unless another tab logged in again in the meantime.
    if (accessToken && isHttpErrorWithCode({ error, code: 'auth.unauthorized' }) && authStore.getAccessToken() === accessToken) {
      authStore.setSession(null);
    }

    throw error;
  }

  return response;
}
