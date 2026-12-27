import { describe, expect, test } from 'vitest';
import { createMemoryStorage } from '../storage/factories/memory.storage';
import { createSettingsStore } from './settings';
import { buildManifest, renderIndexHtml } from './site.models';

const indexHtmlContent = `<html><head><title>x</title><meta name="title" content="x"><meta name="description" content="x">
<link rel="icon" href="/favicon.ico" /><link rel="manifest" href="/site.webmanifest"></head><body><h1 class="sr-only">x</h1><p class="sr-only">x</p></body></html>`;

async function render({ iconHash, ...settings }: { iconHash?: string; siteName?: string; siteDescription?: string; editorPlaceholder?: string } = {}) {
  const settingsStore = createSettingsStore({ storage: createMemoryStorage().storage });
  await settingsStore.updateSettings({ settings });

  return renderIndexHtml({ indexHtmlContent, iconHash, ...await settingsStore.getSettings(), ...await settingsStore.getPublicSettings() });
}

describe('site models', () => {
  test('the page has the name and description of the site', async () => {
    expect(await render()).to.contain('<title>随手记 - 打开就写，可加密</title>');

    const html = await render({ siteName: 'My notes', siteDescription: 'Mine only' });
    expect(html).to.contain('<title>My notes - Mine only</title>');
    expect(html).to.contain('<h1 class="sr-only">My notes - Mine only</h1>');
    expect(html).to.contain('name="description" content="Mine only"');
  });

  test('the texts of the admin cannot break the page', async () => {
    const html = await render({ siteName: '"><script>$& $1', editorPlaceholder: '</script><img src=x>' });

    expect(html).to.contain('<title>&quot;&gt;&lt;script&gt;$&amp; $1 - ');
    expect(html).not.to.contain('</script><img');
    expect(html.match(/<script>/g)).to.have.length(1);
  });

  test('the custom code is added as is, except where it is excluded', async () => {
    const settingsStore = createSettingsStore({ storage: createMemoryStorage().storage });
    await settingsStore.updateSettings({ settings: { customHead: '<style>$& a</style>', customBody: '<p>end</p>' } });
    const options = { indexHtmlContent, ...await settingsStore.getSettings(), ...await settingsStore.getPublicSettings() };

    expect(renderIndexHtml(options)).to.contain('<style>$& a</style></head>').and.to.contain('<p>end</p></body>');
    expect(renderIndexHtml({ ...options, isCustomCodeIncluded: false })).not.to.contain('$& a');
  });

  test('a custom icon replaces the default ones', async () => {
    const html = await render({ iconHash: 'abc' });

    expect(html).not.to.contain('favicon.ico');
    expect(html).to.contain('<link rel="icon" type="image/png" href="/api/site-icon?v=abc">');
    expect(html).to.contain('rel="manifest"');
    expect(buildManifest({ siteName: 'My notes', iconHash: 'abc' })).toMatchObject({ name: 'My notes', icons: [{ src: '/api/site-icon?v=abc' }] });
  });
});
