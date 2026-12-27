import { get, pick } from 'lodash-es';
import { createSignal } from 'solid-js';

export { getPublicSettings, updatePublicSettings };

// The settings chosen by the admin that any visitor needs. null means "none", and an empty text "the default one".
export type PublicSettings = {
  editorMargin: number;
  // null follows the width of the browser
  editorMaxWidth: number | null;
  editorFontSize: number;
  editorLineHeight: number;
  editorPlaceholder: string;
  defaultTtlDays: number | null;
  ttlOptionsDays: number[];
  randomNameLength: number;
  homePadName: string;
  saveDelayMs: number;
  pollIntervalSeconds: number;
  maxVersions: number;
  trashDays: number;
  creationAccess: 'everyone' | 'users' | 'admin';
  isPasswordRequired: boolean;
  minPasswordLength: number;
  rememberDays: number | null;
  autoLockMinutes: number | null;
  previewLength: number;
  siteName: string;
  siteDescription: string;
  isSharingEnabled: boolean;
};

const DEFAULT_SETTINGS: PublicSettings = {
  editorMargin: 20,
  editorMaxWidth: null,
  editorFontSize: 16,
  editorLineHeight: 1.75,
  editorPlaceholder: '',
  defaultTtlDays: null,
  ttlOptionsDays: [1, 7, 30],
  randomNameLength: 5,
  homePadName: '',
  saveDelayMs: 600,
  pollIntervalSeconds: 4,
  maxVersions: 30,
  trashDays: 30,
  creationAccess: 'everyone',
  isPasswordRequired: false,
  minPasswordLength: 8,
  rememberDays: null,
  autoLockMinutes: null,
  previewLength: 100,
  siteName: '',
  siteDescription: '',
  isSharingEnabled: true,
};

// The server writes the settings in the page, no request is needed to display a pad
const [getPublicSettings, setPublicSettings] = createSignal<PublicSettings>({
  ...DEFAULT_SETTINGS,
  ...get(globalThis, '__CONFIG__.notepad', {}),
});

function updatePublicSettings(settings: PublicSettings) {
  setPublicSettings(pick(settings, Object.keys(DEFAULT_SETTINGS) as (keyof PublicSettings)[]));
}
