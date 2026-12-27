// Nothing comes from the environment: what can be changed is in the settings of the admin page
export function getConfig() {
  return {
    server: {
      port: 8787,
      // Includes the time to receive the request, which can hold large files
      routeTimeoutMs: 60_000,
    },
    storage: {
      notesPath: './.data/notes',
      // Must not be inside the notes directory
      notepadPath: './.data/notepad',
      // The data as it was before restoring a backup
      backupsPath: './.data/backups',
    },
    // The settings of the admin page replace these, see `registerSharingRestrictions`
    notes: {
      maxEncryptedPayloadLength: 50 * 1024 * 1024,
      isNoExpirationAllowed: true,
    },
  };
}
