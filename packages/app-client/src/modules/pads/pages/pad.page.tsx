import { adminStore } from '@/modules/admin/admin.store';
import { LoginForm } from '@/modules/auth/components/login-form';
import { LogoutButton } from '@/modules/auth/components/logout-button';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { getPublicSettings } from '@/modules/settings/public-settings';
import { isHttpErrorWithCode, isHttpErrorWithStatusCode, isRateLimitError } from '@/modules/shared/http/http-errors';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { ConfirmDialog } from '@/modules/ui/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/modules/ui/components/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/modules/ui/components/dropdown-menu';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { LanguageSwitcher, ThemeSwitcher } from '@/modules/ui/layouts/app.layout';
import { safely } from '@corentinth/chisels';
import { A, Navigate, useLocation, useNavigate, useParams } from '@solidjs/router';
import { type Component, createEffect, createSignal, For, Match, on, onCleanup, onMount, type ParentComponent, Show, Switch } from 'solid-js';
import { ExpirationDialog } from '../components/expiration-dialog';
import { HistoryDialog } from '../components/history-dialog';
import { ReadLinkDialog } from '../components/read-link-dialog';
import { getEditorStyle } from '../editor-style';
import { createPadSession } from '../pad-session';
import { getPasswordByteLength, MAX_PASSWORD_BYTES } from '../pads.crypto';
import { createRandomPadName } from '../pads.models';

type PadSession = ReturnType<typeof createPadSession>;

const DAY_IN_SECONDS = 24 * 60 * 60;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

const canEncrypt = () => Boolean(globalThis.crypto?.subtle);

// The random name just created, known not to be on the server. Not in the URL nor the history, for a reload to fetch the pad.
let newPadName: string | null = null;

// The home page may open a chosen pad instead, `/?new` always creates one
export const NewPadPage: Component = () => {
  const { homePadName, randomNameLength } = getPublicSettings();
  const isNew = !homePadName || new URLSearchParams(useLocation().search).has('new');
  const name = isNew ? createRandomPadName({ length: randomNameLength }) : homePadName;
  newPadName = isNew ? name : null;

  return <Navigate href={`/${name}`} />;
};

const CenteredPanel: ParentComponent<{ title: string; description: string }> = props => (
  <div class="fade-in flex-1 px-6 pt-16vh">
    <div class="max-w-sm mx-auto">
      <h1 class="text-lg font-semibold">{props.title}</h1>
      <p class="text-muted-foreground text-pretty mt-1 mb-4">{props.description}</p>
      {props.children}
    </div>
  </div>
);

const UnlockForm: Component<{ session: PadSession }> = (props) => {
  const { t } = useI18n();
  const [getPassword, setPassword] = createSignal('');
  const [getShouldRemember, setShouldRemember] = createSignal(false);
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    setIsLoading(true);
    setError('');
    const [, error] = await safely(props.session.unlock({ password: getPassword(), shouldRemember: getShouldRemember() }));
    setIsLoading(false);

    if (!error) {
      return;
    }

    if (isRateLimitError({ error })) {
      setError(t('pad.unlock.too-many-attempts'));
      return;
    }

    setError(isHttpErrorWithStatusCode({ error, statusCode: 401 }) ? t('pad.unlock.wrong-password') : t('pad.unlock.error'));
  };

  return (
    <CenteredPanel title={t('pad.unlock.title')} description={canEncrypt() ? t('pad.unlock.description') : t('pad.password.https-required')}>
      <form onSubmit={onSubmit}>
        <TextFieldRoot>
          <TextFieldLabel class="sr-only">{t('pad.password.label')}</TextFieldLabel>
          <TextField
            type="password"
            autofocus
            autocomplete="current-password"
            placeholder={t('pad.password.label')}
            value={getPassword()}
            onInput={e => setPassword(e.currentTarget.value)}
            data-test-id="pad-unlock-password"
          />
        </TextFieldRoot>
        <label class="flex items-center gap-2 mt-3 cursor-pointer">
          <input type="checkbox" checked={getShouldRemember()} onChange={e => setShouldRemember(e.currentTarget.checked)} data-test-id="pad-remember" />
          {getPublicSettings().rememberDays === null ? t('pad.unlock.remember') : t('pad.unlock.remember-days', { days: getPublicSettings().rememberDays ?? 0 })}
        </label>
        <Button type="submit" class="mt-4 w-full" disabled={getIsLoading() || !getPassword() || !canEncrypt()} data-test-id="pad-unlock-submit">
          {getIsLoading() ? t('pad.unlock.loading') : t('pad.unlock.submit')}
        </Button>
        <p role="alert" class="mt-3 text-destructive" data-test-id="pad-unlock-error">{getError()}</p>
      </form>
    </CenteredPanel>
  );
};

const PasswordForm: Component<{ session: PadSession; onClose: () => void; getIsLoading: () => boolean; setIsLoading: (isLoading: boolean) => void }> = (props) => {
  const { t } = useI18n();
  const [getPassword, setPassword] = createSignal('');
  const [getConfirmation, setConfirmation] = createSignal('');
  const [getIsRemoveDialogOpen, setIsRemoveDialogOpen] = createSignal(false);
  const [getError, setError] = createSignal('');

  const showChangeError = (error: Error) => {
    setError(isHttpErrorWithCode({ error, code: 'admin.not_configured' }) ? t('pad.password.admin-required') : t('pad.password.error'));
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();

    if (getPassword().length < getPublicSettings().minPasswordLength) {
      setError(t('pad.password.too-short', { length: getPublicSettings().minPasswordLength }));
      return;
    }

    if (getPasswordByteLength(getPassword()) > MAX_PASSWORD_BYTES) {
      setError(t('pad.password.too-long'));
      return;
    }

    if (getPassword() !== getConfirmation()) {
      setError(t('pad.password.mismatch'));
      return;
    }

    props.setIsLoading(true);
    setError('');
    const [, error] = await safely(props.session.setPassword({ password: getPassword() }));
    props.setIsLoading(false);

    if (error) {
      showChangeError(error);
      return;
    }

    toast.success(t('pad.password.success'));
    props.onClose();
  };

  const removePassword = async () => {
    props.setIsLoading(true);
    setError('');
    const [, error] = await safely(props.session.removePassword());
    props.setIsLoading(false);

    if (error) {
      // The message is in the dialog below
      setIsRemoveDialogOpen(false);
      showChangeError(error);
      return;
    }

    toast.success(t('pad.password.removed'));
    props.onClose();
  };

  return (
    <form onSubmit={onSubmit}>
      <DialogTitle>{props.session.getIsEncrypted() ? t('pad.password.change') : t('pad.password.set')}</DialogTitle>
      <DialogDescription>
        {canEncrypt() ? t('pad.password.description') : t('pad.password.https-required')}
      </DialogDescription>

      <TextFieldRoot class="mt-4">
        <TextFieldLabel>{t('pad.password.new')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" value={getPassword()} onInput={e => setPassword(e.currentTarget.value)} data-test-id="pad-new-password" />
      </TextFieldRoot>
      <TextFieldRoot class="mt-3">
        <TextFieldLabel>{t('pad.password.confirm')}</TextFieldLabel>
        <TextField type="password" autocomplete="new-password" value={getConfirmation()} onInput={e => setConfirmation(e.currentTarget.value)} data-test-id="pad-confirm-password" />
      </TextFieldRoot>
      <p role="alert" class="mt-3 text-destructive empty:hidden" data-test-id="pad-password-error">{getError()}</p>

      <DialogFooter>
        <Show when={props.session.getIsEncrypted() && !getPublicSettings().isPasswordRequired}>
          <Button type="button" variant="ghost" class="mr-auto px-3 text-destructive" disabled={props.getIsLoading()} onClick={() => setIsRemoveDialogOpen(true)} data-test-id="pad-remove-password">{t('pad.password.remove')}</Button>
        </Show>
        <Button type="button" variant="secondary" disabled={props.getIsLoading()} onClick={() => props.onClose()}>{t('pad.password.cancel')}</Button>
        <Button type="submit" disabled={props.getIsLoading() || !canEncrypt()} data-test-id="pad-save-password">
          {props.getIsLoading() ? t('pad.password.saving') : t('pad.password.save')}
        </Button>
      </DialogFooter>

      <ConfirmDialog
        isOpen={getIsRemoveDialogOpen()}
        setIsOpen={setIsRemoveDialogOpen}
        title={t('pad.password.remove')}
        description={t('pad.password.remove-confirm')}
        confirmLabel={t('pad.password.remove')}
        cancelLabel={t('pad.password.keep')}
        onConfirm={removePassword}
      />
    </form>
  );
};

const PasswordDialog: Component<{ session: PadSession; isOpen: boolean; setIsOpen: (isOpen: boolean) => void }> = (props) => {
  const [getIsLoading, setIsLoading] = createSignal(false);

  // Stays open while saving, otherwise an error would go unnoticed
  const onOpenChange = (isOpen: boolean) => {
    if (!getIsLoading()) {
      props.setIsOpen(isOpen);
    }
  };

  return (
    <Dialog open={props.isOpen} onOpenChange={onOpenChange}>
      <DialogContent data-test-id="pad-password-dialog">
        <PasswordForm session={props.session} onClose={() => props.setIsOpen(false)} getIsLoading={getIsLoading} setIsLoading={setIsLoading} />
      </DialogContent>
    </Dialog>
  );
};

const NoticeBar: Component<{ session: PadSession; onSetPassword: () => void; onLogin: () => void }> = (props) => {
  const { t } = useI18n();
  const navigate = useNavigate();

  return (
    <Show when={props.session.getNotice()}>
      {getNotice => (
        <div role="alert" class="flex flex-wrap items-center gap-2 px-5 py-2 bg-warning bg-op-15 border-b border-border" data-test-id="pad-notice">
          <span class="mr-2">{t(`pad.notices.${getNotice()}`)}</span>
          <Switch>
            <Match when={getNotice() === 'conflict'}>
              <Button size="sm" onClick={() => props.session.resolveConflict({ keep: 'mine' })} data-test-id="pad-keep-mine">{t('pad.notices.keep-mine')}</Button>
              <Button size="sm" variant="outline" onClick={() => props.session.resolveConflict({ keep: 'theirs' })} data-test-id="pad-keep-theirs">{t('pad.notices.keep-theirs')}</Button>
            </Match>
            <Match when={getNotice() === 'locked-elsewhere'}>
              <Button size="sm" onClick={() => window.location.reload()}>{t('pad.notices.reopen')}</Button>
            </Match>
            <Match when={getNotice() === 'password-required'}>
              <Button size="sm" onClick={() => props.onSetPassword()} data-test-id="pad-notice-set-password">{t('pad.password.set')}</Button>
            </Match>
            <Match when={getNotice() === 'admin-only'}>
              <Button size="sm" onClick={() => navigate('/admin')}>{t('pad.notices.admin-login')}</Button>
            </Match>
            <Match when={getNotice() === 'login-required'}>
              <Button size="sm" onClick={() => props.onLogin()} data-test-id="pad-notice-login">{t('pad.notices.login')}</Button>
            </Match>
          </Switch>
        </div>
      )}
    </Show>
  );
};

const Editor: Component<{ session: PadSession }> = (props) => {
  const { t } = useI18n();
  let textarea!: HTMLTextAreaElement;

  createEffect(() => {
    const text = props.session.getText();

    // Only for changes coming from elsewhere: keep the cursor in place
    if (textarea.value !== text) {
      const { selectionStart, selectionEnd, scrollTop } = textarea;
      textarea.value = text;
      textarea.setSelectionRange(selectionStart, selectionEnd);
      textarea.scrollTop = scrollTop;
    }
  });

  onMount(() => textarea.focus());

  return (
    <textarea
      ref={textarea}
      class="fade-in flex-1 w-full resize-none bg-transparent outline-none py-6 placeholder:text-muted-foreground"
      style={getEditorStyle()}
      aria-label={t('pad.content')}
      placeholder={getPublicSettings().editorPlaceholder || t('pad.placeholder')}
      spellcheck={false}
      onInput={event => props.session.input(event.currentTarget.value)}
      data-test-id="pad-content"
    />
  );
};

const Pad: Component<{ name: string }> = (props) => {
  const { t, getLocale } = useI18n();
  const navigate = useNavigate();
  // The component is recreated when the name changes
  const name = props.name;
  const session = createPadSession({ name });
  const isNew = name === newPadName;
  newPadName = null;
  const [getIsPasswordDialogOpen, setIsPasswordDialogOpen] = createSignal(false);
  const [getIsExpirationDialogOpen, setIsExpirationDialogOpen] = createSignal(false);
  const [getIsDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
  const [getIsHistoryDialogOpen, setIsHistoryDialogOpen] = createSignal(false);
  const [getIsReadLinkDialogOpen, setIsReadLinkDialogOpen] = createSignal(false);
  const [getIsLoginDialogOpen, setIsLoginDialogOpen] = createSignal(false);

  createEffect(on(session.getNotice, notice => setIsLoginDialogOpen(notice === 'login-required')));

  const initialTitle = document.title;
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (session.isDirty()) {
      session.storeLocally();
      event.preventDefault();
    }
  };

  onMount(() => {
    document.title = name;
    window.addEventListener('beforeunload', onBeforeUnload);
    ACTIVITY_EVENTS.forEach(event => window.addEventListener(event, session.noteActivity, { passive: true }));
    session.load({ isNew });
  });

  onCleanup(() => {
    document.title = initialTitle;
    window.removeEventListener('beforeunload', onBeforeUnload);
    ACTIVITY_EVENTS.forEach(event => window.removeEventListener(event, session.noteActivity));
    session.dispose();
  });

  const copyUrl = async () => {
    const [, error] = await safely(async () => navigator.clipboard.writeText(`${window.location.origin}/${name}`));

    if (error) {
      toast.error(t('pad.copy-error'));
      return;
    }

    toast.success(t('pad.copied'));
  };

  const changeTtl = async (ttlInSeconds: number | null) => {
    const [, error] = await safely(session.changeExpiration({ ttlInSeconds, expirationDate: null }));

    if (error) {
      toast.error(t('pad.change-error'));
    }
  };

  const remove = async () => {
    const [, error] = await safely(session.remove());

    if (error) {
      toast.error(t('pad.change-error'));
      return;
    }

    navigate('/?new');
  };

  const lock = () => {
    session.forget();
    window.location.reload();
  };

  // With the current one, which may no longer be proposed
  const getTtlOptions = () => {
    const { ttlInSeconds } = session.getExpiration();
    const options = getPublicSettings().ttlOptionsDays.map(days => days * DAY_IN_SECONDS);

    return [null, ...[...new Set([...options, ...(ttlInSeconds ? [ttlInSeconds] : [])])].sort((a, b) => a - b)];
  };

  const isEditing = () => session.getView() === 'editor';

  return (
    <div class="flex flex-col h-100dvh">
      <header class="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2 border-b border-border">
        <span class="font-semibold break-all" data-test-id="pad-name">{name}</span>

        <Show when={isEditing()}>
          <span class="fade-in flex items-center gap-1.5 text-muted-foreground" data-test-id="pad-visibility">
            <span class={cn('text-base flex-shrink-0', session.getIsEncrypted() ? 'i-tabler-lock' : 'i-tabler-world')} />
            {session.getIsEncrypted() ? t('pad.visibility.encrypted') : t('pad.visibility.open')}
          </span>
        </Show>

        <div class="flex items-center gap-1 ml-auto">
          <Show when={isEditing()}>
            <span
              role="status"
              class={cn('mr-2 text-muted-foreground', ['retrying', 'unsaved'].includes(session.getStatus()) && 'text-destructive')}
              data-test-id="pad-status"
              data-status={session.getStatus()}
            >
              {t(`pad.status.${session.getStatus()}`)}
            </span>

            <Button variant="ghost" class="px-3" onClick={() => setIsPasswordDialogOpen(true)} aria-haspopup="dialog" data-test-id="pad-password">
              {session.getIsEncrypted() ? t('pad.password.manage') : t('pad.password.set')}
            </Button>
          </Show>

          <LogoutButton class="px-3" onLoggedOut={() => window.location.reload()} />

          <DropdownMenu>
            <DropdownMenuTrigger as={Button} class="text-lg px-0 size-9" variant="ghost" aria-label={t('pad.menu.label')} data-test-id="pad-menu">
              <div class="i-tabler-dots-vertical" />
            </DropdownMenuTrigger>
            <DropdownMenuContent class="w-52">
              <DropdownMenuItem as={A} href="/?new" class="flex items-center gap-2 cursor-pointer">
                <div class="i-tabler-plus text-lg" />
                {t('pad.menu.new')}
              </DropdownMenuItem>

              <Show when={isEditing()}>
                <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={copyUrl}>
                  <div class="i-tabler-copy text-lg" />
                  {t('pad.menu.copy')}
                </DropdownMenuItem>

                <Show when={session.getIsOnServer()}>
                  <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={() => setIsReadLinkDialogOpen(true)} data-test-id="pad-read-link">
                    <div class="i-tabler-link text-lg" />
                    {t('pad.menu.read-link')}
                  </DropdownMenuItem>

                  <Show when={getPublicSettings().maxVersions > 0}>
                    <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={() => setIsHistoryDialogOpen(true)} data-test-id="pad-history">
                      <div class="i-tabler-history text-lg" />
                      {t('pad.menu.history')}
                    </DropdownMenuItem>
                  </Show>
                </Show>

                <DropdownMenuSub>
                  <DropdownMenuSubTrigger class="flex items-center gap-2" data-test-id="pad-expiration">
                    <div class="i-tabler-clock text-lg" />
                    {t('pad.menu.expiration')}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <For each={getTtlOptions()}>
                      {ttlInSeconds => (
                        <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={() => changeTtl(ttlInSeconds)}>
                          <div class={cn('text-lg', !session.getExpiration().expirationDate && session.getExpiration().ttlInSeconds === ttlInSeconds ? 'i-tabler-check' : 'w-1em')} />
                          {ttlInSeconds === null ? t('pad.expiration.never') : t('pad.expiration.days', { days: Number((ttlInSeconds / DAY_IN_SECONDS).toFixed(1)) })}
                        </DropdownMenuItem>
                      )}
                    </For>
                    <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={() => setIsExpirationDialogOpen(true)} data-test-id="pad-custom-expiration">
                      <div class={cn('text-lg', session.getExpiration().expirationDate ? 'i-tabler-check' : 'w-1em')} />
                      <Show when={session.getExpiration().expirationDate} fallback={t('pad.expiration.custom')}>
                        {getDate => t('pad.expiration.until', { date: new Date(getDate()).toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' }) })}
                      </Show>
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                {/* The admin session opens every pad, there is nothing to lock */}
                <Show when={session.getIsEncrypted() && !adminStore.getSession()}>
                  <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={lock}>
                    <div class="i-tabler-lock text-lg" />
                    {t('pad.menu.lock')}
                  </DropdownMenuItem>
                </Show>

                <Show when={session.getIsOnServer()}>
                  <DropdownMenuItem class="flex items-center gap-2 cursor-pointer" onSelect={() => setIsDeleteDialogOpen(true)} data-test-id="pad-delete">
                    <div class="i-tabler-trash text-lg" />
                    {t('pad.menu.delete')}
                  </DropdownMenuItem>
                </Show>
              </Show>

              <DropdownMenuSeparator />

              <Show when={getPublicSettings().isSharingEnabled}>
                <DropdownMenuItem as={A} href="/share" class="flex items-center gap-2 cursor-pointer">
                  <div class="i-tabler-send text-lg" />
                  {t('pad.menu.share')}
                </DropdownMenuItem>
              </Show>
              <DropdownMenuItem as={A} href="/admin" class="flex items-center gap-2 cursor-pointer">
                <div class="i-tabler-list text-lg" />
                {t('pad.menu.admin')}
              </DropdownMenuItem>

              <DropdownMenuSub>
                <DropdownMenuSubTrigger class="flex items-center gap-2">
                  <div class="i-tabler-sun text-lg" />
                  {t('navbar.theme.theme')}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent><ThemeSwitcher /></DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger class="flex items-center gap-2">
                  <div class="i-custom-language size-4.5" />
                  {t('navbar.language')}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent><LanguageSwitcher /></DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <Show when={isEditing()}>
        <PasswordDialog session={session} isOpen={getIsPasswordDialogOpen()} setIsOpen={setIsPasswordDialogOpen} />
        <ExpirationDialog session={session} isOpen={getIsExpirationDialogOpen()} setIsOpen={setIsExpirationDialogOpen} />
        <HistoryDialog session={session} isOpen={getIsHistoryDialogOpen()} setIsOpen={setIsHistoryDialogOpen} />
        <ReadLinkDialog session={session} isOpen={getIsReadLinkDialogOpen()} setIsOpen={setIsReadLinkDialogOpen} />
        <ConfirmDialog
          isOpen={getIsDeleteDialogOpen()}
          setIsOpen={setIsDeleteDialogOpen}
          title={t('pad.delete-dialog.title')}
          description={getPublicSettings().trashDays > 0 ? t('pad.trash-confirm', { name, days: getPublicSettings().trashDays }) : t('pad.delete-confirm', { name })}
          confirmLabel={t('pad.menu.delete')}
          onConfirm={remove}
        />
      </Show>

      <Dialog open={getIsLoginDialogOpen()} onOpenChange={setIsLoginDialogOpen}>
        <DialogContent data-test-id="pad-login-dialog">
          <DialogTitle>{t('login.title')}</DialogTitle>
          <DialogDescription>{t('login.description')}</DialogDescription>
          <LoginForm onLoggedIn={() => session.resumeAfterLogin()} />
        </DialogContent>
      </Dialog>

      {/* Once the dialog is closed, reminds that nothing is saved */}
      <Show when={!getIsLoginDialogOpen()}>
        <NoticeBar session={session} onSetPassword={() => setIsPasswordDialogOpen(true)} onLogin={() => setIsLoginDialogOpen(true)} />
      </Show>

      <Switch>
        <Match when={session.getView() === 'loading'}>
          <p role="status" class="fade-in-late flex-1 pt-16vh text-center text-muted-foreground">{t('pad.loading')}</p>
        </Match>
        <Match when={isEditing()}>
          <Editor session={session} />
        </Match>
        <Match when={session.getView() === 'locked'}>
          <UnlockForm session={session} />
        </Match>
        <Match when={session.getView() === 'forbidden'}>
          <CenteredPanel title={t('pad.forbidden.title')} description={t('pad.forbidden.description')} />
        </Match>
        <Match when={session.getView() === 'unreachable'}>
          <CenteredPanel title={t('pad.unreachable.title')} description={t('pad.unreachable.description')}>
            <Button onClick={() => session.load()}>{t('pad.unreachable.retry')}</Button>
          </CenteredPanel>
        </Match>
      </Switch>
    </div>
  );
};

export const PadPage: Component = () => {
  const params = useParams();

  return (
    <Show when={params.name} keyed>
      {name => <Pad name={name} />}
    </Show>
  );
};
