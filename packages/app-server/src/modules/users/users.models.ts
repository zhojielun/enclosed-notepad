import { z } from 'zod';

export { extractSessionToken, isSameUsername, normalizeUsername };

// Emails are fine too
export const usernameSchema = z.string().trim().regex(/^[\p{L}\p{N}.@_+-]{1,64}$/u);

// Derived from the password by the browser, only the salt and the hash of the token are stored
export const credentialsSchema = z.object({
  salt: z.string().regex(/^[\w-]{16,64}$/),
  token: z.string().regex(/^[\w-]{43}$/),
});

function normalizeUsername(username: string) {
  return username.trim().toLowerCase();
}

function isSameUsername(a: string, b: string) {
  return normalizeUsername(a) === normalizeUsername(b);
}

function extractSessionToken({ authorizationHeader }: { authorizationHeader: string | undefined }) {
  return { sessionToken: authorizationHeader?.match(/^Bearer +([\w-]+)$/)?.[1] };
}
