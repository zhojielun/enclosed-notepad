import { useI18n } from '@/modules/i18n/i18n.provider';
import { Button } from '@/modules/ui/components/button';
import { ConfirmDialog } from '@/modules/ui/components/confirm-dialog';
import { toast } from '@/modules/ui/components/sonner';
import { safely } from '@corentinth/chisels';
import { type Component, createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { formatDate, formatSize } from '../admin.models';
import { createReconciledStorage } from '../admin.resources';
import { deleteShare, fetchShares } from '../admin.services';
import { adminStore } from '../admin.store';
import { EmptyMessage, Table } from './table';

export const SharesPanel: Component<{ isActive: boolean }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getIdToDelete, setIdToDelete] = createSignal('');
  const [getIsDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
  const [getResult, { refetch }] = createResource(
    async () => adminStore.withSession(({ token }) => fetchShares({ token })),
    { storage: createReconciledStorage({ key: 'noteId' }) },
  );

  // Refreshed in the background when coming back to the tab
  createEffect(on(() => props.isActive, isActive => isActive && refetch(), { defer: true }));

  const getShares = () => getResult.error ? undefined : getResult.latest?.shares;

  const askToRemove = ({ noteId }: { noteId: string }) => {
    setIdToDelete(noteId);
    setIsDeleteDialogOpen(true);
  };

  const remove = async () => {
    const noteId = getIdToDelete();
    const [, error] = await safely(adminStore.withSession(({ token }) => deleteShare({ token, noteId })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
    } else {
      setIsDeleteDialogOpen(false);
    }

    refetch();
  };

  return (
    <>
      <p class="text-muted-foreground pt-4">{t('admin.shares.description')}</p>
      <Show when={getResult.error}>
        <p role="alert" class="text-destructive mt-4">{t('admin.errors.unknown')}</p>
      </Show>
      <Table
        columns={[
          { label: 'ID' },
          { label: t('admin.columns.size'), isNumeric: true },
          { label: t('admin.columns.expiration') },
          { label: t('admin.shares.delete-after-reading') },
          { label: t('admin.columns.actions'), isHidden: true },
        ]}
      >
        <For each={getShares()}>
          {share => (
            <tr class="border-t border-border" data-test-id="admin-share">
              <td class="py-1.5 pr-4 font-mono">{share.noteId}</td>
              <td class="py-1.5 pr-4 text-right tabular-nums">{formatSize({ size: share.size })}</td>
              <td class="py-1.5 pr-4 tabular-nums">{share.expirationDate ? formatDate({ date: share.expirationDate, locale: getLocale() }) : t('admin.never')}</td>
              <td class="py-1.5 pr-4">{share.deleteAfterReading ? t('admin.yes') : t('admin.no')}</td>
              <td class="py-1.5 text-right">
                <Button variant="ghost" class="px-3" onClick={() => askToRemove(share)} data-test-id="admin-delete-share">{t('admin.delete')}</Button>
              </td>
            </tr>
          )}
        </For>
      </Table>
      <Show when={getShares()?.length === 0}>
        <EmptyMessage>{t('admin.shares.empty')}</EmptyMessage>
      </Show>

      <ConfirmDialog
        isOpen={getIsDeleteDialogOpen()}
        setIsOpen={setIsDeleteDialogOpen}
        title={t('admin.shares.delete-title')}
        description={t('admin.shares.delete-confirm')}
        confirmLabel={t('admin.delete')}
        onConfirm={remove}
      />
    </>
  );
};
