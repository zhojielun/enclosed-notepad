import type { TrashedPad } from '../admin.services';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { getPublicSettings } from '@/modules/settings/public-settings';
import { isHttpErrorWithCode } from '@/modules/shared/http/http-errors';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { ConfirmDialog } from '@/modules/ui/components/confirm-dialog';
import { toast } from '@/modules/ui/components/sonner';
import { safely } from '@corentinth/chisels';
import { type Component, createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { formatDate, formatSize } from '../admin.models';
import { createReconciledStorage } from '../admin.resources';
import { deleteTrashedPad, emptyTrash, fetchTrash, restoreTrashedPad } from '../admin.services';
import { adminStore } from '../admin.store';
import { PreviewCell } from './pads-panel';
import { EmptyMessage, Table } from './table';

const ROW_COUNT = 50;

export const TrashPanel: Component<{ isActive: boolean }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getRowCount, setRowCount] = createSignal(ROW_COUNT);
  // It stays while the dialog fades out
  const [getPadToDelete, setPadToDelete] = createSignal<{ id: string; name: string } | null>(null);
  const [getIsDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
  const [getIsClearDialogOpen, setIsClearDialogOpen] = createSignal(false);
  const [getResult, { refetch }] = createResource(
    async () => adminStore.withSession(({ token }) => fetchTrash({ token })),
    { storage: createReconciledStorage({ key: 'id' }) },
  );

  // Refreshed in the background when coming back to the tab
  createEffect(on(() => props.isActive, isActive => isActive && refetch(), { defer: true }));

  const getPads = () => getResult.error ? undefined : getResult.latest?.trashedPads;

  const restore = async ({ id }: TrashedPad) => {
    const [result, error] = await safely(adminStore.withSession(({ token }) => restoreTrashedPad({ token, id })));

    if (error) {
      toast.error(isHttpErrorWithCode({ error, code: 'pad.name_taken' }) ? t('admin.trash.name-taken') : t('admin.errors.unknown'));
    } else if (result) {
      toast.success(t('admin.trash.restored', { name: result.name }));
    }

    refetch();
  };

  const remove = async () => {
    const id = getPadToDelete()?.id ?? '';
    const [, error] = await safely(adminStore.withSession(({ token }) => deleteTrashedPad({ token, id })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
    } else {
      setIsDeleteDialogOpen(false);
    }

    refetch();
  };

  const clear = async () => {
    const [, error] = await safely(adminStore.withSession(({ token }) => emptyTrash({ token })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
    } else {
      setIsClearDialogOpen(false);
    }

    refetch();
  };

  return (
    <>
      <div class="flex flex-wrap items-center gap-3 pt-4">
        <p class="text-muted-foreground text-pretty mr-auto">
          {getPublicSettings().trashDays > 0 ? t('admin.trash.description', { days: getPublicSettings().trashDays }) : t('admin.trash.disabled')}
        </p>
        <Show when={getPads()?.length}>
          <Button variant="ghost" class="px-3 text-destructive" onClick={() => setIsClearDialogOpen(true)} data-test-id="admin-clear-trash">{t('admin.trash.clear')}</Button>
        </Show>
      </div>
      <Show when={getResult.error}>
        <p role="alert" class="text-destructive mt-4">{t('admin.errors.unknown')}</p>
      </Show>
      <Table
        columns={[
          { label: t('admin.columns.name') },
          { label: t('admin.columns.content') },
          { label: t('admin.trash.deleted') },
          { label: t('admin.columns.size'), isNumeric: true },
          { label: t('admin.columns.actions'), isHidden: true },
        ]}
      >
        <For each={getPads()?.slice(0, getRowCount())}>
          {pad => (
            <tr class="border-t border-border" data-test-id="admin-trashed-pad" data-pad-name={pad.name}>
              <td class="py-1.5 pr-4 max-w-48 truncate">
                <span class="inline-flex items-center gap-2 font-medium" title={pad.name}>
                  <span class={cn('text-base text-muted-foreground', pad.isEncrypted ? 'i-tabler-lock' : 'i-tabler-world')} />
                  {pad.name}
                </span>
              </td>
              <td class="py-1.5 pr-4 max-w-64 truncate"><PreviewCell pad={pad} /></td>
              <td class="py-1.5 pr-4 tabular-nums">{formatDate({ date: pad.deletedAt, locale: getLocale() })}</td>
              <td class="py-1.5 pr-4 text-right tabular-nums">{formatSize({ size: pad.size })}</td>
              <td class="py-1.5 text-right">
                <Button variant="ghost" class="px-3" onClick={() => restore(pad)} data-test-id="admin-restore-pad">{t('admin.trash.restore')}</Button>
                <Button
                  variant="ghost"
                  class="px-3"
                  onClick={() => {
                    setPadToDelete({ id: pad.id, name: pad.name });
                    setIsDeleteDialogOpen(true);
                  }}
                  data-test-id="admin-delete-trashed-pad"
                >
                  {t('admin.trash.remove-title')}
                </Button>
              </td>
            </tr>
          )}
        </For>
      </Table>
      <Show when={getPads()?.length === 0}>
        <EmptyMessage>{t('admin.trash.empty')}</EmptyMessage>
      </Show>
      <Show when={(getPads()?.length ?? 0) > getRowCount()}>
        <div class="mt-4 text-center">
          <Button variant="secondary" onClick={() => setRowCount(count => count + ROW_COUNT)}>{t('admin.trash.more')}</Button>
        </div>
      </Show>

      <ConfirmDialog
        isOpen={getIsDeleteDialogOpen()}
        setIsOpen={setIsDeleteDialogOpen}
        title={t('admin.trash.remove-title')}
        description={t('admin.trash.remove-confirm', { name: getPadToDelete()?.name ?? '' })}
        confirmLabel={t('admin.trash.remove-title')}
        onConfirm={remove}
      />
      <ConfirmDialog
        isOpen={getIsClearDialogOpen()}
        setIsOpen={setIsClearDialogOpen}
        title={t('admin.trash.clear')}
        description={t('admin.trash.clear-confirm', { count: getPads()?.length ?? 0 })}
        confirmLabel={t('admin.trash.clear')}
        onConfirm={clear}
      />
    </>
  );
};
