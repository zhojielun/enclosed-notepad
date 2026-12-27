export { addDays, addMonths, getMonthDays, getWeekStart, isSameDay, parseTime, startOfDay };

const WEEKS_COUNT = 6;

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const addDays = (date: Date, count: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
const isSameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();

// Stays in the target month: one month after January 31st is the last day of February
function addMonths(date: Date, count: number) {
  const lastDay = new Date(date.getFullYear(), date.getMonth() + count + 1, 0).getDate();

  return new Date(date.getFullYear(), date.getMonth() + count, Math.min(date.getDate(), lastDay));
}

// 0 for Sunday, as Date.getDay
function getWeekStart({ locale }: { locale: string }): number {
  const intlLocale = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };

  return ((intlLocale.getWeekInfo?.() ?? intlLocale.weekInfo)?.firstDay ?? 1) % 7;
}

// The days of the weeks covering the month. Always the same count, for the calendar to keep its height.
function getMonthDays({ month, weekStart }: { month: Date; weekStart: number }) {
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (firstDay.getDay() - weekStart + 7) % 7;

  return Array.from({ length: WEEKS_COUNT * 7 }, (_, i) => addDays(firstDay, i - offset));
}

function parseTime({ time, day }: { time: string; day: Date }) {
  const [, hours, minutes] = time.match(/^(\d{2}):(\d{2})/) ?? [];

  return hours && minutes ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(hours), Number(minutes)) : null;
}
