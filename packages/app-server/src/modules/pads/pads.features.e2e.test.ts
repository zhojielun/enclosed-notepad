import { Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { omit } from 'lodash-es';
import { afterEach, describe, expect, test } from 'vitest';
import { createLoginLog } from '../admin/login-log';
import { getConfig } from '../app/config/config';
import { createServer } from '../app/server';
import { createMemoryStorage } from '../storage/factories/memory.storage';
import { createPadHistory, selectVersionToDrop } from './pads.history';
import { createPadRepository } from './pads.repository';
import { sealForAdmin } from './pads.sealing';
import { emptyTrash } from './pads.usecases';

const TOKEN_A = 'a'.repeat(43);
const TOKEN_B = 'b'.repeat(43);
const ADMIN_TOKEN = 'c'.repeat(43);
const encryptionA = { salt: 'salt', token: TOKEN_A, sealedKey: 'sealed' };
const LONG_TEXT = 'a text long enough to be worth keeping once deleted';

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map(async folder => rm(folder, { recursive: true, force: true })));
});

async function setup() {
  const { storage } = createMemoryStorage();
  const { storage: padStorage } = createMemoryStorage();
  const padRepository = createPadRepository({ storage: padStorage });
  const backupsPath = await mkdtemp(join(tmpdir(), 'notepad-test-'));
  folders.push(backupsPath);
  const config = getConfig();
  const { app } = createServer({
    config: { ...config, storage: { ...config.storage, backupsPath } },
    storageFactory: () => ({ storage }),
    notepad: { storage: padStorage, setupCode: 'the-code', padRepository },
  });

  const request = (method: string, path: string, { body, headers = {}, ip }: { body?: string | Uint8Array<ArrayBuffer>; headers?: Record<string, string>; ip?: string } = {}) =>
    app.request(path, { method, headers, body }, { incoming: { socket: { remoteAddress: ip } } });

  const call = async (method: string, path: string, { body, headers = {}, ip }: { body?: unknown; headers?: Record<string, string>; ip?: string } = {}) => {
    const response = await request(method, path, { ip, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() as any };
  };

  const { publicKey, privateKey } = await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
  const spki = Buffer.from(await webcrypto.subtle.exportKey('spki', publicKey)).toString('base64url');

  await call('POST', '/api/admin/setup', { body: { setupCode: 'the-code', username: 'Boss', salt: 'admin-salt', token: ADMIN_TOKEN, publicKey: spki, wrappedPrivateKey: 'iv:wrapped' } });
  const login = async () => {
    const { data } = await call('POST', '/api/auth/login', { body: { username: 'boss', token: ADMIN_TOKEN }, ip: '1.1.1.1' });
    return { headers: { 'X-Admin-Token': data.sessionToken as string } };
  };

  const write = async (content: string, { baseVersion = 0, token, ...overrides }: Record<string, unknown> & { token?: string } = {}) => {
    const { status, data } = await call('PUT', '/api/pads/todo', { body: { content, encryption: null, ttlInSeconds: null, baseVersion, ...overrides }, headers: token ? { 'X-Pad-Token': token } : {} });
    expect(status).to.eql(200);
    return data.version as number;
  };

  return { app, call, request, write, login, admin: await login(), privateKey, padStorage, padRepository, spki };
}

async function openSealed({ content, encryption, name, privateKey }: { content: string; encryption: { salt: string; sealedKey: string }; name: string; privateKey: webcrypto.CryptoKey }) {
  const encoder = new TextEncoder();
  const masterKey = await webcrypto.subtle.decrypt({ name: 'RSA-OAEP', label: encoder.encode(name) }, privateKey, Buffer.from(encryption.sealedKey, 'base64url'));
  const base = await webcrypto.subtle.importKey('raw', masterKey, 'HKDF', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: Buffer.from(encryption.salt, 'base64url'), info: encoder.encode('encryption') }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const [iv = '', text = ''] = content.split(':');

  return new TextDecoder().decode(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: Buffer.from(iv, 'base64url'), additionalData: encoder.encode(`pad:${name}`) }, key, Buffer.from(text, 'base64url')));
}

describe('history', () => {
  test('a large deletion keeps the previous text, small edits in a row do not', async () => {
    const { call, write } = await setup();
    const first = await write(LONG_TEXT);
    const second = await write(`${LONG_TEXT}!`, { baseVersion: first });
    expect((await call('GET', '/api/pads/todo/history')).data.versions).to.eql([]);

    await write('', { baseVersion: second });
    const { data: { versions } } = await call('GET', '/api/pads/todo/history');
    expect(versions).toHaveLength(1);
    expect((await call('GET', `/api/pads/todo/history/${versions[0].version}`)).data).to.eql({ content: `${LONG_TEXT}!` });
  });

  test('the text replaced by a restoration can always be found again', async () => {
    const { call, write } = await setup();
    const version = await write('short');
    await write('restored', { baseVersion: version, shouldKeepPrevious: true });

    expect((await call('GET', `/api/pads/todo/history/${version}`)).data).to.eql({ content: 'short' });
  });

  test('once a pad is protected, its open versions are only readable by the admin', async () => {
    const { call, write, admin, privateKey, padStorage } = await setup();
    const first = await write(LONG_TEXT);
    const second = await write('', { baseVersion: first });
    await write('iv:cipher', { baseVersion: second, encryption: encryptionA });

    expect((await call('GET', '/api/pads/todo/history')).status).to.eql(401);
    expect((await call('GET', '/api/pads/todo/history', { headers: { 'X-Pad-Token': TOKEN_A } })).data.versions).to.eql([]);

    for (const key of await padStorage.getKeys()) {
      expect(JSON.stringify(await padStorage.getItem(key))).not.toContain(LONG_TEXT);
    }

    const { data: { versions: [version] } } = await call('GET', '/api/admin/pads/todo/history', admin);
    const { data: { content } } = await call('GET', `/api/admin/pads/todo/history/${version.version}`, admin);
    expect(await openSealed({ content, encryption: version, name: 'todo', privateKey })).to.eql(LONG_TEXT);
  });

  test('the versions of a previous password are not given with the current one, nor once the pad is open', async () => {
    const { call, write } = await setup();
    const first = await write('iv:aaaa', { encryption: encryptionA });
    const second = await write('iv:bbbb', { baseVersion: first, token: TOKEN_A, encryption: { ...encryptionA, token: TOKEN_B }, shouldKeepPrevious: true });
    expect((await call('GET', '/api/pads/todo/history', { headers: { 'X-Pad-Token': TOKEN_B } })).data.versions).to.eql([]);

    await write('now open', { baseVersion: second, token: TOKEN_B, shouldKeepPrevious: true });
    expect((await call('GET', '/api/pads/todo/history')).data.versions).to.eql([]);
    expect((await call('GET', `/api/pads/todo/history/${first}`)).status).to.eql(404);
  });

  test('a content encrypted by the server opens with the admin key only', async () => {
    const { spki, privateKey } = await setup();
    const sealed = sealForAdmin({ content: '你好 👋', name: 'todo', publicKey: spki });

    expect(await openSealed({ ...sealed, name: 'todo', privateKey })).to.eql('你好 👋');
    await expect(openSealed({ ...sealed, name: 'other', privateKey })).rejects.toThrow();
  });

  test('the number of versions is limited, keeping the oldest and the latest ones', async () => {
    const { storage } = createMemoryStorage();
    const history = createPadHistory({ storage });
    const start = Date.UTC(2026, 0, 1);

    for (let index = 0; index < 50; index++) {
      const updatedAt = new Date(start + index * 600_000);
      const pad = { content: `text ${index}`, encryption: null, version: updatedAt.getTime(), createdAt: new Date(start).toISOString(), updatedAt: updatedAt.toISOString(), ttlInSeconds: null, expirationDate: null };
      await history.keep({ name: 'todo', pad, newContent: 'new', maxVersions: 10, now: new Date(updatedAt.getTime() + 600_000) });
    }

    const { versions } = await history.getVersions({ name: 'todo' });
    expect(versions).toHaveLength(10);
    expect(versions[0]!.version).to.eql(start);
    expect(versions.at(-1)!.version).to.eql(start + 49 * 600_000);
    expect(await storage.getKeys('history:')).toHaveLength(10);
  });

  test('with a single version allowed, the latest one is kept', () => {
    const build = (version: number) => ({ version, updatedAt: new Date(version).toISOString(), size: 1, encryption: null });
    const versions = [build(1000), build(2000)];

    expect(selectVersionToDrop({ versions, now: new Date(3000) })).to.eql(versions[0]);
  });
});

describe('trash', () => {
  test('a deleted pad comes back with its password and history', async () => {
    const { call, write, admin } = await setup();
    const first = await write('iv:aaaa', { encryption: encryptionA });
    await write('iv:bbbb', { baseVersion: first, token: TOKEN_A, encryption: 'unchanged', shouldKeepPrevious: true });
    const access = { headers: { 'X-Pad-Token': TOKEN_A } };
    expect((await call('DELETE', '/api/pads/todo', access)).status).to.eql(200);
    expect((await call('GET', '/api/pads/todo')).data).to.eql({ pad: null });

    const { data: { trashedPads: [trashedPad] } } = await call('GET', '/api/admin/trash', admin);
    expect(trashedPad.name).to.eql('todo');
    expect((await call('POST', `/api/admin/trash/${trashedPad.id}/restore`, admin)).data).to.eql({ name: 'todo' });
    expect((await call('GET', '/api/pads/todo', access)).data.pad.content).to.eql('iv:bbbb');
    expect((await call('GET', `/api/pads/todo/history/${first}`, access)).data).to.eql({ content: 'iv:aaaa' });
    expect((await call('GET', '/api/admin/trash', admin)).data.trashedPads).to.eql([]);
  });

  test('a new pad with the same name shows nothing of the deleted one, and is not overwritten', async () => {
    const { call, write, admin } = await setup();
    const first = await write(LONG_TEXT);
    await write('', { baseVersion: first });
    await call('DELETE', '/api/pads/todo');
    await write('new one');

    expect((await call('GET', '/api/pads/todo/history')).data.versions).to.eql([]);
    const { data: { trashedPads: [{ id }] } } = await call('GET', '/api/admin/trash', admin);
    const { status, data } = await call('POST', `/api/admin/trash/${id}/restore`, admin);
    expect([status, data.error.code]).to.eql([409, 'pad.name_taken']);
    expect((await call('GET', '/api/pads/todo')).data.pad.content).to.eql('new one');
  });

  test('what was deleted for long enough disappears entirely', async () => {
    const { call, write, padRepository, padStorage } = await setup();
    const first = await write(LONG_TEXT);
    await write('', { baseVersion: first });
    await call('POST', '/api/pads/todo/read-link');
    await call('DELETE', '/api/pads/todo');

    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
    expect(await emptyTrash({ maxDays: 30, padRepository, now: inDays(29) })).to.eql({ trashedPadCount: 0 });
    expect(await emptyTrash({ maxDays: 30, padRepository, now: inDays(31) })).to.eql({ trashedPadCount: 1 });
    expect((await padStorage.getKeys()).filter(key => /^(?:pads|history|read-links|trash:item)/.test(key))).to.eql([]);
  });

  test('only the admin reaches the trash and the versions of any pad', async () => {
    const { call } = await setup();

    for (const [method, path] of [['GET', '/api/admin/trash'], ['DELETE', '/api/admin/trash'], ['DELETE', '/api/admin/trash/x'], ['POST', '/api/admin/trash/x/restore'], ['GET', '/api/admin/pads/todo/history'], ['GET', '/api/admin/pads/todo/history/1'], ['GET', '/api/admin/logins'], ['POST', '/api/admin/backup'], ['POST', '/api/admin/restore']] as const) {
      expect((await call(method, path)).status).to.eql(401);
    }
  });
});

describe('read-only links', () => {
  test('a link shows the pad without its name nor any way to edit it, until it is removed', async () => {
    const { call, write } = await setup();
    const version = await write('hello');
    const { data: { readId } } = await call('POST', '/api/pads/todo/read-link');
    expect((await call('POST', '/api/pads/todo/read-link')).data).to.eql({ readId });
    expect((await call('GET', `/api/read/${readId}`)).data).to.eql({ pad: { isEncrypted: false, version, content: 'hello' } });
    expect((await call('PUT', `/api/read/${readId}`, { body: {} })).status).to.eql(404);

    await call('DELETE', '/api/pads/todo/read-link');
    expect((await call('GET', `/api/read/${readId}`)).data).to.eql({ pad: null });
  });

  test('making or removing the link of a protected pad needs its password, and changing it removes the link', async () => {
    const { call, write } = await setup();
    const version = await write('iv:aaaa', { encryption: encryptionA });
    const access = { headers: { 'X-Pad-Token': TOKEN_A } };
    expect((await call('POST', '/api/pads/todo/read-link')).status).to.eql(401);
    const { data: { readId } } = await call('POST', '/api/pads/todo/read-link', access);
    expect((await call('DELETE', '/api/pads/todo/read-link')).status).to.eql(401);
    expect((await call('GET', `/api/read/${readId}`)).data.pad).to.eql({ isEncrypted: true, name: 'todo', version, content: 'iv:aaaa' });

    const next = await write('iv:bbbb', { baseVersion: version, token: TOKEN_A, encryption: 'unchanged' });
    expect((await call('GET', `/api/read/${readId}`)).data.pad.content).to.eql('iv:bbbb');
    await write('iv:cccc', { baseVersion: next, token: TOKEN_A, encryption: { ...encryptionA, token: TOKEN_B } });
    expect((await call('GET', `/api/read/${readId}`)).data).to.eql({ pad: null });
  });
});

describe('login log', () => {
  test('the admin sees who logged in and failed, without the names that do not exist', async () => {
    const { call, admin } = await setup();

    for (const username of ['boss', 'boss', 'my secret password']) {
      await call('POST', '/api/auth/login', { body: { username, token: TOKEN_A }, ip: '2.2.2.2' });
    }

    await expect.poll(async () => (await call('GET', '/api/admin/logins', admin)).data.entries.length).to.eql(3);
    const { entries } = (await call('GET', '/api/admin/logins', admin)).data;
    expect(entries.map((entry: any) => omit(entry, 'date'))).to.eql([
      { result: 'failure', username: null, isAdmin: false, ip: '2.2.2.2', isLocked: false, count: 1 },
      { result: 'failure', username: 'Boss', isAdmin: true, ip: '2.2.2.2', isLocked: false, count: 2 },
      { result: 'success', username: 'Boss', isAdmin: true, ip: '1.1.1.1', isLocked: false, count: 1 },
    ]);
  });
});

describe('login log entries', () => {
  const attempt = { result: 'success', username: 'Boss', isAdmin: true, ip: '1.1.1.1', isLocked: false } as const;
  const at = (time: string) => new Date(`2026-01-02T${time}:00.000Z`);

  test('similar logins within an hour are a single entry, also those stored separately before', async () => {
    const { storage } = createMemoryStorage();
    await storage.setItem('admin:login-log', ['09:30', '09:20', '07:00'].map(time => ({ ...attempt, date: at(time).toISOString(), count: 1 })));
    const loginLog = createLoginLog({ storage });
    const list = async () => (await loginLog.getEntries()).entries.map(({ date, ip, result, count }) => [date.slice(11, 16), ip, result, count]);
    expect(await list()).to.eql([['09:30', '1.1.1.1', 'success', 2], ['07:00', '1.1.1.1', 'success', 1]]);

    await loginLog.add({ ...attempt, now: at('10:00') });
    await loginLog.add({ ...attempt, ip: '2.2.2.2', now: at('10:01') });
    await loginLog.add({ ...attempt, result: 'failure', now: at('10:02') });
    await loginLog.add({ ...attempt, now: at('11:30') });
    expect(await list()).to.eql([
      ['11:30', '1.1.1.1', 'success', 1],
      ['10:02', '1.1.1.1', 'failure', 1],
      ['10:01', '2.2.2.2', 'success', 1],
      ['10:00', '1.1.1.1', 'success', 3],
      ['07:00', '1.1.1.1', 'success', 1],
    ]);
  });

  test('the log can be limited to the last hours', async () => {
    const loginLog = createLoginLog({ storage: createMemoryStorage().storage });
    await loginLog.add({ ...attempt, now: at('01:00') });
    await loginLog.add({ ...attempt, now: at('09:30') });
    const count = async (withinHours?: number) => (await loginLog.getEntries({ withinHours, now: at('10:00') })).entries.length;
    expect([await count(1), await count(8), await count(24), await count()]).to.eql([1, 1, 2, 2]);

    const { call, admin } = await setup();
    expect((await call('GET', '/api/admin/logins?withinHours=1', admin)).data.total).to.eql(1);
    expect((await call('GET', '/api/admin/logins?withinHours=0', admin)).status).to.eql(400);
  });
});

describe('long lists of the admin page', () => {
  test('logins, bans and creators come 50 at a time, each entry being on a single page', async () => {
    const { call, admin } = await setup();

    for (let i = 1; i <= 60; i++) {
      const ip = `198.51.100.${i}`;
      expect((await call('PUT', `/api/pads/pad-${i}`, { ip, body: { content: 'text', encryption: null, ttlInSeconds: null, baseVersion: 0 } })).status).to.eql(200);
      await call('POST', '/api/auth/login', { ip, body: { username: `nobody-${i}`, token: TOKEN_A } });
      expect((await call('POST', '/api/admin/bans', { ...admin, body: { range: `203.0.113.${i}`, durationMinutes: null } })).status).to.eql(200);
    }

    const get = async (path: string) => (await call('GET', path, admin)).data;

    // The login of the admin is there too
    await expect.poll(async () => (await get('/api/admin/logins')).total).to.eql(61);
    const logins = [await get('/api/admin/logins'), await get('/api/admin/logins?page=2'), await get('/api/admin/logins?page=3')];
    expect(logins.map(({ entries }) => entries.length)).to.eql([50, 11, 0]);
    expect(logins[0].pageSize).to.eql(50);
    expect(logins[0].entries[0].ip).to.eql('198.51.100.60');
    expect(new Set(logins.flatMap(({ entries }) => entries.map(({ ip }: any) => ip))).size).to.eql(61);

    // Each list has its own page
    const first = await get('/api/admin/access');
    const second = await get('/api/admin/access?bansPage=2');
    const third = await get('/api/admin/access?creatorsPage=2');
    expect([first, second, third].map(({ bans, creators }) => [bans.length, creators.length])).to.eql([[50, 50], [10, 50], [50, 10]]);
    expect([first.banCount, first.creatorCount, first.pageSize]).to.eql([60, 60, 50]);
    expect(new Set([...first.bans, ...second.bans].map(({ range }: any) => range)).size).to.eql(60);
    expect(new Set([...first.creators, ...third.creators].map(({ range }: any) => range)).size).to.eql(60);

    for (const path of ['/api/admin/logins?page=0', '/api/admin/access?bansPage=x', '/api/admin/access?creatorsPage=-1']) {
      expect((await call('GET', path, admin)).status).to.eql(400);
    }
  });
});

describe('backup', () => {
  test('a server gets everything back from its backup, except the sessions', async () => {
    const source = await setup();
    await source.write(LONG_TEXT);
    const confirmed = (admin: { headers: Record<string, string> }) => ({ headers: { ...admin.headers, 'X-Admin-Password-Token': ADMIN_TOKEN } });
    expect((await source.call('POST', '/api/admin/backup', source.admin)).status).to.eql(401);
    const response = await source.request('POST', '/api/admin/backup', confirmed(source.admin));
    const backup = new Uint8Array(await response.arrayBuffer());

    const target = await setup();
    await target.write('will be replaced');
    await target.call('PUT', '/api/pads/other', { body: { content: 'will disappear', encryption: null, ttlInSeconds: null, baseVersion: 0 } });

    const incomplete = await target.request('POST', '/api/admin/restore', { ...confirmed(target.admin), body: backup.subarray(0, backup.length - 20) });
    expect(incomplete.status).to.eql(400);
    expect((await target.call('GET', '/api/pads/todo')).data.pad.content).to.eql('will be replaced');

    expect((await target.request('POST', '/api/admin/restore', { ...confirmed(target.admin), body: backup })).status).to.eql(200);
    expect((await target.call('GET', '/api/pads/todo')).data.pad.content).to.eql(LONG_TEXT);
    expect((await target.call('GET', '/api/pads/other')).data).to.eql({ pad: null });
    expect((await target.call('GET', '/api/admin/pads?page=1', target.admin)).status).to.eql(401);
    const { data } = await target.call('GET', '/api/admin/pads?page=1', await target.login());
    expect(data.pads.map(({ name }: any) => name)).to.eql(['todo']);
  });
});
