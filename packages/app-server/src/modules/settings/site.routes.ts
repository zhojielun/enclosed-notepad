import type { ServerInstance } from '../app/server.types';
import type { SettingsStore } from './settings';
import { Buffer } from 'node:buffer';
import { buildManifest } from './site.models';

export { registerSiteRoutes };

function registerSiteRoutes({ app, settingsStore }: { app: ServerInstance; settingsStore: SettingsStore }) {
  app.get('/api/site-icon', async (context) => {
    const { icon } = await settingsStore.getSiteIcon();

    if (!icon) {
      return context.body(null, 404);
    }

    // The address contains a hash of the icon
    context.header('Cache-Control', 'public, max-age=31536000, immutable');
    context.header('Content-Type', 'image/png');

    return context.body(new Uint8Array(Buffer.from(icon.png, 'base64')));
  });

  app.get('/site.webmanifest', async (context) => {
    const [{ settings: { siteName } }, { icon }] = await Promise.all([settingsStore.getSettings(), settingsStore.getSiteIcon()]);
    context.header('Cache-Control', 'no-cache');

    return context.json(buildManifest({ siteName, iconHash: icon?.hash }));
  });
}
