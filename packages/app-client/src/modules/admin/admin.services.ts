import type { PublicSettings } from '../settings/public-settings';
import { apiClient, sendRequest } from '../shared/http/http-client';

export type AdminStatus = { isConfigured: false } | { isConfigured: true; publicKey: string };
export type PadSummary = {
  name: string;
  size: number;
  updatedAt: string;
  expirationDate: string | null;
  createdAt: string | null;
  creatorIp: string | null;
  preview: string | null;
} & ({ isEncrypted: false } | { isEncrypted: true; salt: string; sealedKey: string });
export type ShareSummary = { noteId: string; size: number; expirationDate: string | null; deleteAfterReading: boolean };
export type Settings = PublicSettings & {
  maxContentLength: number;
  maxFailedAttempts: number;
  failedAttemptsWindowMinutes: number;
  isAutoBanEnabled: boolean;
  autoBanMaxCreations: number;
  autoBanWindowMinutes: number;
  autoBanDurationMinutes: number;
  ipv4PrefixLength: number;
  ipv6PrefixLength: number;
  allowedIpRanges: string[];
  bannedIpAccess: 'edit' | 'read' | 'none';
  userSessionDays: number;
  adminSessionHours: number;
  adminPageSize: number;
  adminSort: 'updated' | 'created' | 'name' | 'size';
  shareTtlSeconds: number | null;
  isShareDeletedAfterReading: boolean;
  isShareNoExpirationAllowed: boolean;
  maxShareSizeMb: number;
  customHead: string;
  customBody: string;
};
export type TrashedPad = PadSummary & { id: string; deletedAt: string };
export type LoginAttempt = { result: 'success' | 'failure'; username: string | null; isAdmin: boolean; ip: string | null; date: string; count: number; isLocked: boolean };
export type Access = {
  clientIp: string | null;
  isClientIpPrivate: boolean;
  creators: { range: string; padCount: number; lastCreatedAt: string | null; isBanned: boolean }[];
  creatorCount: number;
  bans: { range: string; reason: 'manual' | 'auto'; createdAt: string; expirationDate: string | null }[];
  banCount: number;
  // Of both lists
  pageSize: number;
  settings: Settings;
  siteIconHash: string | null;
};

const buildHeaders = (token: string) => ({ 'X-Admin-Token': token });

export async function fetchAdminStatus() {
  return apiClient<AdminStatus>({ path: '/api/admin/status', method: 'GET' });
}

export async function setupAdmin(body: { setupCode: string; username: string; salt: string; token: string; publicKey: string; wrappedPrivateKey: string }) {
  await apiClient({ path: '/api/admin/setup', method: 'POST', body });
}

export async function fetchAdminSalt({ token }: { token: string }) {
  return apiClient<{ salt: string }>({ path: '/api/admin/salt', method: 'GET', headers: buildHeaders(token) });
}

export async function fetchWrappedPrivateKey({ sessionToken, token }: { sessionToken: string; token: string }) {
  return apiClient<{ wrappedPrivateKey: string }>({ path: '/api/admin/wrapped-key', method: 'POST', headers: buildHeaders(sessionToken), body: { token } });
}

export async function closeAdminSession({ token }: { token: string }) {
  await apiClient({ path: '/api/admin/logout', method: 'POST', headers: buildHeaders(token) });
}

export async function fetchPads({ token, search, range, page }: { token: string; search: string; range: string | null; page: number }) {
  const query = new URLSearchParams({ search, page: String(page), ...(range ? { range } : {}) });

  return apiClient<{ pads: PadSummary[]; total: number; pageSize: number }>({ path: `/api/admin/pads?${query}`, method: 'GET', headers: buildHeaders(token) });
}

export async function fetchSealedKey({ token, name }: { token: string; name: string }) {
  return apiClient<{ sealedKey: string }>({ path: `/api/admin/pads/${name}/key`, method: 'GET', headers: buildHeaders(token) });
}

export async function deletePadAsAdmin({ token, name }: { token: string; name: string }) {
  await apiClient({ path: `/api/admin/pads/${name}`, method: 'DELETE', headers: buildHeaders(token) });
}

export async function fetchShares({ token }: { token: string }) {
  return apiClient<{ shares: ShareSummary[] }>({ path: '/api/admin/shares', method: 'GET', headers: buildHeaders(token) });
}

export async function deleteShare({ token, noteId }: { token: string; noteId: string }) {
  await apiClient({ path: `/api/admin/shares/${noteId}`, method: 'DELETE', headers: buildHeaders(token) });
}

export async function fetchAccess({ token, bansPage = 1, creatorsPage = 1 }: { token: string; bansPage?: number; creatorsPage?: number }) {
  return apiClient<Access>({ path: `/api/admin/access?bansPage=${bansPage}&creatorsPage=${creatorsPage}`, method: 'GET', headers: buildHeaders(token) });
}

export async function saveSettings({ token, settings }: { token: string; settings: Settings }) {
  return apiClient<{ settings: Settings }>({ path: '/api/admin/settings', method: 'PUT', headers: buildHeaders(token), body: settings });
}

export async function addBan({ token, range, durationMinutes }: { token: string; range: string; durationMinutes: number | null }) {
  return apiClient<{ range: string }>({ path: '/api/admin/bans', method: 'POST', headers: buildHeaders(token), body: { range, durationMinutes } });
}

export async function removeBan({ token, range }: { token: string; range: string }) {
  await apiClient({ path: `/api/admin/bans?${new URLSearchParams({ range })}`, method: 'DELETE', headers: buildHeaders(token) });
}

export async function saveSiteIcon({ token, png }: { token: string; png: string | null }) {
  await apiClient({ path: '/api/admin/site-icon', method: 'PUT', headers: buildHeaders(token), body: { png } });
}

export async function saveAdminPassword({ sessionToken, ...body }: { sessionToken: string; currentToken: string; salt: string; token: string; wrappedPrivateKey: string }) {
  return apiClient<{ sessionToken: string; expirationDate: string }>({ path: '/api/admin/password', method: 'POST', headers: buildHeaders(sessionToken), body });
}

export async function saveAdminUsername({ token, username }: { token: string; username: string }) {
  return apiClient<{ username: string }>({ path: '/api/admin/username', method: 'PUT', headers: buildHeaders(token), body: { username } });
}

export async function deleteExpired({ token }: { token: string }) {
  return apiClient<{ padCount: number; shareCount: number }>({ path: '/api/admin/cleanup', method: 'POST', headers: buildHeaders(token) });
}

export async function fetchUsers({ token }: { token: string }) {
  return apiClient<{ adminUsername: string; users: { username: string; createdAt: string; lastLoginAt: string | null; isPasswordMissing: boolean }[] }>({ path: '/api/admin/users', method: 'GET', headers: buildHeaders(token) });
}

export async function createUser({ token, username, credentials: { salt, token: accessToken } }: { token: string; username: string; credentials: { salt: string; token: string } }) {
  await apiClient({ path: '/api/admin/users', method: 'POST', headers: buildHeaders(token), body: { username, salt, token: accessToken } });
}

export async function changeUserPassword({ token, username, credentials: { salt, token: accessToken } }: { token: string; username: string; credentials: { salt: string; token: string } }) {
  await apiClient({ path: `/api/admin/users/${encodeURIComponent(username)}/password`, method: 'PUT', headers: buildHeaders(token), body: { salt, token: accessToken } });
}

export async function deleteUser({ token, username }: { token: string; username: string }) {
  await apiClient({ path: `/api/admin/users/${encodeURIComponent(username)}`, method: 'DELETE', headers: buildHeaders(token) });
}

export async function fetchAllVersions({ token, name }: { token: string; name: string }) {
  return apiClient<{ versions: { version: number; updatedAt: string; size: number; salt: string | null; sealedKey: string | null }[] }>({ path: `/api/admin/pads/${name}/history`, method: 'GET', headers: buildHeaders(token) });
}

export async function fetchVersionContentAsAdmin({ token, name, version }: { token: string; name: string; version: number }) {
  return apiClient<{ content: string }>({ path: `/api/admin/pads/${name}/history/${version}`, method: 'GET', headers: buildHeaders(token) });
}

export async function fetchTrash({ token }: { token: string }) {
  return apiClient<{ trashedPads: TrashedPad[] }>({ path: '/api/admin/trash', method: 'GET', headers: buildHeaders(token) });
}

export async function restoreTrashedPad({ token, id }: { token: string; id: string }) {
  return apiClient<{ name: string }>({ path: `/api/admin/trash/${id}/restore`, method: 'POST', headers: buildHeaders(token) });
}

export async function deleteTrashedPad({ token, id }: { token: string; id: string }) {
  await apiClient({ path: `/api/admin/trash/${id}`, method: 'DELETE', headers: buildHeaders(token) });
}

export async function emptyTrash({ token }: { token: string }) {
  await apiClient({ path: '/api/admin/trash', method: 'DELETE', headers: buildHeaders(token) });
}

export async function fetchLogins({ token, page, withinHours }: { token: string; page: number; withinHours: number | null }) {
  return apiClient<{ entries: LoginAttempt[]; total: number; pageSize: number }>({ path: `/api/admin/logins?page=${page}${withinHours === null ? '' : `&withinHours=${withinHours}`}`, method: 'GET', headers: buildHeaders(token) });
}

// Both need the token derived from the admin password, on top of the session
export async function downloadBackup({ sessionToken, passwordToken }: { sessionToken: string; passwordToken: string }) {
  const response = await sendRequest({ path: '/api/admin/backup', method: 'POST', headers: { ...buildHeaders(sessionToken), 'X-Admin-Password-Token': passwordToken } });

  return response.blob();
}

export async function uploadBackup({ sessionToken, passwordToken, file }: { sessionToken: string; passwordToken: string; file: File }) {
  await sendRequest({ path: '/api/admin/restore', method: 'POST', headers: { ...buildHeaders(sessionToken), 'X-Admin-Password-Token': passwordToken, 'Content-Type': 'application/gzip' }, body: file });
}
