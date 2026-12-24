/**
 * When something happened, worked out from the words a source uses
 * (23 December 2026, for the Timeline of what happened; see timeline-events.ts).
 *
 * People rarely give a full date. They say "October 10", "on Thursday", "late
 * last week" or "a couple of years ago", which means something only next to the
 * day the source came out. The AI proposes the date; this file checks it: it
 * reads the same words, works out which days they can mean, and refuses a date
 * outside them or cuts one that claims to be more precise than the words are.
 */
export type Precision = 'day' | 'about' | 'month' | 'quarter' | 'year';
export const PRECISIONS: readonly Precision[] = ['day', 'about', 'month', 'quarter', 'year'];
/** First and last day, as YYYY-MM-DD. */
export type Span = [string, string];

const DAY_MS = 86_400_000;
const pad = (value: number) => String(value).padStart(2, '0');
const stamp = (day: string) => Date.parse(`${day}T00:00:00Z`);
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDays = (day: string, days: number) => isoDay(stamp(day) + days * DAY_MS);
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const monthSpan = (year: number, month: number): Span => [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(lastDay(year, month))}`];
const earlier = (a: string, b: string) => (a < b ? a : b);
const later = (a: string, b: string) => (a > b ? a : b);
const coarser = (a: Precision, b: Precision) => (PRECISIONS.indexOf(a) > PRECISIONS.indexOf(b) ? a : b);

/** The days a date covers, or null when it is not a real date of that precision. */
export function dateSpan(date: string, precision: Precision): Span | null {
  const match = /^(\d{4})(?:-(?:Q([1-4])|(\d{2})(?:-(\d{2}))?))?$/.exec(date);
  if (!match) return null;
  const [year, quarter, month, day] = match.slice(1).map((part) => (part === undefined ? undefined : Number(part)));
  if (precision === 'year') return quarter || month ? null : [`${year}-01-01`, `${year}-12-31`];
  if (precision === 'quarter') return quarter ? [`${year}-${pad(quarter * 3 - 2)}-01`, monthSpan(year!, quarter * 3)[1]] : null;
  if (!month || month > 12) return null;
  if (precision === 'month') return day ? null : monthSpan(year!, month);
  return day && day <= lastDay(year!, month) ? [date, date] : null;
}

/** The same date said less precisely: a day as its month, quarter or year. A day and "about" that day are written alike. */
export function coarsen(date: string, from: Precision, to: Precision): { date: string; precision: Precision } {
  const target = coarser(from, to);
  if (target === from) return { date, precision: from };
  const [start] = dateSpan(date, from) ?? [date, date];
  if (target === 'about') return { date: start, precision: 'about' };
  if (target === 'month') return { date: start.slice(0, 7), precision: 'month' };
  if (target === 'quarter') return { date: `${start.slice(0, 4)}-Q${Math.ceil(Number(start.slice(5, 7)) / 3)}`, precision: 'quarter' };
  return { date: start.slice(0, 4), precision: 'year' };
}

/** Days between two spans; 0 when they overlap. */
export const gapDays = (a: Span, b: Span) => Math.max(0, (stamp(b[0]) - stamp(a[1])) / DAY_MS, (stamp(a[0]) - stamp(b[1])) / DAY_MS);

/** A release date as it is stored ('2024-09-13', '2024-09' or '2024') as the days it covers. */
export function releaseSpan(released: string | null | undefined): { span: Span; precision: 'day' | 'month' | 'year' } | null {
  if (!released) return null;
  const precision = released.length === 10 ? 'day' : released.length === 7 ? 'month' : 'year';
  const span = dateSpan(released, precision);
  return span ? { span, precision } : null;
}

/* ------------------------------------------------------------------ *
 * What the words can mean
 * ------------------------------------------------------------------ */

/**
 * What some words say about when: the days they can mean, the finest date they
 * support, and how firm that is. 3: the year is in the words. 2: a named month,
 * day or weekday, placed by the release date. 1: counted back from it ("last
 * week").
 */
export type Timing = { span: Span; finest: Precision; trust: 1 | 2 | 3; weekday?: number };

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const monthNumber = (word: string) => MONTHS.findIndex((name) => name.startsWith(word.toLowerCase().slice(0, 3))) + 1;
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, couple: 2, few: 3, several: 4, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, eighteen: 18 };
const COUNT = '(\\d{1,3}|a|an|one|two|(?:a |the )?couple(?: of)?|(?:a )?few|several|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|eighteen)';
const countOf = (word: string) => (/^\d+$/.test(word) ? Number(word) : NUMBERS[word.replace(/^(?:a |the )(?=couple|few)/, '').replace(/ of$/, '')] ?? 1);
const DAY_NUMBER = '(3[01]|[12]\\d|0?[1-9])(?:st|nd|rd|th)?';
const YEAR = '((?:19|20)\\d{2})';
/** Months a season or a part of a year covers. Winter runs over the new year and belongs to the year it ends in. */
const SEASONS: Record<string, [number, number]> = { spring: [3, 6], summer: [6, 9], fall: [9, 12], autumn: [9, 12], winter: [-1, 3] };
const YEAR_PARTS: Array<[RegExp, [number, number]]> = [
  [/\b(?:early|start of|beginning of|first (?:half|part) of|h1)\b/, [1, 6]], [/\bmid(?:dle of)?\b|\bmid-/, [4, 9]], [/\b(?:late|end of|second half of|h2)\b/, [7, 12]],
];
const ORDINAL_QUARTER: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4 };

function yearsMonths(year: number, [from, to]: [number, number]): Span {
  const start = from < 1 ? monthSpan(year - 1, from + 12) : monthSpan(year, from);
  return [start[0], monthSpan(year, to)[1]];
}
const union = (spans: Span[]): Span => [spans.map((span) => span[0]).reduce(earlier), spans.map((span) => span[1]).reduce(later)];

/** "May" and "March" are also ordinary words, so they count as months only as names beside a date word or a number. */
function namesMonth(original: string, month: string) {
  if (!/^(?:may|mar(?:ch)?)$/i.test(month)) return true;
  return new RegExp(`\\b(?:in|of|since|by|until|last|this|early|late|mid|from|to|and|through|on|for|before|after|around|back in)\\s+${month}\\b|\\b${month}\\s+(?:\\d|of\\b|the\\b)|\\d\\s+(?:of\\s+)?${month}\\b|^${month}$`, 'i').test(original)
    && /\b(?:May|MAY|Mar(?:ch)?|MARCH)\b/.test(original);
}

/**
 * The days some words can mean, next to the day their source came out. Null when
 * they do not say when ("after the election"), or count from a day that is not
 * known. Written sources use weekdays exactly; people talking on a recording
 * that came out days later do not.
 */
export function readTiming(words: string[], released: string | null | undefined, written = false): Timing | null {
  const original = words.join(' ; ').normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const text = original.toLowerCase();
  if (!text) return null;
  const came = releaseSpan(released);
  const wholeDay = came?.precision === 'day';
  const monthAt = new RegExp(`\\b${MONTH_WORD}(?![a-z])`, 'i').exec(original);
  const month = monthAt && namesMonth(original, monthAt[1]) ? monthNumber(monthAt[1]) : 0;
  const dayAt = month ? new RegExp(`\\b${MONTH_WORD}\\s+(?:the\\s+)?${DAY_NUMBER}(?!\\d)|\\b${DAY_NUMBER}\\s+(?:of\\s+)?${MONTH_WORD}(?![a-z])`, 'i').exec(original) : null;
  const day = dayAt ? Number(dayAt[2] ?? dayAt[3]) : 0;
  const short = !month ? /(?<![\d/$.])(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?![\d/%])/.exec(text) : null;

  // 3: the year is in the words.
  const iso = new RegExp(`\\b${YEAR}-(\\d{2})(?:-(\\d{2}))?\\b`).exec(text);
  if (iso) {
    const span = dateSpan(iso[0], iso[3] ? 'day' : 'month');
    return span && { span, finest: iso[3] ? 'day' : 'month', trust: 3 };
  }
  const yearAt = new RegExp(`(?<![$\\d.,])${YEAR}(?![\\d%]|,\\d)`).exec(text) ?? /'(\d{2})\b(?!s)/.exec(text);
  if (yearAt) {
    const year = yearAt[1].length === 2 ? 2000 + Number(yearAt[1]) : Number(yearAt[1]);
    if (month && day && day <= lastDay(year, month)) return { span: [`${year}-${pad(month)}-${pad(day)}`, `${year}-${pad(month)}-${pad(day)}`], finest: 'day', trust: 3 };
    if (month) return { span: monthSpan(year, month), finest: 'month', trust: 3 };
    const quarter = /\bq([1-4])\b/.exec(text) ?? /\b(first|second|third|fourth) quarter\b/.exec(text);
    if (quarter) {
      const number = ORDINAL_QUARTER[quarter[1]] ?? Number(quarter[1]);
      return { span: dateSpan(`${year}-Q${number}`, 'quarter')!, finest: 'quarter', trust: 3 };
    }
    const season = Object.keys(SEASONS).find((name) => new RegExp(`\\b${name}\\b`).test(text));
    if (season) return { span: season === 'winter' ? union([yearsMonths(year, SEASONS.winter), yearsMonths(year + 1, SEASONS.winter)]) : yearsMonths(year, SEASONS[season]), finest: 'quarter', trust: 3 };
    const part = YEAR_PARTS.find(([pattern]) => pattern.test(text));
    if (part) return { span: yearsMonths(year, part[1]), finest: 'quarter', trust: 3 };
    return { span: [`${year}-01-01`, `${year}-12-31`], finest: 'year', trust: 3 };
  }

  // Everything else counts from the day the source came out.
  if (!came) return null;
  const [first, last] = came.span;
  // Recordings come out days after they are made, so near a new year "this year" can be the year before.
  const years = [...new Set([Number(first.slice(0, 4)), Number(addDays(first, -21).slice(0, 4)), Number(last.slice(0, 4))])];
  const limit = (finest: Precision): Precision => (wholeDay ? finest : coarser(finest, came.precision === 'month' ? 'month' : 'year'));
  const back = (from: number, to: number, finest: Precision, trust: 1 | 2 = 1): Timing => ({ span: [addDays(first, -from), addDays(last, -to)], finest: limit(finest), trust });
  const yearsBack = /\b(?:of )?last year\b|\bthe year before\b|\ba year ago\b/.test(text) ? 1 : 0;

  // 2: a named day, month or weekday.
  const [m, d] = short ? [Number(short[1]), Number(short[2])] : [month, day];
  if (m && d) {
    if (yearsBack) {
      const spans = years.map((year): Span => { const on = `${year - 1}-${pad(m)}-${pad(Math.min(d, lastDay(year - 1, m)))}`; return [on, on]; });
      return { span: union(spans), finest: 'day', trust: 2 };
    }
    // The most recent one before the source came out.
    for (let year = Number(last.slice(0, 4)); year >= Number(last.slice(0, 4)) - 1; year--) {
      const on = `${year}-${pad(m)}-${pad(d)}`;
      if (d <= lastDay(year, m) && on <= addDays(last, 1)) return { span: [on, on], finest: 'day', trust: 2 };
    }
    return null;
  }
  if (month) {
    if (yearsBack) return { span: union(years.map((year) => monthSpan(year - 1, month))), finest: 'month', trust: 2 };
    const current = Number(last.slice(0, 4));
    const recent = monthSpan(current, month)[0] <= last ? current : current - 1;
    // "Last March" can also mean the one a year earlier.
    const spans = [monthSpan(recent, month), ...(new RegExp(`\\blast ${MONTH_WORD}`, 'i').test(original) ? [monthSpan(recent - 1, month)] : [])];
    return { span: union(spans), finest: 'month', trust: 2 };
  }
  const weekday = WEEKDAYS.findIndex((name) => new RegExp(`\\b${name}\\b`).test(text));
  if (weekday >= 0) return { ...back(written ? (/\blast\b/.test(text) ? 14 : 8) : 21, 0, written ? 'day' : 'about', 2), ...(written && wholeDay ? { weekday } : {}) };

  // 1: counted back.
  const ago = new RegExp(`\\b${COUNT}(?:\\s+(?:or so|plus))?\\s+(hour|day|week|month|year)s?\\s+(?:ago|back|earlier|before)\\b`).exec(text) ?? new RegExp(`\\b(?:last|past|in the last|over the last)\\s+${COUNT}\\s+(hour|day|week|month|year)s?\\b`).exec(text);
  if (ago) {
    const count = countOf(ago[1]);
    if (ago[2] === 'hour') return back(10, 0, 'about');
    if (ago[2] === 'day') return back(count + 14, 0, 'about');
    if (ago[2] === 'week') return back(count * 7 + 24, Math.max(0, count * 7 - 12), 'about');
    if (ago[2] === 'month') { const near = Math.max(45, count * 14); return back(count * 30 + near, Math.max(0, count * 30 - near), /few|several/.test(ago[1]) ? 'year' : count > 3 ? 'quarter' : 'month'); }
    return { span: [`${Math.min(...years) - count - 1}-01-01`, earlier(`${Math.max(...years) - count + 1}-12-31`, last)], finest: 'year', trust: 1 };
  }
  if (/\bhalf a year ago\b/.test(text)) return back(270, 90, 'quarter');
  if (/\b(?:today|tonight|this (?:morning|afternoon|evening)|right now|just now|as we speak|breaking|hours ago)\b/.test(text)) return back(12, 0, 'about');
  if (/\b(?:yesterday|last night|the other day|(?:over|this|last|past) (?:the )?weekend)\b/.test(text)) return back(20, 0, 'about');
  if (/\b(?:this|last|past|earlier (?:this|in the)|late(?:r)? (?:this|last)|the) week\b/.test(text)) return back(24, 0, 'about');
  if (/\b(?:the |this )?(?:start|beginning) of (?:the|this) year\b|\b(?:turn of the year|new year'?s?)\b/.test(text)) return { span: union(years.map((year): Span => [`${year - 1}-12-01`, `${year}-03-31`])), finest: limit('quarter'), trust: 1 };
  if (/\bend of (?:the|last) year\b/.test(text)) return { span: union(years.map((year): Span => [`${year - 1}-10-01`, `${year}-01-31`])), finest: limit('quarter'), trust: 1 };
  if (/\b(?:this|last|past|earlier (?:this|in the)) month\b|\b(?:recently|recent weeks|lately|just)\b/.test(text)) return back(/\blast\b|\brecent|\blately|\bjust\b/.test(text) ? 75 : 45, 0, 'month');
  if (/\b(?:this|last|past) quarter\b/.test(text)) return back(210, 0, 'quarter');
  const season = Object.keys(SEASONS).find((name) => new RegExp(`\\b(?:last|this|past|the|over the|in the) ${name}\\b`).test(text));
  if (season) {
    const spans = [0, 1, 2].map((n) => yearsMonths(Number(last.slice(0, 4)) + 1 - n, SEASONS[season])).filter((span) => span[0] <= last);
    // "Last summer" said in autumn can be the one just over or the one before.
    return { span: union(/\blast\b/.test(text) ? spans.slice(0, 2) : spans.slice(0, 1)), finest: limit('quarter'), trust: 1 };
  }
  if (/\b(?:this|earlier this|so far this|the current) year\b|\byear to date\b|\bytd\b/.test(text)) return { span: [`${Math.min(...years)}-01-01`, last], finest: 'year', trust: 1 };
  if (yearsBack) return { span: [`${Math.min(...years) - 1}-01-01`, earlier(`${Math.max(...years) - 1}-12-31`, last)], finest: 'year', trust: 1 };
  return null;
}

/** Days between news and the source that reports it, about: an episode goes over the past week and comes out days after it is recorded. */
const NEWS_LAG = { spoken: 5, written: 2 };
/** The AI's own guess at the day counts when it falls in the weeks a source calls news. */
const NEWS_WINDOW = 21;

/**
 * About when something happened that a source treats as news of the moment
 * without saying the day. Null when the words behind it point elsewhere, or
 * when the day or month the source came out is not known. It is an estimate,
 * and is shown as one.
 */
export function newsDate(proposed: unknown, words: string[], source: { released: string | null; written: boolean }): { date: string; precision: 'about' | 'month' } | null {
  const came = releaseSpan(source.released);
  if (!came || came.precision === 'year') return null;
  if (came.precision === 'month') return { date: source.released!, precision: 'month' };
  const [day] = came.span;
  const own = String(proposed ?? '').trim();
  const near = dateSpan(own, 'day') && own >= addDays(day, -NEWS_WINDOW) && own <= day;
  const date = near ? own : addDays(day, -(source.written ? NEWS_LAG.written : NEWS_LAG.spoken));
  const timing = readTiming(words, source.released, source.written);
  return timing && gapDays(timing.span, [date, date]) > 7 ? null : { date, precision: 'about' };
}

/* ------------------------------------------------------------------ *
 * Checking a proposed date
 * ------------------------------------------------------------------ */

/** A date that holds up, or why it does not. trust 0: the words do not say it on their own, so it rests on the AI's reading of the whole source. */
export type CheckedDate = { date: string; precision: Precision; trust: 0 | 1 | 2 | 3 } | { date: null; reason: 'none' | 'no_words' | 'not_a_date' | 'after_release' | 'words_differ' | 'no_release_date' };

/**
 * Checks a proposed date against the words behind it. The date has to fall in
 * the days the words can mean, not after the source came out, and is cut to
 * what the words support: "yesterday" on a podcast gives about a day, "last
 * year" a year. Words this file cannot read leave a month at best.
 */
export function checkDate(proposed: { date: unknown; precision: unknown }, words: string[], source: { released: string | null; written: boolean }, today: string): CheckedDate {
  if (proposed.date == null || proposed.date === '') return { date: null, reason: 'none' };
  const date = String(proposed.date).trim();
  const precision = (/^\d{4}$/.test(date) ? 'year' : /^\d{4}-Q[1-4]$/.test(date) ? 'quarter' : /^\d{4}-\d{2}$/.test(date) ? 'month' : proposed.precision === 'about' ? 'about' : 'day') as Precision;
  const span = dateSpan(date, precision);
  if (!span || span[0] < '1950-01-01') return { date: null, reason: 'not_a_date' };
  if (!words.length) return { date: null, reason: 'no_words' };
  const came = releaseSpan(source.released);
  if (span[0] > addDays(came?.span[1] ?? today, 1)) return { date: null, reason: 'after_release' };
  const timing = readTiming(words, source.released, source.written);
  if (!timing) {
    if (!came) return { date: null, reason: 'no_release_date' };
    return { ...coarsen(date, precision, 'month'), trust: 0 };
  }
  // A guessed day may sit a little outside; a date that is spelled out may not.
  const slack = precision === 'about' || timing.finest === 'about' ? 5 : 0;
  if (gapDays(span, timing.span) > slack) return { date: null, reason: 'words_differ' };
  let finest = timing.finest;
  if (timing.weekday !== undefined && precision === 'day' && new Date(stamp(date)).getUTCDay() !== timing.weekday) finest = 'about';
  return { ...coarsen(date, precision, finest), trust: timing.trust };
}
