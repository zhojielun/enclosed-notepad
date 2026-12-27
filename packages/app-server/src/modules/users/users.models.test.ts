import { describe, expect, test } from 'vitest';
import { extractSessionToken, usernameSchema } from './users.models';

describe('users models', () => {
  test('the session token is read from the Authorization header', () => {
    expect(extractSessionToken({ authorizationHeader: 'Bearer abc-DEF_1' })).to.eql({ sessionToken: 'abc-DEF_1' });

    for (const authorizationHeader of [undefined, '', 'Bearer', 'Bearer ', 'Basic abc']) {
      expect(extractSessionToken({ authorizationHeader })).to.eql({ sessionToken: undefined });
    }
  });

  test('usernames can be names in any language or emails, without spaces nor slashes', () => {
    for (const username of ['bob', '小明', 'me@example.com', 'a.b_c-d']) {
      expect(usernameSchema.safeParse(username).success).to.eql(true);
    }

    for (const username of ['', 'a b', 'a/b', '<b>', 'x'.repeat(65)]) {
      expect(usernameSchema.safeParse(username).success).to.eql(false);
    }
  });
});
