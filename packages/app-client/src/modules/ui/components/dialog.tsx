import type { DialogContentProps, DialogDescriptionProps, DialogTitleProps } from '@kobalte/core/dialog';
import type { PolymorphicProps } from '@kobalte/core/polymorphic';
import type { ComponentProps, ParentProps, ValidComponent } from 'solid-js';
import { cn } from '@/modules/shared/style/cn';
import { Dialog as DialogPrimitive } from '@kobalte/core/dialog';
import { splitProps } from 'solid-js';

export const Dialog = DialogPrimitive;

type dialogContentProps<T extends ValidComponent = 'div'> = ParentProps<DialogContentProps<T> & { class?: string }>;

export function DialogContent<T extends ValidComponent = 'div'>(props: PolymorphicProps<T, dialogContentProps<T>>) {
  const [local, rest] = splitProps(props as dialogContentProps, ['class']);

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay class="fixed inset-0 z-50 bg-black/50 data-[expanded]:(animate-in fade-in-0) data-[closed]:(animate-out fade-out-0)" />
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4 font-sans text-sm">
        <DialogPrimitive.Content
          class={cn(
            'w-full max-w-sm max-h-full overflow-y-auto rounded-xl border bg-popover text-popover-foreground p-6 shadow-lg outline-none data-[expanded]:(animate-in fade-in-0 zoom-in-95) data-[closed]:(animate-out fade-out-0 zoom-out-95)',
            local.class,
          )}
          {...rest}
        />
      </div>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle<T extends ValidComponent = 'h2'>(props: PolymorphicProps<T, DialogTitleProps<T> & { class?: string }>) {
  const [local, rest] = splitProps(props as DialogTitleProps & { class?: string }, ['class']);

  return <DialogPrimitive.Title class={cn('text-lg font-semibold', local.class)} {...rest} />;
}

export function DialogDescription<T extends ValidComponent = 'p'>(props: PolymorphicProps<T, DialogDescriptionProps<T> & { class?: string }>) {
  const [local, rest] = splitProps(props as DialogDescriptionProps & { class?: string }, ['class']);

  return <DialogPrimitive.Description class={cn('mt-1 text-muted-foreground text-pretty', local.class)} {...rest} />;
}

export function DialogFooter(props: ComponentProps<'div'>) {
  const [local, rest] = splitProps(props, ['class']);

  return <div class={cn('flex flex-wrap items-center justify-end gap-2 mt-5', local.class)} {...rest} />;
}
