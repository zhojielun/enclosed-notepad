export { createRandomPadName, isValidPadName };

const PAD_NAME_REGEX = /^[\w-]{1,64}$/;
const NOTE_ID_REGEX = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;
const RESERVED_NAMES = ['admin', 'api', 'login', 'share', 'assets'];
// No ambiguous characters
const NAME_ALPHABET = '234579abcdefghjkmnpqrstwxyz';

// Keep in sync with the server's pads.models.ts
function isValidPadName(name: string) {
  return PAD_NAME_REGEX.test(name) && !NOTE_ID_REGEX.test(name) && !RESERVED_NAMES.includes(name.toLowerCase());
}

function createRandomPadName({ length = 5 }: { length?: number } = {}) {
  // The slight modulo bias does not matter, the name is not a secret
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), byte => NAME_ALPHABET[byte % NAME_ALPHABET.length]).join('');
}
