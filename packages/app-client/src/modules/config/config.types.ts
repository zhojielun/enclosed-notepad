export type Config = {
  baseApiUrl: string;
  repositoryUrl: string;
  defaultDeleteNoteAfterReading: boolean;
  defaultNoteTtlSeconds: number;
  isSettingNoExpirationAllowed: boolean;
  defaultNoteNoExpiration: boolean;
  viewNotePathPrefix: string;
};
