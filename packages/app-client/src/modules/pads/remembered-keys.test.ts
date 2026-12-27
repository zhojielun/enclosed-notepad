import { beforeEach, describe, expect, test, vi } from 'vitest';
import { getPublicSettings, updatePublicSettings } from '../settings/public-settings';
import { forgetKey, getRememberedKey, rememberKey } from './remembered-keys';

const DAY = 24 * 60 * 60 * 1000;

describe('remembered keys', () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => items.get(name) ?? null,
      setItem: (name: string, value: string) => items.set(name, value),
      removeItem: (name: string) => items.delete(name),
    });
    updatePublicSettings({ ...getPublicSettings(), rememberDays: null });
  });

  test('a key is remembered until it is forgotten', () => {
    rememberKey({ name: 'todo', key: 'the-key', now: 0 });
    expect(getRememberedKey({ name: 'todo', now: 1000 * DAY })).to.eql('the-key');

    forgetKey({ name: 'todo' });
    expect(getRememberedKey({ name: 'todo' })).to.eql(null);
  });

  test('a key is forgotten after the number of days chosen by the admin', () => {
    rememberKey({ name: 'todo', key: 'the-key', now: 0 });
    updatePublicSettings({ ...getPublicSettings(), rememberDays: 7 });

    expect(getRememberedKey({ name: 'todo', now: 7 * DAY })).to.eql('the-key');
    expect(getRememberedKey({ name: 'todo', now: 7 * DAY + 1 })).to.eql(null);
  });

  test('for the keys remembered without date, the days count from now', () => {
    localStorage.setItem('enclosed_pad_key:todo', 'the-key');
    updatePublicSettings({ ...getPublicSettings(), rememberDays: 7 });

    expect(getRememberedKey({ name: 'todo', now: 100 * DAY })).to.eql('the-key');
    expect(getRememberedKey({ name: 'todo', now: 106 * DAY })).to.eql('the-key');
    expect(getRememberedKey({ name: 'todo', now: 108 * DAY })).to.eql(null);
  });
});
