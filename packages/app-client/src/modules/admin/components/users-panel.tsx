import { useI18n } from '@/modules/i18n/i18n.provider';
import { deriveCredentials } from '@/modules/pads/pads.crypto';
import { getPublicSettings } from '@/modules/settings/public-settings';
import { isHttpErrorWithCode, isHttpErrorWithStatusCode } from '@/modules/shared/http/http-errors';
import { Button } from '@/modules/ui/components/button';
import { ConfirmDialog } from '@/modules/ui/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/modules/ui/components/dialog';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { type Component, createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { formatDate, MIN_USER_PASSWORD_LENGTH } from '../admin.models';
import { createReconciledStorage } from '../admin.resources';
import { changeUserPassword, createUser, deleteUser, fetchUsers } from '../admin.services';
import { adminStore } from '../admin.store';
import { EmptyMessage, Table } from './table';

function getUserErrorMessage({ error, t }: { error: unknown; t: ReturnType<typeof useI18n>['t'] }) {
  if (isHttpErrorWithCode({ error, code: 'user.already_exists' })) {
    return t('admin.users.already-exists');
  }

  return isHttpErrorWithStatusCode({ error, statusCode: 400 }) ? t('admin.users.invalid') : t('admin.errors.unknown');
}

const ResetPasswordForm: Component<{ username: string; onClose: () => void }> = (props) => {
  const { t } = useI18n();
  const [getPassword, setPassword] = createSignal('');
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const onSubmit = async (event: Event) => {
    event.preventDefault();

    if (getPassword().length < MIN_USER_PASSWORD_LENGTH) {
      setError(t('pad.password.too-short', { length: MIN_USER_PASSWORD_LENGTH }));
      return;
    }

    setError('');
    setIsLoading(true);
    const [, error] = await safely(adminStore.withSession(async ({ token }) => changeUserPassword({ token, username: props.username, credentials: await deriveCredentials({ password: getPassword() }) })));
    setIsLoading(false);

    if (error) {
      setError(t('admin.errors.unknown'));
      return;
    }

    toast.success(t('admin.users.password-changed'));
    props.onClose();
  };

  return (
    <form onSubmit={onSubmit}>
      <DialogTitle>{t('admin.users.reset-password')}</DialogTitle>
      <DialogDescription class="break-words">{t('admin.users.reset-description', { username: props.username })}</DialogDescription>
      <TextFieldRoot class="mt-4">
        <TextFieldLabel>{t('pad.password.new')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" value={getPassword()} onInput={e => setPassword(e.currentTarget.value)} data-test-id="admin-reset-password" />
      </TextFieldRoot>
      <p role="alert" class="mt-3 text-destructive empty:hidden">{getError()}</p>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={() => props.onClose()}>{t('pad.delete-dialog.cancel')}</Button>
        <Button type="submit" disabled={getIsLoading()} data-test-id="admin-reset-password-submit">{t('pad.password.save')}</Button>
      </DialogFooter>
    </form>
  );
};

const ChangeUsernameForm: Component<{ username: string; onChanged: () => void; onClose: () => void }> = (props) => {
  const { t } = useI18n();
  const [getUsername, setUsername] = createSignal(props.username);
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    setError('');
    setIsLoading(true);
    const [, error] = await safely(adminStore.changeUsername({ username: getUsername() }));
    setIsLoading(false);

    if (error) {
      setError(getUserErrorMessage({ error, t }));
      return;
    }

    toast.success(t('admin.users.username-changed'));
    props.onChanged();
    props.onClose();
  };

  return (
    <form onSubmit={onSubmit}>
      <DialogTitle>{t('admin.users.change-username')}</DialogTitle>
      <DialogDescription>{t('admin.users.username-description')}</DialogDescription>
      <TextFieldRoot class="mt-4">
        <TextFieldLabel>{t('login.username')}</TextFieldLabel>
        <TextField autocomplete="username" maxLength={64} value={getUsername()} onInput={e => setUsername(e.currentTarget.value)} data-test-id="admin-new-username" />
      </TextFieldRoot>
      <p role="alert" class="mt-3 text-destructive empty:hidden">{getError()}</p>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={() => props.onClose()}>{t('pad.delete-dialog.cancel')}</Button>
        <Button type="submit" disabled={getIsLoading() || !getUsername().trim()} data-test-id="admin-new-username-submit">{t('pad.password.save')}</Button>
      </DialogFooter>
    </form>
  );
};

export const UsersPanel: Component<{ isActive: boolean }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getResult, { refetch }] = createResource(
    async () => adminStore.withSession(({ token }) => fetchUsers({ token })),
    { storage: createReconciledStorage({ key: 'username' }) },
  );

  // Refreshed in the background when coming back to the tab
  createEffect(on(() => props.isActive, isActive => isActive && refetch(), { defer: true }));

  const getAdminUsername = () => getResult.error ? undefined : getResult.latest?.adminUsername;
  const getUsers = () => getResult.error ? undefined : getResult.latest?.users;

  const [getUsername, setUsername] = createSignal('');
  const [getPassword, setPassword] = createSignal('');
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);
  // The name stays while the dialogs fade out
  const [getSelectedName, setSelectedName] = createSignal('');
  const [getOpenDialog, setOpenDialog] = createSignal<'delete' | 'password' | 'username' | null>(null);

  const openDialog = (dialog: 'delete' | 'password', username: string) => {
    setSelectedName(username);
    setOpenDialog(dialog);
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();

    if (getPassword().length < MIN_USER_PASSWORD_LENGTH) {
      setError(t('pad.password.too-short', { length: MIN_USER_PASSWORD_LENGTH }));
      return;
    }

    setError('');
    setIsLoading(true);
    const [, error] = await safely(adminStore.withSession(async ({ token }) => createUser({ token, username: getUsername(), credentials: await deriveCredentials({ password: getPassword() }) })));
    setIsLoading(false);

    if (error) {
      setError(getUserErrorMessage({ error, t }));
      return;
    }

    setUsername('');
    setPassword('');
    toast.success(t('admin.users.created'));
    refetch();
  };

  const remove = async () => {
    const [, error] = await safely(adminStore.withSession(({ token }) => deleteUser({ token, username: getSelectedName() })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
    } else {
      setOpenDialog(null);
    }

    refetch();
  };

  return (
    <div class="pt-4">
      <p class="text-muted-foreground text-pretty">{t('admin.users.description')}</p>
      <Show when={getPublicSettings().creationAccess !== 'users'}>
        <p class="mt-2 px-3 py-2 rounded-md bg-warning bg-op-15 text-pretty" data-test-id="admin-users-unused">{t('admin.users.unused')}</p>
      </Show>

      <form onSubmit={onSubmit} class="flex flex-wrap items-center gap-2 mt-4">
        <TextFieldRoot class="w-full sm:w-56">
          <TextFieldLabel class="sr-only">{t('login.username')}</TextFieldLabel>
          <TextField autocomplete="off" maxLength={64} placeholder={t('login.username')} value={getUsername()} onInput={e => setUsername(e.currentTarget.value)} data-test-id="admin-user-name" />
        </TextFieldRoot>
        <TextFieldRoot class="w-full sm:w-56">
          <TextFieldLabel class="sr-only">{t('login.password')}</TextFieldLabel>
          <TextField type="password" autocomplete="new-password" placeholder={t('login.password')} value={getPassword()} onInput={e => setPassword(e.currentTarget.value)} data-test-id="admin-user-password" />
        </TextFieldRoot>
        <Button type="submit" disabled={getIsLoading() || !getUsername().trim() || !getPassword()} data-test-id="admin-user-submit">{t('admin.users.add')}</Button>
      </form>
      <p role="alert" class="mt-2 text-destructive empty:hidden" data-test-id="admin-user-error">{getError()}</p>

      <Show when={getResult.error}>
        <p role="alert" class="text-destructive mt-4">{t('admin.errors.unknown')}</p>
      </Show>
      <Table
        columns={[
          { label: t('login.username') },
          { label: t('admin.users.created-at') },
          { label: t('admin.users.last-login') },
          { label: t('admin.columns.actions'), isHidden: true },
        ]}
      >
        <Show when={getAdminUsername()}>
          {getName => (
            <tr class="border-t border-border" data-test-id="admin-account">
              <td class="py-1.5 pr-4">
                {getName()}
                <span class="ml-2 text-muted-foreground">{t('admin.login.title')}</span>
              </td>
              <td class="py-1.5 pr-4">—</td>
              <td class="py-1.5 pr-4">—</td>
              <td class="py-1.5 text-right">
                <Button variant="ghost" class="px-3" onClick={() => setOpenDialog('username')} data-test-id="admin-change-username">{t('admin.users.change-username')}</Button>
              </td>
            </tr>
          )}
        </Show>
        <For each={getUsers()}>
          {user => (
            <tr class="border-t border-border" data-test-id="admin-user" data-username={user.username}>
              <td class="py-1.5 pr-4">
                {user.username}
                <Show when={user.isPasswordMissing}>
                  <span class="ml-2 text-warning">{t('admin.users.password-missing')}</span>
                </Show>
              </td>
              <td class="py-1.5 pr-4 tabular-nums">{formatDate({ date: user.createdAt, locale: getLocale() })}</td>
              <td class="py-1.5 pr-4 tabular-nums">{user.lastLoginAt ? formatDate({ date: user.lastLoginAt, locale: getLocale() }) : '—'}</td>
              <td class="py-1.5 text-right">
                <Button variant="ghost" class="px-3" onClick={() => openDialog('password', user.username)} data-test-id="admin-user-reset">{t('admin.users.reset-password')}</Button>
                <Button variant="ghost" class="px-3" onClick={() => openDialog('delete', user.username)} data-test-id="admin-user-delete">{t('admin.delete')}</Button>
              </td>
            </tr>
          )}
        </For>
      </Table>
      <Show when={getUsers()?.length === 0}>
        <EmptyMessage>{t('admin.users.empty')}</EmptyMessage>
      </Show>

      <Dialog open={getOpenDialog() === 'password'} onOpenChange={isOpen => !isOpen && setOpenDialog(null)}>
        <DialogContent>
          <ResetPasswordForm username={getSelectedName()} onClose={() => setOpenDialog(null)} />
        </DialogContent>
      </Dialog>

      <Dialog open={getOpenDialog() === 'username'} onOpenChange={isOpen => !isOpen && setOpenDialog(null)}>
        <DialogContent>
          <ChangeUsernameForm username={getAdminUsername() ?? ''} onChanged={() => refetch()} onClose={() => setOpenDialog(null)} />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        isOpen={getOpenDialog() === 'delete'}
        setIsOpen={isOpen => !isOpen && setOpenDialog(null)}
        title={t('admin.users.delete-title')}
        description={t('admin.users.delete-confirm', { username: getSelectedName() })}
        confirmLabel={t('admin.delete')}
        onConfirm={remove}
      />
    </div>
  );
};
