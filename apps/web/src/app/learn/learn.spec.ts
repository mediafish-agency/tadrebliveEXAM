import { describe, expect, it } from 'vitest';
import { colorOf, money, userDate } from './learn';

describe('learn formatters', () => {
  // local time, as the app formats in the device's zone
  const friday = new Date(2026, 11, 4, 14, 5).getTime() / 1000;

  it('writes dates as the app\'s userDate: no leading zero on the day and hour, Latin digits', () => {
    expect(userDate(friday, 'en')).toBe('Friday, 4 December 2026, 2:05 PM');
    expect(userDate(friday, 'ar')).toBe('الجمعة، 4 ديسمبر 2026، 2:05 م');
    // core.strftimedatetime: the course page's dates
    expect(userDate(friday, 'en', false)).toBe('4 December 2026, 2:05 PM');
    expect(userDate(new Date(2026, 0, 15, 11, 30).getTime() / 1000, 'ar', false)).toBe('15 يناير 2026، 11:30 ص');
    // dayjs's Arabic Monday, as the app writes it
    expect(userDate(new Date(2026, 11, 7, 9, 0).getTime() / 1000, 'ar')).toBe('الإثنين، 7 ديسمبر 2026، 9:00 ص');
  });

  it("writes prices as the app's number:'1.2-2'", () => {
    expect(money(1250, 'en')).toBe('1,250.00');
    expect(money(99.5, 'ar')).toBe('99.50');
  });

  it("picks the app's colour by id % 10", () => {
    expect(colorOf(0)).toBe('#AF1D1D');
    expect(colorOf(13)).toBe(colorOf(3));
  });
});
