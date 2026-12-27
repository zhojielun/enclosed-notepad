import { useI18n } from '@/modules/i18n/i18n.provider';
import { isHttpErrorWithStatusCode, isRateLimitError } from '@/modules/shared/http/http-errors';
import { Button } from '@/modules/ui/components/button';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { castArray } from 'lodash-es';
import { type Component, createSignal, For, Show } from 'solid-js';
import { logIn } from '../auth.usecases';

export const LoginForm: Component<{ isAdminOnly?: boolean; onLoggedIn?: () => void }> = (props) => {
  const { t } = useI18n();
  const [getUsername, setUsername] = createSignal('');
  const [getPassword, setPassword] = createSignal('');
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const getErrorMessage = (error: unknown) => {
    if (isRateLimitError({ error })) {
      return t('admin.errors.too-many-attempts');
    }

    // Browsers only provide the encryption, which the passwords need, with HTTPS
    if (!globalThis.crypto?.subtle) {
      return t('pad.password.https-required');
    }

    return isHttpErrorWithStatusCode({ error, statusCode: 401 }) ? t('login.errors.invalid-credentials') : t('login.errors.unknown');
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    setError('');
    setIsLoading(true);
    const [, error] = await safely(logIn({ username: getUsername(), password: getPassword(), isAdminOnly: props.isAdminOnly }));
    setIsLoading(false);

    if (error) {
      setError(getErrorMessage(error));
      return;
    }

    props.onLoggedIn?.();
  };

  return (
    <form onSubmit={onSubmit} class="mt-4">
      <TextFieldRoot>
        <TextFieldLabel class="sr-only">{t('login.username')}</TextFieldLabel>
        <TextField autocomplete="username" placeholder={t('login.username')} value={getUsername()} onInput={e => setUsername(e.currentTarget.value)} data-test-id="login-username" />
      </TextFieldRoot>
      <TextFieldRoot class="mt-3">
        <TextFieldLabel class="sr-only">{t('login.password')}</TextFieldLabel>
        <TextField type="password" autocomplete="current-password" placeholder={t('login.password')} value={getPassword()} onInput={e => setPassword(e.currentTarget.value)} data-test-id="login-password" />
      </TextFieldRoot>
      <p role="alert" class="mt-3 text-sm text-destructive empty:hidden" data-test-id="login-error">{getError()}</p>
      <Button class="mt-4 w-full" type="submit" disabled={getIsLoading() || !getUsername().trim() || !getPassword()} data-test-id="login-submit">{getIsLoading() ? t('admin.loading') : t('login.submit')}</Button>
      <Show when={!props.isAdminOnly}>
        <div class="text-center text-muted-foreground text-sm mt-4">
          <For each={castArray(t('login.footer'))}>{text => <div>{text}</div>}</For>
        </div>
      </Show>
    </form>
  );
};
