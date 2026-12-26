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
import { randomUUID } from 'node:crypto';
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
  'Weight 3 is for the few events a year that people far outside the area would still name a year later: the collapse of FTX, the approval of US spot Bitcoin ETFs, the GENIUS Act becoming law, a hack of hundreds of millions. What matters mainly to one protocol, company or community is weight 2, even when the source spends an hour on it.',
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
  /** How the passages were chosen, so that those of an earlier way are chosen again (timeline-reading.ts). */
  passages?: number;
  findings: Finding[];
};
/** When the web was searched for the day of an event, and the page that shows it; without one, nothing certain was found (timeline-web.ts). */
export type WebLookup = { at: string; found?: { date: string; precision: Precision; url: string; title: string } };
export type StoredEvent = {
  id: string;
  /** The findings that are this one event, as "source_id#n". */
  findings: string[];
  created_at: string;
  /** Asked once when it happened, because the sources say so only roughly or not at all, and what the AI answered (timeline-joining.ts). */
  asked?: true;
  known?: { date: string; precision: Precision };
  web?: WebLookup;
  /** Compared once with every other event. */
  compared?: true;
  /** The finding whose title and text stand for the event, as long as it is part of it, once several entries became one or Mark chose it. */
  lead?: string;
  /** Events Mark said are not this one: nothing joins them by itself. */
  apart?: string[];
  /** What Mark changed. */
  edit?: { date?: string; precision?: Precision; hidden?: boolean; by: string; at: string };
};
export type EventList = { version: 1; updated_at: string; events: StoredEvent[] };

export const findingRef = (sourceId: string, n: number) => `${sourceId}#${n}`;
export const sourceOf = (ref: string) => ref.slice(0, ref.lastIndexOf('#'));
/** Whether one source tells of both: what it lists as two events is two, however alike they are. */
export const shareSource = (one: string[], two: string[]) => { const sources = new Set(one.map(sourceOf)); return two.some((ref) => sources.has(sourceOf(ref))); };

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
const isThisNews = (known: Dated, finding: Located) => {
  const came = releaseSpan(finding.source.released_on)?.span;
  return Boolean(came) && known.precision === 'day' && known.date <= came![1] && gapDays([known.date, known.date], came!) <= 45;
};

/** The Bitcoin white paper. What came before it is history that sources refer to, not part of this Timeline. */
export const FIRST_DAY = '2008-10-31';

/**
 * Whether a date the AI knows stands where it does not fit what the source
 * says. Speaking from memory, people get a month or a year wrong: "in 2007" for
 * 2017, "April" for a launch on 18 March. Of the 17 dates that differed on 24
 * December 2026, the AI had at least 15 right. A day the source names itself
 * stands, unless only its year is off, which nobody said when the words give
 * none; and dates far apart are two events.
 */
function knownStands(known: Dated, best: Located) {
  const [day, said] = [dateSpan(known.date, known.precision)!, dateSpan(best.date!, best.precision!)!];
  const came = releaseSpan(best.source.released_on)?.span;
  // A source cannot tell of what had not happened yet.
  if (best.news || (came && day[0] > came[1])) return false;
  if (best.trust === -1) return true;
  if (said[1] < FIRST_DAY) return day[0] >= FIRST_DAY;
  if (best.precision === 'day' && (best.trust ?? 0) >= 2) return best.trust === 2 && known.precision === 'day' && known.date.slice(5) === best.date!.slice(5);
  // "In February", said a year later than the source's release date makes it.
  if (best.precision === 'month' && best.trust === 2 && [-1, 1].some((years) => gapDays(day, dateSpan(`${Number(best.date!.slice(0, 4)) + years}${best.date!.slice(4)}`, 'month')!) <= 45)) return true;
  return gapDays(day, said) <= ({ day: 45, about: 45, month: 120, quarter: 120, year: 200 } as const)[best.precision!];
}

/** The day by which it had happened: the first source that tells of it had come out. With three or more it is the second, so that one wrong release date decides nothing. */
export function toldBy(findings: Located[]) {
  const days = [...new Map(findings.flatMap(({ source }) => { const span = releaseSpan(source.released_on)?.span; return span ? [[source.source_id, span[1]] as const] : []; })).values()].sort();
  return days[days.length > 2 ? 1 : 0] ?? null;
}

/**
 * How an event's date is known. web: a page on the web shows it. known: only
 * from the AI's general knowledge, or its day is, or it stands against what a
 * source says (`said` does not fit either of the two then); news: estimated from
 * the day a source came out that treats it as that week's news; said: what the
 * sources give.
 */
export type EventDate = Dated & {
  by: 'said' | 'news' | 'web' | 'known' | 'import' | 'mark';
  /** The page on the web that shows the date. */
  page?: { url: string; title: string };
  from: Located | null;
  said: Dated | null;
  /** Dates the sources give that cannot be this one. */
  others: Array<Dated & { from: Located }>;
  /** A day the AI knows that does not fit what the sources say. */
  known_differs: string | null;
};

/**
 * The date an event gets from its findings. A date the sources spell out beats
 * one counted back from "last week", a source that came out soon after beats a
 * later one, and dates that agree support each other. When the firmest one gives
 * only a month or a year, a finer one that fits it is shown. A date the AI knows
 * from elsewhere, noted while reading or given when it was asked about this
 * event (`asked`), fills in what the sources leave open, replaces an estimate,
 * and stands against a date said from memory; it is always marked as that. A
 * page on the web that shows the date (`web`) beats all of these. Only a source
 * that names another day itself stands against it.
 */
export function chooseDate(findings: Located[], asked?: Dated | null, web?: WebLookup['found']): EventDate | null {
  // Of several sources that had it as news, the first is nearest to it.
  const [earliest] = findings.filter((finding) => finding.news).sort((a, b) => a.date!.localeCompare(b.date!) || a.ref.localeCompare(b.ref));
  const every = findings.filter((finding) => finding.date && finding.precision && (!finding.news || finding === earliest));
  // A date after another source told of it is a slip, as when someone says "recently" two months later.
  const told = toldBy(findings);
  const possible = every.filter((finding) => { const from = dateSpan(finding.date!, finding.precision!)![0]; return !told || from <= told || gapDays([from, from], [told, told]) <= 7; });
  const dated = possible.length ? possible : every;
  const score = (finding: Located) => PRECISE[finding.precision!] + ({ '-1': -25, 0: -20, 1: 6, 2: 12, 3: 18 } as Record<string, number>)[String(finding.trust ?? 0)]
    + Math.min(40, 4 * new Set(dated.filter((other) => other.source.source_id !== finding.source.source_id && agree(finding as Dated, other as Dated)).map((other) => other.source.source_id)).size)
    - Math.min(8, lagDays(finding) / 45);
  const ranked = [...dated].sort((a, b) => score(b) - score(a) || a.ref.localeCompare(b.ref));
  const best = ranked[0] && (ranked.find((finding) => finding.trust !== -1 && PRECISE[finding.precision!] > PRECISE[ranked[0].precision!] && agree(finding as Dated, ranked[0] as Dated)) ?? ranked[0]);

  const counts = new Map<string, number>();
  for (const { known } of findings) if (known) counts.set(known, (counts.get(known) ?? 0) + 1);
  const noted = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const known: Dated | null = noted ? { date: noted, precision: 'day' } : asked ?? null;

  const shown = web && { date: web.date, precision: web.precision, by: 'web' as const, page: { url: web.url, title: web.title }, known_differs: null };
  if (!best) return shown ? { ...shown, from: null, said: null, others: [] } : known ? { ...known, by: 'known', from: null, said: null, others: [], known_differs: null } : null;
  const said: Dated = { date: best.date!, precision: best.precision! };
  const others = (date: Dated) => every.filter((other) => (other.trust ?? 0) >= 1 && !agree(date, other as Dated)).map((other) => ({ date: other.date!, precision: other.precision!, from: other }));
  if (shown && (agree(said, shown) ? PRECISE[shown.precision] > PRECISE[said.precision] : best.precision !== 'day' || (best.trust ?? 0) < 2)) return { ...shown, from: best, said, others: others(shown) };
  const fits = known && (agree(said, known) || (best.news === true && isThisNews(known, best)));
  if (known && (fits ? PRECISE[known.precision] > PRECISE[said.precision] : knownStands(known, best))) return { ...known, by: 'known', from: best, said, others: others(known), known_differs: null };
  return { ...said, by: best.trust === -1 ? 'import' : best.news ? 'news' : 'said', from: best, said, others: others(said), known_differs: known && !fits ? known.date : null };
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
  /** Every finding, in the same order: a source can tell of an event more than once. */
  accounts: Located[];
  hidden: boolean;
  /** Only the original import has it, as a label and a date without a text that shows either. */
  imported: boolean;
};

const byRelease = (a: Located, b: Located) => (a.source.released_on ?? '9999').localeCompare(b.source.released_on ?? '9999') || a.ref.localeCompare(b.ref);

/** An event as the Timeline shows it, from the findings given: a guest's version is built only from the sources a guest may read. */
export function eventView(event: StoredEvent, findings: Located[]): EventView | null {
  if (!findings.length) return null;
  // A read of the source says more than an imported label; then the fuller and firmer account leads.
  const lead = findings.find((finding) => finding.ref === event.lead) ?? [...findings].sort((a, b) => Number(a.from === 'import') - Number(b.from === 'import') || b.weight - a.weight || (b.trust ?? -2) - (a.trust ?? -2) || b.what.length - a.what.length || a.ref.localeCompare(b.ref))[0];
  const votes = new Map<string, number>();
  for (const finding of findings) votes.set(finding.category, (votes.get(finding.category) ?? 0) + 1);
  const category = [...votes].sort((a, b) => b[1] - a[1] || Number(b[0] === lead.category) - Number(a[0] === lead.category))[0][0];
  const set = event.edit?.date && event.edit.precision ? { date: event.edit.date, precision: event.edit.precision } : null;
  const chosen = chooseDate(findings, event.known, event.web?.found);
  const when = set ? { ...set, by: 'mark' as const, from: null, said: chosen?.said ?? null, others: [], known_differs: null } : chosen;
  const seen = new Set<string>();
  const accounts = [...findings].sort((a, b) => Number(b.ref === when?.from?.ref) - Number(a.ref === when?.from?.ref) || byRelease(a, b));
  const perSource = accounts.filter((finding) => !seen.has(finding.source.source_id) && seen.add(finding.source.source_id));
  return { id: event.id, title: lead.title, what: lead.what, category, weight: Math.max(...findings.map((finding) => finding.weight)) as 1 | 2 | 3, when, findings: perSource, accounts, hidden: event.edit?.hidden === true, imported: findings.every((finding) => finding.from === 'import') };
}

/** Every event, or only what a guest may read. */
export function eventViews(guest?: ReadableByGuest): EventView[] {
  const found = locatedFindings();
  return eventList().events.flatMap((event) => {
    const view = eventView(event, event.findings.map((ref) => found.get(ref)).filter((finding): finding is Located => Boolean(finding) && (!guest || guest.sources.has(finding!.source.source_id))));
    return view ? [view] : [];
  });
}

/** Whether the Timeline shows an event: it has a date, a source's own text behind it, and is no older than what the Timeline is about, unless Mark dated it himself. */
export const isShown = (view: EventView) => Boolean(view.when) && !view.hidden && !view.imported && !isEarly(view);
export const isEarly = (view: EventView) => Boolean(view.when) && view.when!.by !== 'mark' && dateSpan(view.when!.date, view.when!.precision)![1] < FIRST_DAY;

/** Where a source is from, unless that only says how it reached the site. */
const outletOf = (source: SourceRow) => [source.source_label, source.source_channel].map((value) => value?.trim() ?? '').find((value) => value && !/^(?:dashboard|telegram|satoshi|import)/i.test(value)) ?? '';
export const sourceTitle = (source: SourceRow) => source.title?.trim() || source.source_label?.trim() || 'Stored source';

/** The events the Timeline shows, in the shape its screen reads. */
export function eventPins(guest?: ReadableByGuest) {
  return eventViews(guest).filter(isShown).map((view) => {
    const { date, precision } = view.when!;
    const [sort_key, span_end] = dateSpan(date, precision)!;
    const { source } = view.when!.from ?? view.findings[0];
    return {
      event_id: view.id, position: 0, date, precision, label: view.title, category: view.category, sort_key, span_end, primary_category: view.category,
      significance: view.weight * 2 - 1, summary: view.what || view.title, source_id: source.source_id, source_title: sourceTitle(source), source_label: source.source_label, source_url: source.source_url,
      reference_count: view.findings.length,
      // What the sources call it, so that a search for "Silvergate" finds the banking crisis it was part of.
      also: [...new Set(view.accounts.map((finding) => finding.title))].filter((title) => title !== view.title).slice(0, 16),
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
      by: when.by, said: when.said, said_fits: when.said ? agree(when.said, when) : null,
      ...(when.from ? { words: when.from.words, source_title: sourceTitle(when.from.source), released_on: when.from.source.released_on } : {}),
      // What the source gives is only an estimate from the day it came out.
      ...(when.from?.news ? { estimated: true } : {}),
      others: when.others.filter((other) => other.from !== when.from).slice(0, 4).map((other) => ({ date: other.date, precision: other.precision, source_title: sourceTitle(other.from.source) })),
      ...(when.page ? { page: when.page } : {}),
      ...(guest ? {} : { known_differs: when.known_differs }),
    },
    searched_at: event.web?.at ?? null,
    so_what: null, reactions: [], watch: [], evidence_quote: null, verified_at: null,
    sources: view.findings.map((finding) => ({
      source_id: finding.source.source_id, headline: sourceTitle(finding.source), outlet: outletOf(finding.source),
      kind: finding.source.source_type || 'source', when: finding.source.released_on, url: finding.source.source_url, event_id: id, passage: finding.quote || null,
      accounts: view.accounts.filter((account) => account.source.source_id === finding.source.source_id)
        .map((account) => ({ title: account.title, passage: account.quote || null, ref: account.ref })),
    })),
  };
}

/** Two entries made one: `keep` stays and takes over the other's sources, with what Mark or the AI set on either. `lead` is the finding that names the whole. */
export function joined(events: StoredEvent[], keep: string, gone: string, lead?: string): StoredEvent[] {
  const other = events.find((event) => event.id === gone);
  if (!other || keep === gone || !events.some((event) => event.id === keep)) return events;
  return events.filter((event) => event.id !== gone).map((event) => {
    const mine = event.id === keep;
    const apart = [...new Set([...(event.apart ?? []), ...(mine ? other.apart ?? [] : [])].map((id) => (id === gone ? keep : id)))].filter((id) => id !== event.id);
    const { apart: _, ...rest } = event;
    if (!mine) return apart.length ? { ...rest, apart } : rest;
    const known = [event.known, other.known].flatMap((date) => date ?? []).sort((a, b) => PRECISE[b.precision] - PRECISE[a.precision])[0];
    const edit = event.edit?.date ? event.edit : other.edit?.date ? { ...other.edit, hidden: event.edit?.hidden } : event.edit;
    const { compared, ...open } = rest;
    const web = [event.web, other.web].find((lookup) => lookup?.found) ?? event.web ?? other.web;
    const named = lead ?? event.lead ?? other.lead;
    return {
      ...open, findings: [...event.findings, ...other.findings.filter((ref) => !event.findings.includes(ref))],
      ...(event.asked || other.asked ? { asked: true as const } : {}), ...(known ? { known } : {}), ...(web ? { web } : {}), ...(compared && other.compared ? { compared } : {}),
      ...(apart.length ? { apart } : {}), ...(named ? { lead: named } : {}), ...(edit ? { edit } : {}),
    };
  });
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
  const { edit: _, ...unchanged } = event;
  const next: StoredEvent = edit.date || edit.hidden ? { ...event, edit } : unchanged;
  audit(actor, 'timeline.event.edit', id, { before: event.edit ?? null, after: next.edit ?? null });
  saveEvents(events.map((item) => (item.id === id ? next : item)));
  return eventDossier(id);
}

/** Takes one account out of an event, or all that a source has there: it told of something else, and gets an entry of its own that nothing joins with this one by itself. */
export function takeApart(actor: string, id: string, what: string) {
  const { events } = eventList();
  const event = events.find((item) => item.id === id);
  if (!event) throw new TimelineEventError('not_found', 'That event is no longer on the Timeline.', 404);
  const theirs = event.findings.includes(what) ? [what] : event.findings.filter((ref) => sourceOf(ref) === what);
  if (!theirs.length) throw new TimelineEventError('not_there', 'That source does not tell of this event.', 404);
  if (theirs.length === event.findings.length) throw new TimelineEventError('only_source', 'This is the only source of the event. Take the event off the Timeline instead.', 409);
  const fresh: StoredEvent = { id: `event_${randomUUID()}`, findings: theirs, created_at: new Date().toISOString(), compared: true, apart: [id] };
  audit(actor, 'timeline.event.apart', id, { findings: theirs, event: fresh.id });
  saveEvents([...events.map((item) => (item.id === id ? { ...item, findings: item.findings.filter((ref) => !theirs.includes(ref)) } : item)), fresh]);
  return eventDossier(id);
}

/** Makes another entry part of this one, which keeps its title. */
export function joinWith(actor: string, id: string, other: string) {
  const { events } = eventList();
  const [event, gone] = [id, other].map((wanted) => events.find((item) => item.id === wanted));
  if (id === other || !gone || !event) throw new TimelineEventError('not_found', 'One of the two events is no longer on the Timeline.', 404);
  audit(actor, 'timeline.event.join', id, { joined: [{ event: other, findings: gone.findings }] });
  saveEvents(joined(events, id, other, leadOf(event)));
  return eventDossier(id);
}

/** The finding an event has its title and text from. */
export function leadOf(event: StoredEvent): string | undefined {
  const found = locatedFindings();
  const findings = event.findings.flatMap((ref) => found.get(ref) ?? []);
  const title = eventView(event, findings)?.title;
  return (findings.find((finding) => finding.ref === event.lead) ?? findings.find((finding) => finding.title === title))?.ref;
}

/** Gives an event the title and text of one of its accounts. */
export function nameAfter(actor: string, id: string, ref: string) {
  const { events } = eventList();
  const event = events.find((item) => item.id === id);
  if (!event?.findings.includes(ref)) throw new TimelineEventError('not_there', 'That source no longer tells of this event.', 404);
  audit(actor, 'timeline.event.lead', id, { finding: ref });
  saveEvents(events.map((item) => (item.id === id ? { ...item, lead: ref } : item)));
  return eventDossier(id);
}

/** Leaves out the date a page on the web gave, when that page is about something else. The event is not looked up again by itself. */
export function dropWebDate(actor: string, id: string) {
  const { events } = eventList();
  const event = events.find((item) => item.id === id);
  if (!event?.web?.found) throw new TimelineEventError('not_there', 'The date of this event is not from the web any more.', 404);
  audit(actor, 'timeline.event.web', id, { left_out: event.web.found });
  saveEvents(events.map((item) => (item.id === id ? { ...item, web: { at: event.web!.at } } : item)));
  return eventDossier(id);
}
