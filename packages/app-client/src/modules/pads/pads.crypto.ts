// password --PBKDF2--> master key --HKDF--> AES-GCM key (never leaves the browser) + access token (sent to the server)
//
// The master key and the password are also encrypted for the admin public key, and stored next to the pad.

export type Credentials = {
  masterKey: Uint8Array<ArrayBuffer>;
  // Unknown when the pad was opened with a key remembered on this device
  password?: string;
  salt: string;
  key: CryptoKey;
  token: string;
};

const PBKDF2_ITERATIONS = 600_000;
const MASTER_KEY_LENGTH = 32;
// RSA-OAEP 3072 with SHA-256 encrypts up to 318 bytes
export const MAX_PASSWORD_BYTES = 256;

const encoder = new TextEncoder();
const rsaAlgorithm = { name: 'RSA-OAEP', hash: 'SHA-256' };

function randomBytes(length: number) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function toBase64Url(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

export function fromBase64Url(text: string) {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function getPasswordByteLength(password: string) {
  return encoder.encode(password.normalize('NFKC')).length;
}

export async function deriveCredentialsFromMasterKey({ masterKey, salt, password }: { masterKey: Uint8Array<ArrayBuffer>; salt: string; password?: string }): Promise<Credentials> {
  const base = await crypto.subtle.importKey('raw', masterKey, 'HKDF', false, ['deriveKey', 'deriveBits']);
  const params = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: fromBase64Url(salt), info: encoder.encode(info) });
  const key = await crypto.subtle.deriveKey(params('encryption'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const token = toBase64Url(new Uint8Array(await crypto.subtle.deriveBits(params('access-token'), base, 256)));

  return { masterKey, password, salt, key, token };
}

// The encryption key alone: it opens the pad, but the access token needed to change it cannot be deduced from it
export async function deriveReadKey({ masterKey, salt }: Pick<Credentials, 'masterKey' | 'salt'>) {
  const base = await crypto.subtle.importKey('raw', masterKey, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: fromBase64Url(salt), info: encoder.encode('encryption') }, base, 256);

  return toBase64Url(new Uint8Array(bits));
}

export async function importReadKey({ readKey }: { readKey: string }) {
  return crypto.subtle.importKey('raw', fromBase64Url(readKey), 'AES-GCM', false, ['decrypt']);
}

export async function deriveCredentials({ password, salt = toBase64Url(randomBytes(16)) }: { password: string; salt?: string }) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const params = { name: 'PBKDF2', hash: 'SHA-256', salt: fromBase64Url(salt), iterations: PBKDF2_ITERATIONS };
  const masterKey = new Uint8Array(await crypto.subtle.deriveBits(params, base, MASTER_KEY_LENGTH * 8));

  return deriveCredentialsFromMasterKey({ masterKey, salt, password });
}

// The context (e.g. the pad name) is authenticated: the server cannot pass off a content as another one
async function encryptBytes({ bytes, key, context }: { bytes: Uint8Array<ArrayBuffer>; key: CryptoKey; context: string }) {
  const iv = randomBytes(12);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, bytes);

  return `${toBase64Url(iv)}:${toBase64Url(new Uint8Array(encrypted))}`;
}

async function decryptBytes({ encrypted, key, context }: { encrypted: string; key: CryptoKey; context: string }) {
  const [iv = '', content = ''] = encrypted.split(':');

  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: encoder.encode(context) }, key, fromBase64Url(content));
}

export function encryptPad({ text, key, name }: { text: string; key: CryptoKey; name: string }) {
  return encryptBytes({ bytes: new Uint8Array(encoder.encode(text)), key, context: `pad:${name}` });
}

export async function decryptPad({ encrypted, key, name }: { encrypted: string; key: CryptoKey; name: string }) {
  return new TextDecoder().decode(await decryptBytes({ encrypted, key, context: `pad:${name}` }));
}

// The preview is encrypted apart, for the admin page to not download and decrypt whole pads
export function encryptPadPreview({ text, key, name, length }: { text: string; key: CryptoKey; name: string; length: number }) {
  // By characters, to not cut an emoji in half
  const preview = Array.from(text.slice(0, length * 2)).slice(0, length).join('');

  return encryptBytes({ bytes: new Uint8Array(encoder.encode(preview)), key, context: `preview:${name}` });
}

export async function decryptPadPreview({ encrypted, key, name }: { encrypted: string; key: CryptoKey; name: string }) {
  return new TextDecoder().decode(await decryptBytes({ encrypted, key, context: `preview:${name}` }));
}

export async function createAdminKeys({ password }: { password: string }) {
  const { key, token, salt } = await deriveCredentials({ password });
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { ...rsaAlgorithm, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  );
  const privateKeyBytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey));

  return {
    salt,
    token,
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('spki', publicKey))),
    wrappedPrivateKey: await encryptBytes({ bytes: privateKeyBytes, key, context: 'admin-private-key' }),
  };
}

export async function unwrapAdminPrivateKey({ wrappedPrivateKey, key }: { wrappedPrivateKey: string; key: CryptoKey }) {
  const bytes = await decryptBytes({ encrypted: wrappedPrivateKey, key, context: 'admin-private-key' });

  return crypto.subtle.importKey('pkcs8', bytes, rsaAlgorithm, false, ['decrypt']);
}

// To change the admin password without changing the key pair, which would make the sealed keys unreadable
export async function rewrapAdminPrivateKey({ wrappedPrivateKey, key, newKey }: { wrappedPrivateKey: string; key: CryptoKey; newKey: CryptoKey }) {
  const bytes = new Uint8Array(await decryptBytes({ encrypted: wrappedPrivateKey, key, context: 'admin-private-key' }));

  return encryptBytes({ bytes, key: newKey, context: 'admin-private-key' });
}

export async function sealCredentials({ credentials: { masterKey, password = '' }, publicKey, name }: { credentials: Credentials; publicKey: string; name: string }) {
  const key = await crypto.subtle.importKey('spki', fromBase64Url(publicKey), rsaAlgorithm, false, ['encrypt']);
  const content = new Uint8Array([...masterKey, ...encoder.encode(password)]);

  return toBase64Url(new Uint8Array(await crypto.subtle.encrypt({ name: 'RSA-OAEP', label: encoder.encode(name) }, key, content)));
}

export async function unsealCredentials({ sealedKey, privateKey, name }: { sealedKey: string; privateKey: CryptoKey; name: string }) {
  const content = new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP', label: encoder.encode(name) }, privateKey, fromBase64Url(sealedKey)));

  return {
    masterKey: content.slice(0, MASTER_KEY_LENGTH),
    password: new TextDecoder().decode(content.slice(MASTER_KEY_LENGTH)) || undefined,
  };
}
