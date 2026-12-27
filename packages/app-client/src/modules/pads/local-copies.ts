export { deleteLocalCopy, getLocalCopy, saveLocalCopy };

// What this device last saw of a pad, to open it and keep writing without network
export type LocalCopy = {
  name: string;
  // Encrypted like on the server for the protected pads, whose salt is not null
  content: string;
  salt: string | null;
  // The version of the server it is based on, 0 for a pad that was never saved
  version: number;
  expiration: { ttlInSeconds: number | null; expirationDate: string | null };
  // Contains changes that the server does not have
  isDirty: boolean;
  // The page which wrote it
  writerId: string;
  savedAt: number;
};

const STORE_NAME = 'copies';
// Once per page
let pruning: Promise<unknown> | undefined;

const MAX_CLEAN_COPIES = 100;
const MAX_CLEAN_AGE_MS = 90 * 24 * 60 * 60 * 1000;

async function withStore<T>({ mode, action }: { mode: IDBTransactionMode; action: (store: IDBObjectStore, setResult: (result: T) => void) => void }) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('enclosed-notepad-copies', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: 'name' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      let result: T | undefined;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error);
      action(transaction.objectStore(STORE_NAME), (value) => {
        result = value;
      });
    });
  } finally {
    database.close();
  }
}

// The storage may be unavailable, in private browsing for instance: the pads then only work online
async function getLocalCopy({ name }: { name: string }): Promise<LocalCopy | null> {
  try {
    const copy = await withStore<LocalCopy | undefined>({
      mode: 'readonly',
      action: (store, setResult) => {
        const request = store.get(name);
        request.onsuccess = () => setResult(request.result);
      },
    });

    return copy ?? null;
  } catch {
    return null;
  }
}

async function saveLocalCopy({ copy, shouldReplaceDraft = false }: { copy: LocalCopy; shouldReplaceDraft?: boolean }) {
  try {
    await withStore({
      mode: 'readwrite',
      action: (store) => {
        const request = store.get(copy.name);
        request.onsuccess = () => {
          const existingCopy: LocalCopy | undefined = request.result;

          // The unsent changes of another tab
          if (!shouldReplaceDraft && existingCopy?.isDirty && !copy.isDirty && existingCopy.writerId !== copy.writerId) {
            return;
          }

          store.put(copy);
        };
      },
    });
    pruning ??= pruneCopies({ now: copy.savedAt }).catch(() => {});

    return { isStored: true };
  } catch {
    return { isStored: false };
  }
}

async function deleteLocalCopy({ name }: { name: string }) {
  try {
    await withStore({ mode: 'readwrite', action: store => store.delete(name) });
  } catch {}
}

async function pruneCopies({ now }: { now: number }) {
  await withStore({
    mode: 'readwrite',
    action: (store) => {
      const cleanCopies: { name: string; savedAt: number }[] = [];
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;

        if (cursor) {
          const { name, isDirty, savedAt } = cursor.value as LocalCopy;

          if (!isDirty) {
            cleanCopies.push({ name, savedAt });
          }

          cursor.continue();
          return;
        }

        cleanCopies
          .sort((a, b) => b.savedAt - a.savedAt)
          .filter(({ savedAt }, index) => index >= MAX_CLEAN_COPIES || now - savedAt > MAX_CLEAN_AGE_MS)
          .forEach(({ name }) => store.delete(name));
      };
    },
  });
}
