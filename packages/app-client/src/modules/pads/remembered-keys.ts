import { getPublicSettings } from '../settings/public-settings';

export { forgetKey, getRememberedKey, rememberKey };

const DAY_IN_MS = 24 * 60 * 60 * 1000;

const buildItemName = (name: string) => `enclosed_pad_key:${name}`;

function rememberKey({ name, key, now = Date.now() }: { name: string; key: string; now?: number }) {
  localStorage.setItem(buildItemName(name), `${key}|${now}`);
}

function forgetKey({ name }: { name: string }) {
  localStorage.removeItem(buildItemName(name));
}

function getRememberedKey({ name, now = Date.now() }: { name: string; now?: number }) {
  const [key, savedAt] = localStorage.getItem(buildItemName(name))?.split('|') ?? [];

  if (!key) {
    return null;
  }

  // Remembered by a previous version, which did not store the date
  if (!savedAt) {
    rememberKey({ name, key, now });
    return key;
  }

  const { rememberDays } = getPublicSettings();

  if (rememberDays !== null && now - Number(savedAt) > rememberDays * DAY_IN_MS) {
    forgetKey({ name });
    return null;
  }

  return key;
}
