import type { Settings, SettingsStore } from './settings';
import { escape } from 'lodash-es';
import { injectPublicConfigInIndex } from '../app/config/config.models';

export { buildManifest, DEFAULT_SITE_NAME, renderIndexHtml };

const DEFAULT_SITE_NAME = '随手记';
const DEFAULT_SITE_DESCRIPTION = '打开就写，可加密';

type PublicSettings = Awaited<ReturnType<SettingsStore['getPublicSettings']>>['publicSettings'];

const buildIconPath = ({ iconHash }: { iconHash: string }) => `/api/site-icon?v=${iconHash}`;

// The texts come from the admin: they are escaped, except for the custom code, and never used as replacement patterns
function renderIndexHtml({
  indexHtmlContent,
  settings,
  isCustomCodeIncluded = true,
  publicSettings,
  iconHash,
}: {
  indexHtmlContent: string;
  settings: Settings;
  isCustomCodeIncluded?: boolean;
  publicSettings: PublicSettings;
  iconHash?: string;
}) {
  const { siteName, siteDescription } = publicSettings;
  const title = escape(`${siteName || DEFAULT_SITE_NAME} - ${siteDescription || DEFAULT_SITE_DESCRIPTION}`);

  let html = indexHtmlContent
    .replace(/(<title>)[^<]*/, (_, start: string) => `${start}${title}`)
    .replace(/(<meta name="title" content=")[^"]*/, (_, start: string) => `${start}${title}`)
    .replace(/(<h1 class="sr-only">)[^<]*/, (_, start: string) => `${start}${title}`);

  if (siteDescription) {
    html = html
      .replace(/(<meta name="description" content=")[^"]*/, (_, start: string) => `${start}${escape(siteDescription)}`)
      .replace(/(<p class="sr-only">)[^<]*/, (_, start: string) => `${start}${escape(siteDescription)}`);
  }

  if (iconHash) {
    const path = buildIconPath({ iconHash });
    html = html
      .replace(/<link rel="(?:icon|apple-touch-icon)"[^>]*>\s*/g, '')
      .replace('</head>', () => `<link rel="icon" type="image/png" href="${path}"><link rel="apple-touch-icon" href="${path}"></head>`);
  }

  const { shareTtlSeconds, isShareDeletedAfterReading, isShareNoExpirationAllowed, customHead, customBody } = settings;

  const publicConfig = {
    defaultNoteTtlSeconds: shareTtlSeconds ?? 3600,
    defaultNoteNoExpiration: shareTtlSeconds === null && isShareNoExpirationAllowed,
    defaultDeleteNoteAfterReading: isShareDeletedAfterReading,
    isSettingNoExpirationAllowed: isShareNoExpirationAllowed,
    notepad: publicSettings,
  };

  html = injectPublicConfigInIndex({ publicConfig, indexHtmlContent: html });

  if (!isCustomCodeIncluded) {
    return html;
  }

  // The head comes last, for the tags it may contain to not be taken for those of the page
  return html
    .replace('</body>', () => `${customBody}</body>`)
    .replace('</head>', () => `${customHead}</head>`);
}

function buildManifest({ siteName, iconHash }: { siteName: string; iconHash?: string }) {
  const name = siteName || DEFAULT_SITE_NAME;

  return {
    name,
    short_name: name,
    icons: iconHash
      ? [{ src: buildIconPath({ iconHash }), sizes: '192x192', type: 'image/png' }]
      : [192, 512].map(size => ({ src: `/android-chrome-${size}x${size}.png`, sizes: `${size}x${size}`, type: 'image/png' })),
    theme_color: '#ffffff',
    background_color: '#ffffff',
    display: 'standalone',
  };
}
