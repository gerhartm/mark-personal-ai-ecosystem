/**
 * Public guest access (22 December 2026, asked for by Mark). Anyone can open
 * the site as a guest from the entry page: one click after the human check, no
 * password, and nothing for Mark to do. The visit lasts 24 hours; then they
 * enter again. A guest reads Topics, topic pages and the Timeline. A guest never
 * reaches Ask, the Haseeb or Tarun bot, Prep, Saved work, Sources and imports
 * or Control center, and cannot change anything.
 *
 * These answers are public, so the rules here only ever say what may be sent:
 * the APIs a guest may call, the sources a guest may read, and the exact fields
 * of each answer. Anything not named, including an API, a kind of source or a
 * column added later, stays private. Never sent: Mark's notes, Telegram
 * messages, recordings without a public link, sources he hides himself, topics
 * built from any of those, his notes on claims, his reading marks, media, and
 * the full text of any source.
 */
import type { FastifyRequest } from 'fastify';
import { all, audit, one, run } from './db.js';
import { requestIdentity } from './request-auth.js';

export const GUEST_USERNAME = 'guest';
export const GUEST_SESSION_MS = 24 * 60 * 60 * 1000;
const SWITCH_KEY = 'auth.guest_access';
const CHOICES_KEY = 'auth.guest_source_choices';
const VISITS_KEY = 'auth.guest_visits';
const VISIT_DAYS = 30;

const setting = <T>(key: string, fallback: T): T => {
  try {
    const row = one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key);
    return row ? JSON.parse(row.value) as T : fallback;
  } catch {
    return fallback;
  }
};
const saveSetting = (key: string, value: unknown) => run('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)', key, JSON.stringify(value));

/* ------------------------------------------------------------------ *
 * The switch, and who is asking
 * ------------------------------------------------------------------ */

/** On unless Mark turned it off in Control center. A setting that cannot be read counts as off. */
export function guestsAllowed() {
  const row = one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', SWITCH_KEY);
  if (!row) return true;
  try { return (JSON.parse(row.value) as { on?: unknown }).on === true; } catch { return false; }
}

export function setGuestsAllowed(actor: string, on: boolean) {
  saveSetting(SWITCH_KEY, { on, at: new Date().toISOString(), by: actor });
  audit(actor, on ? 'guest.access.on' : 'guest.access.off', 'guests', {});
  forgetGuestView();
}

/** Who is asking. Turning guest access off signs every guest out on their next request. */
export function currentIdentity(request: FastifyRequest) {
  const identity = requestIdentity(request);
  return identity.authorized && identity.role === 'guest' && !guestsAllowed() ? { ...identity, authorized: false } : identity;
}

/** Counts a visit for its UTC day. Nothing about the visitor is kept. */
export function countGuestVisit(now = Date.now()) {
  const days = setting<Record<string, number>>(VISITS_KEY, {});
  const today = new Date(now).toISOString().slice(0, 10);
  days[today] = (days[today] ?? 0) + 1;
  saveSetting(VISITS_KEY, Object.fromEntries(Object.entries(days).sort(([a], [b]) => b.localeCompare(a)).slice(0, VISIT_DAYS)));
}

/** A per-visitor limit held in memory: true when this one is over it. */
export class RateLimit {
  private seen = new Map<string, { count: number; since: number }>();
  constructor(private limit: number, private windowMs: number) {}
  over(key: string, now = Date.now()) {
    if (this.seen.size > 5_000) for (const [name, item] of this.seen) if (now - item.since >= this.windowMs) this.seen.delete(name);
    const item = this.seen.get(key);
    if (!item || now - item.since >= this.windowMs) {
      this.seen.set(key, { count: 1, since: now });
      return false;
    }
    item.count += 1;
    return item.count > this.limit;
  }
}

/* ------------------------------------------------------------------ *
 * What a guest may call
 * ------------------------------------------------------------------ */

/**
 * The only APIs a guest may call, by the route Fastify matched (method and
 * route pattern, never the raw address). The sign-in APIs (/api/auth/...) are
 * open to everyone and checked before this.
 */
export const GUEST_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/topics',
  'GET /api/timeline',
  'GET /api/timeline/:id/dossier',
  'GET /api/venture/rounds',
  'GET /api/sources/:id',
]);

export function guestMayUse(method: string, route: string | undefined) {
  return Boolean(route) && GUEST_ROUTES.has(`${method.toUpperCase()} ${route}`);
}

/* ------------------------------------------------------------------ *
 * What a guest may read
 * ------------------------------------------------------------------ */

const PUBLIC_KIND = /podcast|audio|transcript|youtube|video|article|blog|web|tweet|twitter|instagram/;
const OWN_KIND = /note|telegram/;
/** A recording could be one Mark made himself, so it is public only when it links to where it was published. */
const RECORDING = /audio|(?<!youtube_)video/;

/** A web address fit to show the public, or null: stored addresses can carry remarks, and Telegram links lead to private chats. */
export function publicUrl(value: unknown) {
  try {
    const url = new URL(String(value ?? '').trim());
    const host = decodeURIComponent(url.hostname).toLowerCase();
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
    return /(^|\.)(t\.me|telegram\.(me|org))$/.test(host) ? null : url.href;
  } catch {
    return null;
  }
}

/** Decided by what a source is, not how it arrived: an article sent through Satoshi on Telegram is an article. */
export function isPublicSource(row: { source_type?: string | null; source_url?: string | null }) {
  const type = String(row.source_type ?? '').toLowerCase();
  if (OWN_KIND.test(type) || !PUBLIC_KIND.test(type)) return false;
  return !RECORDING.test(type) || publicUrl(row.source_url) !== null;
}

/** Mark's own decision on single sources, which beats the rule above in either direction. */
export type SourceChoice = 'show' | 'hide';
const choices = () => new Map(Object.entries(setting<Record<string, SourceChoice>>(CHOICES_KEY, {})));

type SourceRow = { source_id: string; source_type: string | null; source_url: string | null };
const canRead = (row: SourceRow, chosen: Map<string, SourceChoice>) => (chosen.has(row.source_id) ? chosen.get(row.source_id) === 'show' : isPublicSource(row));

export function chooseForGuests(actor: string, sourceId: string, show: boolean) {
  const row = one<SourceRow>('SELECT source_id, source_type, source_url FROM sources WHERE source_id = ?', sourceId);
  if (!row) return null;
  const chosen = choices();
  // A choice that only repeats the rule is not kept.
  if (isPublicSource(row) === show) chosen.delete(sourceId); else chosen.set(sourceId, show ? 'show' : 'hide');
  saveSetting(CHOICES_KEY, Object.fromEntries(chosen));
  audit(actor, show ? 'guest.source.show' : 'guest.source.hide', sourceId, {});
  forgetGuestView();
  return { can_read: canRead(row, chosen) };
}

/** For Mark's own source page: whether guests can read this source. */
export const guestSourceState = (row: SourceRow) => ({ can_read: canRead(row, choices()) });

/** The sources and claims (events) a guest may read; everything else is private, including anything added since. */
export type GuestReadable = { sources: Set<string>; events: Set<string> };
let readableCache: { at: number; value: GuestReadable } | null = null;

export function readableByGuests(now = Date.now()): GuestReadable {
  if (readableCache && now - readableCache.at < 10_000) return readableCache.value;
  const chosen = choices();
  const sources = new Set(all<SourceRow>('SELECT source_id, source_type, source_url FROM sources').filter((row) => canRead(row, chosen)).map((row) => row.source_id));
  // A claim marked as a note or Telegram message itself stays private with a public source, unless Mark chose to show that source.
  const events = new Set(
    all<{ id: string; source_id: string; source_type: string | null }>('SELECT id, source_id, source_type FROM events')
      .filter((row) => sources.has(row.source_id) && (chosen.get(row.source_id) === 'show' || !OWN_KIND.test(String(row.source_type ?? '').toLowerCase())))
      .map((row) => row.id),
  );
  readableCache = { at: now, value: { sources, events } };
  return readableCache.value;
}

/** What guests can and cannot read, with recent visits, for Control center. */
export function guestOverview() {
  const chosen = choices();
  const shown: Record<string, number> = {};
  const kept: Record<string, number> = {};
  for (const row of all<SourceRow>('SELECT source_id, source_type, source_url FROM sources')) {
    const kind = String(row.source_type || 'unknown').toLowerCase().replace(/_/g, ' ');
    const label = !chosen.has(row.source_id) && RECORDING.test(kind) && !OWN_KIND.test(kind) && !canRead(row, chosen) ? `${kind} without a link` : kind;
    const bucket = canRead(row, chosen) ? shown : kept;
    bucket[label] = (bucket[label] ?? 0) + 1;
  }
  return { on: guestsAllowed(), sources: { shown, kept }, choices: chosen.size, visits: setting<Record<string, number>>(VISITS_KEY, {}) };
}

/* ------------------------------------------------------------------ *
 * What each answer holds
 * ------------------------------------------------------------------ */

const pick = (row: any, fields: readonly string[]) => Object.fromEntries(fields.filter((field) => row?.[field] !== undefined).map((field) => [field, row[field]]));
/** Where a source came from, unless that only says how it reached Mark. */
const publicLabel = (value: unknown) => (/telegram|satoshi|dashboard/i.test(String(value ?? '')) ? null : value ?? null);
/** The passage a claim rests on is a short quote; a longer one is cut at a sentence or word. */
export const QUOTE_LIMIT = 300;
export function shortQuote(value: unknown) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= QUOTE_LIMIT) return text || null;
  const cut = text.slice(0, QUOTE_LIMIT);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), QUOTE_LIMIT - 40)).trimEnd()}…`;
}

const TOPIC = ['tag', 'title', 'dek', 'description', 'category', 'unfiled', 'claim_count', 'event_count', 'source_count',
  'latest_subject_date', 'latest_added_at', 'max_significance', 'tags'] as const;
const WAITING = ['ref', 'event_id', 'source_id', 'text', 'source', 'category', 'subject_date', 'added_at'] as const;
const CLAIM = ['event_id', 'position', 'text', 'primary_category', 'significance', 'subject_date', 'source_id', 'source_title', 'source_type', 'released_on', 'about_on', 'spelling'] as const;
const ANALYSIS = ['topic_key', 'topic_title', 'generated_at', 'written_with', 'claims', 'thesis', 'points', 'counterpoints', 'quotes',
  'meaning', 'why_it_matters', 'contested', 'watch', 'connections', 'new_claims', 'removed_claims', 'out_of_date'] as const;
const PIN = ['event_id', 'position', 'date', 'precision', 'label', 'category', 'sort_key', 'span_end', 'primary_category', 'significance',
  'summary', 'key_takeaway', 'source_id', 'source_title', 'reference_count'] as const;
const SAID = ['source_id', 'title', 'source_type', 'released_on', 'precision', 'sort_key'] as const;
const SAID_CLAIM = ['event_id', 'label', 'primary_category', 'significance'] as const;
const UNDATED = ['event_id', 'summary', 'label', 'primary_category', 'significance', 'source_id', 'source_title', 'reference_count'] as const;
const ROUND = ['id', 'refs', 'event_id', 'source_id', 'company', 'amount_text', 'amount_usd', 'stage', 'investors', 'valuation_text',
  'valuation_usd', 'added_at', 'source_title', 'topic_key'] as const;

export const guestTopicList = (payload: any) => ({
  version: payload.version, generated_at: payload.generated_at, categories: payload.categories,
  topics: (payload.topics ?? []).map((topic: any) => pick(topic, TOPIC)),
  unsorted: (payload.unsorted ?? []).map((claim: any) => pick(claim, WAITING)),
});

export const guestTopicPage = (payload: any) => payload && ({
  ...pick(payload, ['version', 'selected', 'topic_title', 'topic_dek', 'topic_description', 'category', 'events', 'related_tags']),
  claims: payload.claims.map((claim: any) => ({
    ...pick(claim, CLAIM), source_label: publicLabel(claim.source_label), source_channel: publicLabel(claim.source_channel),
    source_url: publicUrl(claim.source_url), evidence_quote: shortQuote(claim.evidence_quote),
  })),
  sources: payload.sources.map((source: any) => pick(source, ['source_id', 'title'])),
  analysis: payload.analysis ? pick(payload.analysis, ANALYSIS) : null,
});

export const guestTimeline = (payload: any) => ({
  bounds: payload.bounds, event_count: payload.event_count,
  pins: payload.pins.map((pin: any) => ({ ...pick(pin, PIN), source_label: publicLabel(pin.source_label), source_url: publicUrl(pin.source_url) })),
  undated: payload.undated.map((row: any) => pick(row, UNDATED)),
  said: payload.said.map((row: any) => ({ ...pick(row, SAID), source_url: publicUrl(row.source_url), claims: row.claims.map((claim: any) => pick(claim, SAID_CLAIM)) })),
});

export const guestDossier = (dossier: any) => dossier && ({
  ...pick(dossier, ['event', 'significance', 'so_what', 'watch', 'analysis_labeled', 'spelling', 'verified_at']),
  evidence_quote: shortQuote(dossier.evidence_quote),
  reactions: dossier.reactions.map((row: any) => ({ ...pick(row, ['event_id', 'source_id', 'stance', 'line']), who: publicLabel(row.who) ?? 'Another source' })),
  sources: dossier.sources.map((row: any) => ({
    ...pick(row, ['source_id', 'headline', 'kind', 'when', 'event_id']), outlet: publicLabel(row.outlet) ?? '', url: publicUrl(row.url),
  })),
});

export const guestRounds = (rounds: any[]) => ({ rounds: rounds.map((round) => ({ ...pick(round, ROUND), source_url: publicUrl(round.source_url) })) });

/** A source's page: what it is, where to find the original and the claims drawn from it. Never its text. */
export const guestSource = (source: any, readable: GuestReadable) => ({
  ...pick(source, ['source_id', 'title', 'source_type', 'captured_at', 'released_on']),
  source_url: publicUrl(source.source_url),
  events: (source.events ?? []).filter((event: any) => readable.events.has(event.id)).map((event: any) => pick(event, ['id', 'summary'])),
});

/* ------------------------------------------------------------------ *
 * Answers kept for a minute
 * ------------------------------------------------------------------ */

/**
 * Every guest gets the same answers, and building one reads the whole corpus,
 * so each is kept for a minute: a crowd costs the server what one reader does.
 */
const VIEW_MS = 60_000;
const VIEW_LIMIT = 400;
const views = new Map<string, { at: number; body: string }>();

export function guestView(key: string, build: () => unknown, now = Date.now()) {
  const kept = views.get(key);
  if (kept && now - kept.at < VIEW_MS) return kept.body;
  const value = build();
  // An address that leads nowhere is not kept, so made-up ones cannot fill the store.
  if (value == null) return null;
  const body = JSON.stringify(value);
  views.delete(key);
  views.set(key, { at: now, body });
  if (views.size > VIEW_LIMIT) views.delete(views.keys().next().value!);
  return body;
}

/** After a change to what guests may see, so it shows at once. */
export function forgetGuestView() {
  readableCache = null;
  views.clear();
}
