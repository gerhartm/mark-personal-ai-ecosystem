/**
 * When each source came out: the day an episode was published, an article went
 * up or a post was sent (23 December 2026, asked for by Mark).
 *
 * This is not `captured_at`, the day a source was added to the site. Until
 * this date existed, the analysis pages, titles, duplicate checks, Prep and Ask
 * were given the upload date as if it were the day something was said, so a
 * September 2024 episode was written up as September 2026. Nothing falls back
 * to the upload date any more: a source without a release date has no date.
 *
 * Stored as precisely as it is known: '2024-09-13', '2024-09' or '2024'.
 */
import { all, audit, db, one, run } from './db.js';

/** The first year a source here could have come out; Bitcoin's paper is from 2008. */
const FIRST_YEAR = 2008;
const DAY_MS = 86_400_000;

export class ReleaseDateError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

/**
 * A date as it is stored, or an error that says what is wrong with it. A day
 * is allowed to be tomorrow, since a source can come out in a time zone ahead.
 */
export function parseReleaseDate(value: unknown, now = Date.now()): string {
  const text = String(value ?? '').trim();
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (!match) throw new ReleaseDateError('invalid_date', 'Write the date as 2024-09-13, or 2024-09 when only the month is known, or 2024 when only the year is.');
  const [, year, month, day] = match;
  const start = new Date(`${year}-${month ?? '01'}-${day ?? '01'}T00:00:00Z`);
  // JavaScript rolls 2024-02-31 over to March, so the parts are compared with what was typed.
  if (Number.isNaN(start.getTime()) || (month && start.getUTCMonth() + 1 !== Number(month)) || (day && start.getUTCDate() !== Number(day))) {
    throw new ReleaseDateError('invalid_date', `${text} is not a real date.`);
  }
  if (Number(year) < FIRST_YEAR) throw new ReleaseDateError('invalid_date', `${text} is too early for a source here.`);
  if (start.getTime() > now + DAY_MS) throw new ReleaseDateError('invalid_date', `${text} is in the future.`);
  return text;
}

/** A web address that shows the date, or null. Only a plain public link is kept. */
function parseLink(value: unknown) {
  if (value == null || String(value).trim() === '') return null;
  try {
    const url = new URL(String(value).trim());
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('not public');
    return url.href.slice(0, 500);
  } catch {
    throw new ReleaseDateError('invalid_link', 'That link is not a public web address.');
  }
}

export type ReleaseDate = { released_on: string | null; released_via: string | null; released_url: string | null };
type Input = { released_on?: unknown; released_via?: unknown; released_url?: unknown };

function readInput(input: Input, now: number): ReleaseDate {
  if (input.released_on == null || String(input.released_on).trim() === '') return { released_on: null, released_via: null, released_url: null };
  return {
    released_on: parseReleaseDate(input.released_on, now),
    released_via: String(input.released_via ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null,
    released_url: parseLink(input.released_url),
  };
}

const current = (sourceId: string) => one<ReleaseDate>('SELECT released_on, released_via, released_url FROM sources WHERE source_id = ?', sourceId);
const same = (a: ReleaseDate, b: ReleaseDate) => a.released_on === b.released_on && a.released_via === b.released_via && a.released_url === b.released_url;
const store = (sourceId: string, next: ReleaseDate) =>
  run('UPDATE sources SET released_on = ?, released_via = ?, released_url = ? WHERE source_id = ?', next.released_on, next.released_via, next.released_url, sourceId);

/** Saves, changes or clears one source's release date. */
export function setReleaseDate(actor: string, sourceId: string, input: Input, now = Date.now()) {
  const before = current(sourceId);
  if (!before) throw new ReleaseDateError('not_found', 'That source is not on the site.', 404);
  const next = readInput({ released_via: 'Mark', ...input }, now);
  if (!same(before, next)) {
    store(sourceId, next);
    audit(actor, 'source.release_date', sourceId, { before, after: next });
  }
  return next;
}

export const RELEASE_BATCH = 500;

/**
 * Saves many release dates at once, such as the first lookup of every source.
 * Every row is checked before any is written, so a bad row changes nothing.
 */
export function setReleaseDates(actor: string, rows: unknown, now = Date.now()) {
  if (!Array.isArray(rows) || !rows.length) throw new ReleaseDateError('invalid_rows', 'Send a list of sources and their release dates.');
  if (rows.length > RELEASE_BATCH) throw new ReleaseDateError('too_many', `Send at most ${RELEASE_BATCH} sources at a time.`);
  const seen = new Set<string>();
  const checked = rows.map((row: any, index) => {
    const sourceId = String(row?.source_id ?? '');
    const before = current(sourceId);
    if (!before) throw new ReleaseDateError('not_found', `Row ${index + 1}: that source is not on the site.`, 404);
    if (seen.has(sourceId)) throw new ReleaseDateError('invalid_rows', `Row ${index + 1}: that source is listed twice.`);
    seen.add(sourceId);
    try {
      return { sourceId, before, next: readInput(row, now) };
    } catch (error) {
      if (error instanceof ReleaseDateError) throw new ReleaseDateError(error.code, `Row ${index + 1}: ${error.message}`, error.status);
      throw error;
    }
  });
  const changed = checked.filter(({ before, next }) => !same(before, next));
  db.transaction(() => {
    for (const { sourceId, before, next } of changed) {
      store(sourceId, next);
      audit(actor, 'source.release_date', sourceId, { before, after: next, batch: rows.length });
    }
  })();
  return { saved: changed.length, unchanged: checked.length - changed.length };
}

/** Each source's release date, by source id; null where it is not known. */
export function releaseDates() {
  return new Map(all<{ source_id: string; released_on: string | null }>('SELECT source_id, released_on FROM sources').map((row) => [row.source_id, row.released_on]));
}

/* ------------------------------------------------------------------ *
 * The dates an AI job is given
 * ------------------------------------------------------------------ */

/**
 * The two dates an AI job gets for a claim: "said", when its source came out,
 * and "about", a date the claim's own passage spells out, as precisely as it
 * does ("2026-04-18", "2026-Q2", "2026"). One that is not known is null.
 */
export const claimDates = (claim: { said_on?: string | null; about_on?: string | null }) => ({ said: claim.said_on ?? null, about: claim.about_on ?? null });

export const DATE_FIELDS = '"said" is the day a source came out, so when its claims were said; "about" is a date the claim itself names. null means that date is not known: never guess it, and never take a claim without a date for a recent one.';

export const todayUtc = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
