import type { createPadSession } from '../pad-session';
import { useI18n } from '@/modules/i18n/i18n.provider';
import { Button } from '@/modules/ui/components/button';
import { Calendar } from '@/modules/ui/components/calendar';
import { addDays, parseTime, startOfDay } from '@/modules/ui/components/calendar.models';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/modules/ui/components/dialog';
import { toast } from '@/modules/ui/components/sonner';
import { TextField, TextFieldLabel, TextFieldRoot } from '@/modules/ui/components/textfield';
import { safely } from '@corentinth/chisels';
import { type Component, createSignal } from 'solid-js';

type PadSession = ReturnType<typeof createPadSession>;

const formatTime = (date: Date) => [date.getHours(), date.getMinutes()].map(value => String(value).padStart(2, '0')).join(':');

const ExpirationForm: Component<{ session: PadSession; onClose: () => void }> = (props) => {
  const { t, getLocale } = useI18n();
  const { expirationDate } = props.session.getExpiration();
  const [getDay, setDay] = createSignal(startOfDay(expirationDate ? new Date(expirationDate) : addDays(new Date(), 1)));
  const [getTime, setTime] = createSignal(formatTime(expirationDate ? new Date(expirationDate) : new Date()));
  const [getError, setError] = createSignal('');
  const [getIsLoading, setIsLoading] = createSignal(false);

  const getDate = () => parseTime({ time: getTime(), day: getDay() });
  const getDescription = () => {
    const date = getDate();

    return date
      ? t('pad.custom-expiration.description', { date: date.toLocaleString(getLocale(), { dateStyle: 'long', timeStyle: 'short' }) })
      : t('pad.custom-expiration.no-time');
  };

  const onSubmit = async (event: Event) => {
    event.preventDefault();
    const date = getDate();

    if (!date || date <= new Date()) {
      setError(date ? t('pad.custom-expiration.past') : t('pad.custom-expiration.no-time'));
      return;
    }

    setError('');
    setIsLoading(true);
    const [, error] = await safely(props.session.changeExpiration({ ttlInSeconds: null, expirationDate: date.toISOString() }));
    setIsLoading(false);

    if (error) {
      setError(t('pad.change-error'));
      return;
    }

    toast.success(t('pad.custom-expiration.success'));
    props.onClose();
  };

  return (
    <form onSubmit={onSubmit}>
      <DialogTitle>{t('pad.custom-expiration.title')}</DialogTitle>
      <DialogDescription data-test-id="expiration-description">{getDescription()}</DialogDescription>

      <div class="mt-4">
        <Calendar value={getDay()} onChange={setDay} />
      </div>

      <TextFieldRoot class="mt-3 flex items-center justify-between gap-3">
        <TextFieldLabel>{t('pad.custom-expiration.time')}</TextFieldLabel>
        <TextField type="time" class="w-fit px-2 dark:[color-scheme:dark]" value={getTime()} onInput={e => setTime(e.currentTarget.value)} data-test-id="expiration-time" />
      </TextFieldRoot>
      <p role="alert" class="mt-3 text-destructive empty:hidden" data-test-id="expiration-error">{getError()}</p>

      <DialogFooter>
        <Button type="button" variant="secondary" onClick={() => props.onClose()}>{t('pad.password.cancel')}</Button>
        <Button type="submit" disabled={getIsLoading()} data-test-id="expiration-save">{t('pad.password.save')}</Button>
      </DialogFooter>
    </form>
  );
};

export const ExpirationDialog: Component<{ session: PadSession; isOpen: boolean; setIsOpen: (isOpen: boolean) => void }> = props => (
  <Dialog open={props.isOpen} onOpenChange={isOpen => props.setIsOpen(isOpen)}>
    <DialogContent data-test-id="expiration-dialog">
      <ExpirationForm session={props.session} onClose={() => props.setIsOpen(false)} />
    </DialogContent>
  </Dialog>
);
