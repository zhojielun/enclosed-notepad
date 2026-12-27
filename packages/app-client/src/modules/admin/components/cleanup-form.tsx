import { useI18n } from '@/modules/i18n/i18n.provider';
import { Button } from '@/modules/ui/components/button';
import { toast } from '@/modules/ui/components/sonner';
import { safely } from '@corentinth/chisels';
import { type Component, createSignal } from 'solid-js';
import { deleteExpired } from '../admin.services';
import { adminStore } from '../admin.store';

export const CleanupForm: Component = () => {
  const { t } = useI18n();
  const [getIsLoading, setIsLoading] = createSignal(false);

  const cleanUp = async () => {
    setIsLoading(true);
    const [result, error] = await safely(adminStore.withSession(deleteExpired));
    setIsLoading(false);

    if (error) {
      toast.error(t('admin.errors.unknown'));
      return;
    }

    if (result) {
      const count = result.padCount + result.shareCount;
      toast.success(count === 0 ? t('admin.cleanup.nothing') : t('admin.cleanup.success', { pads: result.padCount, shares: result.shareCount }));
    }
  };

  return (
    <div class="mt-8">
      <h2 class="font-semibold">{t('admin.cleanup.title')}</h2>
      <p class="mt-1 text-muted-foreground text-pretty">{t('admin.cleanup.description')}</p>
      <Button class="mt-4" variant="secondary" disabled={getIsLoading()} onClick={cleanUp} data-test-id="admin-cleanup">
        {getIsLoading() ? t('admin.loading') : t('admin.cleanup.submit')}
      </Button>
    </div>
  );
};
