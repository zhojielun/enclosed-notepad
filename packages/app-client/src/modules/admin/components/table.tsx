import { useI18n } from '@/modules/i18n/i18n.provider';
import { cn } from '@/modules/shared/style/cn';
import { Button } from '@/modules/ui/components/button';
import { type Component, createEffect, For, type ParentComponent, Show } from 'solid-js';

export const Table: ParentComponent<{ columns: { label: string; isNumeric?: boolean; isHidden?: boolean }[] }> = props => (
  <div class="overflow-x-auto">
    <table class="w-full text-left whitespace-nowrap">
      <thead class="text-muted-foreground">
        <tr>
          <For each={props.columns}>
            {column => (
              <th class={cn('py-3 pr-4 font-medium', column.isNumeric && 'text-right')}>
                <span class={cn(column.isHidden && 'sr-only')}>{column.label}</span>
              </th>
            )}
          </For>
        </tr>
      </thead>
      <tbody>{props.children}</tbody>
    </table>
  </div>
);

export const EmptyMessage: ParentComponent = props => (
  <p class="py-10 text-center text-muted-foreground">{props.children}</p>
);

// Hidden when there is a single page. The total is undefined until the list is loaded.
export const Pagination: Component<{ page: number; total?: number; pageSize?: number; isLoading: boolean; onChange: (page: number) => void; testId: string }> = (props) => {
  const { t } = useI18n();
  const getPageCount = () => Math.max(1, Math.ceil((props.total ?? 0) / (props.pageSize ?? 1)));

  // After removing the only row of the last page
  createEffect(() => {
    if (!props.isLoading && props.total !== undefined && props.page > getPageCount()) {
      props.onChange(getPageCount());
    }
  });

  return (
    <Show when={getPageCount() > 1}>
      <div class="flex items-center justify-end gap-2 mt-4">
        <span class="mr-2 text-muted-foreground tabular-nums">
          {t('admin.pagination', { page: props.page, pageCount: getPageCount(), total: props.total ?? 0 })}
        </span>
        <Button variant="secondary" disabled={props.page <= 1 || props.isLoading} onClick={() => props.onChange(props.page - 1)}>{t('admin.pads.previous')}</Button>
        <Button variant="secondary" disabled={props.page >= getPageCount() || props.isLoading} onClick={() => props.onChange(props.page + 1)} data-test-id={props.testId}>{t('admin.pads.next')}</Button>
      </div>
    </Show>
  );
};
