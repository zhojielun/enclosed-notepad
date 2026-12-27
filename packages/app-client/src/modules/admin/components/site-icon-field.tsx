import { useI18n } from '@/modules/i18n/i18n.provider';
import { Button } from '@/modules/ui/components/button';
import { toast } from '@/modules/ui/components/sonner';
import { safely } from '@corentinth/chisels';
import { type Component, createSignal, Show } from 'solid-js';
import { saveSiteIcon } from '../admin.services';
import { adminStore } from '../admin.store';

const ICON_SIZE = 192;
const DATA_URL_PREFIX = 'data:image/png;base64,';

// Any image the browser can display becomes a small square PNG
async function convertToPng({ file }: { file: File }) {
  const url = URL.createObjectURL(file);

  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;

    // An SVG may have no size of its own
    const width = image.naturalWidth || ICON_SIZE;
    const height = image.naturalHeight || ICON_SIZE;
    const scale = ICON_SIZE / Math.max(width, height);
    canvas.getContext('2d')!.drawImage(image, (ICON_SIZE - width * scale) / 2, (ICON_SIZE - height * scale) / 2, width * scale, height * scale);

    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const SiteIconField: Component<{ initialHash: string | null }> = (props) => {
  const { t } = useI18n();
  const [getIconUrl, setIconUrl] = createSignal(props.initialHash ? `/api/site-icon?v=${props.initialHash}` : null);
  let input!: HTMLInputElement;

  const save = async (dataUrl: string | null) => {
    const png = dataUrl && dataUrl.slice(DATA_URL_PREFIX.length);
    const [, error] = await safely(adminStore.withSession(({ token }) => saveSiteIcon({ token, png })));

    if (error) {
      toast.error(t('admin.errors.unknown'));
      return;
    }

    setIconUrl(dataUrl);
    toast.success(t('admin.site-icon.saved'));
  };

  const onFileChange = async () => {
    const file = input.files?.[0];
    input.value = '';

    if (!file) {
      return;
    }

    const [dataUrl, error] = await safely(convertToPng({ file }));

    if (error || !dataUrl) {
      toast.error(t('admin.site-icon.invalid'));
      return;
    }

    await save(dataUrl);
  };

  return (
    <div class="mt-8">
      <h2 class="font-semibold">{t('admin.site-icon.title')}</h2>
      <p class="mt-1 text-muted-foreground text-pretty">{t('admin.site-icon.description')}</p>
      <div class="flex items-center gap-3 mt-3">
        <img src={getIconUrl() ?? '/favicon-32x32.png'} alt="" class="size-10 rounded-md border border-border p-1 object-contain" data-test-id="admin-site-icon" />
        <input ref={input} type="file" accept="image/*" class="hidden" onChange={onFileChange} data-test-id="admin-site-icon-input" />
        <Button type="button" variant="secondary" onClick={() => input.click()}>{t('admin.site-icon.choose')}</Button>
        <Show when={getIconUrl()}>
          <Button type="button" variant="ghost" class="px-3" onClick={() => save(null)} data-test-id="admin-site-icon-reset">{t('admin.site-icon.reset')}</Button>
        </Show>
      </div>
    </div>
  );
};
