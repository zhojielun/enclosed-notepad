import type { DatabasePad } from './pads.types';

export { createPadPreview, getFixedExpirationDate, isPadExpired, isValidPadName };

const PAD_NAME_REGEX = /^[\w-]{1,64}$/;
// One-time notes are served under /<ulid>
const NOTE_ID_REGEX = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;
const RESERVED_NAMES = ['admin', 'api', 'login', 'share', 'assets'];

// Keep in sync with the client's pads.models.ts
function isValidPadName({ name }: { name: string }) {
  return PAD_NAME_REGEX.test(name) && !NOTE_ID_REGEX.test(name) && !RESERVED_NAMES.includes(name.toLowerCase());
}

function createPadPreview({ content, length }: { content: string; length: number }) {
  // By characters, to not cut an emoji in half
  return Array.from(content.slice(0, length * 2)).slice(0, length).join('');
}

function isPadExpired({ pad, now = new Date() }: { pad: Pick<DatabasePad, 'expirationDate'>; now?: Date }) {
  return pad.expirationDate !== null && new Date(pad.expirationDate) <= now;
}

// The date chosen by the user, as opposed to the one computed from the last change
function getFixedExpirationDate({ pad: { ttlInSeconds, expirationDate } }: { pad: Pick<DatabasePad, 'ttlInSeconds' | 'expirationDate'> }) {
  return ttlInSeconds === null ? expirationDate : null;
}
