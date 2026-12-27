import { adminStore } from '../admin/admin.store';
import { apiClient } from '../shared/http/http-client';

export { fetchNoteById, fetchNoteExists, storeNote };

// The restrictions of the visitors do not apply to the admin
async function buildHeaders(): Promise<Record<string, string>> {
  const adminToken = await adminStore.getToken();

  return adminToken ? { 'X-Admin-Token': adminToken } : {};
}

async function storeNote({
  payload,
  ttlInSeconds,
  deleteAfterReading,
  encryptionAlgorithm,
  serializationFormat,
  isPublic,
}: {
  payload: string;
  ttlInSeconds?: number;
  deleteAfterReading: boolean;
  encryptionAlgorithm: string;
  serializationFormat: string;
  isPublic?: boolean;
}) {
  const { noteId } = await apiClient<{ noteId: string }>({
    path: '/api/notes',
    method: 'POST',
    headers: await buildHeaders(),
    body: {
      payload,
      ttlInSeconds,
      deleteAfterReading,
      serializationFormat,
      encryptionAlgorithm,
      isPublic,
    },
  });

  return { noteId };
}

async function fetchNoteById({ noteId }: { noteId: string }) {
  const { note } = await apiClient<{ note: {
    payload: string;
    isPasswordProtected: boolean;
    assets: string[];
    serializationFormat: string;
    encryptionAlgorithm: string;
  }; }>({
    path: `/api/notes/${noteId}`,
    method: 'GET',
    headers: await buildHeaders(),
  });

  return { note };
}

async function fetchNoteExists({ noteId }: { noteId: string }) {
  const { noteExists } = await apiClient<{ noteExists: boolean }>({
    method: 'GET',
    headers: await buildHeaders(),
    path: `/api/notes/${noteId}/exists`,
  });

  return { noteExists };
}
