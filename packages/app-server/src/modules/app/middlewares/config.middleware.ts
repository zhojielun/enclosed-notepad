import type { Config } from '../config/config.types';
import { createMiddleware } from 'hono/factory';
import { getConfig } from '../config/config';

export function createConfigMiddleware({ config = getConfig() }: { config?: Config } = {}) {
  return createMiddleware(async (context, next) => {
    context.set('config', config);
    await next();
  });
}
