export { readSession, writeSession };

// The private key is not extractable: IndexedDB can store it as is, while no script can read its value
export type AdminSession = { username?: string; token: string; privateKey: CryptoKey; expirationDate: string };

const STORE_NAME = 'session';
const KEY = 'admin';

async function run<T>({ mode, action }: { mode: IDBTransactionMode; action: (store: IDBObjectStore) => Pick<IDBRequest<T>, 'result'> }) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('enclosed-notepad', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = action(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

// Storage may be unavailable, in private browsing for instance: the session then lasts until the page is closed
async function readSession(): Promise<AdminSession | null> {
  try {
    return await run<AdminSession | undefined>({ mode: 'readonly', action: store => store.get(KEY) }) ?? null;
  } catch {
    return null;
  }
}

async function writeSession(session: AdminSession | null) {
  try {
    await run<unknown>({ mode: 'readwrite', action: store => session ? store.put(session, KEY) : store.delete(KEY) });
  } catch {}
}
