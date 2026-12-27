import { useI18n } from '@/modules/i18n/i18n.provider';
import { cn } from '@/modules/shared/style/cn';
import { type Component, createSignal, For } from 'solid-js';
import { Button } from './button';
import { addDays, addMonths, getMonthDays, getWeekStart, isSameDay, startOfDay } from './calendar.models';

const ARROW_KEYS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

// Picks a day, from today
export const Calendar: Component<{ value: Date; onChange: (day: Date) => void }> = (props) => {
  const { t, getLocale } = useI18n();
  const [getMonth, setMonth] = createSignal(startOfDay(props.value));
  let grid!: HTMLDivElement;

  const isPast = (day: Date) => day < startOfDay(new Date());
  const isInMonth = (day: Date) => day.getMonth() === getMonth().getMonth() && day.getFullYear() === getMonth().getFullYear();
  const getDays = () => getMonthDays({ month: getMonth(), weekStart: getWeekStart({ locale: getLocale() }) });
  const canGoBack = () => !isInMonth(new Date());
  const format = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(getLocale(), options).format(date);

  const select = (day: Date) => {
    props.onChange(day);

    // Otherwise the days would be rendered again, and lose the focus
    if (!isInMonth(day)) {
      setMonth(day);
    }
  };

  // Tab enters the grid on a single day, then the arrows move inside
  const isTabStop = (day: Date) => {
    const target = isInMonth(props.value) ? props.value : getDays().find(day => isInMonth(day) && !isPast(day));
    return target !== undefined && isSameDay(day, target);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const offset = ARROW_KEYS[event.key];

    if (!offset) {
      return;
    }

    event.preventDefault();
    const day = addDays(props.value, offset);

    if (!isPast(day)) {
      select(day);
      grid.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    }
  };

  return (
    <div>
      <div class="flex items-center justify-between">
        <Button type="button" variant="ghost" class="size-9 px-0 text-lg" disabled={!canGoBack()} aria-label={t('calendar.previous')} onClick={() => setMonth(month => addMonths(month, -1))} data-test-id="calendar-previous">
          <div class="i-tabler-chevron-left" />
        </Button>
        <span class="font-medium" aria-live="polite" data-test-id="calendar-month">{format(getMonth(), { year: 'numeric', month: 'long' })}</span>
        <Button type="button" variant="ghost" class="size-9 px-0 text-lg" aria-label={t('calendar.next')} onClick={() => setMonth(month => addMonths(month, 1))} data-test-id="calendar-next">
          <div class="i-tabler-chevron-right" />
        </Button>
      </div>

      <div class="grid grid-cols-7 mt-1 text-center text-xs text-muted-foreground" aria-hidden="true">
        <For each={getDays().slice(0, 7)}>
          {day => <span class="py-1.5">{format(day, { weekday: 'narrow' })}</span>}
        </For>
      </div>

      <div ref={grid} class="grid grid-cols-7 gap-y-0.5 justify-items-center" onKeyDown={onKeyDown}>
        <For each={getDays()}>
          {day => (
            <button
              type="button"
              disabled={isPast(day)}
              tabIndex={isTabStop(day) ? 0 : -1}
              aria-pressed={isSameDay(day, props.value)}
              aria-label={format(day, { dateStyle: 'full' })}
              class={cn(
                'size-9 rounded-md tabular-nums transition-colors hover:bg-accent focus-visible:(outline-none ring-1.5 ring-ring) disabled:(pointer-events-none opacity-30)',
                !isInMonth(day) && 'text-muted-foreground',
                isSameDay(day, new Date()) && 'font-bold underline underline-offset-4',
                isSameDay(day, props.value) && '!bg-primary !text-primary-foreground',
              )}
              onClick={() => select(day)}
              data-test-id="calendar-day"
            >
              {day.getDate()}
            </button>
          )}
        </For>
      </div>
    </div>
  );
};
