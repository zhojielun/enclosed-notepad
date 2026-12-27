import { createErrorFactory } from '../errors/errors';

export { createMaintenance };

export type Maintenance = ReturnType<typeof createMaintenance>;

const MAX_WAIT_MS = 15_000;

const createMaintenanceError = createErrorFactory({
  message: 'The data is being restored, try again in a moment',
  code: 'server.maintenance',
  statusCode: 503,
});

// Lets a task replace all the data while no request uses it
function createMaintenance() {
  let isActive = false;
  const requests = new Set<object>();

  return {
    async handleRequest(next: () => Promise<void>) {
      if (isActive) {
        throw createMaintenanceError();
      }

      const request = {};
      requests.add(request);

      try {
        await next();
      } finally {
        requests.delete(request);
      }
    },

    async run<T>(task: () => Promise<T>) {
      if (isActive) {
        throw createMaintenanceError();
      }

      isActive = true;
      const start = Date.now();

      try {
        while (requests.size > 0 && Date.now() - start < MAX_WAIT_MS) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }

        return await task();
      } finally {
        isActive = false;
      }
    },
  };
}
