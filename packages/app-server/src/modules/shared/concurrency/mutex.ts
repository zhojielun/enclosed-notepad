export { createKeyedMutex };

// Runs the tasks sharing a key one after the other. Enough for read-check-write sequences as there is a single server process.
function createKeyedMutex() {
  const tails = new Map<string, Promise<unknown>>();

  return {
    async runExclusive<T>({ key, task }: { key: string; task: () => Promise<T> }): Promise<T> {
      const previous = tails.get(key) ?? Promise.resolve();
      const current = previous.then(task, task);
      tails.set(key, current);

      try {
        return await current;
      } finally {
        if (tails.get(key) === current) {
          tails.delete(key);
        }
      }
    },
  };
}
