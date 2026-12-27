import { createTooManyAttemptsError } from './failed-attempts';

export { createLoginLimiter };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const FIRST_LOCK_MS = 15 * MINUTE;
const MAX_LOCK_MS = DAY;
// Multiples of the maximum chosen by the admin
const DAILY_FACTOR = 5;
const ACCOUNT_HOURLY_FACTOR = 10;

type Client = { failures: number[]; lockCount: number; lockedUntil: number };
type Attempt = { clientId: string; username: string; maxAttempts: number; windowMs: number; now?: number };

// Against guessing passwords:
// - a client failing too often is locked, longer each time, whatever the accounts it tries
// - an account under attack from many addresses only accepts those that already logged in to it
// Everything is in memory: restarting the server unlocks everyone.
function createLoginLimiter() {
  const clients = new Map<string, Client>();
  const accountFailures = new Map<string, number[]>();
  const knownClients = new Set<string>();

  const countSince = (failures: number[], start: number) => failures.filter(failedAt => failedAt > start).length;

  function removeOldEntries({ now }: { now: number }) {
    for (const [clientId, { failures, lockedUntil }] of clients) {
      if (lockedUntil < now - DAY && countSince(failures, now - DAY) === 0) {
        clients.delete(clientId);
      }
    }

    for (const [username, failures] of accountFailures) {
      if (countSince(failures, now - HOUR) === 0) {
        accountFailures.delete(username);
      }
    }
  }

  function recordFailure({ clientId, username, maxAttempts, windowMs, now }: Required<Attempt>) {
    removeOldEntries({ now });

    const { failures: previousFailures, lockCount, lockedUntil } = clients.get(clientId) ?? { failures: [], lockCount: 0, lockedUntil: 0 };
    const failures = [...previousFailures.filter(failedAt => failedAt > now - DAY), now];
    const isLocked = countSince(failures, now - windowMs) >= maxAttempts || failures.length >= maxAttempts * DAILY_FACTOR;

    clients.set(clientId, isLocked
      ? { failures, lockCount: lockCount + 1, lockedUntil: now + Math.min(FIRST_LOCK_MS * 2 ** lockCount, MAX_LOCK_MS) }
      : { failures, lockCount, lockedUntil });

    accountFailures.set(username, [...(accountFailures.get(username) ?? []).filter(failedAt => failedAt > now - HOUR), now]);
  }

  const getIsLocked = ({ clientId, now = Date.now() }: { clientId: string; now?: number }) => (clients.get(clientId)?.lockedUntil ?? 0) > now;

  return {
    getIsLocked,

    // The check is synchronous, for simultaneous requests to be counted one by one
    check({ isValid, now = Date.now(), ...attempt }: Attempt & { isValid: () => boolean }) {
      const { clientId, username, maxAttempts } = attempt;
      const knownClient = JSON.stringify([clientId, username]);
      const isAccountAttacked = countSince(accountFailures.get(username) ?? [], now - HOUR) >= maxAttempts * ACCOUNT_HOURLY_FACTOR;

      if (getIsLocked({ clientId, now }) || (isAccountAttacked && !knownClients.has(knownClient))) {
        throw createTooManyAttemptsError();
      }

      if (isValid()) {
        knownClients.add(knownClient);
        return true;
      }

      recordFailure({ ...attempt, now });

      return false;
    },
  };
}
