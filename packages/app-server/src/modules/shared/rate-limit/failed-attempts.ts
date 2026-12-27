import { createErrorFactory } from '../errors/errors';

export { createFailedAttemptsLimiter };

export const createTooManyAttemptsError = createErrorFactory({
  message: 'Too many failed attempts, try again later',
  code: 'auth.too_many_attempts',
  statusCode: 429,
});

function createFailedAttemptsLimiter() {
  const failures = new Map<string, number[]>();

  function getRecentFailures({ key, now, windowMs }: { key: string; now: number; windowMs: number }) {
    return (failures.get(key) ?? []).filter(failedAt => failedAt > now - windowMs);
  }

  const ensureCanTry = ({ key, maxAttempts, windowMs, now = Date.now() }: { key: string; maxAttempts: number; windowMs: number; now?: number }) => {
    if (getRecentFailures({ key, now, windowMs }).length >= maxAttempts) {
      throw createTooManyAttemptsError();
    }
  };

  return {
    ensureCanTry,

    // Throws when there were too many recent failures, otherwise runs the check and records its failure
    check({ key, isValid, maxAttempts, windowMs, now = Date.now() }: { key: string; isValid: () => boolean; maxAttempts: number; windowMs: number; now?: number }) {
      ensureCanTry({ key, maxAttempts, windowMs, now });

      if (isValid()) {
        return true;
      }

      for (const otherKey of failures.keys()) {
        if (getRecentFailures({ key: otherKey, now, windowMs }).length === 0) {
          failures.delete(otherKey);
        }
      }

      failures.set(key, [...getRecentFailures({ key, now, windowMs }), now]);

      return false;
    },
  };
}
