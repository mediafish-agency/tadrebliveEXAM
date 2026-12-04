import { describe, expect, it } from 'vitest';
import { colorOf, dayDate, elapsed, excerpt, formatTime, type LearnQuiz, type LearnSection, money, quizDone, sectionCard, statusState, userDate } from './learn';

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

  it("writes prices as the app's number:'1.2-2', en-US in every language", () => {
    expect(money(1250)).toBe('1,250.00');
    expect(money(1234567.5)).toBe('1,234,567.50');
    expect(money(99.5)).toBe('99.50');
  });

  it("picks the app's colour by id % 10", () => {
    expect(colorOf(0)).toBe('#AF1D1D');
    expect(colorOf(13)).toBe(colorOf(3));
  });
});

describe('the enrolled course (S4)', () => {
  const quiz = (id: number, extra: Partial<LearnQuiz> = {}): LearnQuiz => ({
    id, name: `Q${id}`, visible: true, uservisible: true, oncoursepage: true, completion: 0, completiondata: null, dates: [], description: '', availability: '', ...extra,
  });
  const cd = (state: number, isoverallcomplete = false) => ({ state, isoverallcomplete, istrackeduser: true, isautomatic: true, details: [] });

  it("counts a section card as the app's buildCard, subsection quizzes included", () => {
    const s: LearnSection = {
      id: 1, section: 1, name: 'S', summary: '', image: null,
      items: [
        quiz(1, { completion: 2, completiondata: cd(3) }), // failed: done, as the app counts it
        quiz(2, { completion: 2, completiondata: cd(0) }),
        quiz(3, { uservisible: false, completion: 2, completiondata: cd(1) }), // restricted: not counted
        { sub: { id: 9, name: 'Sub', quizzes: [quiz(4, { oncoursepage: false, completion: 1, completiondata: cd(1) }), quiz(5)] } },
      ],
    };
    expect(sectionCard(s)).toEqual({ activities: 4, tracked: 3, done: 2, percent: 66 });
    expect(sectionCard({ ...s, items: [quiz(6)] })).toEqual({ activities: 1, tracked: 0, done: 0, percent: 0 });
  });

  it('a quiz is done unless incomplete or failed; an overall completion wins', () => {
    expect([quizDone(null), quizDone(cd(0)), quizDone(cd(1)), quizDone(cd(2)), quizDone(cd(3)), quizDone(cd(3, true))]).toEqual([false, false, true, true, false, true]);
  });

  it("the card's excerpt: text on one line, entities decoded, cut at 140 back to a space", () => {
    expect(excerpt('<p>A &amp; B&nbsp;&#8211; &#x41;\n<br>C</p>  ')).toBe('A & B – A C');
    const long = `${'word '.repeat(30)}end`;
    expect(excerpt(long)).toBe(`${'word '.repeat(27)}word…`);
    expect(excerpt('x'.repeat(150))).toBe(`${'x'.repeat(140)}…`);
  });

  it("the countdown as the app's formatTime(s, 2)", () => {
    const t = (k: string) => k.slice('learn.'.length);
    expect(formatTime(3 * 86_400 + 4 * 3_600 + 59 * 60, t)).toBe('3 days 4 hours');
    expect(formatTime(3 * 86_400 + 30 * 60, t)).toBe('3 days 30 mins');
    expect(formatTime(86_400, t)).toBe('1 day');
    expect(formatTime(60, t)).toBe('1 min');
    expect(formatTime(400 * 86_400, t)).toBe('1 year 35 days');
  });

  it('the status colour, the elapsed bar and the dates of an Odoo line', () => {
    expect([0, 1, 86_400, 86_401, 604_800, 604_801].map(statusState)).toEqual(['ended', 'urgent', 'urgent', 'soon', 'soon', 'ok']);
    expect(elapsed(100, 200, 150)).toBe(50);
    expect(elapsed(100, 200, 300)).toBe(100);
    expect(elapsed(0, 200, 150)).toBeNull();
    expect(dayDate('2026-10-01', 'en')).toBe('1 October 2026');
    expect(dayDate(' 2026-10-01 ', 'ar')).toBe('1 أكتوبر 2026');
    expect(dayDate('2026-10-01T00:00', 'en')).toBe('');
  });
});
