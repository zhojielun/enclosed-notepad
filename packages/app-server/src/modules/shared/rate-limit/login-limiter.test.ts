import { describe, expect, test } from 'vitest';
import { createLoginLimiter } from './login-limiter';

const MINUTE = 60_000;
const limits = { maxAttempts: 3, windowMs: MINUTE };

function setup() {
  const limiter = createLoginLimiter();

  const attempt = ({ clientId = 'a', username = 'bob', isValid = false, now }: { clientId?: string; username?: string; isValid?: boolean; now: number }) => {
    try {
      return limiter.check({ ...limits, clientId, username, now, isValid: () => isValid });
    } catch {
      return 'locked';
    }
  };

  return { attempt };
}

describe('login limiter', () => {
  test('a client that fails too often is locked whatever the account, longer the second time', () => {
    const { attempt } = setup();
    const fail = (now: number) => [1, 2, 3].map(offset => attempt({ now: now + offset, username: `user-${offset}` }));

    expect(fail(0)).to.eql([false, false, false]);
    expect(attempt({ now: 14 * MINUTE, isValid: true })).to.eql('locked');
    expect(attempt({ now: 14 * MINUTE, clientId: 'b', isValid: true })).to.eql(true);

    expect(fail(16 * MINUTE)).to.eql([false, false, false]);
    expect(attempt({ now: 45 * MINUTE, isValid: true })).to.eql('locked');
    expect(attempt({ now: 47 * MINUTE, isValid: true })).to.eql(true);
  });

  test('guessing slowly ends up locked too', () => {
    const { attempt } = setup();
    const results = Array.from({ length: 16 }, (_, index) => attempt({ now: index * 2 * MINUTE }));

    expect(results.indexOf('locked')).to.eql(15);
  });

  test('an account attacked from many addresses only accepts those that already logged in', () => {
    const { attempt } = setup();
    expect(attempt({ now: 0, clientId: 'home', isValid: true })).to.eql(true);

    for (let index = 0; index < 30; index++) {
      attempt({ now: index, clientId: `bot-${index}` });
    }

    expect(attempt({ now: MINUTE, clientId: 'new', isValid: true })).to.eql('locked');
    expect(attempt({ now: MINUTE, clientId: 'home', isValid: true })).to.eql(true);
    expect(attempt({ now: MINUTE, clientId: 'new', username: 'alice', isValid: true })).to.eql(true);
    expect(attempt({ now: 62 * MINUTE, clientId: 'new', isValid: true })).to.eql(true);
  });
});
