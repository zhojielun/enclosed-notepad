import { adminStore } from '../admin/admin.store';
import { apiClient } from '../shared/http/http-client';

export { createReadLink, deletePad, deleteReadLink, fetchPad, fetchPadToRead, fetchVersionContent, fetchVersions, savePad };

const buildPath = (name: string) => `/api/pads/${name}`;

async function buildHeaders({ token }: { token?: string }): Promise<Record<string, string>> {
  const adminToken = await adminStore.getToken();

  return {
    ...(token ? { 'X-Pad-Token': token } : {}),
    ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
  };
}

export type ApiPad = {
  isEncrypted: boolean;
  salt?: string;
  // Missing when the pad is protected and no token was sent
  version?: number;
  ttlInSeconds?: number | null;
  // Only when the user chose a date
  expirationDate?: string | null;
  // Of the read-only link, if there is one
  readId?: string | null;
  // Missing when it did not change since the given version
  content?: string;
};

async function fetchPad({ name, token, since = 0 }: { name: string; token?: string; since?: number }) {
  return apiClient<{ pad: ApiPad | null }>({ path: `${buildPath(name)}?since=${since}`, method: 'GET', headers: await buildHeaders({ token }) });
}

async function savePad({ name, token, body }: {
  name: string;
  token?: string;
  body: {
    content: string;
    encryption: { salt: string; token: string; sealedKey: string } | 'unchanged' | null;
    encryptedPreview: string | null;
    ttlInSeconds: number | null;
    expirationDate: string | null;
    baseVersion: number;
    shouldKeepPrevious?: boolean;
  };
}) {
  return apiClient<{ version: number }>({ path: buildPath(name), method: 'PUT', headers: await buildHeaders({ token }), body });
}

async function deletePad({ name, token }: { name: string; token?: string }) {
  await apiClient({ path: buildPath(name), method: 'DELETE', headers: await buildHeaders({ token }) });
}

async function fetchVersions({ name, token }: { name: string; token?: string }) {
  return apiClient<{ versions: { version: number; updatedAt: string; size: number }[] }>({ path: `${buildPath(name)}/history`, method: 'GET', headers: await buildHeaders({ token }) });
}

async function fetchVersionContent({ name, token, version }: { name: string; token?: string; version: number }) {
  return apiClient<{ content: string }>({ path: `${buildPath(name)}/history/${version}`, method: 'GET', headers: await buildHeaders({ token }) });
}

async function createReadLink({ name, token }: { name: string; token?: string }) {
  return apiClient<{ readId: string }>({ path: `${buildPath(name)}/read-link`, method: 'POST', headers: await buildHeaders({ token }) });
}

async function deleteReadLink({ name, token }: { name: string; token?: string }) {
  await apiClient({ path: `${buildPath(name)}/read-link`, method: 'DELETE', headers: await buildHeaders({ token }) });
}

async function fetchPadToRead({ readId, since = 0 }: { readId: string; since?: number }) {
  return apiClient<{ pad: { isEncrypted: boolean; name?: string; version: number; content?: string } | null }>({ path: `/api/read/${readId}?since=${since}`, method: 'GET', headers: await buildHeaders({}) });
}
