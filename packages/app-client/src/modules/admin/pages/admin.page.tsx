import { logIn } from '@/modules/auth/auth.usecases';
import { LoginForm } from '@/modules/auth/components/login-form';
import { LogoutButton } from '@/modules/auth/components/logout-button';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { isHttpErrorWithCode, isHttpErrorWithStatusCode, isRateLimitError } from '@/modules/shared/http/http-errors';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { A } from '@solidjs/router';
import { type Component, createResource, createSignal, For, Match, onCleanup, onMount, Show, Suspense, Switch } from 'solid-js';
import { MIN_ADMIN_PASSWORD_LENGTH } from '../admin.models';
import { fetchAdminStatus } from '../admin.services';
import { adminStore } from '../admin.store';
import { AccessPanel } from '../components/access-panel';
import { LoginsPanel } from '../components/logins-panel';
import { PadsPanel } from '../components/pads-panel';
import { SettingsPanel } from '../components/settings-panel';
import { SharesPanel } from '../components/shares-panel';
import { TrashPanel } from '../components/trash-panel';
import { UsersPanel } from '../components/users-panel';

const SetupForm: Component<{ onConfigured: () => void }> = (props) => {
  const { t } = useI18n();
  const [getUsername, setUsername] = createSignal('');
  const [getPassword, setPassword] = createSignal('');
  const [getConfirmation, setConfirmation] = createSignal('');
  const [getSetupCode, setSetupCode] = createSignal('');
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const getErrorMessage = (error: unknown) => {
    if (isRateLimitError({ error })) {
      return t('admin.errors.too-many-attempts');
    }

    if (isHttpErrorWithCode({ error, code: 'admin.wrong_setup_code' })) {
      return t('admin.errors.wrong-setup-code');
    }

    if (isHttpErrorWithCode({ error, code: 'admin.already_configured' })) {
      return t('admin.errors.already-configured');
    }

    return isHttpErrorWithStatusCode({ error, statusCode: 400 }) ? t('admin.users.invalid') : t('admin.errors.unknown');
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();

    if (getPassword().length < MIN_ADMIN_PASSWORD_LENGTH) {
      setError(t('pad.password.too-short', { length: MIN_ADMIN_PASSWORD_LENGTH }));
      return;
    }

    if (getPassword() !== getConfirmation()) {
      setError(t('pad.password.mismatch'));
      return;
    }

    setIsLoading(true);
    setError('');
    const [, error] = await safely(async () => {
      const credentials = { username: getUsername(), password: getPassword() };
      await adminStore.setup({ ...credentials, setupCode: getSetupCode() });
      await logIn(credentials);
    });
    setIsLoading(false);

    if (error) {
      setError(getErrorMessage(error));
      return;
    }

    props.onConfigured();
  };

  return (
    <form onSubmit={onSubmit} class="max-w-sm mx-auto pt-12vh space-y-3">
      <div>
        <h1 class="text-lg font-semibold">{t('admin.setup.title')}</h1>
        <p class="text-muted-foreground text-pretty mt-1">{t('admin.setup.description')}</p>
      </div>

      <TextFieldRoot>
        <TextFieldLabel>{t('admin.setup.code')}</TextFieldLabel>
        <TextField autocomplete="off" value={getSetupCode()} onInput={e => setSetupCode(e.currentTarget.value)} data-test-id="admin-setup-code" />
      </TextFieldRoot>
      <TextFieldRoot>
        <TextFieldLabel>{t('login.username')}</TextFieldLabel>
        <TextField autocomplete="username" maxLength={64} value={getUsername()} onInput={e => setUsername(e.currentTarget.value)} data-test-id="admin-username" />
      </TextFieldRoot>
      <TextFieldRoot>
        <TextFieldLabel>{t('login.password')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" value={getPassword()} onInput={e => setPassword(e.currentTarget.value)} data-test-id="admin-password" />
      </TextFieldRoot>
      <TextFieldRoot>
        <TextFieldLabel>{t('pad.password.confirm')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" value={getConfirmation()} onInput={e => setConfirmation(e.currentTarget.value)} data-test-id="admin-confirm-password" />
      </TextFieldRoot>

      <Button type="submit" class="w-full" disabled={getIsLoading() || !getUsername().trim() || !getPassword()} data-test-id="admin-submit">
        {getIsLoading() ? t('admin.loading') : t('admin.setup.submit')}
      </Button>
      <p role="alert" class="text-destructive" data-test-id="admin-error">{getError()}</p>
    </form>
  );
};

const TABS = ['pads', 'trash', 'shares', 'users', 'logins', 'access', 'settings'] as const;
type Tab = typeof TABS[number];

const Dashboard: Component = () => {
  const { t } = useI18n();
  const [getTab, setTab] = createSignal<Tab>('pads');
  const [getRange, setRange] = createSignal<string | null>(null);
  // The panels stay mounted once opened, coming back to them is immediate
  const [getOpenedTabs, setOpenedTabs] = createSignal<Tab[]>(['pads']);

  const prepareTab = (tab: Tab) => {
    if (!getOpenedTabs().includes(tab)) {
      setOpenedTabs(tabs => [...tabs, tab]);
    }
  };

  const openTab = (tab: Tab) => {
    prepareTab(tab);
    setTab(tab);
  };

  // The tabs have different heights: without this, the page would move sideways when the scrollbar comes and goes
  onMount(() => document.documentElement.style.setProperty('scrollbar-gutter', 'stable'));
  onCleanup(() => document.documentElement.style.removeProperty('scrollbar-gutter'));

  const getPanel = (tab: Tab) => {
    const getIsActive = () => getTab() === tab;

    switch (tab) {
      case 'pads': return <PadsPanel isActive={getIsActive()} range={getRange()} onRangeChange={setRange} />;
      case 'trash': return <TrashPanel isActive={getIsActive()} />;
      case 'logins': return <LoginsPanel isActive={getIsActive()} />;
      case 'shares': return <SharesPanel isActive={getIsActive()} />;
      case 'users': return <UsersPanel isActive={getIsActive()} />;
      case 'access': return (
        <AccessPanel
          isActive={getIsActive()}
          onShowPads={(range) => {
            setRange(range);
            openTab('pads');
          }}
        />
      );
      case 'settings': return <SettingsPanel />;
    }
  };

  return (
    <>
      <div class="flex gap-5 border-b border-border overflow-x-auto whitespace-nowrap">
        <For each={TABS}>
          {tab => (
            <button
              type="button"
              aria-pressed={getTab() === tab}
              class={cn('pb-2 border-b-2 border-transparent text-muted-foreground font-medium transition-colors duration-150 hover:text-foreground', getTab() === tab && '!border-primary !text-foreground')}
              onPointerEnter={() => prepareTab(tab)}
              onFocus={() => prepareTab(tab)}
              onClick={() => openTab(tab)}
              data-test-id={`admin-tab-${tab}`}
            >
              {t(`admin.${tab}.title`)}
            </button>
          )}
        </For>
      </div>

      <For each={getOpenedTabs()}>
        {tab => (
          <div class="fade-in" hidden={getTab() !== tab}>
            {/* Without its own boundary, a loading panel would blank the whole page */}
            <Suspense fallback={<p role="status" class="fade-in-late py-10 text-center text-muted-foreground">{t('admin.loading')}</p>}>
              <div class="fade-in">{getPanel(tab)}</div>
            </Suspense>
          </div>
        )}
      </For>
    </>
  );
};

export const AdminPage: Component = () => {
  const { t } = useI18n();
  const [getStatus, { refetch }] = createResource(fetchAdminStatus);

  return (
    <div class="min-h-screen">
      <header class="flex items-center gap-1 px-5 py-2 border-b border-border">
        <span class="font-semibold mr-auto">{t('admin.title')}</span>
        <Button as={A} href="/?new" variant="ghost" class="px-3">{t('pad.menu.new')}</Button>
        <Show when={adminStore.getSession()}>
          <LogoutButton class="px-3" onLoggedOut={() => {}} />
        </Show>
      </header>

      <main class="max-w-1280px mx-auto px-5 pt-5 pb-16">
        <Switch>
          <Match when={!globalThis.crypto?.subtle}>
            <p class="pt-12vh text-center">{t('pad.password.https-required')}</p>
          </Match>
          <Match when={!adminStore.getIsReady()}>
            <p class="pt-12vh text-center text-muted-foreground">{t('admin.loading')}</p>
          </Match>
          <Match when={adminStore.getSession()}>
            <Dashboard />
          </Match>
          <Match when={getStatus.error}>
            <div class="pt-12vh text-center">
              <p class="mb-3">{t('pad.unreachable.title')}</p>
              <Button onClick={() => refetch()}>{t('pad.unreachable.retry')}</Button>
            </div>
          </Match>
          <Match when={getStatus()}>
            {getLoadedStatus => (
              <Show when={getLoadedStatus().isConfigured} fallback={<SetupForm onConfigured={() => refetch()} />}>
                <div class="max-w-sm mx-auto pt-12vh">
                  <h1 class="text-lg font-semibold">{t('admin.login.title')}</h1>
                  <p class="text-muted-foreground text-pretty mt-1">{t('admin.login.description')}</p>
                  <LoginForm isAdminOnly />
                </div>
              </Show>
            )}
          </Match>
        </Switch>
      </main>
    </div>
  );
};
