import { A, type RouteDefinition } from '@solidjs/router';
import { lazy } from 'solid-js';
import { getConfig } from './modules/config/config.provider';
import { NOTE_ID_REGEX } from './modules/notes/notes.constants';
import { buildViewNotePagePath } from './modules/notes/notes.models';
import { isValidPadName } from './modules/pads/pads.models';
import { NewPadPage, PadPage } from './modules/pads/pages/pad.page';
import { Button } from './modules/ui/components/button';
import { AppLayout } from './modules/ui/layouts/app.layout';

// Only the pads are in the main script, to open them faster
const AdminPage = lazy(async () => ({ default: (await import('./modules/admin/pages/admin.page')).AdminPage }));
const LoginPage = lazy(async () => ({ default: (await import('./modules/auth/pages/login.page')).LoginPage }));
const CreateNotePage = lazy(async () => ({ default: (await import('./modules/notes/pages/create-note.page')).CreateNotePage }));
const ReadPage = lazy(async () => ({ default: (await import('./modules/pads/pages/read.page')).ReadPage }));
const ViewNotePage = lazy(async () => ({ default: (await import('./modules/notes/pages/view-note.page')).ViewNotePage }));

export function getRoutes(): RouteDefinition[] {
  const config = getConfig();
  const viewNotePath = buildViewNotePagePath({ prefix: config.viewNotePathPrefix });

  return [
    {
      path: '/',
      component: NewPadPage,
    },
    {
      path: '/admin',
      component: AdminPage,
    },
    {
      path: '/r/:readId',
      component: ReadPage,
    },
    {
      path: '/:name',
      component: PadPage,
      matchFilters: {
        name: isValidPadName,
      },
    },
    {
      path: '/',
      component: AppLayout,
      children: [

        {
          path: '/share',
          component: CreateNotePage,
        },
        {
          path: viewNotePath,
          component: ViewNotePage,
          matchFilters: {
            noteId: NOTE_ID_REGEX,
          },
        },
        {
          path: '*404',
          component: () => (
            <div class="flex flex-col items-center justify-center mt-6">
              <div class="text-3xl font-light text-muted-foreground">404</div>
              <h1 class="font-semibold text-lg my-2">Page Not Found</h1>
              <p class="text-muted-foreground">The page you are looking for does not exist.</p>
              <p class="text-muted-foreground">Please check the URL and try again.</p>
              <Button as={A} href="/" class="mt-4" variant="secondary">
                <div class="i-tabler-arrow-left mr-2"></div>
                Go back home
              </Button>
            </div>
          ),
        },
      ],
    },
    {
      path: '/login',
      component: LoginPage,
    },
  ];
}
