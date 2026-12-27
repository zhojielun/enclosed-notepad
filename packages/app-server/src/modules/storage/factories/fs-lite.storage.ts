import { createStorage } from 'unstorage';
import fsLiteDriver from 'unstorage/drivers/fs-lite';
import { defineStorage } from '../storage.models';

export const createFsLiteStorage = defineStorage(({ path }: { path: string }) => {
  const storage = createStorage({
    driver: fsLiteDriver({ base: path }),
  });

  return {
    storage,
  };
});
