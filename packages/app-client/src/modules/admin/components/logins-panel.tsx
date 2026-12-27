import type { LoginAttempt } from '../admin.services';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { cn } from '@/modules/shared/style/cn';
import { Select } from '@/modules/ui/components/select';
import { batch, type Component, createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { formatDate } from '../admin.models';
import { fetchLogins } from '../admin.services';
import { adminStore } from '../admin.store';
import { EmptyMessage, Pagination, Table } from './table';

const PERIODS = [
  { key: 'all', hours: null },
  { key: '1h', hours: 1 },
  { key: '1d', hours: 24 },
  { key: '1w', hours: 7 * 24 },
  { key: '1m', hours: 30 * 24 },
] as const;

export const LoginsPanel: Component<{ isActive: boolean }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getPage, setPage] = createSignal(1);
  const [getPeriodIndex, setPeriodIndex] = createSignal(0);
  const [getResult, { refetch }] = createResource(
    () => ({ page: getPage(), withinHours: PERIODS[getPeriodIndex()]!.hours }),
    async query => adminStore.withSession(({ token }) => fetchLogins({ token, ...query })),
  );

  const changePeriod = (index: number) => batch(() => {
    setPeriodIndex(index);
    setPage(1);
  });

  // Refreshed in the background when coming back to the tab
  createEffect(on(() => props.isActive, isActive => isActive && refetch(), { defer: true }));

  // Reading a resource in error throws
  const getLoadedResult = () => getResult.error ? null : getResult.latest;
  const getEntries = () => getLoadedResult()?.entries;

  const getLabel = ({ result, username, isLocked }: LoginAttempt) => {
    if (result === 'success') {
      return t('admin.logins.success');
    }

    const label = username === null ? t('admin.logins.unknown') : t('admin.logins.failure');

    return isLocked ? `${label} (${t('admin.logins.locked')})` : label;
  };

  return (
    <>
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-4 mb-2">
        <p class="text-muted-foreground">{t('admin.logins.description')}</p>
        <Select
          aria-label={t('admin.logins.period')}
          value={String(getPeriodIndex())}
          options={PERIODS.map(({ key }, index) => ({ value: String(index), label: t(`admin.logins.periods.${key}`) }))}
          onChange={e => changePeriod(Number(e.currentTarget.value))}
          data-test-id="admin-logins-period"
        />
      </div>
      <Show when={getResult.error}>
        <p role="alert" class="text-destructive mt-4">{t('admin.errors.unknown')}</p>
      </Show>
      <Table
        columns={[
          { label: t('admin.logins.date') },
          { label: t('admin.logins.result') },
          { label: t('admin.logins.username') },
          { label: t('admin.logins.ip') },
          { label: t('admin.logins.count'), isNumeric: true },
        ]}
      >
        <For each={getEntries()}>
          {entry => (
            <tr class="border-t border-border" data-test-id="admin-login" data-result={entry.result}>
              <td class="py-2 pr-4 tabular-nums">{formatDate({ date: entry.date, locale: getLocale() })}</td>
              <td class={cn('py-2 pr-4', entry.result === 'failure' && 'text-destructive')}>{getLabel(entry)}</td>
              <td class="py-2 pr-4 max-w-48 truncate">
                {entry.username ?? '—'}
                <Show when={entry.isAdmin}>
                  <span class="ml-2 text-muted-foreground">{t('admin.logins.admin')}</span>
                </Show>
              </td>
              <td class="py-2 pr-4 tabular-nums">{entry.ip ?? t('admin.pads.unknown-ip')}</td>
              <td class="py-2 pr-4 text-right tabular-nums">{entry.count}</td>
            </tr>
          )}
        </For>
      </Table>
      <Show when={getEntries()?.length === 0}>
        <EmptyMessage>{getPeriodIndex() === 0 ? t('admin.logins.empty') : t('admin.logins.empty-period')}</EmptyMessage>
      </Show>

      <Pagination page={getPage()} total={getLoadedResult()?.total} pageSize={getLoadedResult()?.pageSize} isLoading={getResult.loading} onChange={setPage} testId="admin-logins-next-page" />
    </>
  );
};
