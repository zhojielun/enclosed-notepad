import type { createPadSession } from '../pad-session';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { Button } from '@/modules/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/modules/ui/components/dialog';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { type Component, createEffect, createSignal, Show } from 'solid-js';

type PadSession = ReturnType<typeof createPadSession>;

const ReadLink: Component<{ session: PadSession; onClose: () => void }> = (props) => {
  const { t } = useI18n();
  const [getUrl, setUrl] = createSignal<string | null>(null);
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  createEffect(() => {
    // For the link to be read again when it changes
    props.session.getReadId();
    props.session.getReadUrl().then(setUrl);
  });

  const run = async (action: () => Promise<void>) => {
    setError('');
    setIsLoading(true);
    const [, error] = await safely(action());
    setIsLoading(false);

    if (error) {
      setError(t('pad.read-link.error'));
    }

    return !error;
  };

  const remove = async () => {
    if (await run(props.session.removeReadLink)) {
      toast.success(t('pad.read-link.removed'));
    }
  };

  const copy = async () => {
    const [, error] = await safely(async () => navigator.clipboard.writeText(getUrl() ?? ''));

    if (error) {
      toast.error(t('pad.read-link.error'));
      return;
    }

    toast.success(t('pad.read-link.copied'));
  };

  return (
    <>
      <DialogTitle>{t('pad.read-link.title')}</DialogTitle>
      <DialogDescription>{t('pad.read-link.description')}</DialogDescription>
      <p class="mt-2 text-muted-foreground text-pretty">{props.session.getIsEncrypted() ? t('pad.read-link.encrypted') : t('pad.read-link.open')}</p>

      <Show when={getUrl()}>
        <TextFieldRoot class="mt-4">
          <TextFieldLabel class="sr-only">{t('pad.read-link.url')}</TextFieldLabel>
          <TextField readOnly value={getUrl() ?? ''} onFocus={e => e.currentTarget.select()} data-test-id="pad-read-url" />
        </TextFieldRoot>
      </Show>
      <p role="alert" class="mt-3 text-destructive empty:hidden">{getError()}</p>

      <DialogFooter>
        <Show when={getUrl()}>
          <Button type="button" variant="ghost" class="mr-auto px-3 text-destructive" disabled={getIsLoading()} onClick={remove} data-test-id="pad-remove-read-link">{t('pad.read-link.remove')}</Button>
        </Show>
        <Button type="button" variant="secondary" onClick={() => props.onClose()}>{t('pad.read-link.close')}</Button>
        <Show
          when={getUrl()}
          fallback={<Button type="button" disabled={getIsLoading()} onClick={() => run(props.session.addReadLink)} data-test-id="pad-create-read-link">{t('pad.read-link.create')}</Button>}
        >
          <Button type="button" onClick={copy}>{t('pad.read-link.copy')}</Button>
        </Show>
      </DialogFooter>
    </>
  );
};

export const ReadLinkDialog: Component<{ session: PadSession; isOpen: boolean; setIsOpen: (isOpen: boolean) => void }> = props => (
  <Dialog open={props.isOpen} onOpenChange={props.setIsOpen}>
    <DialogContent data-test-id="pad-read-link-dialog">
      <ReadLink session={props.session} onClose={() => props.setIsOpen(false)} />
    </DialogContent>
  </Dialog>
);
