/**
 * The Timeline of what happened (23 December 2026, asked for by Mark, who uses
 * the Timeline to see and look up when things happened).
 *
 * The claims could not fill it: they hold arguments as much as events, and none
 * the site extracted carries a date. So each source is read once more, only for
 * events (timeline-reading.ts), and the same event found in several sources
 * becomes one entry (its "event" here is a list of findings). This file keeps
 * those records and works out what the Timeline shows from them: which date,
 * which wording, which sources.
 *
 * Kept in generation_meta: `timeline.read.<source_id>` holds what one source
 * says happened, `timeline.events.v1` which findings are the same event.
 * Nothing here changes a claim, an imported date or a source, and the Timeline
 * keeps showing the imported dates until Mark switches it over.
 */
import { all, audit, one, run } from './db.js';
import { dateSpan, gapDays, releaseSpan, type Precision } from './event-timing.js';
import { readJson, writeJson, type ReadableByGuest } from './topic-organization.js';

/**
 * Which events are worth an entry. Mark can change this in Control center; what
 * an event is, how it is written down and how its date is checked stay fixed
 * (timeline-reading.ts). The examples are from the first five episodes read on
 * 24 December 2026, where one story became up to seven entries.
 */
export const DEFAULT_TIMELINE_INSTRUCTION = [
  'List what will be worth looking up later: a launch or major upgrade; a hack, outage or lost peg; a law, vote, ruling, charge or settlement; a funding round, acquisition, listing or bankruptcy; a crash, record or milestone; an appointment, departure or arrest; a large deal.',
  'Be selective. Most half hours of talk hold two to five such events, some hold none, and a look back at a year can hold more. Leave out small ones: product tweaks, single posts, interviews and comments, routine updates, internal proposals that went nowhere, and amounts or levels that are not a record.',
  'One story is one entry, with its details, reactions and follow-ups in the text, so that someone who missed it knows what happened, to whom, how much and how it ended. Take it from where it is told, not from the clip, the joke or the list of stories a show opens with. A hack, the pause after it and where the money went are one entry. So are several banks blocking AI agents in the same weeks, several companies cutting off a sanctioned service, or several software flaws disclosed in the same days. A later step gets an entry of its own only when it made headlines by itself, such as the money coming back, a conviction, or a bill passing the second chamber.',
  'Something the source only mentions in passing, as background, a comparison or an example, counts only when the whole crypto or AI industry knows it, such as the collapse of FTX or the approval of US spot Bitcoin ETFs. Leave out general market and company history that has nothing to do with crypto, AI, payments or their regulation.',
].join('\n\n');

export const READ_PREFIX = 'timeline.read.';
export const EVENTS_KEY = 'timeline.events.v1';
const LIVE_KEY = 'timeline.events.live';

/** One thing a source says happened. `date` rests on the source's words; `known` is a day the AI knows from elsewhere, kept apart. */
export type Finding = {
  n: number;
  title: string;
  what: string;
  category: string;
  /** 3: the whole industry knows it. 2: it matters in its area. 1: small. */
  weight: 1 | 2 | 3;
  names: string[];
  /** The passage that shows it, as it reads. */
  quote: string;
  /** The words that say when, copied from the source. */
  words: string[];
  date: string | null;
  precision: Precision | null;
  /** How firm the date is: see event-timing.ts. -1: an imported date, which says nothing about where it came from. */
  trust: -1 | 0 | 1 | 2 | 3 | null;
  known: string | null;
  /** No day is given, but the source treats it as news of the moment: the date is an estimate from the day it came out. */
  news?: boolean;
};
export type ReadRecord = {
  version: 1;
  source_id: string;
  read_at: string;
  /** The release date the source had when it was read; a source is read again when it changes. */
  released_on: string | null;
  from: 'ai' | 'import';
  parts: number;
  failed_parts: number;
  left_out: Record<string, number>;
  /** Entries the AI had to write again, by the check they failed. */
  corrected?: Record<string, number>;
  /** The rules and instruction it was read with, so a source read under earlier ones can be read again. */
  rules?: number;
  instruction?: string;
  written_with?: { via: 'openai' | 'hermes'; model: string | null; reasoning: string | null };
  findings: Finding[];
};
/** Findings that are one event, as "source_id#n". edit: what Mark changed. */
export type StoredEvent = { id: string; findings: string[]; created_at: string; edit?: { date?: string; precision?: Precision; hidden?: boolean; by: string; at: string } };
export type EventList = { version: 1; updated_at: string; events: StoredEvent[] };

export const findingRef = (sourceId: string, n: number) => `${sourceId}#${n}`;
export const sourceOf = (ref: string) => ref.slice(0, ref.lastIndexOf('#'));

/* ------------------------------------------------------------------ *
 * What is stored
 * ------------------------------------------------------------------ */

let records: Map<string, ReadRecord> | null = null;
let list: EventList | null = null;

/** Every source's record, by source id. Kept in memory between writes; this process is the only one that writes them. */
export function readRecords() {
  records ??= new Map(all<{ key: string; value: string }>("SELECT key, value FROM generation_meta WHERE key LIKE 'timeline.read.%'").flatMap((row) => {
    try { return [[row.key.slice(READ_PREFIX.length), JSON.parse(row.value) as ReadRecord] as const]; } catch { return []; }
  }));
  return records;
}
export function saveRecord(record: ReadRecord) {
  writeJson(READ_PREFIX + record.source_id, record);
  readRecords().set(record.source_id, record);
}
export function eventList(): EventList {
  list ??= readJson<EventList>(EVENTS_KEY) ?? { version: 1, updated_at: '', events: [] };
  return list;
}
export function saveEvents(events: StoredEvent[]) {
  list = { version: 1, updated_at: new Date().toISOString(), events };
  writeJson(EVENTS_KEY, list);
}
/** Forgets what is held in memory, for tests and after a restore. */
export function forgetTimelineEvents() {
  records = null;
  list = null;
}

/** Whether the Timeline shows the events found in the sources, and since when. Until then it shows the imported dates. */
export function timelineLive(): { on: boolean; at: string | null } {
  try {
    const value = JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', LIVE_KEY)?.value ?? '{}');
    return { on: value.on === true, at: value.on === true ? value.at ?? null : null };
  } catch {
    return { on: false, at: null };
  }
}
export function setTimelineLive(actor: string, on: boolean) {
  run('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)', LIVE_KEY, JSON.stringify({ on, at: new Date().toISOString(), by: actor }));
  audit(actor, on ? 'timeline.events.on' : 'timeline.events.off', EVENTS_KEY, {});
  return timelineLive();
}

/* ------------------------------------------------------------------ *
 * What an event shows
 * ------------------------------------------------------------------ */

type SourceRow = { source_id: string; title: string | null; source_label: string | null; source_type: string | null; source_channel: string | null; source_url: string | null; released_on: string | null };
export type Located = Finding & { ref: string; source: SourceRow; from: ReadRecord['from'] };
type Dated = { date: string; precision: Precision };

/** Every finding whose source is still on the site, by its ref. */
export function locatedFindings(): Map<string, Located> {
  const sources = new Map(all<SourceRow>('SELECT source_id, title, source_label, source_type, source_channel, source_url, released_on FROM sources').map((row) => [row.source_id, row]));
  const found = new Map<string, Located>();
  for (const [id, record] of readRecords()) {
    const source = sources.get(id);
    if (source) for (const finding of record.findings) found.set(findingRef(id, finding.n), { ...finding, ref: findingRef(id, finding.n), source, from: record.from });
  }
  return found;
}

/** Two dates that can both be right: one falls in the other, or a guessed day is close. */
export function agree(a: Dated, b: Dated) {
  const [x, y] = [dateSpan(a.date, a.precision), dateSpan(b.date, b.precision)];
  return Boolean(x && y) && gapDays(x!, y!) <= (a.precision === 'about' || b.precision === 'about' ? 10 : 0);
}

const PRECISE: Record<Precision, number> = { day: 50, about: 30, month: 24, quarter: 12, year: 6 };
const lagDays = (finding: Located) => {
  const came = releaseSpan(finding.source.released_on)?.span;
  const on = dateSpan(finding.date!, finding.precision!);
  return came && on ? gapDays(on, came) : 365;
};
/** A day the AI knows can be the news a source reports only when it is just before that came out; otherwise it is an earlier event like it. */
const isThisNews = (day: string, finding: Located) => {
  const came = releaseSpan(finding.source.released_on)?.span;
  return Boolean(came) && day <= came![1] && gapDays([day, day], came!) <= 45;
};

/**
 * How an event's date is known. known: only from the AI's general knowledge, or
 * its day is; news: estimated from the day a source came out that treats it as
 * that week's news; said: what the sources give.
 */
export type EventDate = Dated & {
  by: 'said' | 'news' | 'known' | 'import' | 'mark';
  from: Located | null;
  said: Dated | null;
  /** Dates from other sources that cannot be the same day. */
  others: Array<Dated & { from: Located }>;
  /** A day the AI knows that does not fit what the sources say. */
  known_differs: string | null;
};

/**
 * The date an event gets from its findings. A date the sources spell out beats
 * one counted back from "last week", a source that came out soon after beats a
 * later one, and dates that agree support each other. When the firmest one gives
 * only a month or a year, a finer one that fits it is shown. A day the AI knows
 * from elsewhere only fills in what the sources leave open, and is marked as
 * that; it does replace an estimate.
 */
export function chooseDate(findings: Located[]): EventDate | null {
  // Of several sources that had it as news, the first is nearest to it.
  const [earliest] = findings.filter((finding) => finding.news).sort((a, b) => a.date!.localeCompare(b.date!) || a.ref.localeCompare(b.ref));
  const dated = findings.filter((finding) => finding.date && finding.precision && (!finding.news || finding === earliest));
  const score = (finding: Located) => PRECISE[finding.precision!] + ({ '-1': -25, 0: -20, 1: 6, 2: 12, 3: 18 } as Record<string, number>)[String(finding.trust ?? 0)]
    + Math.min(12, 4 * new Set(dated.filter((other) => other.source.source_id !== finding.source.source_id && agree(finding as Dated, other as Dated)).map((other) => other.source.source_id)).size)
    - Math.min(8, lagDays(finding) / 45);
  const ranked = [...dated].sort((a, b) => score(b) - score(a) || a.ref.localeCompare(b.ref));
  const best = ranked[0] && (ranked.find((finding) => finding.trust !== -1 && PRECISE[finding.precision!] > PRECISE[ranked[0].precision!] && agree(finding as Dated, ranked[0] as Dated)) ?? ranked[0]);

  const counts = new Map<string, number>();
  for (const { known } of findings) if (known) counts.set(known, (counts.get(known) ?? 0) + 1);
  const known = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;

  if (!best) return known ? { date: known, precision: 'day', by: 'known', from: null, said: null, others: [], known_differs: null } : null;
  const said: Dated = { date: best.date!, precision: best.precision! };
  const others = dated.filter((other) => (other.trust ?? 0) >= 1 && !agree(said, other as Dated)).map((other) => ({ date: other.date!, precision: other.precision!, from: other }));
  const fits = known && (agree(said, { date: known, precision: 'day' }) || (best.news === true && isThisNews(known, best)));
  if (known && fits && said.precision !== 'day') return { date: known, precision: 'day', by: 'known', from: best, said, others, known_differs: null };
  return { ...said, by: best.trust === -1 ? 'import' : best.news ? 'news' : 'said', from: best, said, others, known_differs: known && !fits ? known : null };
}

export type EventView = {
  id: string;
  title: string;
  what: string;
  category: string;
  weight: 1 | 2 | 3;
  when: EventDate | null;
  /** One finding per source, the source that dates it first, then by release. */
  findings: Located[];
  hidden: boolean;
};

const byRelease = (a: Located, b: Located) => (a.source.released_on ?? '9999').localeCompare(b.source.released_on ?? '9999') || a.ref.localeCompare(b.ref);

/** An event as the Timeline shows it, from the findings given: a guest's version is built only from the sources a guest may read. */
export function eventView(event: StoredEvent, findings: Located[]): EventView | null {
  if (!findings.length) return null;
  // A read of the source says more than an imported label; then the fuller and firmer account leads.
  const lead = [...findings].sort((a, b) => Number(a.from === 'import') - Number(b.from === 'import') || b.weight - a.weight || (b.trust ?? -2) - (a.trust ?? -2) || b.what.length - a.what.length || a.ref.localeCompare(b.ref))[0];
  const votes = new Map<string, number>();
  for (const finding of findings) votes.set(finding.category, (votes.get(finding.category) ?? 0) + 1);
  const category = [...votes].sort((a, b) => b[1] - a[1] || Number(b[0] === lead.category) - Number(a[0] === lead.category))[0][0];
  const set = event.edit?.date && event.edit.precision ? { date: event.edit.date, precision: event.edit.precision } : null;
  const chosen = chooseDate(findings);
  const when = set ? { ...set, by: 'mark' as const, from: null, said: chosen?.said ?? null, others: [], known_differs: null } : chosen;
  const seen = new Set<string>();
  const perSource = [...findings].sort((a, b) => Number(b.ref === when?.from?.ref) - Number(a.ref === when?.from?.ref) || byRelease(a, b))
    .filter((finding) => !seen.has(finding.source.source_id) && seen.add(finding.source.source_id));
  return { id: event.id, title: lead.title, what: lead.what, category, weight: Math.max(...findings.map((finding) => finding.weight)) as 1 | 2 | 3, when, findings: perSource, hidden: event.edit?.hidden === true };
}

/** Every event, or only what a guest may read. */
export function eventViews(guest?: ReadableByGuest): EventView[] {
  const found = locatedFindings();
  return eventList().events.flatMap((event) => {
    const view = eventView(event, event.findings.map((ref) => found.get(ref)).filter((finding): finding is Located => Boolean(finding) && (!guest || guest.sources.has(finding!.source.source_id))));
    return view ? [view] : [];
  });
}

/** Where a source is from, unless that only says how it reached the site. */
const outletOf = (source: SourceRow) => [source.source_label, source.source_channel].map((value) => value?.trim() ?? '').find((value) => value && !/^(?:dashboard|telegram|satoshi|import)/i.test(value)) ?? '';
const sourceTitle = (source: SourceRow) => source.title?.trim() || source.source_label?.trim() || 'Stored source';

/** The events with a date, in the shape the Timeline screen reads. */
export function eventPins(guest?: ReadableByGuest) {
  return eventViews(guest).filter((view) => view.when && !view.hidden).map((view) => {
    const { date, precision } = view.when!;
    const [sort_key, span_end] = dateSpan(date, precision)!;
    const { source } = view.when!.from ?? view.findings[0];
    return {
      event_id: view.id, position: 0, date, precision, label: view.title, category: view.category, sort_key, span_end, primary_category: view.category,
      significance: view.weight * 2 - 1, summary: view.what || view.title, source_id: source.source_id, source_title: sourceTitle(source), source_label: source.source_label, source_url: source.source_url,
      reference_count: view.findings.length,
    };
  }).sort((a, b) => a.sort_key.localeCompare(b.sort_key) || a.event_id.localeCompare(b.event_id));
}

/** One event's window: what happened, how its date is known, and what each source says. Null when there is none, or none a guest may read. */
export function eventDossier(id: string, guest?: ReadableByGuest) {
  const event = eventList().events.find((item) => item.id === id);
  if (!event) return null;
  const found = locatedFindings();
  const view = eventView(event, event.findings.map((ref) => found.get(ref)).filter((finding): finding is Located => Boolean(finding) && (!guest || guest.sources.has(finding!.source.source_id))));
  if (!view) return null;
  const { when } = view;
  return {
    found: true,
    event: { id, title: view.title, category: view.category, date: when?.date ?? null, precision: when?.precision ?? null, reference_count: view.findings.length, significance: view.weight * 2 - 1, hidden: view.hidden },
    significance: view.what ? [view.what] : [],
    dated: when && {
      by: when.by, said: when.said,
      ...(when.from ? { words: when.from.words, source_title: sourceTitle(when.from.source), released_on: when.from.source.released_on } : {}),
      others: when.others.slice(0, 4).map((other) => ({ date: other.date, precision: other.precision, source_title: sourceTitle(other.from.source) })),
      ...(guest ? {} : { known_differs: when.known_differs }),
    },
    so_what: null, reactions: [], watch: [], evidence_quote: null, verified_at: null,
    sources: view.findings.map((finding) => ({
      source_id: finding.source.source_id, headline: sourceTitle(finding.source), outlet: outletOf(finding.source),
      kind: finding.source.source_type || 'source', when: finding.source.released_on, url: finding.source.source_url, event_id: id, passage: finding.quote || null,
    })),
  };
}

/* ------------------------------------------------------------------ *
 * Mark's own changes
 * ------------------------------------------------------------------ */

export class TimelineEventError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

/** Sets an event's date by hand, takes it off the Timeline, or undoes either (null, false). */
export function editEvent(actor: string, id: string, change: { date?: unknown; hidden?: unknown }) {
  const { events } = eventList();
  const event = events.find((item) => item.id === id);
  if (!event) throw new TimelineEventError('not_found', 'That event is no longer on the Timeline.', 404);
  const edit = { ...event.edit, by: actor, at: new Date().toISOString() };
  if (change.date !== undefined) {
    if (change.date === null || change.date === '') { delete edit.date; delete edit.precision; }
    else {
      const date = String(change.date).trim();
      const precision: Precision = /^\d{4}$/.test(date) ? 'year' : /^\d{4}-Q[1-4]$/.test(date) ? 'quarter' : /^\d{4}-\d{2}$/.test(date) ? 'month' : 'day';
      if (!dateSpan(date, precision)) throw new TimelineEventError('invalid_date', 'Write the date as 2024-09-13, or 2024-09, 2024-Q3 or 2024 when less is known.');
      Object.assign(edit, { date, precision });
    }
  }
  if (change.hidden !== undefined) edit.hidden = change.hidden === true;
  const next: StoredEvent = edit.date || edit.hidden ? { ...event, edit } : { id: event.id, findings: event.findings, created_at: event.created_at };
  audit(actor, 'timeline.event.edit', id, { before: event.edit ?? null, after: next.edit ?? null });
  saveEvents(events.map((item) => (item.id === id ? next : item)));
  return eventDossier(id);
}
