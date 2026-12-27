import type { Locale } from '../i18n/i18n.provider';

export { formatDate, formatSize };

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MIN_USER_PASSWORD_LENGTH = 8;

function formatSize({ size }: { size: number }) {
  if (size < 1000) {
    return `${size} B`;
  }

  return size < 1_000_000 ? `${(size / 1000).toFixed(1)} KB` : `${(size / 1_000_000).toFixed(1)} MB`;
}

function formatDate({ date, locale }: { date: string; locale: Locale }) {
  return new Date(date).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}
