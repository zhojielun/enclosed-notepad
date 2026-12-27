import type { MiddlewareHandler } from 'hono';
import type { ServerInstance, ServerInstanceGenerics } from '../app/server.types';
import type { PadRepository } from '../pads/pads.types';
import type { SettingsStore } from '../settings/settings';
import { createPadNotFoundError } from '../pads/pads.errors';
import { createPadPreview } from '../pads/pads.models';
import { emptyTrash, removeTrashedPad, restoreTrashedPad } from '../pads/pads.usecases';

export { registerAdminPadsRoutes };

// The trash and the versions. The routes of pads.routes.ts only give the versions of the current password.
function registerAdminPadsRoutes({ app, adminMiddleware, padRepository, settingsStore }: {
  app: ServerInstance;
  adminMiddleware: MiddlewareHandler<ServerInstanceGenerics>;
  padRepository: PadRepository;
  settingsStore: SettingsStore;
}) {
  app.get('/api/admin/pads/:name/history', adminMiddleware, async (context) => {
    const { versions } = await padRepository.history.getVersions({ name: context.req.param('name') });

    return context.json({
      versions: versions.toReversed().map(({ encryption, ...version }) => ({ ...version, salt: encryption?.salt ?? null, sealedKey: encryption?.sealedKey ?? null })),
    });
  });

  app.get('/api/admin/pads/:name/history/:version', adminMiddleware, async (context) => {
    const { content } = await padRepository.history.getContent({ name: context.req.param('name'), version: Number(context.req.param('version')) });

    if (content === null) {
      throw createPadNotFoundError();
    }

    return context.json({ content });
  });

  app.get('/api/admin/trash', adminMiddleware, async (context) => {
    const [{ trashedPads }, { settings: { previewLength } }] = await Promise.all([padRepository.trash.getTrashedPads(), settingsStore.getSettings()]);

    return context.json({
      trashedPads: trashedPads.map(({ id, deletedAt, summary }) => ({
        ...summary,
        id,
        deletedAt,
        preview: summary.isEncrypted ? summary.preview : createPadPreview({ content: summary.preview, length: previewLength }),
      })),
    });
  });

  app.post('/api/admin/trash/:id/restore', adminMiddleware, async (context) => {
    const { name } = await restoreTrashedPad({ id: context.req.param('id'), padRepository });

    return context.json({ name });
  });

  app.delete('/api/admin/trash/:id', adminMiddleware, async (context) => {
    await removeTrashedPad({ id: context.req.param('id'), padRepository });

    return context.json({ isDeleted: true });
  });

  app.delete('/api/admin/trash', adminMiddleware, async (context) => {
    await emptyTrash({ padRepository });

    return context.json({ isDeleted: true });
  });
}
