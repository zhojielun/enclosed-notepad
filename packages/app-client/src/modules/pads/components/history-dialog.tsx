import type { createPadSession, Version } from '../pad-session';
import { formatDate, formatSize } from '@/modules/admin/admin.models';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/modules/ui/components/dialog';
import { toast } from '@/modules/ui/components/sonner';
import { safely } from '@corentinth/chisels';
import { type Component, createSignal, For, onMount, Show } from 'solid-js';

type PadSession = ReturnType<typeof createPadSession>;

// No resource here: loading one would blank the page behind the dialog
const History: Component<{ session: PadSession; onClose: () => void }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getVersions, setVersions] = createSignal<Version[] | null>(null);
  const [getSelected, setSelected] = createSignal<Version | null>(null);
  const [getText, setText] = createSignal<string | null>(null);
  const [getError, setError] = createSignal('');
  const [getIsRestoring, setIsRestoring] = createSignal(false);

  onMount(async () => {
    const [result, error] = await safely(props.session.getVersions());

    if (error) {
      setError(t('pad.history.load-error'));
      return;
    }

    setVersions(result.versions);
  });

  const select = async (version: Version) => {
    setSelected(version);
    setText(null);
    setError('');
    const [text, error] = await safely(props.session.getVersionText(version));

    // Another one was chosen in the meantime
    if (getSelected() !== version) {
      return;
    }

    if (error) {
      setError(t('pad.history.error'));
      return;
    }

    setText(text);
  };

  const restore = async () => {
    setIsRestoring(true);
    const [, error] = await safely(props.session.restoreText(getText() ?? ''));
    setIsRestoring(false);

    if (error) {
      setError(t('pad.history.restore-error'));
      return;
    }

    toast.success(t('pad.history.restored'));
    props.onClose();
  };

  return (
    <>
      <DialogTitle>{t('pad.history.title')}</DialogTitle>
      <DialogDescription>{t('pad.history.description')}</DialogDescription>

      <Show when={getVersions()} fallback={<p class="fade-in-late py-10 text-center text-muted-foreground">{getError() ? '' : t('pad.history.loading')}</p>}>
        {getLoadedVersions => (
          <Show when={getLoadedVersions().length > 0} fallback={<p class="py-10 text-center text-muted-foreground">{t('pad.history.empty')}</p>}>
            <div class="flex flex-col sm:flex-row gap-3 mt-4 sm:h-80">
              <div class="flex sm:flex-col gap-1 overflow-auto flex-shrink-0 sm:w-48 whitespace-nowrap">
                <For each={getLoadedVersions()}>
                  {version => (
                    <button
                      type="button"
                      aria-pressed={getSelected() === version}
                      class={cn('flex justify-between gap-3 px-3 py-1.5 rounded-md text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:(outline-none ring-1.5 ring-ring ring-inset)', getSelected() === version && 'bg-accent !text-foreground')}
                      onClick={() => select(version)}
                      data-test-id="pad-version"
                    >
                      <span>{formatDate({ date: version.updatedAt, locale: getLocale() })}</span>
                      <span>{formatSize({ size: version.size })}</span>
                    </button>
                  )}
                </For>
              </div>
              <div class="flex-1 min-w-0 h-60 sm:h-auto overflow-y-auto rounded-md border border-border p-3">
                <Show when={getText() !== null} fallback={<p class="text-muted-foreground">{getSelected() ? (getError() ? '' : t('pad.history.loading')) : t('pad.history.select')}</p>}>
                  <div class="whitespace-pre-wrap break-words" data-test-id="pad-version-text">
                    {getText() || <span class="text-muted-foreground">{t('pad.history.empty-content')}</span>}
                  </div>
                </Show>
              </div>
            </div>
          </Show>
        )}
      </Show>
      <p role="alert" class="mt-3 text-destructive empty:hidden" data-test-id="pad-history-error">{getError()}</p>

      <DialogFooter>
        <Button type="button" variant="secondary" onClick={() => props.onClose()}>{t('pad.history.close')}</Button>
        <Button type="button" disabled={getText() === null || getIsRestoring()} onClick={restore} data-test-id="pad-restore-version">{t('pad.history.restore')}</Button>
      </DialogFooter>
    </>
  );
};

export const HistoryDialog: Component<{ session: PadSession; isOpen: boolean; setIsOpen: (isOpen: boolean) => void }> = props => (
  <Dialog open={props.isOpen} onOpenChange={props.setIsOpen}>
    <DialogContent class="max-w-2xl" data-test-id="pad-history-dialog">
      <History session={props.session} onClose={() => props.setIsOpen(false)} />
    </DialogContent>
  </Dialog>
);
