import { useI18n } from '@/modules/i18n/i18n.provider';
import { isHttpErrorWithStatusCode, isRateLimitError } from '@/modules/shared/http/http-errors';
import { Button } from '@/modules/ui/components/button';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { type Component, createSignal } from 'solid-js';
import { MIN_ADMIN_PASSWORD_LENGTH } from '../admin.models';
import { adminStore } from '../admin.store';

export const ChangePasswordForm: Component = () => {
  const { t } = useI18n();
  const [getCurrentPassword, setCurrentPassword] = createSignal('');
  const [getNewPassword, setNewPassword] = createSignal('');
  const [getConfirmation, setConfirmation] = createSignal('');
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const getErrorMessage = (error: unknown) => {
    if (isRateLimitError({ error })) {
      return t('admin.errors.too-many-attempts');
    }

    return isHttpErrorWithStatusCode({ error, statusCode: 401 }) ? t('admin.change-password.wrong-password') : t('admin.errors.unknown');
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();

    if (getNewPassword().length < MIN_ADMIN_PASSWORD_LENGTH) {
      setError(t('pad.password.too-short', { length: MIN_ADMIN_PASSWORD_LENGTH }));
      return;
    }

    if (getNewPassword() !== getConfirmation()) {
      setError(t('pad.password.mismatch'));
      return;
    }

    setError('');
    setIsLoading(true);
    const [, error] = await safely(adminStore.changePassword({ currentPassword: getCurrentPassword(), newPassword: getNewPassword() }));
    setIsLoading(false);

    if (error) {
      setError(getErrorMessage(error));
      return;
    }

    setCurrentPassword('');
    setNewPassword('');
    setConfirmation('');
    toast.success(t('admin.change-password.success'));
  };

  return (
    <form onSubmit={onSubmit} class="mt-8 space-y-4">
      <div>
        <h2 class="font-semibold">{t('admin.change-password.title')}</h2>
        <p class="mt-1 text-muted-foreground text-pretty">{t('admin.change-password.description')}</p>
      </div>
      <TextFieldRoot>
        <TextFieldLabel>{t('admin.change-password.current')}</TextFieldLabel>
        <TextField type="password" autocomplete="current-password" required value={getCurrentPassword()} onInput={e => setCurrentPassword(e.currentTarget.value)} data-test-id="admin-current-password" />
      </TextFieldRoot>
      <TextFieldRoot>
        <TextFieldLabel>{t('pad.password.new')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" required value={getNewPassword()} onInput={e => setNewPassword(e.currentTarget.value)} data-test-id="admin-new-password" />
      </TextFieldRoot>
      <TextFieldRoot>
        <TextFieldLabel>{t('pad.password.confirm')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" required value={getConfirmation()} onInput={e => setConfirmation(e.currentTarget.value)} data-test-id="admin-new-password-confirmation" />
      </TextFieldRoot>
      <p role="alert" class="text-destructive empty:hidden" data-test-id="admin-change-password-error">{getError()}</p>
      <Button type="submit" variant="secondary" disabled={getIsLoading()} data-test-id="admin-change-password">
        {getIsLoading() ? t('admin.loading') : t('admin.change-password.submit')}
      </Button>
    </form>
  );
};
