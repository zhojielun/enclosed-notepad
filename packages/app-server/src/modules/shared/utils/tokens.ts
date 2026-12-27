import { Buffer } from 'node:buffer';
import { createHash, timingSafeEqual } from 'node:crypto';

export { hashToken, isTokenMatchingHash };

// Tokens are 256-bit values derived by the client, a fast hash is enough.
function hashToken({ token }: { token: string }) {
  return createHash('sha256').update(token).digest('hex');
}

function isTokenMatchingHash({ token, tokenHash }: { token: string; tokenHash: string }) {
  return timingSafeEqual(Buffer.from(hashToken({ token })), Buffer.from(tokenHash));
}
