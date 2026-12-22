/**
 * Guest passes (22 December 2026, asked for by Mark). He creates a one-time
 * password for a friend in Control center; the friend signs in once with the
 * username "guest" and that password, and for 24 hours can read Topics, topic
 * pages (asking up to 20 questions a day) and the Timeline. A guest never
 * reaches the Haseeb or Tarun bot, Prep, Saved work, Sources and imports or
 * Control center, cannot change anything, and never sees Mark's own material:
 * his notes, what he sent from Telegram, his notes on claims, and the media
 * archive. Every API is refused to a guest unless it is listed below, and the
 * listed ones leave Mark's material out on the server, not only on screen.
 *
 * What counts as public goes by the source's kind, not by how it reached the
 * site: a podcast or article Mark sent through Satoshi on Telegram is still a
 * podcast or article, while a Telegram message itself, a note, and any kind
 * this file does not name stay his.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { all, audit, db, one, run } from './db.js';
import { createPasswordRecord, requestIdentity, verifyPassword } from './request-auth.js';
import { activeOrganizationV2, liveClaimRefs } from './topic-organization.js';

export const GUEST_USERNAME = 'guest';
export const GUEST_SESSION_MS = 24 * 60 * 60 * 1000;
export const GUEST_PASS_UNUSED_MS = 7 * 24 * 60 * 60 * 1000;
export const GUEST_ASKS_PER_DAY = 20;
/** Unused passes at once; more is a sign something is wrong. */
export const GUEST_PASS_LIMIT = 20;
const KEY = 'auth.guest_passes';
const KEEP_ENDED_MS = 30 * 24 * 60 * 60 * 1000;
/** No 0/O, 1/I/L: the password is read aloud or typed from a message. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export class GuestPassError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

type StoredPass = {
  id: string;
  label: string;
  hash: string;
  created_at: string;
  created_by: string;
  expires_at: string;
  used_at: string | null;
  session_until: string | null;
  revoked_at: string | null;
  ask_day: string | null;
  ask_count: number;
};

export type GuestPassStatus = 'unused' | 'active' | 'ended' | 'expired' | 'revoked';

const iso = (ms: number) => new Date(ms).toISOString();
const time = (value: string | null) => (value ? Date.parse(value) : Number.NaN);

function read(): StoredPass[] {
  try {
    const value = JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', KEY)?.value ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const write = (passes: StoredPass[]) => run('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)', KEY, JSON.stringify(passes));

export function guestPassStatus(pass: StoredPass, now = Date.now()): GuestPassStatus {
  if (pass.revoked_at) return 'revoked';
  if (pass.used_at) return now < time(pass.session_until) ? 'active' : 'ended';
  return now < time(pass.expires_at) ? 'unused' : 'expired';
}

/** What Control center shows: never the password or its hash. */
function view(pass: StoredPass, now = Date.now()) {
  const today = iso(now).slice(0, 10);
  return {
    id: pass.id,
    label: pass.label,
    status: guestPassStatus(pass, now),
    created_at: pass.created_at,
    expires_at: pass.expires_at,
    used_at: pass.used_at,
    session_until: pass.session_until,
    revoked_at: pass.revoked_at,
    asks_today: pass.ask_day === today ? pass.ask_count : 0,
  };
}

/** Passes that ended, expired or were revoked more than 30 days ago are dropped; the audit log keeps their history. */
function pruned(passes: StoredPass[], now: number) {
  return passes.filter((pass) => {
    const status = guestPassStatus(pass, now);
    if (status === 'unused' || status === 'active') return true;
    const ended = status === 'revoked' ? time(pass.revoked_at) : status === 'ended' ? time(pass.session_until) : time(pass.expires_at);
    return !(now - ended > KEEP_ENDED_MS);
  });
}

const newPassword = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
/** Typed passwords are read without case, spaces or dashes. */
const normalized = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function listGuestPasses(now = Date.now()) {
  return read().map((pass) => view(pass, now));
}

/** A new pass: the password is returned this once and only its hash is kept. */
export function createGuestPass(actor: string, label: unknown, now = Date.now()) {
  const name = String(label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const passes = pruned(read(), now);
  if (passes.filter((pass) => guestPassStatus(pass, now) === 'unused').length >= GUEST_PASS_LIMIT) {
    throw new GuestPassError('too_many_passes', `There are already ${GUEST_PASS_LIMIT} unused guest passes. Revoke some first.`, 409);
  }
  const password = newPassword();
  const pass: StoredPass = {
    id: randomBytes(9).toString('hex'),
    label: name || 'Guest',
    hash: createPasswordRecord(normalized(password)),
    created_at: iso(now),
    created_by: actor,
    expires_at: iso(now + GUEST_PASS_UNUSED_MS),
    used_at: null,
    session_until: null,
    revoked_at: null,
    ask_day: null,
    ask_count: 0,
  };
  write([pass, ...passes]);
  audit(actor, 'guest.pass.create', pass.id, { label: pass.label, expires_at: pass.expires_at });
  return { pass: view(pass, now), password };
}

export function revokeGuestPass(actor: string, id: string, now = Date.now()) {
  const passes = read();
  const pass = passes.find((item) => item.id === id);
  if (!pass) throw new GuestPassError('not_found', 'That guest pass no longer exists.', 404);
  if (!pass.revoked_at) {
    pass.revoked_at = iso(now);
    write(passes);
    audit(actor, 'guest.pass.revoke', pass.id, { label: pass.label, was: guestPassStatus({ ...pass, revoked_at: null }, now) });
  }
  return view(pass, now);
}

/**
 * Signs a guest in: the password must belong to an unused pass that has not
 * expired. The pass is used up here, in one transaction, so it can never open
 * a second session.
 */
export async function redeemGuestPass(password: unknown, now = Date.now()) {
  const code = normalized(String(password ?? ''));
  if (code.length !== 12) return null;
  for (const candidate of read().filter((pass) => guestPassStatus(pass, now) === 'unused')) {
    if (!(await verifyPassword(code, candidate.hash))) continue;
    let redeemed: StoredPass | null = null;
    db.transaction(() => {
      const passes = read();
      const pass = passes.find((item) => item.id === candidate.id);
      if (!pass || guestPassStatus(pass, now) !== 'unused') return;
      pass.used_at = iso(now);
      pass.session_until = iso(now + GUEST_SESSION_MS);
      write(passes);
      redeemed = pass;
    })();
    const used = redeemed as StoredPass | null;
    if (!used) return null;
    audit(guestActor(used.id), 'guest.pass.use', used.id, { label: used.label, session_until: used.session_until });
    return view(used, now);
  }
  return null;
}

export const guestActor = (passId: string) => `guest:${passId}`;

/** Who is asking, with a guest whose pass was revoked or has run out treated as signed out. */
export function currentIdentity(request: FastifyRequest, now = Date.now()) {
  const identity = requestIdentity(request);
  if (!identity.authorized || identity.role !== 'guest') return identity;
  const pass = read().find((item) => item.id === identity.pass);
  return pass && guestPassStatus(pass, now) === 'active' ? identity : { ...identity, authorized: false };
}

/** The guest's own pass, for the signed-in page: its label, when the session ends and the questions left today. */
export function guestSession(passId: string, now = Date.now()) {
  const pass = read().find((item) => item.id === passId);
  if (!pass) return null;
  const shown = view(pass, now);
  return { label: shown.label, until: shown.session_until, asks_left: Math.max(0, GUEST_ASKS_PER_DAY - shown.asks_today) };
}

/** Counts one question against the guest's 20 a day (UTC days); refuses the 21st. */
export function takeGuestAsk(passId: string, now = Date.now()) {
  let result = { allowed: false, left: 0 };
  db.transaction(() => {
    const passes = read();
    const pass = passes.find((item) => item.id === passId);
    if (!pass) return;
    const day = iso(now).slice(0, 10);
    if (pass.ask_day !== day) {
      pass.ask_day = day;
      pass.ask_count = 0;
    }
    if (pass.ask_count >= GUEST_ASKS_PER_DAY) return;
    pass.ask_count += 1;
    write(passes);
    result = { allowed: true, left: GUEST_ASKS_PER_DAY - pass.ask_count };
  })();
  return result;
}

/* ------------------------------------------------------------------ *
 * What a guest may call
 * ------------------------------------------------------------------ */

/**
 * The only APIs a guest may call, by the route Fastify matched (method and
 * route pattern, never the raw address). Everything else, including any API
 * added later, is refused until it is listed here. The sign-in APIs
 * (/api/auth/...) are open to everyone and checked before this.
 */
export const GUEST_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/topics',
  'GET /api/timeline',
  'GET /api/timeline/:id/dossier',
  'GET /api/venture/rounds',
  'GET /api/sources/:id',
  'GET /api/events/:id',
  'POST /api/topics/:tag/ask',
]);

export function guestMayUse(method: string, route: string | undefined) {
  return Boolean(route) && GUEST_ROUTES.has(`${method.toUpperCase()} ${route}`);
}

/* ------------------------------------------------------------------ *
 * What a guest may read
 * ------------------------------------------------------------------ */

/** Podcasts, videos, transcripts, articles and public posts. Mark's notes, Telegram messages and any other kind stay his. */
const PUBLIC_KIND = /podcast|audio|transcript|youtube|video|article|blog|web|tweet|twitter|instagram/;
const OWN_KIND = /note|telegram/;

export function isPublicSource(row: { source_type?: string | null }) {
  const type = String(row.source_type ?? '').toLowerCase();
  return !OWN_KIND.test(type) && PUBLIC_KIND.test(type);
}

/**
 * The sources and claims (events) a guest may read. Everything else is kept
 * from guests, including anything added since this was last worked out.
 */
export type GuestReadable = { sources: Set<string>; events: Set<string> };
let readableCache: { at: number; value: GuestReadable } | null = null;

/** What guests may read, worked out again at most every ten seconds. */
export function readableByGuests(now = Date.now()): GuestReadable {
  if (readableCache && now - readableCache.at < 10_000) return readableCache.value;
  const sources = new Set(
    all<{ source_id: string; source_type: string | null }>('SELECT source_id, source_type FROM sources')
      .filter((row) => isPublicSource(row))
      .map((row) => row.source_id),
  );
  // A claim is readable with its source, unless the claim itself is marked as a note or Telegram message.
  const events = new Set(
    all<{ id: string; source_id: string; source_type: string | null }>('SELECT id, source_id, source_type FROM events')
      .filter((row) => sources.has(row.source_id) && !OWN_KIND.test(String(row.source_type ?? '').toLowerCase()))
      .map((row) => row.id),
  );
  readableCache = { at: now, value: { sources, events } };
  return readableCache.value;
}

/** For tests: the next guest request works out what guests may read again. */
export const forgetReadableByGuests = () => { readableCache = null; };

/** How much guests see, for Control center: sources shown and kept back, by kind (and "via Telegram" when Mark sent them from Telegram). */
export function guestVisibility() {
  const rows = all<{ source_type: string | null; source_channel: string | null; n: number }>(
    'SELECT source_type, source_channel, count(*) AS n FROM sources GROUP BY source_type, source_channel',
  );
  const shown: Record<string, number> = {};
  const hidden: Record<string, number> = {};
  for (const row of rows) {
    const type = String(row.source_type || 'unknown').toLowerCase();
    const viaTelegram = String(row.source_channel ?? '').toLowerCase().includes('telegram') && !type.includes('telegram');
    const kind = viaTelegram ? `${type} via Telegram` : type;
    const bucket = isPublicSource(row) ? shown : hidden;
    bucket[kind] = (bucket[kind] ?? 0) + Number(row.n);
  }
  // Topics holding both kinds: a guest sees only their public claims, but their titles were written from all of them.
  const readable = readableByGuests();
  const live = liveClaimRefs();
  const eventOf = (ref: string) => ref.slice(0, ref.lastIndexOf(':'));
  const mixed = (activeOrganizationV2()?.topics ?? []).filter((topic) => {
    const refs = topic.claims.filter((ref) => live.has(ref));
    return refs.some((ref) => readable.events.has(eventOf(ref))) && refs.some((ref) => !readable.events.has(eventOf(ref)));
  });
  return { shown, hidden, mixed_topics: { count: mixed.length, titles: mixed.slice(0, 5).map((topic) => topic.title) } };
}

const SECRET_KEYS = new Set(['mark_notes', 'detailed_notes', 'notes', 'note', 'note_revisions', 'reading', 'media']);

/**
 * A last line of defence on every answer to a guest: Mark's notes on claims,
 * his reading marks and media links are removed wherever they appear.
 */
export function withoutOwnerFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withoutOwnerFields(item)) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter(([key]) => !SECRET_KEYS.has(key))
    .map(([key, item]) => [key, withoutOwnerFields(item)])) as T;
}
