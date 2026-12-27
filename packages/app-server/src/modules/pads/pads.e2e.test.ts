import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { createServer } from '../app/server';
import { createMemoryStorage } from '../storage/factories/memory.storage';
import { createPadRepository } from './pads.repository';
import { deleteExpiredPads } from './pads.usecases';

const TOKEN_A = 'a'.repeat(43);
const TOKEN_B = 'b'.repeat(43);
// As derived by the browser from the password of an account
const toCredentials = (password: string) => ({ salt: 'a'.repeat(22), token: createHash('sha256').update(password).digest('base64url') });
const encryptionA = { salt: 'salt', token: TOKEN_A, sealedKey: 'sealed' };

function setup({ isAdminConfigured = true }: { isAdminConfigured?: boolean } = {}) {
  const { storage } = createMemoryStorage();
  const { storage: padStorage } = createMemoryStorage();
  const { app } = createServer({
    storageFactory: () => ({ storage }),
    notepad: { storage: padStorage, setupCode: 'the-code' },
  });

  const call = async (method: string, path: string, { body, headers = {}, ip }: { body?: unknown; headers?: Record<string, string>; ip?: string } = {}) => {
    const response = await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, { incoming: { socket: { remoteAddress: ip } } });
    return { status: response.status, data: await response.json() as any };
  };

  const configureAdmin = (setupCode = 'the-code') => call('POST', '/api/admin/setup', {
    body: { setupCode, username: 'Boss', salt: 'admin-salt', token: TOKEN_B, publicKey: 'public', wrappedPrivateKey: 'iv:wrapped' },
  });

  const write = (overrides: Record<string, unknown> = {}, token?: string) => call('PUT', '/api/pads/todo', {
    body: { content: 'hello', encryption: null, ttlInSeconds: null, baseVersion: 0, ...overrides },
    headers: token ? { 'X-Pad-Token': token } : {},
  });

  const loginAsAdmin = async () => {
    await configureAdmin();
    const { data: { sessionToken } } = await call('POST', '/api/auth/login', { body: { username: 'boss', token: TOKEN_B } });
    return { headers: { 'X-Admin-Token': sessionToken as string } };
  };

  const create = (name: string, options: { ip?: string; headers?: Record<string, string> } = {}) => call('PUT', `/api/pads/${name}`, {
    body: { content: `content of ${name}`, encryption: null, ttlInSeconds: null, baseVersion: 0 },
    ...options,
  });

  return { app, call, write, create, configureAdmin, loginAsAdmin, padStorage, ready: isAdminConfigured ? configureAdmin() : Promise.resolve() };
}

describe('pads e2e', () => {
  test('an open pad can be written, read and polled by anyone knowing its name', async () => {
    const { call, write } = setup();

    expect((await call('GET', '/api/pads/todo')).data).to.eql({ pad: null });
    const { data: { version } } = await write();

    expect((await call('GET', '/api/pads/todo')).data.pad).to.eql({ isEncrypted: false, version, ttlInSeconds: null, readId: null, expirationDate: null, content: 'hello' });
    expect((await call('GET', `/api/pads/todo?since=${version}`)).data.pad).to.eql({ isEncrypted: false, version, ttlInSeconds: null, readId: null, expirationDate: null });
  });

  test('writing from an outdated version is a conflict', async () => {
    const { write } = setup();
    const { data: { version } } = await write();

    expect((await write({ baseVersion: version })).status).to.eql(200);
    expect((await write({ baseVersion: version })).data.error.code).to.eql('pad.conflict');
    expect((await write()).data.error.code).to.eql('pad.conflict');
  });

  test('concurrent writes from the same version cannot overwrite each other', async () => {
    const { write } = setup();
    const statuses = await Promise.all([write(), write(), write()]).then(results => results.map(({ status }) => status));

    expect(statuses.sort()).to.eql([200, 409, 409]);
  });

  test('without the password a protected pad cannot be read, overwritten nor deleted', async () => {
    const { call, write, ready } = setup();
    await ready;
    const { data: { version } } = await write({ content: 'iv:cipher', encryption: encryptionA });

    expect((await call('GET', '/api/pads/todo')).data.pad).to.eql({ isEncrypted: true, salt: 'salt' });
    expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_B } })).status).to.eql(401);
    expect((await write({ baseVersion: version })).status).to.eql(401);
    expect((await call('DELETE', '/api/pads/todo')).status).to.eql(401);

    expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_A } })).data.pad.content).to.eql('iv:cipher');
  });

  test('changing the password locks out the previous one', async () => {
    const { call, write, ready } = setup();
    await ready;
    const { data: { version } } = await write({ content: 'iv:cipher', encryption: encryptionA });

    expect((await write({ content: 'iv:other', encryption: { ...encryptionA, token: TOKEN_B }, baseVersion: version }, TOKEN_A)).status).to.eql(200);
    expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_A } })).status).to.eql(401);
  });

  test('saving with an unchanged encryption keeps the password and its sealed copy', async () => {
    const { call, write, ready, loginAsAdmin } = setup();
    await ready;
    const { data: { version } } = await write({ content: 'iv:cipher', encryption: encryptionA });

    expect((await write({ content: 'iv:edited', encryption: 'unchanged', baseVersion: version }, TOKEN_A)).status).to.eql(200);
    expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_A } })).data.pad.content).to.eql('iv:edited');
    expect((await call('GET', '/api/admin/pads/todo/key', await loginAsAdmin())).data).to.eql({ sealedKey: 'sealed' });
  });

  test('an open pad has no encryption to keep unchanged', async () => {
    const { write } = setup();
    const { data: { version } } = await write();

    expect((await write({ content: 'iv:cipher', encryption: 'unchanged', baseVersion: version })).status).to.eql(409);
  });

  test('plain text cannot be stored by mistake as the content of a protected pad', async () => {
    const { write, ready } = setup();
    await ready;

    expect((await write({ content: 'my secret', encryption: encryptionA })).status).to.eql(400);
  });

  test('password guessing is rate limited', async () => {
    const { call, write, ready } = setup();
    await ready;
    await write({ content: 'iv:cipher', encryption: encryptionA });

    for (let i = 0; i < 10; i++) {
      expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_B } })).status).to.eql(401);
    }

    expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_A } })).status).to.eql(429);
  });

  test('a pad cannot be protected before the admin is configured', async () => {
    const { write } = setup({ isAdminConfigured: false });

    expect((await write({ content: 'iv:cipher', encryption: encryptionA })).data.error.code).to.eql('admin.not_configured');
  });

  describe('accounts', () => {
    const account = { username: '小明', ...toCredentials('user password') };

    async function setupWithUser() {
      const instance = setup();
      const asAdmin = await instance.loginAsAdmin();
      await instance.call('PUT', '/api/admin/settings', { body: { creationAccess: 'users' }, ...asAdmin });
      await instance.call('POST', '/api/admin/users', { body: account, ...asAdmin });
      const login = async ({ username, token }: { username: string; token: string } = account) => instance.call('POST', '/api/auth/login', { body: { username, token } });
      const asUser = async () => ({ headers: { Authorization: `Bearer ${(await login()).data.sessionToken}` } });

      return { ...instance, asAdmin, login, asUser };
    }

    test('when an account is required, only logged in users and the admin create pads and shares', async () => {
      const { call, create, asAdmin, asUser } = await setupWithUser();
      const user = await asUser();
      const share = { payload: 'x', deleteAfterReading: false, ttlInSeconds: 600, encryptionAlgorithm: 'aes-256-gcm', serializationFormat: 'cbor-array' };

      expect((await create('visitor')).data.error.code).to.eql('auth.unauthorized');
      expect((await create('visitor', { headers: { Authorization: 'Bearer wrong' } })).status).to.eql(401);
      expect((await call('POST', '/api/notes', { body: share })).status).to.eql(401);

      expect((await create('by-user', user)).status).to.eql(200);
      expect((await create('by-admin', asAdmin)).status).to.eql(200);
      expect((await call('POST', '/api/notes', { body: share, ...user })).status).to.eql(200);
      // Existing pads stay readable
      expect((await call('GET', '/api/pads/by-user')).data.pad.content).to.eql('content of by-user');
    });

    test('an account gives no access to the admin routes, even when notes are reserved to the admin', async () => {
      const { call, create, asAdmin, asUser } = await setupWithUser();
      const user = await asUser();
      const token = user.headers.Authorization.replace('Bearer ', '');

      expect((await call('GET', '/api/admin/users', user)).status).to.eql(401);
      expect((await call('GET', '/api/admin/users', { headers: { 'X-Admin-Token': token } })).status).to.eql(401);

      await call('PUT', '/api/admin/settings', { body: { creationAccess: 'admin' }, ...asAdmin });
      expect((await create('by-user', user)).data.error.code).to.eql('creation.restricted');
    });

    test('changing the password of an account, deleting it or logging out closes its sessions', async () => {
      const { call, create, asAdmin, login, asUser } = await setupWithUser();
      const path = `/api/admin/users/${encodeURIComponent(account.username)}`;

      const beforeChange = await asUser();
      expect((await call('PUT', `${path}/password`, { body: toCredentials('new password'), ...asAdmin })).status).to.eql(200);
      expect((await create('one', beforeChange)).status).to.eql(401);
      expect((await login()).status).to.eql(401);

      const session = await login({ ...account, ...toCredentials('new password') });
      const headers = { Authorization: `Bearer ${session.data.sessionToken}` };
      expect((await create('two', { headers })).status).to.eql(200);
      await call('POST', '/api/auth/logout', { headers });
      expect((await create('three', { headers })).status).to.eql(401);

      const other = await login({ ...account, ...toCredentials('new password') });
      await call('DELETE', path, asAdmin);
      expect((await create('four', { headers: { Authorization: `Bearer ${other.data.sessionToken}` } })).status).to.eql(401);
      expect((await login({ ...account, ...toCredentials('new password') })).status).to.eql(401);
      expect((await call('PUT', `${path}/password`, { body: toCredentials('new password'), ...asAdmin })).status).to.eql(404);
    });

    test('the admin lists the accounts without their password hash, and names are unique whatever the case', async () => {
      const { call, asAdmin, login } = await setupWithUser();
      const add = async (username: string) => call('POST', '/api/admin/users', { body: { ...account, username }, ...asAdmin });

      expect((await add('Bob')).status).to.eql(200);
      expect((await add('bob')).data.error.code).to.eql('user.already_exists');
      expect((await add('a b')).status).to.eql(400);
      expect((await login({ ...account, username: 'BOB' })).data.username).to.eql('Bob');

      const { data: { users } } = await call('GET', '/api/admin/users', asAdmin);
      expect(users.map((user: object) => Object.keys(user).sort())).to.eql([['createdAt', 'isPasswordMissing', 'lastLoginAt', 'username'], ['createdAt', 'isPasswordMissing', 'lastLoginAt', 'username']]);
      expect(users.map((user: any) => [user.username, user.lastLoginAt !== null])).to.eql([['小明', false], ['Bob', true]]);
    });

    test('guessing the password of an account is limited', async () => {
      const { login } = await setupWithUser();
      const statuses: number[] = [];

      for (let i = 0; i < 11; i++) {
        statuses.push((await login({ ...account, ...toCredentials('wrong') })).status);
      }

      expect(statuses.indexOf(429)).to.eql(10);
      expect((await login()).status).to.eql(429);
    });
  });

  test('names used by the app or by one-time notes are not pads, and pads are not reachable as notes', async () => {
    const { call, write } = setup();
    await write();

    for (const name of ['admin', 'login', 'share', '01jcfx5rcgj0kvz2v7hy0k0v8y', 'a.b', 'x'.repeat(65)]) {
      expect((await call('GET', `/api/pads/${name}`)).status).to.eql(404);
    }

    expect((await call('GET', '/api/notes/pads:todo')).status).to.eql(404);
    expect((await call('GET', '/api/notes/todo')).status).to.eql(404);
  });

  test('too large contents are rejected', async () => {
    const { call, write, loginAsAdmin } = setup();
    await call('PUT', '/api/admin/settings', { ...await loginAsAdmin(), body: { maxContentLength: 1000 } });

    expect((await write({ content: 'a'.repeat(1001) })).status).to.eql(413);
    expect((await write({ content: 'a'.repeat(50_000) })).status).to.eql(413);
  });

  test('expired pads are not served and get deleted by the task', async () => {
    const { call, write, padStorage } = setup();
    await write({ ttlInSeconds: 3600 });

    const padRepository = createPadRepository({ storage: padStorage });
    const inTwoHours = new Date(Date.now() + 2 * 3600 * 1000);

    expect(await padRepository.getPad({ name: 'todo', now: inTwoHours })).to.eql({ pad: null });
    expect(await deleteExpiredPads({ padRepository })).to.eql({ padCount: 1, expiredPadCount: 0 });
    expect(await deleteExpiredPads({ padRepository, now: inTwoHours })).to.eql({ padCount: 1, expiredPadCount: 1 });
    expect((await call('GET', '/api/pads/todo')).data).to.eql({ pad: null });
  });

  test('open pads can be used from the command line, protected ones cannot', async () => {
    const { app, write, call, ready } = setup();
    await ready;
    const curl = (init: RequestInit = {}) => app.request('/todo', { ...init, headers: { 'User-Agent': 'curl/8', 'Content-Type': 'application/x-www-form-urlencoded' } });

    expect((await curl({ method: 'POST', body: 'a=b & c\nd' })).status).to.eql(204);
    expect(await (await curl()).text()).to.eql('a=b & c\nd');
    await curl({ method: 'POST', body: 'text=hello+you' });
    expect(await (await curl()).text()).to.eql('hello you');
    await curl({ method: 'POST', body: '' });
    expect((await curl()).status).to.eql(404);

    await write({ content: 'iv:cipher', encryption: encryptionA });
    expect((await curl()).status).to.eql(403);
    expect((await curl({ method: 'POST', body: 'overwritten' })).status).to.eql(401);
    expect((await call('GET', '/api/pads/todo', { headers: { 'X-Pad-Token': TOKEN_A } })).data.pad.content).to.eql('iv:cipher');
  });
});

describe('admin e2e', () => {
  test('the admin is configured once, with the setup code', async () => {
    const { call, configureAdmin } = setup({ isAdminConfigured: false });

    expect((await configureAdmin('wrong')).data.error.code).to.eql('admin.wrong_setup_code');
    expect((await call('GET', '/api/admin/status')).data).to.eql({ isConfigured: false });
    expect((await configureAdmin()).status).to.eql(200);
    expect((await configureAdmin()).data.error.code).to.eql('admin.already_configured');
    expect((await call('GET', '/api/admin/status')).data).to.eql({ isConfigured: true, publicKey: 'public' });
  });

  test('the username of the admin is reserved, and can be changed', async () => {
    const { call, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    const getIsAdmin = async (username: string) => (await call('POST', '/api/auth/login', { body: { username, token: TOKEN_B } })).data.role === 'admin';
    const createUser = (username: string) => call('POST', '/api/admin/users', { ...asAdmin, body: { username, ...toCredentials('a password') } });
    const rename = (username: string) => call('PUT', '/api/admin/username', { ...asAdmin, body: { username } });

    expect([await getIsAdmin('boss'), await getIsAdmin('alice')]).to.eql([true, false]);
    expect((await createUser('BOSS')).status).to.eql(409);
    expect((await createUser('alice')).status).to.eql(200);
    expect((await rename('Alice')).status).to.eql(409);
    expect((await rename('chief')).status).to.eql(200);
    expect([await getIsAdmin('boss'), await getIsAdmin('chief')]).to.eql([false, true]);
  });

  test('nothing tells which username is the one of the admin, nor which accounts exist', async () => {
    const { call, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    await call('POST', '/api/admin/users', { ...asAdmin, body: { username: 'alice', ...toCredentials('a password') } });
    const getSalt = async (username: string) => (await call('POST', '/api/auth/salt', { body: { username } })).data.salt;
    const { token } = toCredentials('wrong');
    const { token: userToken } = toCredentials('a password');

    const answers = await Promise.all(['boss', 'alice', 'nobody'].map(async username => call('POST', '/api/auth/login', { body: { username, token } })));
    expect(answers[1]).to.eql(answers[0]);
    expect(answers[2]).to.eql(answers[0]);

    expect(await getSalt('nobody')).to.match(/^[\w-]{22}$/);
    expect(await getSalt(' Nobody')).to.eql(await getSalt('nobody'));
    expect(await getSalt('nobody')).not.to.eql(await getSalt('somebody'));
    expect(await getSalt('boss')).to.eql('admin-salt');

    // Where only the admin can log in, the right password of a user looks wrong
    const { status } = await call('POST', '/api/auth/login', { body: { username: 'alice', token: userToken, isAdminOnly: true } });
    expect(status).to.eql(401);
  });

  test('the admin can delete what expired without waiting', async () => {
    const { call, write, loginAsAdmin, padStorage } = setup();
    const asAdmin = await loginAsAdmin();
    await write({ ttlInSeconds: 3600 });
    const cleanUp = async () => (await call('POST', '/api/admin/cleanup', asAdmin)).data;
    expect(await cleanUp()).to.eql({ padCount: 0, shareCount: 0 });

    const key = (await padStorage.getKeys()).find(key => key.endsWith('todo'))!;
    await padStorage.setItem(key, { ...await padStorage.getItem<object>(key), expirationDate: '2020-01-01T00:00:00.000Z' });
    expect(await cleanUp()).to.eql({ padCount: 1, shareCount: 0 });
  });

  test('the admin routes require the admin token', async () => {
    const { call, write, ready } = setup();
    await ready;
    await write();

    for (const [method, path] of [['GET', 'pads'], ['GET', 'access'], ['PUT', 'settings'], ['POST', 'bans'], ['DELETE', 'bans'], ['POST', 'logout'], ['GET', 'pads/todo/key'], ['DELETE', 'pads/todo'], ['GET', 'shares'], ['DELETE', 'shares/x']] as const) {
      expect((await call(method, `/api/admin/${path}`)).status).to.eql(401);
      // The password token only opens sessions
      expect((await call(method, `/api/admin/${path}`, { headers: { 'X-Admin-Token': TOKEN_B } })).status).to.eql(401);
    }
  });

  test('the admin can list pads, get the sealed key of a protected pad and delete it', async () => {
    const { call, write, ready, loginAsAdmin } = setup();
    await ready;
    const asAdmin = await loginAsAdmin();
    await write({ content: 'iv:cipher', encryption: encryptionA, encryptedPreview: 'iv:preview' });

    const { data: { pads } } = await call('GET', '/api/admin/pads', asAdmin);
    expect(pads).toMatchObject([{ name: 'todo', isEncrypted: true, size: 9, expirationDate: null, preview: 'iv:preview', sealedKey: 'sealed', salt: 'salt' }]);

    expect((await call('GET', '/api/admin/pads/todo/key', asAdmin)).data).to.eql({ sealedKey: 'sealed' });
    expect((await call('DELETE', '/api/admin/pads/todo', asAdmin)).status).to.eql(200);
    expect((await call('GET', '/api/admin/pads', asAdmin)).data.pads).to.eql([]);
  });

  test('the admin sees the metadata of one-time shares but not their content', async () => {
    const { call, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    const { data: { noteId } } = await call('POST', '/api/notes', {
      body: { payload: 'secret-payload', deleteAfterReading: true, ttlInSeconds: 600, encryptionAlgorithm: 'aes-256-gcm', serializationFormat: 'cbor-array' },
    });

    const { data } = await call('GET', '/api/admin/shares', asAdmin);
    expect(data.shares).toMatchObject([{ noteId, deleteAfterReading: true }]);
    expect(JSON.stringify(data)).not.toContain('secret-payload');
  });

  test('a pad can expire at a chosen date, which later changes do not postpone', async () => {
    const { app, call, write, ready } = setup();
    await ready;
    const expirationDate = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const getExpirationDate = async () => (await call('GET', '/api/pads/todo')).data.pad.expirationDate;

    expect((await write({ expirationDate: '2020-01-01T00:00:00.000Z' })).data.error.code).to.eql('pad.invalid_expiration');

    const { data: { version } } = await write({ expirationDate });
    expect(await getExpirationDate()).to.eql(expirationDate);

    await app.request('/todo', { method: 'POST', body: 'from the command line' });
    expect(await getExpirationDate()).to.eql(expirationDate);

    const { data: { pad } } = await call('GET', '/api/pads/todo');
    expect(pad.version).to.be.greaterThan(version);
    await write({ expirationDate: null, baseVersion: pad.version });
    expect(await getExpirationDate()).to.eql(null);
  });

  test('a session ends when logging out', async () => {
    const { call, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();

    expect((await call('GET', '/api/admin/pads', asAdmin)).status).to.eql(200);
    await call('POST', '/api/admin/logout', asAdmin);
    expect((await call('GET', '/api/admin/pads', asAdmin)).status).to.eql(401);
  });

  test('guessing the admin password is rate limited', async () => {
    const { call, ready } = setup();
    await ready;
    const login = (token: string) => call('POST', '/api/auth/login', { body: { username: 'boss', token }, ip: '203.0.113.7' });

    for (let i = 0; i < 10; i++) {
      expect((await login(TOKEN_A)).status).to.eql(401);
    }

    expect((await login(TOKEN_B)).status).to.eql(429);
  });

  test('the pads are listed by page with the beginning of the open ones, and can be searched', async () => {
    const { call, create, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();

    for (let i = 0; i < 60; i++) {
      await create(`pad-${i}`);
    }

    const { data } = await call('GET', '/api/admin/pads?page=2', asAdmin);
    expect(data.total).to.eql(60);
    expect(data.pads).to.have.length(10);

    const { data: { pads } } = await call('GET', '/api/admin/pads?search=PAD-42', asAdmin);
    expect(pads).toMatchObject([{ name: 'pad-42', preview: 'content of pad-42' }]);
  });

  test('the admin sees which IP created which pads, IPv6 being grouped by network', async () => {
    const { call, create, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    await create('a', { ip: '::ffff:203.0.113.7' });
    await create('b', { ip: '2001:db8:1:2::1' });
    await create('c', { ip: '2001:db8:1:2::2' });

    const { data: { creators } } = await call('GET', '/api/admin/access', asAdmin);
    expect(creators).toMatchObject([{ range: '2001:db8:1:2::/64', padCount: 2, isBanned: false }, { range: '203.0.113.7', padCount: 1 }]);

    const { data: { pads } } = await call('GET', `/api/admin/pads?range=${encodeURIComponent('2001:db8:1:2::/64')}`, asAdmin);
    expect(pads.map(({ name }: { name: string }) => name).sort()).to.eql(['b', 'c']);
  });

  test('a banned IP can still edit pads but not create pads nor one-time shares, until the ban is lifted', async () => {
    const { app, call, create, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    const ip = '203.0.113.7';
    const { data: { version } } = await create('existing', { ip });

    expect((await call('POST', '/api/admin/bans', { ...asAdmin, body: { range: 'nonsense', durationMinutes: null } })).status).to.eql(400);
    expect((await call('POST', '/api/admin/bans', { ...asAdmin, body: { range: '203.0.113.0/24', durationMinutes: null } })).data).to.eql({ range: '203.0.113.0/24' });

    expect((await create('new', { ip })).data.error.code).to.eql('ip.banned');
    expect((await app.request('/cli', { method: 'POST', body: 'hello' }, { incoming: { socket: { remoteAddress: ip } } })).status).to.eql(403);
    expect((await call('POST', '/api/notes', { ip, body: {} })).data.error.code).to.eql('ip.banned');
    expect((await call('PUT', '/api/pads/existing', { ip, body: { content: 'edited', encryption: null, ttlInSeconds: null, baseVersion: version } })).status).to.eql(200);
    expect((await create('by-admin', { ip, ...asAdmin })).status).to.eql(200);

    await call('DELETE', `/api/admin/bans?range=${encodeURIComponent('203.0.113.0/24')}`, asAdmin);
    expect((await create('new', { ip })).status).to.eql(200);
  });

  test('creating too many pads bans the IP according to the settings', async () => {
    const { call, create, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    const { data: { settings } } = await call('GET', '/api/admin/access', asAdmin);
    expect((await call('PUT', '/api/admin/settings', { ...asAdmin, body: { ...settings, autoBanMaxCreations: 2 } })).status).to.eql(200);

    const statuses = [];
    for (const name of ['a', 'b', 'c', 'd']) {
      statuses.push((await create(name, { ip: '203.0.113.7' })).status);
    }

    expect(statuses).to.eql([200, 200, 403, 403]);
    expect((await call('GET', '/api/admin/access', asAdmin)).data.bans).toMatchObject([{ range: '203.0.113.7', reason: 'auto' }]);
  });

  test('the client IP given by a proxy is only trusted from the local network', async () => {
    const getIp = async ({ forwardedFor, ip }: { forwardedFor?: string; ip: string }) => {
      const { call, loginAsAdmin } = setup();
      const { headers } = await loginAsAdmin();
      const { data } = await call('GET', '/api/admin/access', { ip, headers: { ...headers, ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {}) } });
      return data.clientIp;
    };

    expect(await getIp({ ip: '127.0.0.1' })).to.eql('127.0.0.1');
    expect(await getIp({ ip: '127.0.0.1', forwardedFor: '1.1.1.1, 203.0.113.7' })).to.eql('203.0.113.7');
    expect(await getIp({ ip: '198.51.100.9', forwardedFor: '1.1.1.1, 203.0.113.7' })).to.eql('198.51.100.9');
  });

  describe('settings', () => {
    const setupWithSettings = async (settings: Record<string, unknown>) => {
      const context = setup();
      const asAdmin = await context.loginAsAdmin();
      const changeSettings = async (changes: Record<string, unknown>) => context.call('PUT', '/api/admin/settings', { ...asAdmin, body: changes });
      expect((await changeSettings(settings)).status).to.eql(200);
      return { ...context, asAdmin, changeSettings };
    };

    const share = { payload: 'secret-payload', deleteAfterReading: false, ttlInSeconds: 600, encryptionAlgorithm: 'aes-256-gcm', serializationFormat: 'cbor-array' };

    test('the admin limits the size of the shares, and can require an expiration', async () => {
      const { call } = await setupWithSettings({ maxShareSizeMb: 1, isShareNoExpirationAllowed: false });

      expect((await call('POST', '/api/notes', { body: share })).status).to.eql(200);
      expect((await call('POST', '/api/notes', { body: { ...share, ttlInSeconds: undefined } })).data.error.code).to.eql('note.expiration_delay_required');
      expect((await call('POST', '/api/notes', { body: { ...share, payload: 'a'.repeat(1024 * 1024 + 1) } })).status).to.eql(413);
    });

    test('a change only affects the given settings, and invalid ones are refused', async () => {
      const { call, asAdmin, changeSettings } = await setupWithSettings({ siteName: 'My notes' });

      expect((await changeSettings({ editorFontSize: 1000 })).status).to.eql(400);
      expect((await changeSettings({ homePadName: 'admin' })).status).to.eql(400);
      expect((await changeSettings({ allowedIpRanges: ['nonsense'] })).data.error.code).to.eql('ip.invalid_range');
      expect((await changeSettings({ allowedIpRanges: ['2001:db8:1:2::9', '203.0.113.7'] })).data.settings.allowedIpRanges).to.eql(['2001:db8:1:2::/64', '203.0.113.7']);

      const { data: { settings } } = await call('GET', '/api/admin/access', asAdmin);
      expect(settings).toMatchObject({ siteName: 'My notes', editorFontSize: 16 });
    });

    test('when only the admin creates notes, the others can still edit the existing ones', async () => {
      const { app, call, create, write, asAdmin } = await setupWithSettings({ creationAccess: 'admin' });

      expect((await create('new')).data.error.code).to.eql('creation.restricted');
      expect((await app.request('/new', { method: 'POST', body: 'hello' })).status).to.eql(403);
      expect((await call('POST', '/api/notes', { body: share })).data.error.code).to.eql('creation.restricted');

      const { data: { version } } = await create('todo', asAdmin);
      expect((await write({ baseVersion: version })).status).to.eql(200);
      expect((await call('POST', '/api/notes', { ...asAdmin, body: share })).status).to.eql(200);
    });

    test('when passwords are required, new pads must have one and it cannot be removed', async () => {
      const { app, create, write, changeSettings } = await setupWithSettings({});
      const { data: { version: openVersion } } = await create('open');
      await changeSettings({ isPasswordRequired: true });

      expect((await write()).data.error.code).to.eql('pad.password_required');
      expect((await app.request('/todo', { method: 'POST', body: 'hello' })).status).to.eql(403);
      expect((await app.request('/open', { method: 'POST', body: 'still editable' })).status).to.eql(204);
      expect(openVersion).to.be.greaterThan(0);

      const { data: { version } } = await write({ content: 'iv:cipher', encryption: encryptionA });
      expect((await write({ baseVersion: version }, TOKEN_A)).data.error.code).to.eql('pad.password_required');
    });

    test('the access of banned clients to the existing pads can be restricted', async () => {
      const { app, call, create, write, asAdmin, changeSettings } = await setupWithSettings({ bannedIpAccess: 'read' });
      const ip = '203.0.113.7';
      const { data: { version } } = await create('todo');
      await call('POST', '/api/admin/bans', { ...asAdmin, body: { range: ip, durationMinutes: null } });
      const edit = (headers = {}) => call('PUT', '/api/pads/todo', { ip, headers, body: { content: 'edited', encryption: null, ttlInSeconds: null, baseVersion: version } });

      expect((await call('GET', '/api/pads/todo', { ip })).status).to.eql(200);
      expect((await edit()).data.error.code).to.eql('ip.banned');
      expect((await call('DELETE', '/api/pads/todo', { ip })).status).to.eql(403);

      await changeSettings({ bannedIpAccess: 'none' });
      expect((await call('GET', '/api/pads/todo', { ip })).data.error.code).to.eql('ip.banned');
      expect((await app.request('/todo?raw', {}, { incoming: { socket: { remoteAddress: ip } } })).status).to.eql(403);
      expect((await call('GET', '/api/notes/01HF7YAT31JZHS3BRGY2T8XJ8Z', { ip })).status).to.eql(403);
      expect((await edit(asAdmin.headers)).status).to.eql(200);
      expect((await write({ baseVersion: version })).data.error.code).to.eql('pad.conflict');
    });

    test('the number of password attempts is configurable', async () => {
      const { call, write } = await setupWithSettings({ maxFailedAttempts: 3 });
      await write({ content: 'iv:cipher', encryption: encryptionA });
      const statuses: number[] = [];

      for (let i = 0; i < 4; i++) {
        statuses.push((await call('GET', '/api/pads/todo', { ip: '203.0.113.7', headers: { 'X-Pad-Token': TOKEN_B } })).status);
      }

      expect(statuses.indexOf(429)).to.eql(3);
    });

    test('the pads written from the command line get the default expiration, and the length limit applies', async () => {
      const { app, call } = await setupWithSettings({ defaultTtlDays: 2, maxContentLength: 1000 });

      expect((await app.request('/todo', { method: 'POST', body: 'hello' })).status).to.eql(204);
      expect((await call('GET', '/api/pads/todo')).data.pad.ttlInSeconds).to.eql(2 * 86400);
      expect((await app.request('/todo', { method: 'POST', body: 'x'.repeat(1001) })).status).to.eql(413);
    });

    test('the page size, order and preview length of the list are configurable', async () => {
      const { call, create, asAdmin } = await setupWithSettings({ adminPageSize: 10, adminSort: 'name', previewLength: 10 });

      for (let i = 12; i > 0; i--) {
        await create(`pad-${i}`);
      }

      const { data: { pads, total, pageSize } } = await call('GET', '/api/admin/pads', asAdmin);
      expect({ total, pageSize }).to.eql({ total: 12, pageSize: 10 });
      expect(pads.map(({ name }: { name: string }) => name).slice(0, 3)).to.eql(['pad-1', 'pad-2', 'pad-3']);
      expect(pads[0].preview).to.eql('content of');
    });

    test('the one-time notes can be disabled, the existing ones stay readable', async () => {
      const { call, changeSettings } = await setupWithSettings({});
      const { data: { noteId } } = await call('POST', '/api/notes', { body: share });
      await changeSettings({ isSharingEnabled: false });

      expect((await call('POST', '/api/notes', { body: share })).data.error.code).to.eql('note.sharing_disabled');
      expect((await call('GET', `/api/notes/${noteId}`)).status).to.eql(200);
    });

    test('the icon of the site can be changed and removed, only by a PNG', async () => {
      const { app, call, asAdmin } = await setupWithSettings({ siteName: 'My notes' });
      const png = 'iVBORw0KGgoAAAANSUhEUgAA';
      const getIconStatus = async () => (await app.request('/api/site-icon')).status;

      expect(await getIconStatus()).to.eql(404);
      expect((await call('PUT', '/api/admin/site-icon', { ...asAdmin, body: { png: 'PHN2Zz4=' } })).status).to.eql(400);
      expect((await call('PUT', '/api/admin/site-icon', { ...asAdmin, body: { png } })).status).to.eql(200);
      expect(await getIconStatus()).to.eql(200);
      expect((await call('GET', '/site.webmanifest')).data).toMatchObject({ name: 'My notes', icons: [{ type: 'image/png' }] });

      await call('PUT', '/api/admin/site-icon', { ...asAdmin, body: { png: null } });
      expect(await getIconStatus()).to.eql(404);
    });
  });

  test('changing the admin password requires the current one, keeps the key pair and ends the other sessions', async () => {
    const { call, loginAsAdmin } = setup();
    const asAdmin = await loginAsAdmin();
    const change = (currentToken: string) => call('POST', '/api/admin/password', {
      ...asAdmin,
      body: { currentToken, salt: 'new-salt', token: TOKEN_A, wrappedPrivateKey: 'iv:rewrapped' },
    });

    expect((await change(TOKEN_A)).status).to.eql(401);
    const { data: { sessionToken } } = await change(TOKEN_B);

    expect((await call('GET', '/api/admin/pads', asAdmin)).status).to.eql(401);
    expect((await call('GET', '/api/admin/pads', { headers: { 'X-Admin-Token': sessionToken } })).status).to.eql(200);
    expect((await call('GET', '/api/admin/status')).data).to.eql({ isConfigured: true, publicKey: 'public' });
    expect((await call('POST', '/api/auth/login', { body: { username: 'boss', token: TOKEN_B } })).status).to.eql(401);
    expect((await call('POST', '/api/auth/login', { body: { username: 'boss', token: TOKEN_A } })).data.wrappedPrivateKey).to.eql('iv:rewrapped');
  });
});
