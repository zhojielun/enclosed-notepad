import type { Settings } from '../admin.services';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { isValidPadName } from '@/modules/pads/pads.models';
import { updatePublicSettings } from '@/modules/settings/public-settings';
import { isHttpErrorWithCode } from '@/modules/shared/http/http-errors';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { Select } from '@/modules/ui/components/select';
import { toast } from '@/modules/ui/components/sonner';
import { SwitchControl, SwitchLabel, SwitchThumb, Switch as SwitchUiComponent } from '@/modules/ui/components/switch';
import { TextArea } from '@/modules/ui/components/textarea';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { isEqual } from 'lodash-es';
import { type Component, createResource, createSignal, For, Match, Show, Switch } from 'solid-js';
import { fetchAccess, saveSettings } from '../admin.services';
import { adminStore } from '../admin.store';
import { BackupForm } from './backup-form';
import { ChangePasswordForm } from './change-password-form';
import { CleanupForm } from './cleanup-form';
import { SiteIconField } from './site-icon-field';

type Field = {
  key: keyof Settings;
  hasHint?: boolean;
  // Only makes sense when this other setting is on
  dependsOn?: 'isAutoBanEnabled' | 'isSharingEnabled';
} & (
  | { type: 'number'; min: number; max: number; step?: number; isOptional?: boolean }
  | { type: 'text'; maxLength: number; isPadName?: boolean }
  | { type: 'textarea'; maxLength: number; isCode?: boolean }
  | { type: 'switch' }
  | { type: 'select'; values: (string | number | null)[]; isNumberWidth?: boolean }
  | { type: 'days' }
  | { type: 'lines' }
);

// Same limits as the server's settings.ts
const SECTIONS = [
  {
    key: 'writing',
    fields: [
      { key: 'editorMargin', type: 'number', min: 0, max: 1000 },
      { key: 'editorMaxWidth', type: 'number', min: 320, max: 10_000, isOptional: true, hasHint: true },
      { key: 'editorFontSize', type: 'number', min: 10, max: 40 },
      { key: 'editorLineHeight', type: 'number', min: 1, max: 3, step: 0.05, hasHint: true },
      { key: 'editorPlaceholder', type: 'textarea', maxLength: 500 },
    ],
  },
  {
    key: 'notes',
    fields: [
      { key: 'defaultTtlDays', type: 'number', min: 1, max: 365, isOptional: true, hasHint: true },
      { key: 'ttlOptionsDays', type: 'days', hasHint: true },
      { key: 'randomNameLength', type: 'number', min: 3, max: 32, hasHint: true },
      { key: 'homePadName', type: 'text', maxLength: 64, isPadName: true, hasHint: true },
      { key: 'maxContentLength', type: 'number', min: 1000, max: 20_000_000, hasHint: true },
      { key: 'saveDelayMs', type: 'number', min: 200, max: 10_000 },
      { key: 'pollIntervalSeconds', type: 'number', min: 2, max: 300 },
      { key: 'maxVersions', type: 'number', min: 0, max: 200, hasHint: true },
      { key: 'trashDays', type: 'number', min: 0, max: 365, hasHint: true },
    ],
  },
  {
    key: 'security',
    fields: [
      { key: 'creationAccess', type: 'select', values: ['everyone', 'users', 'admin'], isNumberWidth: true, hasHint: true },
      { key: 'userSessionDays', type: 'number', min: 1, max: 365, hasHint: true },
      { key: 'isPasswordRequired', type: 'switch', hasHint: true },
      { key: 'minPasswordLength', type: 'number', min: 1, max: 128, hasHint: true },
      { key: 'maxFailedAttempts', type: 'number', min: 3, max: 1000 },
      { key: 'failedAttemptsWindowMinutes', type: 'number', min: 1, max: 1440, hasHint: true },
      { key: 'rememberDays', type: 'number', min: 1, max: 3650, isOptional: true },
      { key: 'autoLockMinutes', type: 'number', min: 1, max: 1440, isOptional: true, hasHint: true },
    ],
  },
  {
    key: 'ip',
    fields: [
      { key: 'isAutoBanEnabled', type: 'switch', hasHint: true },
      { key: 'autoBanMaxCreations', type: 'number', min: 1, max: 10_000, dependsOn: 'isAutoBanEnabled' },
      { key: 'autoBanWindowMinutes', type: 'number', min: 1, max: 1440, dependsOn: 'isAutoBanEnabled' },
      { key: 'autoBanDurationMinutes', type: 'number', min: 1, max: 525_600, dependsOn: 'isAutoBanEnabled' },
      { key: 'ipv4PrefixLength', type: 'number', min: 8, max: 32 },
      { key: 'ipv6PrefixLength', type: 'number', min: 32, max: 128, hasHint: true },
      { key: 'bannedIpAccess', type: 'select', values: ['edit', 'read', 'none'], isNumberWidth: true },
      { key: 'allowedIpRanges', type: 'lines', hasHint: true },
    ],
  },
  {
    key: 'admin',
    fields: [
      { key: 'adminPageSize', type: 'number', min: 10, max: 200 },
      { key: 'adminSort', type: 'select', values: ['updated', 'created', 'name', 'size'], isNumberWidth: true },
      { key: 'previewLength', type: 'number', min: 10, max: 300, hasHint: true },
      { key: 'adminSessionHours', type: 'number', min: 1, max: 8760, hasHint: true },
    ],
  },
  {
    key: 'site',
    fields: [
      { key: 'siteName', type: 'text', maxLength: 50 },
      { key: 'siteDescription', type: 'text', maxLength: 200, hasHint: true },
      { key: 'isSharingEnabled', type: 'switch', hasHint: true },
      { key: 'maxShareSizeMb', type: 'number', min: 1, max: 100, hasHint: true, dependsOn: 'isSharingEnabled' },
      { key: 'isShareNoExpirationAllowed', type: 'switch', dependsOn: 'isSharingEnabled' },
      { key: 'shareTtlSeconds', type: 'select', values: [3600, 86_400, 604_800, 2_592_000, null], dependsOn: 'isSharingEnabled' },
      { key: 'isShareDeletedAfterReading', type: 'switch', dependsOn: 'isSharingEnabled' },
    ],
  },
  {
    key: 'custom',
    fields: [
      { key: 'customHead', type: 'textarea', maxLength: 100_000, isCode: true, hasHint: true },
      { key: 'customBody', type: 'textarea', maxLength: 100_000, isCode: true, hasHint: true },
    ],
  },
  { key: 'backup', fields: [] },
] as const satisfies { key: string; fields: Field[] }[];

function parseDays(text: string) {
  const days = text.split(/[^\d.-]+/).filter(Boolean).map(Number);
  const isValid = days.length <= 10 && days.every(day => Number.isInteger(day) && day >= 1 && day <= 365);

  return isValid ? [...new Set(days)].sort((a, b) => a - b) : null;
}

const FieldInput: Component<{ field: Field; settings: Settings; onChange: (value: unknown) => void }> = (props) => {
  const { t: translate } = useI18n();
  // The keys are built from the fields, the type checker cannot follow
  const t = translate as (key: string) => string;
  // The type of a field never changes
  const field = props.field;

  const getValue = () => props.settings[field.key];
  const getText = () => String(getValue() ?? '');
  const getIsDisabled = () => field.dependsOn !== undefined && !props.settings[field.dependsOn];
  const label = () => t(`admin.settings.${field.key}`);
  const testId = `admin-setting-${field.key}`;

  const Hint: Component = () => (
    <Show when={field.hasHint}>
      <p class="mt-1.5 text-muted-foreground text-pretty">{t(`admin.settings.hints.${field.key}`)}</p>
    </Show>
  );

  const getOptions = (values: (string | number | null)[]) => {
    const allowedValues = values.filter(value => value !== null || props.settings.isShareNoExpirationAllowed);

    return allowedValues.map(value => ({ value: String(value ?? ''), label: t(`admin.settings.options.${field.key}.${value ?? 'never'}`) }));
  };

  // Shown by the browser when submitting
  const setValidity = (element: HTMLInputElement, isValid: boolean) => element.setCustomValidity(isValid ? '' : t(`admin.settings.invalid.${field.key}`));

  return (
    <Switch>
      <Match when={field.type === 'switch'}>
        <div>
          <SwitchUiComponent class="flex items-center gap-2" checked={Boolean(getValue())} disabled={getIsDisabled()} onChange={props.onChange}>
            <SwitchControl data-test-id={testId}>
              <SwitchThumb />
            </SwitchControl>
            <SwitchLabel class="text-sm font-medium">{label()}</SwitchLabel>
          </SwitchUiComponent>
          <Hint />
        </div>
      </Match>

      <Match when={field.type === 'select' && field}>
        {getField => (
          <div>
            <label class="block mb-1 font-medium" for={testId}>{label()}</label>
            <Select
              id={testId}
              class={cn('disabled:opacity-50', getField().isNumberWidth && 'w-full max-w-40')}
              disabled={getIsDisabled()}
              value={getText()}
              options={getOptions(getField().values)}
              onChange={({ currentTarget: { value } }) => props.onChange(getField().values.find(option => String(option ?? '') === value))}
              data-test-id={testId}
            />
            <Hint />
          </div>
        )}
      </Match>

      <Match when={field.type === 'number' && field}>
        {getField => (
          <TextFieldRoot disabled={getIsDisabled()}>
            <TextFieldLabel>{label()}</TextFieldLabel>
            <TextField
              type="number"
              class="max-w-40"
              required={!getField().isOptional}
              placeholder={getField().isOptional ? t(`admin.settings.empty.${field.key}`) : undefined}
              min={getField().min}
              max={getField().max}
              step={getField().step ?? 1}
              value={getText()}
              onChange={({ currentTarget }) => props.onChange(currentTarget.value === '' ? null : currentTarget.valueAsNumber)}
              data-test-id={testId}
            />
            <Hint />
          </TextFieldRoot>
        )}
      </Match>

      <Match when={field.type === 'text' && field}>
        {getField => (
          <TextFieldRoot>
            <TextFieldLabel>{label()}</TextFieldLabel>
            <TextField
              maxLength={getField().maxLength}
              placeholder={t(`admin.settings.empty.${field.key}`)}
              value={getText()}
              onChange={({ currentTarget }) => {
                const value = currentTarget.value.trim();
                setValidity(currentTarget, !getField().isPadName || value === '' || isValidPadName(value));
                props.onChange(value);
              }}
              data-test-id={testId}
            />
            <Hint />
          </TextFieldRoot>
        )}
      </Match>

      <Match when={field.type === 'textarea' && field}>
        {getField => (
          <TextFieldRoot>
            <TextFieldLabel>{label()}</TextFieldLabel>
            <TextArea
              maxLength={getField().maxLength}
              class={cn(getField().isCode && 'font-mono')}
              spellcheck={!getField().isCode}
              placeholder={getField().isCode ? undefined : t('pad.placeholder')}
              rows={getField().isCode ? 8 : 3}
              value={getText()}
              onChange={e => props.onChange(e.currentTarget.value)}
              data-test-id={testId}
            />
            <Hint />
          </TextFieldRoot>
        )}
      </Match>

      <Match when={field.type === 'days'}>
        <TextFieldRoot>
          <TextFieldLabel>{label()}</TextFieldLabel>
          <TextField
            class="max-w-60"
            value={(getValue() as number[]).join(', ')}
            onChange={({ currentTarget }) => {
              const days = parseDays(currentTarget.value);
              setValidity(currentTarget, days !== null);

              if (days) {
                props.onChange(days);
              }
            }}
            data-test-id={testId}
          />
          <Hint />
        </TextFieldRoot>
      </Match>

      <Match when={field.type === 'lines'}>
        <TextFieldRoot>
          <TextFieldLabel>{label()}</TextFieldLabel>
          <TextArea
            rows={3}
            class="font-mono"
            placeholder={'1.2.3.4\n2001:db8::1'}
            value={(getValue() as string[]).join('\n')}
            onChange={e => props.onChange(e.currentTarget.value.split(/[\s,，、]+/).filter(Boolean))}
            data-test-id={testId}
          />
          <Hint />
        </TextFieldRoot>
      </Match>
    </Switch>
  );
};

const SettingsForm: Component<{ initialSettings: Settings; siteIconHash: string | null }> = (props) => {
  const { t } = useI18n();
  const [getSavedSettings, setSavedSettings] = createSignal(props.initialSettings);
  const [getSettings, setSettings] = createSignal(props.initialSettings);
  const [getSectionKey, setSectionKey] = createSignal<typeof SECTIONS[number]['key']>('writing');
  const [getIsLoading, setIsLoading] = createSignal(false);
  let form!: HTMLFormElement;

  const getFields = (): readonly Field[] => SECTIONS.find(({ key }) => key === getSectionKey())!.fields;
  const getHasChanges = () => !isEqual(getSettings(), getSavedSettings());

  const changeSetting = (key: keyof Settings, value: unknown) => setSettings((settings) => {
    const newSettings = { ...settings, [key]: value };

    // The default expiration must stay one of the allowed ones
    return newSettings.isShareNoExpirationAllowed ? newSettings : { ...newSettings, shareTtlSeconds: newSettings.shareTtlSeconds ?? 3600 };
  });

  // The browser only checks the displayed fields, so a section can't be left with a mistake
  const openSection = (key: typeof SECTIONS[number]['key']) => {
    if (form.reportValidity()) {
      setSectionKey(key);
    }
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    setIsLoading(true);
    const [result, error] = await safely(adminStore.withSession(({ token }) => saveSettings({ token, settings: getSettings() })));
    setIsLoading(false);

    if (error) {
      toast.error(isHttpErrorWithCode({ error, code: 'ip.invalid_range' }) ? t('admin.settings.invalid.allowedIpRanges') : t('admin.errors.unknown'));
      return;
    }

    if (result) {
      setSettings(result.settings);
      setSavedSettings(result.settings);
      updatePublicSettings(result.settings);
      toast.success(t('admin.settings.saved'));
    }
  };

  return (
    <div class="pt-5 flex flex-col md:flex-row gap-x-12 gap-y-5">
      <nav class="flex md:flex-col gap-1 overflow-x-auto flex-shrink-0 md:w-36 whitespace-nowrap">
        <For each={SECTIONS}>
          {section => (
            <button
              type="button"
              aria-pressed={getSectionKey() === section.key}
              class={cn('px-3 py-1.5 rounded-md text-left text-muted-foreground transition-colors hover:text-foreground focus-visible:(outline-none ring-1.5 ring-ring ring-inset)', getSectionKey() === section.key && 'bg-accent !text-foreground font-medium')}
              onClick={() => openSection(section.key)}
              data-test-id={`admin-section-${section.key}`}
            >
              {t(`admin.settings.sections.${section.key}`)}
            </button>
          )}
        </For>
      </nav>

      <div class="flex-1 min-w-0">
        <form ref={form} onSubmit={onSubmit} class={cn(getFields().length === 0 && 'hidden')}>
          <Show when={getSectionKey() === 'custom'}>
            <p class="mb-5 px-3 py-2 rounded-md bg-warning bg-op-15 text-pretty">{t('admin.settings.custom-warning')}</p>
          </Show>
          <div class="space-y-5">
            <For each={getFields()}>
              {field => (
                <FieldInput field={field} settings={getSettings()} onChange={value => changeSetting(field.key, value)} />
              )}
            </For>
          </div>

          <div class="sticky bottom-0 flex items-center gap-3 mt-6 py-3 bg-background border-t border-border">
            <Button type="submit" disabled={getIsLoading()} data-test-id="admin-save-settings">{t('admin.settings.save')}</Button>
            <span class="text-muted-foreground" role="status">{getHasChanges() ? t('admin.settings.unsaved') : ''}</span>
          </div>
        </form>

        <Show when={getSectionKey() === 'notes'}>
          <CleanupForm />
        </Show>
        <Show when={getSectionKey() === 'admin'}>
          <ChangePasswordForm />
        </Show>
        <Show when={getSectionKey() === 'backup'}>
          <BackupForm />
        </Show>
        <Show when={getSectionKey() === 'site'}>
          <SiteIconField initialHash={props.siteIconHash} />
        </Show>
      </div>
    </div>
  );
};

export const SettingsPanel: Component = () => {
  const { t } = useI18n();
  const [getResult] = createResource(async () => adminStore.withSession(({ token }) => fetchAccess({ token })));

  return (
    <Show when={!getResult.error} fallback={<p role="alert" class="text-destructive pt-4">{t('admin.errors.unknown')}</p>}>
      <Show when={getResult()}>
        {getAccess => <SettingsForm initialSettings={getAccess().settings} siteIconHash={getAccess().siteIconHash} />}
      </Show>
    </Show>
  );
};
