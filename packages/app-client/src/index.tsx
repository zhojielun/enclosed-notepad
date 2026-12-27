/* @refresh reload */

import { ColorModeProvider, ColorModeScript, createLocalStorageManager } from '@kobalte/core/color-mode';
import { Router } from '@solidjs/router';
import { render, Suspense } from 'solid-js/web';
import { I18nProvider } from './modules/i18n/i18n.provider';
import { NoteContextProvider } from './modules/notes/notes.context';
import { registerServiceWorker } from './modules/offline/service-worker';
import { Toaster } from './modules/ui/components/sonner';
import { getRoutes } from './routes';
import '@fontsource/inter/300.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@unocss/reset/tailwind.css';
import 'virtual:uno.css';
import './app.css';

// A page opened before an update refers to scripts that no longer exist
window.addEventListener('vite:preloadError', () => {
  const lastReload = Number(sessionStorage.getItem('enclosed_reload') ?? 0);

  if (Date.now() - lastReload > 30_000) {
    sessionStorage.setItem('enclosed_reload', String(Date.now()));
    window.location.reload();
  }
});

// After the page is loaded, to not slow it down
window.addEventListener('load', () => registerServiceWorker());

render(
  () => {
    const initialColorMode = 'system';
    const colorModeStorageKey = 'enclosed_color_mode';
    const localStorageManager = createLocalStorageManager(colorModeStorageKey);

    return (
      <Router
        children={getRoutes()}
        root={props => (
          <Suspense>
            <I18nProvider>
              <NoteContextProvider>
                <ColorModeScript storageType={localStorageManager.type} storageKey={colorModeStorageKey} initialColorMode={initialColorMode} />
                <ColorModeProvider
                  initialColorMode={initialColorMode}
                  storageManager={localStorageManager}
                >
                  <div class="min-h-screen font-sans text-sm font-400">{props.children}</div>
                  <Toaster />

                </ColorModeProvider>
              </NoteContextProvider>
            </I18nProvider>
          </Suspense>
        )}
      />
    );
  },
  document.getElementById('root')!,
);
