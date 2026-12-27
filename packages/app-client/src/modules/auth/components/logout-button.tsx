import { adminStore } from '@/modules/admin/admin.store';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { Button } from '@/modules/ui/components/button';
import { type Component, Show } from 'solid-js';
import { authStore } from '../auth.store';
import { logOut } from '../auth.usecases';

// Only displayed when logged in, as a user or as the admin
export const LogoutButton: Component<{ class?: string; onLoggedOut: () => void }> = (props) => {
  const { t } = useI18n();

  const getUsername = () => {
    const adminSession = adminStore.getSession();

    // The sessions opened before the admin had a username do not have it
    return adminSession ? adminSession.username ?? t('admin.login.title') : authStore.getSession()?.username;
  };

  const onClick = async () => {
    const { onLoggedOut } = props;
    await logOut();
    onLoggedOut();
  };

  return (
    <Show when={getUsername()}>
      {getName => (
        <Button variant="ghost" class={props.class} title={t('pad.menu.logout', { username: getName() })} onClick={onClick} data-test-id="logout">{t('admin.logout')}</Button>
      )}
    </Show>
  );
};
