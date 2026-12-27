import type { Logger } from '../shared/logger/logger.types';
import type { NotesRepository } from './notes.types';
import { createNoteNotFoundError } from './notes.errors';
import { isNoteExpired } from './notes.models';

export { deleteExpiredNotes, getRefreshedNote };

async function getRefreshedNote({
  noteId,
  notesRepository,
  now = new Date(),
}: {
  noteId: string;
  notesRepository: NotesRepository;
  now?: Date;
}) {
  const { note } = await notesRepository.getNoteById({ noteId });

  if (isNoteExpired({ note, now })) {
    await notesRepository.deleteNoteById({ noteId });

    throw createNoteNotFoundError();
  }

  if (note.deleteAfterReading) {
    await notesRepository.deleteNoteById({ noteId });
  }

  return {
    note,
  };
}

async function deleteExpiredNotes({ notesRepository, logger, now = new Date() }: { notesRepository: NotesRepository; logger: Logger; now?: Date }) {
  const { noteIds } = await notesRepository.getNotesIds();
  let expiredNoteCount = 0;

  for (const noteId of noteIds) {
    try {
      const { note } = await notesRepository.getNoteById({ noteId });

      if (isNoteExpired({ note, now })) {
        await notesRepository.deleteNoteById({ noteId });
        expiredNoteCount++;
      }
    } catch (error) {
      logger.error({ error, noteId }, 'Unable to process expiration check for note');
    }
  }

  return { noteCount: noteIds.length, expiredNoteCount };
}
