import { useI18n } from '@/modules/i18n/i18n.provider';
import { getPublicSettings } from '@/modules/settings/public-settings';
import { isHttpErrorWithCode } from '@/modules/shared/http/http-errors';
import { Button } from '@/modules/ui/components/button';
import { useParams } from '@solidjs/router';
import { type Component, createSignal, Match, onCleanup, onMount, Show, Switch } from 'solid-js';
import { getEditorStyle } from '../editor-style';
import { decryptPad, importReadKey } from '../pads.crypto';
import { fetchPadToRead } from '../pads.services';

type View = 'loading' | 'text' | 'missing' | 'wrong-key' | 'insecure' | 'forbidden' | 'unreachable';

export const ReadPage: Component = () => {
  const { t } = useI18n();
  const params = useParams();
  const [getView, setView] = createSignal<View>('loading');
  const [getText, setText] = createSignal('');
  let version = 0;
  let isLoading = false;

  const read = async () => {
    const { pad } = await fetchPadToRead({ readId: params.readId ?? '', since: version });

    if (!pad) {
      version = 0;
      setText('');
      setView('missing');
      return;
    }

    if (pad.content === undefined) {
      return;
    }

    if (!pad.isEncrypted) {
      setText(pad.content);
    } else if (!globalThis.crypto?.subtle) {
      setView('insecure');
      return;
    } else {
      try {
        // The key is after the #, which the browser does not send
        const key = await importReadKey({ readKey: window.location.hash.slice(1) });
        setText(await decryptPad({ encrypted: pad.content, key, name: pad.name ?? '' }));
      } catch {
        setView('wrong-key');
        return;
      }
    }

    version = pad.version;
    setView('text');
  };

  const refresh = async () => {
    if (isLoading) {
      return;
    }

    isLoading = true;

    try {
      await read();
    } catch (error) {
      // Better an outdated text than none
      if (getView() !== 'text') {
        setView(isHttpErrorWithCode({ error, code: 'ip.banned' }) ? 'forbidden' : 'unreachable');
      }
    } finally {
      isLoading = false;
    }
  };

  onMount(() => {
    refresh();
    const timer = setInterval(() => !document.hidden && refresh(), getPublicSettings().pollIntervalSeconds * 1000);
    window.addEventListener('hashchange', refresh);
    onCleanup(() => {
      clearInterval(timer);
      window.removeEventListener('hashchange', refresh);
    });
  });

  const Message: Component<{ title: string; description?: string }> = props => (
    <div class="fade-in flex-1 px-6 pt-16vh text-center" data-test-id="read-message">
      <h1 class="text-lg font-semibold">{props.title}</h1>
      <p class="text-muted-foreground text-pretty mt-1">{props.description}</p>
    </div>
  );

  return (
    <div class="flex flex-col h-100dvh">
      <header class="flex items-center gap-1.5 px-5 py-2 min-h-13 border-b border-border">
        <Show when={getView() === 'text'}>
          <span class="i-tabler-eye text-base text-muted-foreground" />
          <span class="text-muted-foreground" data-test-id="read-badge">{t('pad.read.badge')}</span>
        </Show>
      </header>

      <Switch>
        <Match when={getView() === 'loading'}>
          <p role="status" class="fade-in-late flex-1 pt-16vh text-center text-muted-foreground">{t('pad.loading')}</p>
        </Match>
        <Match when={getView() === 'text'}>
          <main class="fade-in flex-1 overflow-y-auto py-6 whitespace-pre-wrap break-words" style={getEditorStyle()} data-test-id="read-content">{getText()}</main>
        </Match>
        <Match when={getView() === 'missing'}>
          <Message title={t('pad.read.missing-title')} description={t('pad.read.missing')} />
        </Match>
        <Match when={getView() === 'wrong-key'}>
          <Message title={t('pad.read.key-title')} description={t('pad.read.key')} />
        </Match>
        <Match when={getView() === 'insecure'}>
          <Message title={t('pad.forbidden.title')} description={t('pad.password.https-required')} />
        </Match>
        <Match when={getView() === 'forbidden'}>
          <Message title={t('pad.forbidden.title')} description={t('pad.forbidden.description')} />
        </Match>
        <Match when={getView() === 'unreachable'}>
          <div class="flex-1 text-center">
            <Message title={t('pad.unreachable.title')} description={t('pad.unreachable.description')} />
            <Button class="mt-4" onClick={refresh}>{t('pad.unreachable.retry')}</Button>
          </div>
        </Match>
      </Switch>
    </div>
  );
};
