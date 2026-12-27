import type { Context } from '../server.types';
import { createMiddleware } from 'hono/factory';
import { createError } from '../../shared/errors/errors';

export const timeoutMiddleware = createMiddleware(async (context: Context, next) => {
  const { server: { routeTimeoutMs } } = context.get('config');

  // Receives and writes everything there is
  if (context.req.path === '/api/admin/restore') {
    await next();
    return;
  }

  let timerId: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(
      createError({
        code: 'api.timeout',
        message: 'The request timed out',
        statusCode: 504,
      }),
    ), routeTimeoutMs);
  });

  try {
    await Promise.race([next(), timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
});
