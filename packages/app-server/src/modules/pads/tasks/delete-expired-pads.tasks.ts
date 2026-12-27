import type { SettingsStore } from '../../settings/settings';
import type { PadRepository } from '../pads.types';
import { defineTask } from '../../tasks/tasks.models';
import { deleteExpiredPads, emptyTrash } from '../pads.usecases';

export function createDeleteExpiredPadsTask({ padRepository, settingsStore }: { padRepository: PadRepository; settingsStore: SettingsStore }) {
  return defineTask({
    name: 'deleteExpiredPads',
    isEnabled: true,
    cronSchedule: '0 * * * *',
    runOnStartup: true,
    handler: async ({ logger, now }) => {
      const { settings: { trashDays } } = await settingsStore.getSettings();
      const result = await deleteExpiredPads({ padRepository, now });
      const { trashedPadCount } = await emptyTrash({ maxDays: trashDays, padRepository, now });

      logger.info({ ...result, trashedPadCount }, 'Expired pads deleted');
    },
  });
}
