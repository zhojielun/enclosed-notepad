import type { Config } from './config.types';

export const buildTimeConfig: Config = {
  baseApiUrl: '/',
  repositoryUrl: 'https://github.com/zhojielun/enclosed-notepad',
  defaultDeleteNoteAfterReading: false,
  defaultNoteTtlSeconds: 3600,
  defaultNoteNoExpiration: false,
  isSettingNoExpirationAllowed: true,
  viewNotePathPrefix: '/',
};
