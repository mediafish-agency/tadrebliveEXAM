import { describe, expect, it } from 'vitest';
import { colorOf, dayDateTime, money } from './learn';

describe('learn formatters', () => {
  // local time, as the app formats in the device's zone
  const friday = new Date(2026, 11, 4, 14, 5).getTime() / 1000;

  it('writes the start date as core.strftimedaydatetime, with Latin digits', () => {
    expect(dayDateTime(friday, 'en')).toBe('Friday, 04 December 2026, 02:05 PM');
    expect(dayDateTime(friday, 'ar')).toBe('الجمعة، 04 ديسمبر 2026، 02:05 م');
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
