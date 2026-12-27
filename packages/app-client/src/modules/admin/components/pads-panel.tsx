import type { PadSummary } from '../admin.services';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { getPublicSettings } from '@/modules/settings/public-settings';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { ConfirmDialog } from '@/modules/ui/components/confirm-dialog';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { A } from '@solidjs/router';
import { type Component, createEffect, createResource, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { formatDate, formatSize } from '../admin.models';
import { createReconciledStorage } from '../admin.resources';
import { deletePadAsAdmin, fetchPads } from '../admin.services';
import { adminStore } from '../admin.store';
import { EmptyMessage, Table } from './table';

const SEARCH_DELAY_MS = 250;

export const PreviewCell: Component<{ pad: PadSummary }> = (props) => {
  const { t } = useI18n();

  // Only the rows of the current page are mounted, so only their previews get decrypted
  const [getPreview] = createResource(() => ({ ...props.pad }), async (pad) => {
    if (!pad.isEncrypted || pad.preview === null) {
      return pad.preview;
    }

    const { name, sealedKey, salt, preview } = pad;
    const [text] = await safely(adminStore.decryptPreview({ name, sealedKey, salt, preview }));

    // Encrypted when the pad was saved, with the length of that time
    return text === null ? null : Array.from(text).slice(0, getPublicSettings().previewLength).join('');
  });

  const getText = () => getPreview.latest?.replace(/\s+/g, ' ').trim();

  return (
    <Show when={getPreview.state !== 'pending'} fallback="…">
      <Show when={getPreview.latest !== null} fallback={<span class="text-muted-foreground">{t('admin.pads.no-preview')}</span>}>
        <span class="fade-in" title={getPreview.latest ?? ''} data-test-id="admin-pad-preview">{getText() || <span class="text-muted-foreground">{t('admin.pads.empty-content')}</span>}</span>
      </Show>
    </Show>
  );
};

const PasswordCell: Component<{ pad: PadSummary }> = (props) => {
  const { t } = useI18n();
  const [getPassword, setPassword] = createSignal<string | null>(null);

  const toggle = async () => {
    const { pad } = props;

    if (getPassword() !== null || !pad.isEncrypted) {
      setPassword(null);
      return;
    }

    const [secrets, error] = await safely(adminStore.unsealPad({ name: pad.name, sealedKey: pad.sealedKey }));

    if (error || !secrets) {
      toast.error(t('admin.errors.unreadable'));
      return;
    }

    setPassword(secrets.password ?? t('admin.pads.unknown-password'));
  };

  return (
    <Show when={props.pad.isEncrypted} fallback={<span class="text-muted-foreground">{t('admin.pads.no-password')}</span>}>
      <span class="inline-flex items-center gap-1">
        <span class="font-mono" data-test-id="admin-pad-password">{getPassword() ?? '••••••••'}</span>
        <Button variant="ghost" class="size-8 px-0 text-base flex-shrink-0" onClick={toggle} aria-label={getPassword() === null ? t('admin.pads.show-password') : t('admin.pads.hide-password')} data-test-id="admin-show-password">
          <div class={getPassword() === null ? 'i-tabler-eye' : 'i-tabler-eye-off'} />
        </Button>
      </span>
    </Show>
  );
};

export const PadsPanel: Component<{ isActive: boolean; range: string | null; onRangeChange: (range: string | null) => void }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getSearchInput, setSearchInput] = createSignal('');
  const [getSearch, setSearch] = createSignal('');
  const [getPage, setPage] = createSignal(1);
  // The name stays while the dialog fades out
  const [getNameToDelete, setNameToDelete] = createSignal('');
  const [getIsDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);

  createEffect(() => {
    const search = getSearchInput();
    const timer = setTimeout(() => {
      if (search !== getSearch()) {
        setPage(1);
        setSearch(search);
      }
    }, SEARCH_DELAY_MS);
    onCleanup(() => clearTimeout(timer));
  });

  const [getResult, { refetch }] = createResource(
    () => ({ search: getSearch(), range: props.range, page: getPage() }),
    async query => adminStore.withSession(({ token }) => fetchPads({ token, ...query })),
    { storage: createReconciledStorage({ key: 'name' }) },
  );

  // Refreshed in the background when coming back to the tab
  createEffect(on(() => props.isActive, isActive => isActive && refetch(), { defer: true }));

  // Reading a resource in error throws
  const getLoadedResult = () => getResult.error ? null : getResult.latest;
  const getPageCount = () => {
    const result = getLoadedResult();
    return result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  };

  // After deleting the only pad of the last page
  createEffect(() => {
    if (!getResult.loading && getPage() > getPageCount()) {
      setPage(getPageCount());
    }
  });

  const changeRange = (range: string | null) => {
    setPage(1);
    props.onRangeChange(range);
  };

  const askToRemove = ({ name }: PadSummary) => {
    setNameToDelete(name);
    setIsDeleteDialogOpen(true);
  };

  const remove = async () => {
    const name = getNameToDelete();
    const [, error] = await safely(adminStore.withSession(({ token }) => deletePadAsAdmin({ token, name })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
    } else {
      setIsDeleteDialogOpen(false);
    }

    refetch();
  };

  return (
    <>
      <div class="flex flex-wrap items-center gap-3 pt-4 pb-1">
        <TextFieldRoot class="w-full sm:w-64">
          <TextFieldLabel class="sr-only">{t('admin.pads.search')}</TextFieldLabel>
          <TextField type="search" placeholder={t('admin.pads.search')} value={getSearchInput()} onInput={e => setSearchInput(e.currentTarget.value)} data-test-id="admin-search" />
        </TextFieldRoot>
        <Show when={props.range}>
          <Button variant="secondary" class="px-3" onClick={() => changeRange(null)} data-test-id="admin-clear-range">
            {t('admin.pads.only-ip', { range: props.range ?? '' })}
            <div class="i-tabler-x ml-2" />
          </Button>
        </Show>
      </div>

      <Show when={getResult.error}>
        <p role="alert" class="text-destructive mt-4">{t('admin.errors.unknown')}</p>
      </Show>

      <Table
        columns={[
          { label: t('admin.columns.name') },
          { label: t('admin.columns.content') },
          { label: t('admin.columns.password') },
          { label: t('admin.columns.ip') },
          { label: t('admin.columns.updated') },
          { label: t('admin.columns.size'), isNumeric: true },
          { label: t('admin.columns.expiration') },
          { label: t('admin.columns.actions'), isHidden: true },
        ]}
      >
        <For each={getLoadedResult()?.pads}>
          {pad => (
            <tr class="border-t border-border" data-test-id="admin-pad" data-pad-name={pad.name}>
              <td class="py-1.5 pr-4 max-w-48 truncate">
                <A href={`/${pad.name}`} class="inline-flex items-center gap-2 font-medium underline-offset-4 hover:underline" title={pad.name}>
                  <span class={cn('text-base text-muted-foreground', pad.isEncrypted ? 'i-tabler-lock' : 'i-tabler-world')} />
                  {pad.name}
                </A>
              </td>
              <td class="py-1.5 pr-4 max-w-64 truncate"><PreviewCell pad={pad} /></td>
              <td class="py-1.5 pr-4"><PasswordCell pad={pad} /></td>
              <td class="py-1.5 pr-4">
                <Show when={pad.creatorIp} fallback={<span class="text-muted-foreground">{t('admin.pads.unknown-ip')}</span>}>
                  {getIp => <button type="button" class="underline-offset-4 hover:underline tabular-nums" onClick={() => changeRange(getIp())}>{getIp()}</button>}
                </Show>
              </td>
              <td class="py-1.5 pr-4 tabular-nums">{formatDate({ date: pad.updatedAt, locale: getLocale() })}</td>
              <td class="py-1.5 pr-4 text-right tabular-nums">{formatSize({ size: pad.size })}</td>
              <td class="py-1.5 pr-4 tabular-nums">{pad.expirationDate ? formatDate({ date: pad.expirationDate, locale: getLocale() }) : t('admin.never')}</td>
              <td class="py-1.5 text-right">
                <Button variant="ghost" class="px-3" onClick={() => askToRemove(pad)} data-test-id="admin-delete-pad">{t('admin.delete')}</Button>
              </td>
            </tr>
          )}
        </For>
      </Table>

      <Show when={getLoadedResult()?.total === 0}>
        <EmptyMessage>{getSearch() || props.range ? t('admin.pads.no-match') : t('admin.pads.empty')}</EmptyMessage>
      </Show>

      <Show when={getPageCount() > 1}>
        <div class="flex items-center justify-end gap-2 mt-4">
          <span class="mr-2 text-muted-foreground tabular-nums">
            {t('admin.pads.page', { page: getPage(), pageCount: getPageCount(), total: getLoadedResult()?.total ?? 0 })}
          </span>
          <Button variant="secondary" disabled={getPage() <= 1 || getResult.loading} onClick={() => setPage(page => page - 1)}>{t('admin.pads.previous')}</Button>
          <Button variant="secondary" disabled={getPage() >= getPageCount() || getResult.loading} onClick={() => setPage(page => page + 1)} data-test-id="admin-next-page">{t('admin.pads.next')}</Button>
        </div>
      </Show>

      <ConfirmDialog
        isOpen={getIsDeleteDialogOpen()}
        setIsOpen={setIsDeleteDialogOpen}
        title={t('pad.delete-dialog.title')}
        description={getPublicSettings().trashDays > 0 ? t('pad.trash-confirm', { name: getNameToDelete(), days: getPublicSettings().trashDays }) : t('pad.delete-confirm', { name: getNameToDelete() })}
        confirmLabel={t('admin.delete')}
        onConfirm={remove}
      />
    </>
  );
};
