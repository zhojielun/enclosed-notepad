import type { Storage } from '../storage/storage.types';
import { createHash } from 'node:crypto';
import { pick } from 'lodash-es';
import { z } from 'zod';
import { isValidPadName } from '../pads/pads.models';

export { createSettingsStore };

const SETTINGS_KEY = 'admin:settings';
const ICON_KEY = 'admin:site-icon';
const DAY_IN_MINUTES = 24 * 60;

// The limits are duplicated in the client's settings-panel.tsx. null always means "none", and an empty text "the default one".
export const settingsSchema = z.object({
  editorMargin: z.number().int().min(0).max(1000),
  editorMaxWidth: z.number().int().min(320).max(10_000).nullable(),
  editorFontSize: z.number().int().min(10).max(40),
  editorLineHeight: z.number().min(1).max(3),
  editorPlaceholder: z.string().max(500),

  defaultTtlDays: z.number().int().min(1).max(365).nullable(),
  ttlOptionsDays: z.array(z.number().int().min(1).max(365)).max(10),
  randomNameLength: z.number().int().min(3).max(32),
  homePadName: z.string().trim().refine(name => name === '' || isValidPadName({ name })),
  maxContentLength: z.number().int().min(1000).max(20_000_000),
  saveDelayMs: z.number().int().min(200).max(10_000),
  pollIntervalSeconds: z.number().int().min(2).max(300),

  // How many previous contents are kept for each pad
  maxVersions: z.number().int().min(0).max(200),
  // Zero deletes at once
  trashDays: z.number().int().min(0).max(365),

  creationAccess: z.enum(['everyone', 'users', 'admin']),
  isPasswordRequired: z.boolean(),
  // Checked by the browser only, as the server never receives the passwords
  minPasswordLength: z.number().int().min(1).max(128),
  maxFailedAttempts: z.number().int().min(3).max(1000),
  failedAttemptsWindowMinutes: z.number().int().min(1).max(DAY_IN_MINUTES),
  rememberDays: z.number().int().min(1).max(3650).nullable(),
  autoLockMinutes: z.number().int().min(1).max(DAY_IN_MINUTES).nullable(),

  isAutoBanEnabled: z.boolean(),
  // More than this number of creations within the window bans the client
  autoBanMaxCreations: z.number().int().min(1).max(10_000),
  autoBanWindowMinutes: z.number().int().min(1).max(DAY_IN_MINUTES),
  autoBanDurationMinutes: z.number().int().min(1).max(365 * DAY_IN_MINUTES),
  ipv4PrefixLength: z.number().int().min(8).max(32),
  ipv6PrefixLength: z.number().int().min(32).max(128),
  allowedIpRanges: z.array(z.string().max(100)).max(200),
  // What banned clients can still do with the existing notes
  bannedIpAccess: z.enum(['edit', 'read', 'none']),

  userSessionDays: z.number().int().min(1).max(365),
  adminSessionHours: z.number().int().min(1).max(365 * 24),
  adminPageSize: z.number().int().min(10).max(200),
  adminSort: z.enum(['updated', 'created', 'name', 'size']),
  previewLength: z.number().int().min(10).max(300),

  siteName: z.string().trim().max(50),
  siteDescription: z.string().trim().max(200),
  isSharingEnabled: z.boolean(),
  shareTtlSeconds: z.number().int().min(600).max(30 * 24 * 60 * 60).nullable(),
  isShareDeletedAfterReading: z.boolean(),
  isShareNoExpirationAllowed: z.boolean(),
  // Of the encrypted payload
  maxShareSizeMb: z.number().int().min(1).max(100),

  // HTML added to the pages as is
  customHead: z.string().max(100_000),
  customBody: z.string().max(100_000),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingsStore = ReturnType<typeof createSettingsStore>;

// What any visitor can know
const PUBLIC_SETTINGS = [
  'editorMargin',
  'editorMaxWidth',
  'editorFontSize',
  'editorLineHeight',
  'editorPlaceholder',
  'defaultTtlDays',
  'ttlOptionsDays',
  'randomNameLength',
  'homePadName',
  'saveDelayMs',
  'pollIntervalSeconds',
  'maxVersions',
  'trashDays',
  'creationAccess',
  'isPasswordRequired',
  'minPasswordLength',
  'rememberDays',
  'autoLockMinutes',
  'previewLength',
  'siteName',
  'siteDescription',
  'isSharingEnabled',
] as const satisfies (keyof Settings)[];

function buildDefaultSettings(): Settings {
  return {
    editorMargin: 20,
    editorMaxWidth: null,
    editorFontSize: 16,
    editorLineHeight: 1.75,
    editorPlaceholder: '',

    defaultTtlDays: null,
    ttlOptionsDays: [1, 7, 30],
    randomNameLength: 5,
    homePadName: '',
    maxContentLength: 3_000_000,
    saveDelayMs: 600,
    pollIntervalSeconds: 4,

    maxVersions: 30,
    trashDays: 30,

    creationAccess: 'everyone',
    isPasswordRequired: false,
    minPasswordLength: 8,
    maxFailedAttempts: 10,
    failedAttemptsWindowMinutes: 1,
    rememberDays: null,
    autoLockMinutes: null,

    isAutoBanEnabled: true,
    autoBanMaxCreations: 20,
    autoBanWindowMinutes: 10,
    autoBanDurationMinutes: DAY_IN_MINUTES,
    ipv4PrefixLength: 32,
    ipv6PrefixLength: 64,
    allowedIpRanges: [],
    bannedIpAccess: 'edit',

    userSessionDays: 30,
    adminSessionHours: 24,
    adminPageSize: 50,
    adminSort: 'updated',
    previewLength: 100,

    siteName: '',
    siteDescription: '',
    isSharingEnabled: true,
    shareTtlSeconds: 3600,
    isShareDeletedAfterReading: false,
    isShareNoExpirationAllowed: true,
    maxShareSizeMb: 50,

    customHead: '',
    customBody: '',
  };
}

type SiteIcon = { png: string; hash: string };

// Everything is kept in memory, this must be created once per storage
function createSettingsStore({ storage }: { storage: Storage }) {
  let state: Promise<{ settings: Settings; icon: SiteIcon | null }> | undefined;

  async function loadState() {
    const [settings, icon] = await Promise.all([storage.getItem<Partial<Settings>>(SETTINGS_KEY), storage.getItem<SiteIcon>(ICON_KEY)]);

    return { settings: { ...buildDefaultSettings(), ...settings }, icon };
  }

  async function getState() {
    state ??= loadState();

    try {
      return await state;
    } catch (error) {
      state = undefined;
      throw error;
    }
  }

  return {
    // When the storage was changed by something else
    reset() {
      state = undefined;
    },

    async getSettings() {
      return { settings: (await getState()).settings };
    },

    async getPublicSettings() {
      return { publicSettings: pick((await getState()).settings, PUBLIC_SETTINGS) };
    },

    async updateSettings({ settings: changes }: { settings: Partial<Settings> }) {
      const current = await getState();
      const settings = { ...current.settings, ...changes };
      await storage.setItem(SETTINGS_KEY, settings);
      current.settings = settings;

      return { settings };
    },

    async getSiteIcon() {
      return { icon: (await getState()).icon };
    },

    async setSiteIcon({ png }: { png: string | null }) {
      const current = await getState();
      const icon = png === null ? null : { png, hash: createHash('sha256').update(png).digest('hex').slice(0, 16) };

      await (icon ? storage.setItem(ICON_KEY, icon) : storage.removeItem(ICON_KEY));
      current.icon = icon;
    },
  };
}
