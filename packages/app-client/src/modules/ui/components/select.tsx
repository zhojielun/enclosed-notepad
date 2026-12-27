import type { ComponentProps } from 'solid-js';
import { cn } from '@/modules/shared/style/cn';
import { For, splitProps } from 'solid-js';

export function Select(props: Omit<ComponentProps<'select'>, 'children'> & { options: { value: string; label: string }[] }) {
  const [local, rest] = splitProps(props, ['class', 'options', 'value']);

  return (
    <select
      class={cn('h-9 rounded-md border border-input bg-background px-2 text-sm shadow-sm focus-visible:(outline-none ring-1.5 ring-ring)', local.class)}
      {...rest}
    >
      <For each={local.options}>
        {option => <option value={option.value} selected={option.value === local.value}>{option.label}</option>}
      </For>
    </select>
  );
}
