import type { Page } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const ADMIN_USERNAME = 'boss';
const ADMIN_PASSWORD = 'an admin password';
const uniqueName = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;

async function write(page: Page, text: string) {
  await page.getByTestId('pad-content').fill(text);
  await expectSaved(page);
}

async function expectSaved(page: Page) {
  await expect(page.getByTestId('pad-status')).toHaveAttribute('data-status', 'saved');
}

async function setPassword(page: Page, password: string) {
  await page.getByTestId('pad-password').click();
  await page.getByTestId('pad-new-password').fill(password);
  await page.getByTestId('pad-confirm-password').fill(password);
  await page.getByTestId('pad-save-password').click();
  await expect(page.getByTestId('pad-new-password')).toBeHidden();
}

async function unlock(page: Page, password: string) {
  await page.getByTestId('pad-unlock-password').fill(password);
  await page.getByTestId('pad-unlock-submit').click();
}

async function loginAsAdmin(page: Page) {
  await page.goto('/admin');
  await expect(page.getByTestId('admin-setup-code').or(page.getByTestId('login-password')).or(page.getByTestId('admin-search'))).toBeVisible();

  if (await page.getByTestId('admin-search').isVisible()) {
    return;
  }

  if (await page.getByTestId('admin-setup-code').isVisible()) {
    const [, setupCode = ''] = (await readFile('dist-app/server.log', 'utf8')).match(/setup code: ([\w-]+)/) ?? [];
    await page.getByTestId('admin-setup-code').fill(setupCode);
    await page.getByTestId('admin-username').fill(ADMIN_USERNAME);
    await page.getByTestId('admin-password').fill(ADMIN_PASSWORD);
    await page.getByTestId('admin-confirm-password').fill(ADMIN_PASSWORD);
    await page.getByTestId('admin-submit').click();
  } else {
    await page.getByTestId('login-username').fill(ADMIN_USERNAME);
    await page.getByTestId('login-password').fill(ADMIN_PASSWORD);
    await page.getByTestId('login-submit').click();
  }

  await expect(page.getByTestId('admin-search')).toBeVisible({ timeout: 20_000 });
}

// The page must be logged in as admin
async function changeSettings(page: Page, section: string, change: () => Promise<void>) {
  await page.goto('/admin');
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId(`admin-section-${section}`).click();
  await change();
  const response = page.waitForResponse(response => response.url().endsWith('/api/admin/settings'));
  await page.getByTestId('admin-save-settings').click();
  expect((await response).status()).toBe(200);
}

test.describe.configure({ mode: 'serial' });

test('the home page opens a new pad, whose content is still there after a reload', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/[a-z0-9]{5}$/);
  await write(page, 'first line\nsecond line');
  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('first line\nsecond line');
});

test('text typed quickly is saved entirely', async ({ page }) => {
  await page.goto(`/${uniqueName('typing')}`);
  await page.getByTestId('pad-content').pressSequentially('The quick brown fox jumps over the lazy dog. '.repeat(3), { delay: 25 });
  await expectSaved(page);
  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('The quick brown fox jumps over the lazy dog. '.repeat(3));
});

test('a protected pad opens with its password on another device, and the server never gets the secrets', async ({ page, browser }) => {
  await loginAsAdmin(page);

  const name = uniqueName('secret');
  const sent: string[] = [];
  page.on('request', request => sent.push(`${request.url()} ${JSON.stringify(request.headers())} ${request.postData()}`));

  await page.goto(`/${name}`);
  await setPassword(page, 'pad password');
  await write(page, 'top secret');
  expect(sent.join('\n')).not.toContain('top secret');
  expect(sent.join('\n')).not.toContain('pad password');

  const otherPage = await (await browser.newContext()).newPage();
  await otherPage.goto(`/${name}`);
  await expect(otherPage.getByTestId('pad-content')).toBeHidden();
  await unlock(otherPage, 'wrong password');
  await expect(otherPage.getByTestId('pad-unlock-error')).not.toBeEmpty();
  await expect(otherPage.getByTestId('pad-content')).toBeHidden();
  await otherPage.getByTestId('pad-remember').check();
  await unlock(otherPage, 'pad password');
  await expect(otherPage.getByTestId('pad-content')).toHaveValue('top secret');

  // Remembered on this device, and editing keeps the admin copy of the password
  await otherPage.reload();
  await expect(otherPage.getByTestId('pad-content')).toHaveValue('top secret');
  await write(otherPage, 'edited secret');

  await loginAsAdmin(page);
  const row = page.locator(`[data-pad-name="${name}"]`);
  await expect(row.getByTestId('admin-pad-preview')).toHaveText('edited secret');
  await expect(row.getByTestId('admin-pad-password')).not.toHaveText('pad password');
  await row.getByTestId('admin-show-password').click();
  await expect(row.getByTestId('admin-pad-password')).toHaveText('pad password');
  await row.getByRole('link').click();
  await expect(page.getByTestId('pad-content')).toHaveValue('edited secret');
});

test('the password dialog reports mistakes, and closing it changes nothing', async ({ page }) => {
  await page.goto(`/${uniqueName('dialog')}`);
  await write(page, 'hello');

  await page.getByTestId('pad-password').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByTestId('pad-new-password')).toBeFocused();
  await page.getByTestId('pad-new-password').fill('long enough');
  await page.getByTestId('pad-confirm-password').fill('something else');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pad-password-error')).not.toBeEmpty();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  // Nothing is left from the previous attempt
  await page.getByTestId('pad-password').click();
  await expect(page.getByTestId('pad-new-password')).toHaveValue('');
  await expect(page.getByTestId('pad-password-error')).toBeEmpty();
  await page.mouse.click(5, 5);
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('hello');
});

test('changing the password locks the other devices out, removing it opens the pad', async ({ page, browser }) => {
  const name = uniqueName('change');
  await page.goto(`/${name}`);
  await write(page, 'hello');
  await setPassword(page, 'first password');

  const otherPage = await (await browser.newContext()).newPage();
  await otherPage.goto(`/${name}`);
  await unlock(otherPage, 'first password');
  await expect(otherPage.getByTestId('pad-content')).toHaveValue('hello');

  await setPassword(page, 'second password');
  await expect(otherPage.getByTestId('pad-notice')).toBeVisible({ timeout: 10_000 });

  await page.getByTestId('pad-password').click();
  await page.getByTestId('pad-remove-password').click();

  // Closing the confirmation goes back to the password dialog
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('confirm-dialog')).toBeHidden();
  await expect(page.getByTestId('pad-new-password')).toBeVisible();

  await page.getByTestId('pad-remove-password').click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('confirm-dialog')).toBeHidden();
  await expect(page.getByTestId('pad-new-password')).toBeHidden();

  await otherPage.reload();
  await expect(otherPage.getByTestId('pad-content')).toHaveValue('hello');
});

test('changes are synchronized between devices, and simultaneous ones are not lost silently', async ({ page, browser }) => {
  const name = uniqueName('sync');
  await page.goto(`/${name}`);
  await write(page, 'version 1');

  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await otherPage.goto(`/${name}`);
  await expect(otherPage.getByTestId('pad-content')).toHaveValue('version 1');

  await write(page, 'version 2');
  await expect(otherPage.getByTestId('pad-content')).toHaveValue('version 2', { timeout: 10_000 });

  await otherContext.setOffline(true);
  await otherPage.getByTestId('pad-content').fill('version B');
  await expect(otherPage.getByTestId('pad-status')).toHaveAttribute('data-status', 'offline');
  await write(page, 'version A');
  await otherContext.setOffline(false);

  await expect(otherPage.getByTestId('pad-notice')).toBeVisible({ timeout: 10_000 });
  await otherPage.getByTestId('pad-keep-mine').click();
  await expectSaved(otherPage);
  await expect(page.getByTestId('pad-content')).toHaveValue('version B', { timeout: 10_000 });
});

test.describe('lost responses', () => {
  // In WebKit, the requests of a page having one cannot be intercepted
  test.use({ serviceWorkers: 'block' });

  test('a save whose response got lost is not reported as a conflict', async ({ page }) => {
    const name = uniqueName('lost');
    await page.goto(`/${name}`);
    await write(page, 'one');

    let isFirst = true;
    await page.route(`**/api/pads/${name}`, async (route) => {
      if (route.request().method() === 'PUT' && isFirst) {
        isFirst = false;
        await route.fetch();
        await route.abort();
        return;
      }
      await route.continue();
    });

    await write(page, 'two');
    await expect(page.getByTestId('pad-notice')).toBeHidden();
    await page.reload();
    await expect(page.getByTestId('pad-content')).toHaveValue('two');
  });

  test('writing on after a lost response is not reported as a conflict either', async ({ page }) => {
    await page.goto(`/${uniqueName('lost')}`);
    await write(page, 'first');
    // The server saves, the browser is told that the connection failed
    let isFirst = true;
    await page.route('**/api/pads/**', async (route) => {
      if (route.request().method() === 'PUT' && isFirst) {
        isFirst = false;
        await route.fetch();
        await route.abort();
        return;
      }

      await route.continue();
    });
    await page.getByTestId('pad-content').fill('second');
    await expect(page.getByTestId('pad-status')).toHaveAttribute('data-status', 'offline');
    await page.getByTestId('pad-content').fill('second, then third');
    await expectSaved(page);
    await expect(page.getByTestId('pad-notice')).toBeHidden();
    await page.reload();
    await expect(page.getByTestId('pad-content')).toHaveValue('second, then third');
  });
});

test('a pad is only deleted after confirming', async ({ page }) => {
  const name = uniqueName('confirm');
  await page.goto(`/${name}`);
  await write(page, 'hello');
  const openDialog = async () => {
    await page.getByTestId('pad-menu').click();
    await page.getByTestId('pad-delete').click();
  };

  await openDialog();
  await expect(page.getByTestId('confirm-dialog-cancel')).toBeFocused();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(page.getByTestId('confirm-dialog')).toBeHidden();
  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('hello');

  await openDialog();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page).not.toHaveURL(new RegExp(`/${name}$`));
  await page.goto(`/${name}`);
  await expect(page.getByTestId('pad-content')).toHaveValue('');
});

test('deleting a pad from the admin page is noticed by the open tabs', async ({ page, browser }) => {
  const name = uniqueName('deleted');
  await page.goto(`/${name}`);
  await write(page, 'hello');

  const adminPage = await (await browser.newContext()).newPage();
  await loginAsAdmin(adminPage);
  await adminPage.locator(`[data-pad-name="${name}"]`).getByTestId('admin-delete-pad').click();
  await expect(adminPage.getByTestId('confirm-dialog')).toContainText(name);
  await adminPage.getByTestId('confirm-dialog-confirm').click();
  await expect(adminPage.getByTestId('confirm-dialog')).toBeHidden();
  await expect(adminPage.locator(`[data-pad-name="${name}"]`)).toHaveCount(0);

  await expect(page.getByTestId('pad-notice')).toBeVisible({ timeout: 10_000 });
  await write(page, 'back again');
  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('back again');
});

test('a one-time share is only deleted after confirming', async ({ page }) => {
  await page.goto('/share');
  await page.getByTestId('note-content').fill('shared');
  await page.getByTestId('create-note').click();
  const url = await page.getByTestId('note-url').inputValue();
  const id = new URL(url).pathname.slice(1);

  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-shares').click();
  const share = page.getByTestId('admin-share').filter({ hasText: id });
  await share.getByTestId('admin-delete-share').click();
  await page.getByTestId('confirm-dialog-cancel').click();
  await expect(page.getByTestId('confirm-dialog')).toBeHidden();
  await expect(share).toHaveCount(1);

  await share.getByTestId('admin-delete-share').click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page.getByTestId('confirm-dialog')).toBeHidden();
  await expect(share).toHaveCount(0);
  expect((await page.request.get(`/api/notes/${id}`)).status()).toBe(404);
});

test('the admin stays logged in after a reload, until logging out', async ({ page }) => {
  await loginAsAdmin(page);
  await page.reload();
  await expect(page.getByTestId('admin-search')).toBeVisible();

  await page.getByTestId('logout').click();
  await expect(page.getByTestId('login-password')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('login-password')).toBeVisible();
});

test('the admin can log out from a note', async ({ page }) => {
  await loginAsAdmin(page);
  await page.goto(`/${uniqueName('logout')}`);
  // The page reloads by itself
  await Promise.all([page.waitForEvent('load'), page.getByTestId('logout').click()]);
  await expect(page.getByTestId('logout')).toBeHidden();
  await page.goto('/admin');
  await expect(page.getByTestId('login-password')).toBeVisible();
});

test('a banned network cannot create pads until it is unbanned', async ({ page, browser }) => {
  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-access').click();
  await page.getByTestId('admin-ban-range').fill('300.1.1.1');
  await page.getByTestId('admin-ban-submit').click();
  await expect(page.getByTestId('admin-ban-error')).not.toBeEmpty();

  // The tests connect from the local machine, in IPv4 or IPv6
  for (const range of ['127.0.0.0/8', '::1/128', '2001:db8:1:2:3::4']) {
    await page.getByTestId('admin-ban-range').fill(range);
    await page.getByTestId('admin-ban-submit').click();
    await expect(page.getByTestId('admin-ban-range')).toHaveValue('');
  }
  await expect(page.locator('[data-test-id="admin-ban"][data-range="2001:db8:1:2::/64"]')).toBeVisible();

  const visitorPage = await (await browser.newContext()).newPage();
  const name = uniqueName('banned');
  await visitorPage.goto(`/${name}`);
  await visitorPage.getByTestId('pad-content').fill('hello');
  await expect(visitorPage.getByTestId('pad-notice')).toBeVisible();

  for (let count = 3; count > 0; count--) {
    await expect(page.getByTestId('admin-ban')).toHaveCount(count);
    await page.getByTestId('admin-unban').first().click();
  }
  await expect(page.getByTestId('admin-ban')).toHaveCount(0);

  await visitorPage.reload();
  await write(visitorPage, 'hello');
});

test('the settings are kept', async ({ page }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'ip', async () => {
    await page.getByTestId('admin-setting-autoBanMaxCreations').fill('33');
    await page.getByTestId('admin-setting-allowedIpRanges').fill('198.51.100.7\n2001:db8:1:2::3');
  });

  // Written as they are applied
  await expect(page.getByTestId('admin-setting-allowedIpRanges')).toHaveValue('198.51.100.7\n2001:db8:1:2::/64');
  await page.reload();
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId('admin-section-ip').click();
  await expect(page.getByTestId('admin-setting-autoBanMaxCreations')).toHaveValue('33');
});

test('a new pad can be written without waiting for the server', async ({ page }) => {
  await page.goto('/share');
  await expect(page).toHaveURL(/\/share$/);

  let letRequestsThrough = () => {};
  const isReleased = new Promise<void>((resolve) => {
    letRequestsThrough = resolve;
  });
  await page.route('**/api/pads/**', async (route) => {
    await isReleased;
    await route.continue();
  });

  await page.goto('/');
  await page.getByTestId('pad-content').fill('written at once');
  letRequestsThrough();
  await expectSaved(page);
  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('written at once');
});

test('switching between the admin tabs never blanks the page', async ({ page }) => {
  await loginAsAdmin(page);
  await page.route('**/api/admin/**', async (route) => {
    await new Promise(resolve => setTimeout(resolve, 400));
    await route.continue();
  });

  for (const tab of ['access', 'settings', 'shares', 'pads']) {
    await page.getByTestId(`admin-tab-${tab}`).click();
    // Without waiting, contrary to the assertions of Playwright
    expect(await page.getByTestId('logout').isVisible()).toBe(true);
  }

  await page.getByTestId('admin-tab-settings').click();
  await expect(page.getByTestId('admin-save-settings')).toBeVisible();
  await page.getByTestId('admin-tab-pads').click();
  await expect(page.getByTestId('admin-pad').first()).toBeVisible();

  // Already loaded: shown at once, while being refreshed
  await page.getByTestId('admin-tab-settings').click();
  expect(await page.getByTestId('admin-save-settings').isVisible()).toBe(true);
  await page.getByTestId('admin-tab-pads').click();
  expect(await page.getByTestId('admin-pad').first().isVisible()).toBe(true);
});

test('a pad can expire at a date chosen in a calendar', async ({ page }) => {
  await page.goto(`/${uniqueName('expiring')}`);
  await write(page, 'temporary');

  const openDialog = async () => {
    await page.getByTestId('pad-menu').click();
    await page.getByTestId('pad-expiration').click();
    await page.getByTestId('pad-custom-expiration').click();
    await expect(page.getByTestId('expiration-dialog')).toBeVisible();
  };

  await openDialog();
  await page.getByTestId('calendar-next').click();
  await page.getByTestId('calendar-day').filter({ hasText: /^15$/ }).click();
  await page.getByTestId('expiration-time').fill('18:30');
  const response = page.waitForResponse(response => response.request().method() === 'PUT');
  await page.getByTestId('expiration-save').click();
  // In the time zone of the browser
  const expectedDate = await page.evaluate(() => new Date(new Date().getFullYear(), new Date().getMonth() + 1, 15, 18, 30).toISOString());
  expect((await response).request().postDataJSON().expirationDate).toBe(expectedDate);
  await expect(page.getByTestId('expiration-dialog')).toBeHidden();

  // Kept after a reload and further changes
  await page.reload();
  await write(page, 'temporary, edited');
  await openDialog();
  await expect(page.getByTestId('expiration-time')).toHaveValue('18:30');
  await expect(page.locator('[data-test-id="calendar-day"][aria-pressed="true"]')).toHaveText('15');
});

test('the admin chooses how the pads look and the minimum password length', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 800 });
  const getStyle = async () => page.getByTestId('pad-content').evaluate((element) => {
    const { paddingLeft, fontSize, lineHeight } = getComputedStyle(element);
    return { paddingLeft, fontSize, lineHeight };
  });

  await page.goto(`/${uniqueName('look')}`);
  await expect(page.getByTestId('pad-content')).toBeVisible();
  expect(await getStyle()).toEqual({ paddingLeft: '20px', fontSize: '16px', lineHeight: '28px' });

  await loginAsAdmin(page);
  await changeSettings(page, 'writing', async () => {
    await page.getByTestId('admin-setting-editorMaxWidth').fill('800');
    await page.getByTestId('admin-setting-editorFontSize').fill('20');
    await page.getByTestId('admin-setting-editorLineHeight').fill('2');
    await page.getByTestId('admin-setting-editorPlaceholder').fill('Dear diary');
  });
  await changeSettings(page, 'security', async () => page.getByTestId('admin-setting-minPasswordLength').fill('4'));

  await page.goto(`/${uniqueName('look')}`);
  await expect(page.getByTestId('pad-content')).toHaveAttribute('placeholder', 'Dear diary');
  expect(await getStyle()).toEqual({ paddingLeft: '300px', fontSize: '20px', lineHeight: '40px' });
  await setPassword(page, 'four');

  await changeSettings(page, 'writing', async () => {
    await page.getByTestId('admin-setting-editorMaxWidth').fill('');
    await page.getByTestId('admin-setting-editorFontSize').fill('16');
  });
});

test('a section with a mistake cannot be left nor saved', async ({ page }) => {
  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId('admin-section-notes').click();
  await page.getByTestId('admin-setting-ttlOptionsDays').fill('1, 900');
  await page.getByTestId('admin-section-site').click();
  await expect(page.getByTestId('admin-setting-ttlOptionsDays')).toBeVisible();
  await page.getByTestId('admin-setting-ttlOptionsDays').fill('2, 14');
  await page.getByTestId('admin-section-site').click();
  await expect(page.getByTestId('admin-setting-siteName')).toBeVisible();
});

test('new pads follow the default expiration and the home page opens the chosen pad', async ({ page }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'notes', async () => {
    await page.getByTestId('admin-setting-defaultTtlDays').fill('3');
    await page.getByTestId('admin-setting-ttlOptionsDays').fill('2, 14');
    await page.getByTestId('admin-setting-randomNameLength').fill('9');
    await page.getByTestId('admin-setting-homePadName').fill('my-home');
  });

  await page.goto('/');
  await expect(page).toHaveURL(/\/my-home$/);
  const request = page.waitForRequest(request => request.method() === 'PUT');
  await write(page, 'home');
  expect((await request).postDataJSON().ttlInSeconds).toBe(3 * 86400);

  await page.getByTestId('pad-menu').click();
  await page.getByRole('menuitem').first().click();
  await expect(page).toHaveURL(/\/[a-z0-9]{9}$/);

  await changeSettings(page, 'notes', async () => {
    await page.getByTestId('admin-setting-defaultTtlDays').fill('');
    await page.getByTestId('admin-setting-homePadName').fill('');
  });
});

test('when passwords are required, the text only leaves the browser once protected', async ({ page, browser }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'security', async () => page.getByTestId('admin-setting-isPasswordRequired').click());

  const visitor = await (await browser.newContext()).newPage();
  const bodies: string[] = [];
  visitor.on('request', request => bodies.push(request.postData() ?? ''));
  await visitor.goto(`/${uniqueName('required')}`);
  await visitor.getByTestId('pad-content').fill('very secret');
  await expect(visitor.getByTestId('pad-status')).toHaveAttribute('data-status', 'unsaved');

  await visitor.getByTestId('pad-notice-set-password').click();
  await visitor.getByTestId('pad-new-password').fill('pad password');
  await visitor.getByTestId('pad-confirm-password').fill('pad password');
  await visitor.getByTestId('pad-save-password').click();
  await expectSaved(visitor);
  await expect(visitor.getByTestId('pad-notice')).toBeHidden();
  expect(bodies.join()).not.toContain('very secret');

  await visitor.reload();
  await unlock(visitor, 'pad password');
  await expect(visitor.getByTestId('pad-content')).toHaveValue('very secret');

  await changeSettings(page, 'security', async () => page.getByTestId('admin-setting-isPasswordRequired').click());
});

test('when only the admin creates pads, a visitor is told so before writing', async ({ page, browser }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'security', async () => {
    await page.getByTestId('admin-setting-creationAccess').selectOption('admin');
  });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/${uniqueName('restricted')}`);
  await expect(visitor.getByTestId('pad-notice')).toBeVisible();

  await page.goto(`/${uniqueName('restricted')}`);
  await write(page, 'by the admin');

  await changeSettings(page, 'security', async () => {
    await page.getByTestId('admin-setting-creationAccess').selectOption('everyone');
  });
});

test('an unlocked pad locks itself after inactivity, unless it is remembered', async ({ page, browser }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'security', async () => page.getByTestId('admin-setting-autoLockMinutes').fill('5'));

  const visitor = await (await browser.newContext()).newPage();
  await visitor.clock.install();
  await visitor.goto(`/${uniqueName('idle')}`);
  await visitor.getByTestId('pad-content').fill('secret');
  await visitor.clock.runFor(2000);
  await expectSaved(visitor);
  await setPassword(visitor, 'pad password');

  await visitor.clock.runFor(4 * 60_000);
  await expect(visitor.getByTestId('pad-content')).toBeVisible();
  await visitor.clock.runFor(2 * 60_000);
  await expect(visitor.getByTestId('pad-unlock-password')).toBeVisible();

  await visitor.getByTestId('pad-remember').check();
  await unlock(visitor, 'pad password');
  await expect(visitor.getByTestId('pad-content')).toHaveValue('secret');
  await visitor.clock.runFor(10 * 60_000);
  await expect(visitor.getByTestId('pad-content')).toHaveValue('secret');

  await changeSettings(page, 'security', async () => page.getByTestId('admin-setting-autoLockMinutes').fill(''));
});

test('the admin changes the name and icon of the site, and closes the one-time shares', async ({ page }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'site', async () => {
    await page.getByTestId('admin-setting-siteName').fill('My <b>notes</b>');
    await page.getByTestId('admin-setting-siteDescription').fill('Mine only');
    await page.getByTestId('admin-setting-isSharingEnabled').click();
  });
  const response = page.waitForResponse(response => response.url().endsWith('/api/admin/site-icon'));
  await page.getByTestId('admin-site-icon-input').setInputFiles({
    name: 'icon.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="red"/></svg>'),
  });
  expect((await response).status()).toBe(200);

  await page.goto('/share');
  await expect(page).toHaveTitle('My <b>notes</b> - Mine only');
  await expect(page.getByTestId('note-content')).toBeHidden();
  const iconPath = await page.locator('link[rel="icon"]').getAttribute('href');
  expect((await page.request.get(iconPath!)).headers()['content-type']).toBe('image/png');

  await changeSettings(page, 'site', async () => {
    await page.getByTestId('admin-setting-siteName').fill('');
    await page.getByTestId('admin-setting-siteDescription').fill('');
    await page.getByTestId('admin-setting-isSharingEnabled').click();
  });
  await page.getByTestId('admin-site-icon-reset').click();
  await expect(page.getByTestId('admin-site-icon-reset')).toBeHidden();
});

test('when an account is required, a visitor logs in with the one added by the admin', async ({ page, browser }) => {
  const username = uniqueName('user');
  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-users').click();
  await expect(page.getByTestId('admin-users-unused')).toBeVisible();
  await page.getByTestId('admin-user-name').fill(username);
  await page.getByTestId('admin-user-password').fill('user password');
  await page.getByTestId('admin-user-submit').click();
  const user = page.locator(`[data-username="${username}"]`);
  await expect(user).toBeVisible();
  await changeSettings(page, 'security', async () => {
    await page.getByTestId('admin-setting-creationAccess').selectOption('users');
  });
  await page.getByTestId('admin-tab-users').click();
  await expect(page.getByTestId('admin-users-unused')).toBeHidden();

  const visitor = await (await browser.newContext()).newPage();
  const logIn = async (password: string) => {
    await visitor.getByTestId('login-username').fill(username);
    await visitor.getByTestId('login-password').fill(password);
    await visitor.getByTestId('login-submit').click();
  };

  // The dialog can be closed, then what was written gets saved after logging in
  const name = uniqueName('account');
  await visitor.goto(`/${name}`);
  await expect(visitor.getByTestId('pad-login-dialog')).toBeVisible();
  await visitor.keyboard.press('Escape');
  await visitor.getByTestId('pad-content').fill('by a user');
  await visitor.getByTestId('pad-notice-login').click();
  await logIn('wrong password');
  await expect(visitor.getByTestId('login-error')).not.toBeEmpty();
  await logIn('user password');
  await expect(visitor.getByTestId('pad-login-dialog')).toBeHidden();
  await expect(visitor.getByTestId('pad-notice')).toBeHidden();
  await expectSaved(visitor);
  await visitor.goto('/share');
  await expect(visitor.getByTestId('note-content')).toBeVisible();

  // The password changed: the visitor is logged out
  await user.getByTestId('admin-user-reset').click();
  await page.getByTestId('admin-reset-password').fill('other password');
  await page.getByTestId('admin-reset-password-submit').click();
  await expect(page.getByTestId('admin-reset-password')).toBeHidden();
  await visitor.goto(`/${uniqueName('account')}`);
  await visitor.getByTestId('pad-content').fill('refused');
  await expect(visitor.getByTestId('pad-login-dialog')).toBeVisible();
  await logIn('other password');
  await expect(visitor.getByTestId('pad-content')).toBeVisible();
  await expectSaved(visitor);
  // The page reloads
  await Promise.all([visitor.waitForEvent('load'), visitor.getByTestId('logout').click()]);
  await expect(visitor.getByTestId('logout')).toBeHidden();
  await visitor.goto('/share');
  await expect(visitor.getByTestId('login-username')).toBeVisible();

  await user.getByTestId('admin-user-delete').click();
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(user).toHaveCount(0);
  await changeSettings(page, 'security', async () => {
    await page.getByTestId('admin-setting-creationAccess').selectOption('everyone');
  });
});

test('the custom code of the admin runs on the pages of the visitors, but not on the admin one', async ({ page, browser }) => {
  await loginAsAdmin(page);
  await changeSettings(page, 'custom', async () => {
    await page.getByTestId('admin-setting-customHead').fill('<style>body { --custom: 1 }</style><script>window.isCustomHeadRun = "</body>";</script>');
    await page.getByTestId('admin-setting-customBody').fill('<p id="custom-footer">Custom footer</p>');
  });

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`/${uniqueName('custom')}`);
  await expect(visitor.locator('#custom-footer')).toHaveText('Custom footer');
  expect(await visitor.evaluate(() => (window as any).isCustomHeadRun)).toBe('</body>');
  await write(visitor, 'still works');

  await visitor.goto('/admin');
  await expect(visitor.getByTestId('login-password')).toBeVisible();
  await expect(visitor.locator('#custom-footer')).toHaveCount(0);

  await changeSettings(page, 'custom', async () => {
    await page.getByTestId('admin-setting-customHead').fill('');
    await page.getByTestId('admin-setting-customBody').fill('');
  });
});

test('the admin deletes what expired, and changes their username', async ({ page }) => {
  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId('admin-section-notes').click();
  const response = page.waitForResponse(response => response.url().endsWith('/api/admin/cleanup'));
  await page.getByTestId('admin-cleanup').click();
  expect(await (await response).json()).toEqual({ padCount: 0, shareCount: 0 });

  const rename = async (username: string) => {
    await page.getByTestId('admin-tab-users').click();
    await page.getByTestId('admin-change-username').click();
    await page.getByTestId('admin-new-username').fill(username);
    await page.getByTestId('admin-new-username-submit').click();
    await expect(page.getByTestId('admin-account')).toContainText(username);
    await expect(page.getByTestId('admin-new-username')).toBeHidden();
  };

  await rename('chief');
  await page.getByTestId('logout').click();
  await page.getByTestId('login-username').fill('chief');
  await page.getByTestId('login-password').fill(ADMIN_PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('admin-search')).toBeVisible({ timeout: 20_000 });
  await rename(ADMIN_USERNAME);
});

async function openMenuItem(page: Page, testId: string) {
  await page.getByTestId('pad-menu').click();
  await page.getByTestId(testId).click();
}

test('an earlier version comes back in one click, also for a protected pad', async ({ page }) => {
  await loginAsAdmin(page);
  await page.goto(`/${uniqueName('history')}`);
  await setPassword(page, 'pad password');
  const longText = 'a long text that will be deleted by mistake '.repeat(3);
  await write(page, longText);
  await write(page, 'oops');

  await openMenuItem(page, 'pad-history');
  await page.getByTestId('pad-version').first().click();
  await expect(page.getByTestId('pad-version-text')).toHaveText(longText);
  await page.getByTestId('pad-restore-version').click();
  await expect(page.getByTestId('pad-content')).toHaveValue(longText);
  await expectSaved(page);

  // The replaced text is kept in turn
  await openMenuItem(page, 'pad-history');
  await page.getByTestId('pad-version').first().click();
  await expect(page.getByTestId('pad-version-text')).toHaveText('oops');
});

test('a read-only link shows a protected pad and its changes, until it is disabled', async ({ page, browser }) => {
  await page.goto(`/${uniqueName('readonly')}`);
  await setPassword(page, 'pad password');
  await write(page, 'shared text');
  await openMenuItem(page, 'pad-read-link');
  await page.getByTestId('pad-create-read-link').click();
  await expect(page.getByTestId('pad-read-url')).toHaveValue(/\/r\/[0-9a-f]{20}#[\w-]{43}$/);
  const url = await page.getByTestId('pad-read-url').inputValue();
  await page.keyboard.press('Escape');

  const reader = await (await browser.newContext()).newPage();
  const sent: string[] = [];
  reader.on('request', request => sent.push(`${request.url()} ${JSON.stringify(request.headers())}`));
  await reader.goto(url);
  await expect(reader.getByTestId('read-content')).toHaveText('shared text');
  await expect(reader.getByRole('textbox')).toHaveCount(0);
  expect(sent.join('\n')).not.toContain(url.split('#')[1]);

  await write(page, 'edited text');
  await expect(reader.getByTestId('read-content')).toHaveText('edited text', { timeout: 10_000 });

  await openMenuItem(page, 'pad-read-link');
  await page.getByTestId('pad-remove-read-link').click();
  await expect(page.getByTestId('pad-create-read-link')).toBeVisible();
  await expect(reader.getByTestId('read-message')).toBeVisible({ timeout: 10_000 });
  await expect(reader.getByTestId('read-content')).toHaveCount(0);
});

for (const isProtected of [false, true]) {
  test(`${isProtected ? 'a protected' : 'an open'} pad can be written without network, even after closing the page`, async ({ page, browser, browserName }) => {
    test.skip(browserName === 'firefox', 'Its simulated disconnection also blocks the service worker');
    // Passwords need an admin. Elsewhere, as an admin does not have to unlock the pads.
    await loginAsAdmin(await (await browser.newContext()).newPage());
    const name = uniqueName('offline');
    await page.goto(`/${name}`);

    if (isProtected) {
      await setPassword(page, 'pad password');
    }

    await write(page, 'online text');
    // Ready to open the page without network
    await expect.poll(async () => page.evaluate(async () => Boolean(await caches.match('/__page')))).toBe(true);
    await page.waitForTimeout(1500);

    await page.context().setOffline(true);
    await page.getByTestId('pad-content').fill('offline text');
    await expect(page.getByTestId('pad-status')).toHaveAttribute('data-status', 'offline');

    if (isProtected) {
      const copies = await page.evaluate(async () => new Promise<string>((resolve) => {
        const request = indexedDB.open('enclosed-notepad-copies');
        request.onsuccess = () => {
          const all = request.result.transaction('copies').objectStore('copies').getAll();
          all.onsuccess = () => resolve(JSON.stringify(all.result));
        };
      }));
      expect(copies).toContain(name);
      expect(copies).not.toContain('offline text');
    }

    page.on('dialog', dialog => dialog.accept());
    await page.goto('about:blank');
    await page.goto(`/${name}`);

    if (isProtected) {
      await unlock(page, 'wrong password');
      await expect(page.getByTestId('pad-unlock-error')).not.toBeEmpty();
      await unlock(page, 'pad password');
    }

    await expect(page.getByTestId('pad-content')).toHaveValue('offline text');
    await page.getByTestId('pad-content').fill('more offline text');
    await expect(page.getByTestId('pad-status')).toHaveAttribute('data-status', 'offline');

    await page.context().setOffline(false);
    await expectSaved(page);
    const { pad } = await (await page.request.get(`/api/pads/${name}`)).json();
    expect(pad.content).toBe(isProtected ? undefined : 'more offline text');
    await page.reload();

    if (isProtected) {
      await unlock(page, 'pad password');
    }

    await expect(page.getByTestId('pad-content')).toHaveValue('more offline text');
  });
}

test('changes made without network do not silently replace those made elsewhere', async ({ page, browser }) => {
  const name = uniqueName('offline-conflict');
  await page.goto(`/${name}`);
  await write(page, 'original');
  await page.waitForTimeout(1500);
  await page.context().setOffline(true);
  await page.getByTestId('pad-content').fill('written offline');
  await expect(page.getByTestId('pad-status')).toHaveAttribute('data-status', 'offline');

  const other = await (await browser.newContext()).newPage();
  await other.goto(`/${name}`);
  await write(other, 'written elsewhere');

  // Leaving lifts the simulated disconnection: this page then tries to save a last time, hence the change made before
  page.on('dialog', dialog => dialog.accept());
  await page.goto('about:blank');

  await page.context().setOffline(false);
  await page.goto(`/${name}`);
  await expect(page.getByTestId('pad-notice')).toBeVisible();
  await expect(page.getByTestId('pad-content')).toHaveValue('written offline');
  await page.getByTestId('pad-keep-theirs').click();
  await expect(page.getByTestId('pad-content')).toHaveValue('written elsewhere');

  // The abandoned text does not come back
  await page.waitForTimeout(1000);
  await page.reload();
  await expect(page.getByTestId('pad-content')).toHaveValue('written elsewhere');
  await expectSaved(page);
});

test('the admin restores a deleted pad from the trash', async ({ page }) => {
  await loginAsAdmin(page);
  const name = uniqueName('trashed');
  await page.goto(`/${name}`);
  await setPassword(page, 'pad password');
  await write(page, 'deleted by mistake');
  await openMenuItem(page, 'pad-delete');
  await page.getByTestId('confirm-dialog-confirm').click();
  await expect(page).not.toHaveURL(new RegExp(`/${name}$`));

  await page.goto('/admin');
  await page.getByTestId('admin-tab-trash').click();
  const row = page.locator(`[data-test-id="admin-trashed-pad"][data-pad-name="${name}"]`);
  await expect(row.getByTestId('admin-pad-preview')).toHaveText('deleted by mistake');
  await row.getByTestId('admin-restore-pad').click();
  await expect(row).toHaveCount(0);
  await page.goto(`/${name}`);
  await expect(page.getByTestId('pad-content')).toHaveValue('deleted by mistake');
});

test('the admin sees who logged in and who failed', async ({ page, browser }) => {
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/login');
  await visitor.getByTestId('login-username').fill('a secret typed in the wrong field');
  await visitor.getByTestId('login-password').fill('whatever password');
  await visitor.getByTestId('login-submit').click();
  await expect(visitor.getByTestId('login-error')).not.toBeEmpty({ timeout: 20_000 });

  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-logins').click();
  await expect(page.locator('[data-test-id="admin-login"][data-result="success"]').first()).toContainText(ADMIN_USERNAME);
  await expect(page.locator('[data-test-id="admin-login"][data-result="failure"]').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('a secret typed in the wrong field');
});

test('a backup brings everything back, and a broken file changes nothing', async ({ page }, testInfo) => {
  await loginAsAdmin(page);
  const name = uniqueName('backup');
  await page.goto(`/${name}`);
  await setPassword(page, 'pad password');
  await write(page, 'in the backup');

  await page.goto('/admin');
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId('admin-section-backup').click();
  await page.getByTestId('backup-download').click();
  await page.getByTestId('backup-password').fill('not the password');
  await page.getByTestId('backup-submit').click();
  await expect(page.getByTestId('backup-error')).not.toBeEmpty({ timeout: 20_000 });
  await page.getByTestId('backup-password').fill(ADMIN_PASSWORD);
  const downloading = page.waitForEvent('download');
  await page.getByTestId('backup-submit').click();
  const path = testInfo.outputPath('backup.ndjson.gz');
  await (await downloading).saveAs(path);

  await page.goto(`/${name}`);
  await write(page, 'after the backup');

  await page.goto('/admin');
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId('admin-section-backup').click();
  const file = await readFile(path);
  const restore = async (buffer: Buffer) => {
    await page.getByTestId('backup-file').setInputFiles({ name: 'backup.ndjson.gz', mimeType: 'application/gzip', buffer });
    await page.getByTestId('backup-password').fill(ADMIN_PASSWORD);
    await page.getByTestId('backup-submit').click();
  };
  await restore(file.subarray(0, Math.floor(file.length / 2)));
  await expect(page.getByTestId('backup-error')).not.toBeEmpty({ timeout: 20_000 });
  await page.keyboard.press('Escape');

  await restore(file);
  await expect(page.getByTestId('login-password')).toBeVisible({ timeout: 20_000 });
  await loginAsAdmin(page);
  await page.goto(`/${name}`);
  await expect(page.getByTestId('pad-content')).toHaveValue('in the backup');
});

test('the settings are as wide as the tabs, and fit on a phone', async ({ page }, testInfo) => {
  await loginAsAdmin(page);
  const getBox = async (testId: string, path: string) => (await page.getByTestId(testId).locator(`xpath=${path}`).boundingBox())!;

  await page.getByTestId('admin-tab-settings').click();
  await expect(page.getByTestId('admin-section-backup')).toBeVisible();
  const sections = await page.locator('[data-test-id^="admin-section-"]').evaluateAll(buttons => buttons.map(button => button.getAttribute('data-test-id')!));
  expect(sections.length).toBeGreaterThan(5);

  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });

    for (const section of sections) {
      await page.getByTestId(section).click();
      const tabs = await getBox('admin-tab-settings', '..');
      const content = await getBox('admin-save-settings', 'ancestor::form/..');
      expect(Math.abs(content.x + content.width - tabs.x - tabs.width), `${section} at ${width}px`).toBeLessThan(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${section} at ${width}px`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: testInfo.outputPath(`${section}-${width}.png`) });
    }
  }
});

test('the logins, the bans and the creators are listed 50 at a time', async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  await loginAsAdmin(page);
  const listing = page.waitForRequest(request => request.url().includes('/api/admin/access'));
  await page.getByTestId('admin-tab-access').click();
  const adminHeaders = { 'X-Admin-Token': (await (await listing).allHeaders())['x-admin-token']! };

  for (let i = 1; i <= 55; i++) {
    const headers = { 'X-Forwarded-For': `198.51.100.${i}` };
    const content = { content: 'text', encryption: null, ttlInSeconds: null, baseVersion: 0 };
    expect((await request.put(`/api/pads/${uniqueName('many')}`, { headers, data: content })).status()).toBe(200);
    expect((await request.post('/api/auth/login', { headers, data: { username: `nobody-${i}`, token: 'a'.repeat(43) } })).status()).toBe(401);
  }

  const { banCount } = await (await request.get('/api/admin/access', { headers: adminHeaders })).json();
  for (let i = 1; i <= 51 - banCount; i++) {
    expect((await request.post('/api/admin/bans', { headers: adminHeaders, data: { range: `203.0.113.${i}`, durationMinutes: null } })).status()).toBe(200);
  }

  await page.reload();
  await page.getByTestId('admin-tab-logins').click();
  const logins = page.getByTestId('admin-login');
  await expect(logins).toHaveCount(50);
  const firstRow = await logins.first().textContent();
  await page.screenshot({ path: testInfo.outputPath('logins.png'), fullPage: true });
  await page.getByTestId('admin-logins-next-page').click();
  await expect(logins.first()).not.toHaveText(firstRow!);

  // Another period starts from its first page
  const filtered = page.waitForResponse(response => response.url().endsWith('/api/admin/logins?page=1&withinHours=1'));
  await page.getByTestId('admin-logins-period').selectOption({ index: 1 });
  expect((await filtered).status()).toBe(200);
  await expect(logins).toHaveCount(50);
  await expect(logins.first()).toHaveText(firstRow!);

  await page.getByTestId('admin-tab-access').click();
  const bans = page.getByTestId('admin-ban');
  const creators = page.getByTestId('admin-creator');
  await expect(bans).toHaveCount(50);
  await expect(creators).toHaveCount(50);
  await page.screenshot({ path: testInfo.outputPath('access.png'), fullPage: true });
  await page.getByTestId('admin-creators-next-page').click();
  await expect(creators).not.toHaveCount(50);
  await expect(creators).not.toHaveCount(0);
  await expect(bans).toHaveCount(50);

  // Lifting the only ban of the last page goes back to the previous one
  await page.getByTestId('admin-bans-next-page').click();
  await expect(bans).toHaveCount(1);
  await bans.getByTestId('admin-unban').click();
  await expect(bans).toHaveCount(50);
  await expect(page.getByTestId('admin-bans-next-page')).toBeHidden();
});

// Last one, as the other tests log in with the first password
test('after changing the admin password, the pads protected before are still readable', async ({ page, browser }) => {
  const name = uniqueName('before');
  await page.goto(`/${name}`);
  await write(page, 'old secret');
  await setPassword(page, 'pad password');

  const otherPage = await (await browser.newContext()).newPage();
  await loginAsAdmin(otherPage);

  await loginAsAdmin(page);
  await page.getByTestId('admin-tab-settings').click();
  await page.getByTestId('admin-section-admin').click();
  const change = async (currentPassword: string) => {
    await page.getByTestId('admin-current-password').fill(currentPassword);
    await page.getByTestId('admin-new-password').fill('another admin password');
    await page.getByTestId('admin-new-password-confirmation').fill('another admin password');
    await page.getByTestId('admin-change-password').click();
  };
  await change('not the password');
  await expect(page.getByTestId('admin-change-password-error')).not.toBeEmpty({ timeout: 20_000 });
  await change(ADMIN_PASSWORD);
  await expect(page.getByTestId('admin-current-password')).toHaveValue('', { timeout: 20_000 });

  // The other sessions are closed, this one goes on
  await otherPage.reload();
  await expect(otherPage.getByTestId('login-password')).toBeVisible();
  await page.goto(`/${name}`);
  await expect(page.getByTestId('pad-content')).toHaveValue('old secret');

  await otherPage.getByTestId('login-username').fill(ADMIN_USERNAME);
  await otherPage.getByTestId('login-password').fill('another admin password');
  await otherPage.getByTestId('login-submit').click();
  await expect(otherPage.locator(`[data-pad-name="${name}"]`).getByTestId('admin-pad-preview')).toHaveText('old secret', { timeout: 20_000 });
});
