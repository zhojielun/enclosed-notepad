import { useI18n } from '@/modules/i18n/i18n.provider';
import { type Component, createSignal } from 'solid-js';
import { Button } from './button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from './dialog';

// For the actions that cannot be undone. The caller closes it once done, so that a failed attempt can be retried.
export const ConfirmDialog: Component<{
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => Promise<void>;
}> = (props) => {
  const { t } = useI18n();
  const [getIsLoading, setIsLoading] = createSignal(false);

  const onOpenChange = (isOpen: boolean) => {
    if (!getIsLoading()) {
      props.setIsOpen(isOpen);
    }
  };

  const confirm = async () => {
    setIsLoading(true);

    try {
      await props.onConfirm();
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={props.isOpen} onOpenChange={onOpenChange}>
      <DialogContent role="alertdialog" data-test-id="confirm-dialog">
        <DialogTitle>{props.title}</DialogTitle>
        <DialogDescription class="break-words">{props.description}</DialogDescription>
        <DialogFooter>
          {/* First, to get the focus */}
          <Button type="button" variant="secondary" disabled={getIsLoading()} onClick={() => props.setIsOpen(false)} data-test-id="confirm-dialog-cancel">{props.cancelLabel ?? t('pad.delete-dialog.cancel')}</Button>
          <Button type="button" variant="destructive" disabled={getIsLoading()} onClick={confirm} data-test-id="confirm-dialog-confirm">{props.confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
