import { describe, expect, it } from 'vitest';
import { addDays, checkDate, coarsen, dateSpan, newsDate, readTiming, type Precision } from '../src/event-timing.js';

const TODAY = '2026-12-23';
/** Friday 2 October 2026 unless a case says otherwise. */
const check = (date: string | null, precision: Precision | null, words: string | string[], released: string | null = '2026-10-02', written = false) =>
  checkDate({ date, precision }, [words].flat().filter(Boolean), { released, written }, TODAY);

describe('reading time words', () => {
  it('knows which days each wording can mean', () => {
    const cases: Array<[string, string | null, [string, string], Precision, number]> = [
      // The year is in the words.
      ['In February 2025', '2026-10-02', ['2025-02-01', '2025-02-28'], 'month', 3],
      ['on Sept. 30, 2025', '2026-10-02', ['2025-09-30', '2025-09-30'], 'day', 3],
      ['the 21st of February 2025', '2026-10-02', ['2025-02-21', '2025-02-21'], 'day', 3],
      ['back in 2018', '2026-10-02', ['2018-01-01', '2018-12-31'], 'year', 3],
      ['Q1 2026', '2026-10-02', ['2026-01-01', '2026-03-31'], 'quarter', 3],
      ['the third quarter of 2025', '2026-10-02', ['2025-07-01', '2025-09-30'], 'quarter', 3],
      ['summer of 2024', '2026-10-02', ['2024-06-01', '2024-09-30'], 'quarter', 3],
      ['late 2024', '2026-10-02', ['2024-07-01', '2024-12-31'], 'quarter', 3],
      ["in '22", '2026-10-02', ['2022-01-01', '2022-12-31'], 'year', 3],
      ['2026-04-18', null, ['2026-04-18', '2026-04-18'], 'day', 3],
      // A named day or month, placed by the release date.
      ['to Aug. 31', '2026-10-02', ['2026-08-31', '2026-08-31'], 'day', 2],
      ['October 10', '2025-11-14', ['2025-10-10', '2025-10-10'], 'day', 2],
      ['October 10', '2026-02-03', ['2025-10-10', '2025-10-10'], 'day', 2],
      ['the 10/10 crash', '2025-11-14', ['2025-10-10', '2025-10-10'], 'day', 2],
      ['October 10th of last year', '2026-02-03', ['2025-10-10', '2025-10-10'], 'day', 2],
      ['in March', '2026-10-02', ['2026-03-01', '2026-03-31'], 'month', 2],
      ['in December', '2026-10-02', ['2025-12-01', '2025-12-31'], 'month', 2],
      ['last March', '2026-10-02', ['2025-03-01', '2026-03-31'], 'month', 2],
      ['in March of last year', '2026-10-02', ['2025-03-01', '2025-03-31'], 'month', 2],
      // Counted back.
      ['yesterday', '2026-10-02', ['2026-09-12', '2026-10-02'], 'about', 1],
      ['Late last week', '2026-10-02', ['2026-09-08', '2026-10-02'], 'about', 1],
      ['two weeks ago', '2026-10-02', ['2026-08-25', '2026-09-30'], 'about', 1],
      ['a couple of months ago', '2026-10-02', ['2026-06-19', '2026-09-17'], 'month', 1],
      // Said of April as easily as of August, so only the year is safe.
      ['A few months ago', '2026-10-02', ['2026-05-20', '2026-08-18'], 'year', 1],
      ['last year', '2026-10-02', ['2025-01-01', '2025-12-31'], 'year', 1],
      ['three years ago', '2026-10-02', ['2022-01-01', '2024-12-31'], 'year', 1],
      ['this year', '2026-10-02', ['2026-01-01', '2026-10-02'], 'year', 1],
      ['this summer', '2026-10-02', ['2026-06-01', '2026-09-30'], 'quarter', 1],
      ['last summer', '2026-10-02', ['2025-06-01', '2026-09-30'], 'quarter', 1],
      // Recorded in December, out on New Year's Day: "this year" can be either.
      ['this year', '2026-01-01', ['2025-01-01', '2026-01-01'], 'year', 1],
      ['last year', '2026-01-01', ['2024-01-01', '2025-12-31'], 'year', 1],
      // Only the month or year of the release is known, so nothing finer can be counted from it.
      ['yesterday', '2024-09', ['2024-08-12', '2024-09-30'], 'month', 1],
      ['last week', '2024', ['2023-12-08', '2024-12-31'], 'year', 1],
    ];
    for (const [words, released, span, finest, trust] of cases) expect([words, readTiming([words], released)]).toEqual([words, { span, finest, trust }]);
  });

  it('takes a weekday exactly in writing, and roughly in speech', () => {
    expect(readTiming(['on Thursday'], '2026-10-02', true)).toEqual({ span: ['2026-09-24', '2026-10-02'], finest: 'day', trust: 2, weekday: 4 });
    expect(readTiming(['on Thursday'], '2026-10-02', false)).toEqual({ span: ['2026-09-11', '2026-10-02'], finest: 'about', trust: 2 });
    expect(readTiming(['on Thursday'], '2026-10', true)).toMatchObject({ finest: 'month' });
  });

  it('does not take ordinary words for dates', () => {
    for (const words of ['after the election', 'when FTX blew up', 'it may take a while', 'they march on', 'we moved $2024 in fees', 'a 5/50 split', 'at $1,999', 'second to none'])
      expect([words, readTiming([words], '2026-10-02')]).toEqual([words, null]);
    expect(readTiming(['in May'], '2026-10-02')).toMatchObject({ span: ['2026-05-01', '2026-05-31'], finest: 'month' });
  });

  it('counts nothing back from a source whose own date is not known', () => {
    for (const words of ['last week', 'on October 10', 'this year']) expect([words, readTiming([words], null)]).toEqual([words, null]);
  });
});

describe('checking a proposed date', () => {
  it('keeps a date the words support, and cuts one that is too precise', () => {
    expect(check('2025-02-21', 'day', 'In February 2025')).toEqual({ date: '2025-02', precision: 'month', trust: 3 });
    expect(check('2025-02', 'month', 'In February 2025')).toEqual({ date: '2025-02', precision: 'month', trust: 3 });
    expect(check('2026-09-25', 'about', 'Late last week', '2026-10-02', true)).toEqual({ date: '2026-09-25', precision: 'about', trust: 1 });
    expect(check('2026-10-01', 'day', 'yesterday')).toEqual({ date: '2026-10-01', precision: 'about', trust: 1 });
    expect(check('2026-10-01', 'day', 'on Thursday', '2026-10-02', true)).toEqual({ date: '2026-10-01', precision: 'day', trust: 2 });
    expect(check('2025-06-10', 'day', 'last year')).toEqual({ date: '2025', precision: 'year', trust: 1 });
    expect(check('2026-07', 'month', 'this summer')).toEqual({ date: '2026-Q3', precision: 'quarter', trust: 1 });
    expect(check('2022-11', 'month', ['in November', '2022'])).toEqual({ date: '2022-11', precision: 'month', trust: 3 });
    // A date less precise than its words is left as it is.
    expect(check('2025', 'year', 'on Sept. 30, 2025')).toEqual({ date: '2025', precision: 'year', trust: 3 });
  });

  it('calls a day approximate when it is not the weekday the words name', () => {
    expect(check('2026-09-30', 'day', 'on Thursday', '2026-10-02', true)).toEqual({ date: '2026-09-30', precision: 'about', trust: 2 });
  });

  it('refuses a date the words do not give', () => {
    expect(check('2025-10-10', 'day', 'October 11', '2025-11-14')).toEqual({ date: null, reason: 'words_differ' });
    expect(check('2024-10-10', 'day', 'October 10', '2025-11-14')).toEqual({ date: null, reason: 'words_differ' });
    expect(check('2026-04-18', 'about', 'last week')).toEqual({ date: null, reason: 'words_differ' });
    expect(check('2024', 'year', 'last year')).toEqual({ date: null, reason: 'words_differ' });
    expect(check('2026-11-01', 'day', 'on November 1')).toEqual({ date: null, reason: 'after_release' });
    expect(check('2025-02-30', 'day', 'on February 30, 2025')).toEqual({ date: null, reason: 'not_a_date' });
    expect(check('2025-02-21', 'day', '')).toEqual({ date: null, reason: 'no_words' });
    expect(check(null, null, '')).toEqual({ date: null, reason: 'none' });
  });

  it('keeps a month at best when only the AI can tell what the words mean, and nothing at all without a release date', () => {
    expect(check('2022-11-11', 'day', 'when FTX blew up')).toEqual({ date: '2022-11', precision: 'month', trust: 0 });
    expect(check('2022-11-11', 'day', 'when FTX blew up', null)).toEqual({ date: null, reason: 'no_release_date' });
    expect(check('2025-10-10', 'day', 'October 10', null)).toEqual({ date: null, reason: 'no_release_date' });
    expect(check('2025-10-10', 'day', 'October 10, 2025', null)).toEqual({ date: '2025-10-10', precision: 'day', trust: 3 });
  });

  it('handles the calendar', () => {
    expect(addDays('2024-02-28', 2)).toBe('2024-03-01');
    expect(dateSpan('2024-02', 'month')).toEqual(['2024-02-01', '2024-02-29']);
    expect(dateSpan('2024-13', 'month')).toBeNull();
    expect(coarsen('2026-05-19', 'about', 'quarter')).toEqual({ date: '2026-Q2', precision: 'quarter' });
    expect(coarsen('2026-Q2', 'quarter', 'month')).toEqual({ date: '2026-Q2', precision: 'quarter' });
  });
});

describe('news without a day', () => {
  const about = (proposed: string | null, words: string[], released: string | null = '2026-10-02', written = false) => newsDate(proposed, words, { released, written });

  it('is placed just before its source came out, or on the AI\'s own guess when that is near', () => {
    expect(about(null, [])).toEqual({ date: '2026-09-27', precision: 'about' });
    expect(about(null, [], '2026-10-02', true)).toEqual({ date: '2026-09-30', precision: 'about' });
    expect(about('2026-09-24', ['a week of multiple hacks'])).toEqual({ date: '2026-09-24', precision: 'about' });
    // A guess outside those weeks, or after the source came out, is not used.
    for (const guess of ['2026-08-30', '2026-10-03', '2026-09', 'soon']) expect([guess, about(guess, [])]).toEqual([guess, { date: '2026-09-27', precision: 'about' }]);
    // Known only to the month.
    expect(about(null, [], '2026-10')).toEqual({ date: '2026-10', precision: 'month' });
  });

  it('is left alone when the words point elsewhere or nobody knows when the source came out', () => {
    for (const words of [['last year'], ['back in March'], ['three months ago']]) expect([words, about(null, words)]).toEqual([words, null]);
    expect(about(null, ['just'])).toEqual({ date: '2026-09-27', precision: 'about' });
    for (const released of [null, '2026']) expect([released, about(null, [], released)]).toEqual([released, null]);
  });
});
