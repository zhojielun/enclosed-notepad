import { Buffer } from 'node:buffer';
import { constants, createCipheriv, createPublicKey, hkdfSync, publicEncrypt, randomBytes } from 'node:crypto';
import { hashToken } from '../shared/utils/tokens';

export { sealForAdmin };

const toBase64Url = (...buffers: Buffer[]) => Buffer.concat(buffers).toString('base64url');

// Encrypts a text that was open so that only the admin can read it, in the format of the client's pads.crypto.ts.
// Nobody gets the access token.
function sealForAdmin({ content, name, publicKey }: { content: string; name: string; publicKey: string }) {
  const masterKey = randomBytes(32);
  const salt = randomBytes(16);
  const iv = randomBytes(12);

  const cipher = createCipheriv('aes-256-gcm', Buffer.from(hkdfSync('sha256', masterKey, salt, 'encryption', 32)), iv);
  cipher.setAAD(Buffer.from(`pad:${name}`));
  const encrypted = [cipher.update(content, 'utf8'), cipher.final()];

  const sealedKey = publicEncrypt({
    key: createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' }),
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: 'sha256',
    oaepLabel: Buffer.from(name),
  }, masterKey);

  return {
    content: `${toBase64Url(iv)}:${toBase64Url(...encrypted, cipher.getAuthTag())}`,
    encryption: {
      salt: toBase64Url(salt),
      tokenHash: hashToken({ token: randomBytes(32).toString('base64url') }),
      sealedKey: toBase64Url(sealedKey),
    },
  };
}
