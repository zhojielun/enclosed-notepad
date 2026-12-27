import { defineTask } from '../../tasks/tasks.models';
import { createNoteRepository } from '../notes.repository';
import { deleteExpiredNotes } from '../notes.usecases';

export const deleteExpiredNotesTask = defineTask({
  name: 'deleteExpiredNotes',
  isEnabled: true,
  cronSchedule: '0 * * * *',
  runOnStartup: true,
  handler: async ({ storage, logger, now }) => {
    const result = await deleteExpiredNotes({ notesRepository: createNoteRepository({ storage }), logger, now });

    logger.info(result, 'Expired notes deleted');
  },
});
