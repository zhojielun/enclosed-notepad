import { adminStore } from '@/modules/admin/admin.store';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { getPublicSettings } from '@/modules/settings/public-settings';
import { Button } from '@/modules/ui/components/button';
import { useNavigate } from '@solidjs/router';
import { sample } from 'lodash-es';
import { type Component, onMount } from 'solid-js';
import { authStore } from '../auth.store';
import { LoginForm } from '../components/login-form';

const quotations = [
  {
    text: 'It\'s so secret, even I forgot what I wrote.',
    author: 'Anonymous',
  },
  {
    text: 'If this note self-destructs, you probably typed something important.',
    author: 'The Server, probably',
  },
  {
    text: 'Why write a love letter when you can send an encrypted one?',
    author: 'Cupid',
  },
  {
    text: 'Your secrets are safe. Seriously, I’m not even able to peek.',
    author: 'The Database',
  },
  {
    text: 'Even Sherlock can’t crack this code.',
    author: 'Dr. Watson, probably',
  },
  {
    text: 'Writing something you’ll regret? At least it’ll disappear.',
    author: 'The Note Timer',
  },
];

export const LoginPage: Component = () => {
  const randomQuotation = sample(quotations)!;
  const { t } = useI18n();

  const navigate = useNavigate();

  onMount(async () => {
    if (authStore.getIsAuthenticated() || await adminStore.getToken()) {
      navigate('/');
    }
  });

  const onLoggedIn = () => {
    const redirectUrl = authStore.getRedirectUrl();
    authStore.setRedirectUrl(null);
    window.location.href = redirectUrl ?? '/';
  };

  return (
    <div class="flex h-screen w-full">

      <div class="h-full hidden xl:flex flex-1 max-w-36% text-white p-6 flex-col justify-between  bg-zinc-900">
        <div>
          <Button variant="link" class="text-white text-lg border-b border-transparent hover:(no-underline !border-border) h-auto py-0 px-0 rounded-none !transition-border-color-250">
            {getPublicSettings().siteName || t('app.title')}
          </Button>

          <span class="text-muted-foreground hidden sm:block">
            {getPublicSettings().siteDescription || t('app.description')}
          </span>
        </div>

        <div>
          <div class="text-lg text-pretty">
            <span class="i-tabler-quote inline-block scale-x-[-1] text-2xl mr-2 text-muted-foreground"></span>
            {randomQuotation.text}
          </div>
          <div class="text-sm text-muted-foreground">
            -
            {' '}
            {randomQuotation.author}
          </div>
        </div>

      </div>

      <div class="flex-1 flex items-center justify-center px-6">
        <div class="w-full max-w-sm">
          <h1 class="text-lg font-semibold">
            {t('login.title')}
          </h1>
          <div class="text-muted-foreground text-pretty">
            {t('login.description')}
          </div>

          <LoginForm onLoggedIn={onLoggedIn} />
        </div>
      </div>
    </div>
  );
};
