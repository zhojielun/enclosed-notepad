import { useI18n } from '@/modules/i18n/i18n.provider';
import { isHttpErrorWithCode, isHttpErrorWithStatusCode, isRateLimitError } from '@/modules/shared/http/http-errors';
import { Button } from '@/modules/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/modules/ui/components/dialog';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { type Component, createSignal, Show } from 'solid-js';
import { downloadBackup, uploadBackup } from '../admin.services';
import { adminStore } from '../admin.store';

const buildFileName = (date = new Date()) => `notepad-${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}.ndjson.gz`;

function saveFile({ blob, name }: { blob: Blob; name: string }) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The download may start a bit later
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// Without file, downloads a backup
const PasswordForm: Component<{ file: File | null; onClose: () => void; getIsLoading: () => boolean; setIsLoading: (isLoading: boolean) => void }> = (props) => {
  const { t } = useI18n();
  const [getPassword, setPassword] = createSignal('');
  const [getError, setError] = createSignal('');

  const getErrorMessage = (error: unknown) => {
    if (isRateLimitError({ error })) {
      return t('admin.errors.too-many-attempts');
    }

    if (isHttpErrorWithCode({ error, code: 'backup.invalid' })) {
      return t('admin.backup.invalid');
    }

    if (isHttpErrorWithStatusCode({ error, statusCode: 413 })) {
      return t('admin.backup.too-large');
    }

    return isHttpErrorWithStatusCode({ error, statusCode: 401 }) ? t('admin.backup.wrong-password') : t('admin.errors.unknown');
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    const { file } = props;
    setError('');
    props.setIsLoading(true);
    const [, error] = await safely(async () => {
      const confirmation = await adminStore.getPasswordConfirmation({ password: getPassword() });

      if (file) {
        await uploadBackup({ ...confirmation, file });
      } else {
        saveFile({ blob: await downloadBackup(confirmation), name: buildFileName() });
      }
    });
    props.setIsLoading(false);

    if (error) {
      setError(getErrorMessage(error));
      return;
    }

    toast.success(file ? t('admin.backup.restored') : t('admin.backup.downloaded'));
    props.onClose();

    if (file) {
      // The sessions are not part of the backup
      await adminStore.logout();
    }
  };

  return (
    <form onSubmit={onSubmit}>
      <DialogTitle>{props.file ? t('admin.backup.restore-title') : t('admin.backup.password-title')}</DialogTitle>
      <DialogDescription class="break-words">{props.file ? t('admin.backup.restore-warning', { file: props.file.name }) : t('admin.backup.download-description')}</DialogDescription>
      <TextFieldRoot class="mt-4">
        <TextFieldLabel>{t('admin.backup.password')}</TextFieldLabel>
        <TextField type="password" autocomplete="current-password" required value={getPassword()} onInput={e => setPassword(e.currentTarget.value)} data-test-id="backup-password" />
      </TextFieldRoot>
      <p role="alert" class="mt-3 text-destructive empty:hidden" data-test-id="backup-error">{getError()}</p>
      <Show when={props.getIsLoading()}>
        <p role="status" class="mt-3 text-muted-foreground">{t('admin.backup.working')}</p>
      </Show>
      <DialogFooter>
        <Button type="button" variant="secondary" disabled={props.getIsLoading()} onClick={() => props.onClose()}>{t('pad.delete-dialog.cancel')}</Button>
        <Button type="submit" variant={props.file ? 'destructive' : 'default'} disabled={props.getIsLoading() || !getPassword()} data-test-id="backup-submit">
          {props.file ? t('admin.backup.restore-submit') : t('admin.backup.download')}
        </Button>
      </DialogFooter>
    </form>
  );
};

export const BackupForm: Component = () => {
  const { t } = useI18n();
  const [getFile, setFile] = createSignal<File | null>(null);
  const [getIsOpen, setIsOpen] = createSignal(false);
  const [getIsLoading, setIsLoading] = createSignal(false);
  let input!: HTMLInputElement;

  const open = (file: File | null) => {
    setFile(file);
    setIsOpen(true);
  };

  return (
    <>
      <h2 class="font-semibold">{t('admin.backup.title')}</h2>
      <p class="mt-1 text-muted-foreground text-pretty">{t('admin.backup.description')}</p>
      <Button class="mt-4" variant="secondary" onClick={() => open(null)} data-test-id="backup-download">{t('admin.backup.download')}</Button>

      <h2 class="mt-8 font-semibold">{t('admin.backup.restore-title')}</h2>
      <p class="mt-1 text-muted-foreground text-pretty">{t('admin.backup.restore-description')}</p>
      <input
        ref={input}
        type="file"
        accept=".gz"
        class="hidden"
        onChange={() => {
          const file = input.files?.[0];
          // To be able to choose the same file again
          input.value = '';

          if (file) {
            open(file);
          }
        }}
        data-test-id="backup-file"
      />
      <Button class="mt-4" variant="secondary" onClick={() => input.click()}>{t('admin.backup.choose')}</Button>

      <Dialog open={getIsOpen()} onOpenChange={isOpen => !getIsLoading() && setIsOpen(isOpen)}>
        <DialogContent>
          <PasswordForm file={getFile()} onClose={() => setIsOpen(false)} getIsLoading={getIsLoading} setIsLoading={setIsLoading} />
        </DialogContent>
      </Dialog>
    </>
  );
};
