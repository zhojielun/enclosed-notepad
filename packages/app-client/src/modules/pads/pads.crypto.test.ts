import { describe, expect, test } from 'vitest';
import {
  createAdminKeys,
  decryptPad,
  decryptPadPreview,
  deriveCredentials,
  deriveCredentialsFromMasterKey,
  deriveReadKey,
  encryptPad,
  encryptPadPreview,
  importReadKey,
  rewrapAdminPrivateKey,
  sealCredentials,
  unsealCredentials,
  unwrapAdminPrivateKey,
} from './pads.crypto';
import { createRandomPadName, isValidPadName } from './pads.models';

// Key derivation and generation are slow on purpose, even more on a busy machine
describe('pads crypto', { timeout: 30_000 }, () => {
  test('a pad can be read again with the same password and salt only', async () => {
    const { key, salt, token } = await deriveCredentials({ password: 'correct horse' });
    const encrypted = await encryptPad({ text: '你好 👋', key, name: 'todo' });

    const same = await deriveCredentials({ password: 'correct horse', salt });
    expect(same.token).to.eql(token);
    expect(await decryptPad({ encrypted, key: same.key, name: 'todo' })).to.eql('你好 👋');

    const other = await deriveCredentials({ password: 'wrong horse', salt });
    expect(other.token).not.to.eql(token);
    await expect(decryptPad({ encrypted, key: other.key, name: 'todo' })).rejects.toThrow();
  });

  test('the key of a read-only link opens the pad without being the access token', async () => {
    const credentials = await deriveCredentials({ password: 'correct horse' });
    const encrypted = await encryptPad({ text: 'hello', key: credentials.key, name: 'todo' });
    const readKey = await deriveReadKey(credentials);

    expect(readKey).not.to.eql(credentials.token);
    expect(await decryptPad({ encrypted, key: await importReadKey({ readKey }), name: 'todo' })).to.eql('hello');
  });

  test('the content of a pad cannot be passed off as the one of another pad', async () => {
    const { key } = await deriveCredentials({ password: 'correct horse' });
    const encrypted = await encryptPad({ text: 'hello', key, name: 'todo' });

    await expect(decryptPad({ encrypted, key, name: 'other' })).rejects.toThrow();
  });

  test('the preview is the beginning of the pad, and cannot be passed off as its content', async () => {
    const { key } = await deriveCredentials({ password: 'correct horse' });
    const encrypted = await encryptPadPreview({ text: '👋'.repeat(150), key, name: 'todo', length: 100 });

    expect(await decryptPadPreview({ encrypted, key, name: 'todo' })).to.eql('👋'.repeat(100));
    await expect(decryptPad({ encrypted, key, name: 'todo' })).rejects.toThrow();
  });

  test('after changing the admin password, the pads sealed before stay readable with the new one only', async () => {
    const admin = await createAdminKeys({ password: 'old admin password' });
    const credentials = await deriveCredentials({ password: 'pad password' });
    const sealedKey = await sealCredentials({ credentials, publicKey: admin.publicKey, name: 'todo' });

    const { key } = await deriveCredentials({ password: 'old admin password', salt: admin.salt });
    const { key: newKey } = await deriveCredentials({ password: 'new admin password' });
    const wrappedPrivateKey = await rewrapAdminPrivateKey({ wrappedPrivateKey: admin.wrappedPrivateKey, key, newKey });

    await expect(unwrapAdminPrivateKey({ wrappedPrivateKey, key })).rejects.toThrow();
    const privateKey = await unwrapAdminPrivateKey({ wrappedPrivateKey, key: newKey });
    expect((await unsealCredentials({ sealedKey, privateKey, name: 'todo' })).password).to.eql('pad password');
  });

  test('the admin recovers the password and content of a pad from the admin password', async () => {
    const adminKeys = await createAdminKeys({ password: 'admin password' });
    const credentials = await deriveCredentials({ password: '密码 with ünicode' });
    const encrypted = await encryptPad({ text: 'hello', key: credentials.key, name: 'todo' });
    const sealedKey = await sealCredentials({ credentials, publicKey: adminKeys.publicKey, name: 'todo' });

    const admin = await deriveCredentials({ password: 'admin password', salt: adminKeys.salt });
    expect(admin.token).to.eql(adminKeys.token);
    const privateKey = await unwrapAdminPrivateKey({ wrappedPrivateKey: adminKeys.wrappedPrivateKey, key: admin.key });
    const unsealed = await unsealCredentials({ sealedKey, privateKey, name: 'todo' });

    expect(unsealed.password).to.eql('密码 with ünicode');
    const { key, token } = await deriveCredentialsFromMasterKey({ masterKey: unsealed.masterKey, salt: credentials.salt });
    expect(token).to.eql(credentials.token);
    expect(await decryptPad({ encrypted, key, name: 'todo' })).to.eql('hello');
  });
});

describe('pads models', () => {
  test('names reserved by the app and one-time note ids are not pad names', () => {
    expect(['todo', 'my_pad-2'].every(isValidPadName)).to.eql(true);
    expect(['', 'admin', 'Login', 'share', 'a b', 'a.b', '01jcfx5rcgj0kvz2v7hy0k0v8y'].some(isValidPadName)).to.eql(false);
  });

  test('random names are valid pad names', () => {
    expect(isValidPadName(createRandomPadName())).to.eql(true);
  });
});
