import { useI18n } from '@/modules/i18n/i18n.provider';
import { isHttpErrorWithCode } from '@/modules/shared/http/http-errors';
import { Button } from '@/modules/ui/components/button';
import { Select } from '@/modules/ui/components/select';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { type Component, createEffect, createResource, createSignal, For, on, Show } from 'solid-js';
import { formatDate } from '../admin.models';
import { createReconciledStorage } from '../admin.resources';
import { addBan, fetchAccess, removeBan } from '../admin.services';
import { adminStore } from '../admin.store';
import { EmptyMessage, Pagination, Table } from './table';

const BAN_DURATIONS = [
  { key: 'forever', minutes: null },
  { key: '1h', minutes: 60 },
  { key: '1d', minutes: 1440 },
  { key: '1w', minutes: 10_080 },
  { key: '1m', minutes: 43_200 },
] as const;

export const AccessPanel: Component<{ isActive: boolean; onShowPads: (range: string) => void }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getBansPage, setBansPage] = createSignal(1);
  const [getCreatorsPage, setCreatorsPage] = createSignal(1);
  const [getResult, { refetch }] = createResource(
    () => ({ bansPage: getBansPage(), creatorsPage: getCreatorsPage() }),
    async pages => adminStore.withSession(({ token }) => fetchAccess({ token, ...pages })),
    { storage: createReconciledStorage({ key: 'range' }) },
  );

  // Refreshed in the background when coming back to the tab
  createEffect(on(() => props.isActive, isActive => isActive && refetch(), { defer: true }));

  const getAccess = () => getResult.error ? null : getResult.latest;
  const [getRange, setRange] = createSignal('');
  const [getDurationIndex, setDurationIndex] = createSignal(0);
  const [getError, setError] = createSignal('');
  let rangeInput: HTMLInputElement | undefined;

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    setError('');
    const durationMinutes = BAN_DURATIONS[getDurationIndex()]!.minutes;
    const [ban, error] = await safely(adminStore.withSession(({ token }) => addBan({ token, range: getRange(), durationMinutes })));

    if (error) {
      setError(isHttpErrorWithCode({ error, code: 'ip.invalid_range' }) ? t('admin.access.invalid-range') : t('admin.errors.unknown'));
      return;
    }

    if (ban) {
      toast.success(t('admin.access.banned', { range: ban.range }));
      setRange('');
      refetch();
    }
  };

  const unban = async (range: string) => {
    const [, error] = await safely(adminStore.withSession(({ token }) => removeBan({ token, range })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
    }

    refetch();
  };

  const prepareBan = (range: string) => {
    setRange(range);
    setError('');
    rangeInput?.focus();
  };

  return (
    <div class="pt-4">
      <Show when={getResult.error}>
        <p role="alert" class="text-destructive">{t('admin.errors.unknown')}</p>
      </Show>

      <p class="text-muted-foreground">
        {t('admin.access.your-ip', { ip: getAccess()?.clientIp ?? '—' })}
      </p>
      <Show when={getAccess()?.isClientIpPrivate}>
        <p class="mt-2 px-3 py-2 rounded-md bg-warning bg-op-15 text-pretty" data-test-id="admin-proxy-warning">{t('admin.access.proxy-warning')}</p>
      </Show>

      <h2 class="mt-6 font-semibold">{t('admin.access.ban-title')}</h2>
      <p class="text-muted-foreground mt-1 text-pretty">{t('admin.access.ban-description', { ipv4: getAccess()?.settings.ipv4PrefixLength ?? 32, ipv6: getAccess()?.settings.ipv6PrefixLength ?? 64 })}</p>
      <form onSubmit={onSubmit} class="flex flex-wrap items-center gap-2 mt-3">
        <TextFieldRoot class="w-full sm:w-80">
          <TextFieldLabel class="sr-only">{t('admin.access.range')}</TextFieldLabel>
          <TextField ref={rangeInput} autocomplete="off" placeholder={t('admin.access.range-placeholder')} value={getRange()} onInput={e => setRange(e.currentTarget.value)} data-test-id="admin-ban-range" />
        </TextFieldRoot>
        <Select
          aria-label={t('admin.access.duration')}
          value={String(getDurationIndex())}
          options={BAN_DURATIONS.map(({ key }, index) => ({ value: String(index), label: t(`admin.access.durations.${key}`) }))}
          onChange={e => setDurationIndex(Number(e.currentTarget.value))}
        />
        <Button type="submit" disabled={!getRange().trim()} data-test-id="admin-ban-submit">{t('admin.access.ban')}</Button>
      </form>
      <p role="alert" class="mt-2 text-destructive empty:hidden" data-test-id="admin-ban-error">{getError()}</p>

      <Show when={getAccess()?.bans.length} fallback={<EmptyMessage>{t('admin.access.no-bans')}</EmptyMessage>}>
        <Table
          columns={[
            { label: t('admin.access.range') },
            { label: t('admin.access.reason') },
            { label: t('admin.access.since') },
            { label: t('admin.access.until') },
            { label: t('admin.columns.actions'), isHidden: true },
          ]}
        >
          <For each={getAccess()?.bans}>
            {ban => (
              <tr class="border-t border-border" data-test-id="admin-ban" data-range={ban.range}>
                <td class="py-1.5 pr-4 tabular-nums">{ban.range}</td>
                <td class="py-1.5 pr-4">{t(`admin.access.reasons.${ban.reason}`)}</td>
                <td class="py-1.5 pr-4 tabular-nums">{formatDate({ date: ban.createdAt, locale: getLocale() })}</td>
                <td class="py-1.5 pr-4 tabular-nums">{ban.expirationDate ? formatDate({ date: ban.expirationDate, locale: getLocale() }) : t('admin.access.durations.forever')}</td>
                <td class="py-1.5 text-right">
                  <Button variant="ghost" class="px-3" onClick={() => unban(ban.range)} data-test-id="admin-unban">{t('admin.access.unban')}</Button>
                </td>
              </tr>
            )}
          </For>
        </Table>
      </Show>
      <Pagination page={getBansPage()} total={getAccess()?.banCount} pageSize={getAccess()?.pageSize} isLoading={getResult.loading} onChange={setBansPage} testId="admin-bans-next-page" />

      <h2 class="mt-8 font-semibold">{t('admin.access.creators-title')}</h2>
      <Show when={getAccess()?.creators.length} fallback={<EmptyMessage>{t('admin.pads.empty')}</EmptyMessage>}>
        <Table
          columns={[
            { label: t('admin.access.range') },
            { label: t('admin.access.pad-count'), isNumeric: true },
            { label: t('admin.access.last-creation') },
            { label: t('admin.columns.actions'), isHidden: true },
          ]}
        >
          <For each={getAccess()?.creators}>
            {creator => (
              <tr class="border-t border-border" data-test-id="admin-creator" data-range={creator.range}>
                <td class="py-1.5 pr-4 tabular-nums">{creator.range}</td>
                <td class="py-1.5 pr-4 text-right tabular-nums">{creator.padCount}</td>
                <td class="py-1.5 pr-4 tabular-nums">{creator.lastCreatedAt ? formatDate({ date: creator.lastCreatedAt, locale: getLocale() }) : '—'}</td>
                <td class="py-1.5 text-right">
                  <Button variant="ghost" class="px-3" onClick={() => props.onShowPads(creator.range)} data-test-id="admin-show-ip-pads">{t('admin.access.show-pads')}</Button>
                  <Show when={!creator.isBanned} fallback={<span class="px-3 text-muted-foreground">{t('admin.access.is-banned')}</span>}>
                    <Button variant="ghost" class="px-3" onClick={() => prepareBan(creator.range)} data-test-id="admin-prepare-ban">{t('admin.access.ban')}</Button>
                  </Show>
                </td>
              </tr>
            )}
          </For>
        </Table>
      </Show>
      <Pagination page={getCreatorsPage()} total={getAccess()?.creatorCount} pageSize={getAccess()?.pageSize} isLoading={getResult.loading} onChange={setCreatorsPage} testId="admin-creators-next-page" />
    </div>
  );
};
