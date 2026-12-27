import { describe, expect, test } from 'vitest';
import { addMonths, getMonthDays, getWeekStart, isSameDay, parseTime } from './calendar.models';

describe('calendar models', () => {
  test('a month is displayed with whole weeks', () => {
    // February 1st 2027 is a Monday
    const days = getMonthDays({ month: new Date(2027, 1, 15), weekStart: 1 });
    expect(days).to.have.length(42);
    expect(isSameDay(days[0]!, new Date(2027, 1, 1))).to.eql(true);

    const daysFromSunday = getMonthDays({ month: new Date(2027, 1, 15), weekStart: 0 });
    expect(isSameDay(daysFromSunday[0]!, new Date(2027, 0, 31))).to.eql(true);
  });

  test('changing month never skips a short one', () => {
    expect(isSameDay(addMonths(new Date(2027, 0, 31), 1), new Date(2027, 1, 28))).to.eql(true);
    expect(isSameDay(addMonths(new Date(2028, 1, 29), 12), new Date(2029, 1, 28))).to.eql(true);
    expect(isSameDay(addMonths(new Date(2027, 0, 5), -1), new Date(2026, 11, 5))).to.eql(true);
  });

  test('the week starts on a valid day in any language', () => {
    expect(['zh-CN', 'en', 'ar', 'fr'].every(locale => getWeekStart({ locale }) >= 0 && getWeekStart({ locale }) <= 6)).to.eql(true);
  });

  test('the time is applied to the day, an empty one is refused', () => {
    expect(parseTime({ time: '18:05', day: new Date(2027, 0, 3) })).to.eql(new Date(2027, 0, 3, 18, 5));
    expect(parseTime({ time: '', day: new Date(2027, 0, 3) })).to.eql(null);
  });
});
