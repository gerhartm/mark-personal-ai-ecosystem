import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Public guest access: anyone may come in from the entry page and read Topics
 * and the Timeline for 24 hours. These tests run the whole server (app.inject)
 * on a copy of the database that is emptied first and then given the records
 * below, so they mean the same on any corpus, the release check's included.
 * Among the records is private material: a note, a Telegram message, a source of
 * a kind no rule names, a recording without a link, Mark's note on a claim, a
 * note revision, a reading mark, and the full text of a public source. Each
 * carries a "ZEPHYR-" marker, and no answer to a guest may contain one. Hermes
 * and OpenAI fail the test if they are called.
 */
const hermes = vi.hoisted(() => ({ agentCalls: 0 }));
vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { hermes.agentCalls++; throw new Error('A guest should not reach the Hermes agent.'); }),
}));

const folder = mkdtempSync(join(tmpdir(), 'guest-access-'));
const OWNER_PASSWORD = 'owner-password-for-tests';
const MARKER = 'ZEPHYR-';
const turnstile = { passes: true };
const outside: string[] = [];

let database: typeof import('../src/db.js');
let guests: typeof import('../src/guest-access.js');
let auth: typeof import('../src/request-auth.js');
let app: import('fastify').FastifyInstance;
let ownerCookie = '';

type Item = { source: string; type: string; channel: string; event: string; url?: string; title?: string };
/** Never open to guests. */
const PRIVATE: Record<string, Item> = {
  note: { source: 'guest-note', type: 'note', channel: 'dashboard', event: 'guest-note-e0' },
  telegram: { source: 'guest-telegram', type: 'telegram', channel: 'telegram', event: 'guest-telegram-e0' },
  unknown: { source: 'guest-pdf', type: 'pdf', channel: 'upload', event: 'guest-pdf-e0' },
  recording: { source: 'guest-audio', type: 'audio', channel: 'Conference pitch', event: 'guest-audio-e0' },
};
/** Open to guests. */
const ARTICLE: Item = { source: 'guest-article', type: 'article', channel: 'Lendex Daily', event: 'guest-article-e0', url: 'https://example.com/lendex', title: 'Lendex moves its treasury' };
const SHOW: Item = { source: 'guest-show', type: 'podcast', channel: 'The Lendex Show', event: 'guest-show-e0', title: 'Lendex, explained' };
/** A podcast Mark sent through Satoshi on Telegram: a podcast, so guests read it. */
const FORWARDED: Item = { source: 'guest-forwarded', type: 'podcast', channel: 'telegram', event: 'guest-forwarded-e0', title: 'Forwarded Lendex podcast' };
const PUBLIC_EVENT = ARTICLE.event;
const QUOTE = `${'word '.repeat(120)}${MARKER}QUOTE-END`;

const cookieFrom = (response: { headers: Record<string, unknown> }) => String(response.headers['set-cookie'] ?? '').split(';')[0];
const inject = (cookie: string, method: string, url: string, payload?: unknown, ip = '203.0.113.1') =>
  app.inject({ method: method as any, url, headers: { cookie, 'cf-connecting-ip': ip }, ...(payload === undefined ? {} : { payload: payload as any }) });

function addSource(item: Item, captured: string) {
  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, source_url, captured_at, title, origin)
    VALUES (?, 'test', ?, ?, ?, ?, ?, 'ingested')`, item.source, item.type, item.channel, item.url ?? null, captured, item.title ?? `${MARKER}${item.type.toUpperCase()}-TITLE`);
}
function addEvent(item: Item, id: string, text: string, date: string | null) {
  database.run(`INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin)
    VALUES (?, ?, '2026-03-01T00:00:00Z', ?, ?, ?, 'defi_mechanics', 3, 'ingested')`, id, item.source, item.type, item.channel, text);
  database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, text);
  if (date) database.run(`INSERT INTO event_dates (event_id, position, date, precision, label, category, sort_key, span_end) VALUES (?, 0, ?, 'day', ?, 'event', ?, ?)`, id, date, text, date, date);
}
const setMeta = (key: string, value: unknown) => database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', key, JSON.stringify(value));
const topic = (key: string, category: string, title: string, claims: string[]) => ({
  key, category, title, dek: `${title} in one line.`, description: '', claims, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
});
const analysisOf = (key: string, claims: string[], connections: Array<{ topic: string; text: string }>) => ({
  said: {},
  version: 1, topic_key: key, topic_title: key, claims, generated_at: '2026-12-02T00:00:00Z', generated_by: 'mark', instruction_revision: 1,
  written_with: { via: 'openai', model: 'gpt-6-astra', reasoning: 'high' }, thesis: `The argument of ${key}.`, points: [{ text: 'One point.', claims: claims.slice(0, 1) }],
  counterpoints: [], quotes: [], meaning: 'What it means.', why_it_matters: 'Why it matters.', contested: '', watch: [],
  connections: connections.map((item) => ({ ...item, relation: 'context' })),
});

/** Empties every table of a copied database, keeping its structure and the record of its migrations. */
function empty(path: string) {
  const copy = new Database(path);
  copy.pragma('foreign_keys = OFF');
  const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_index_%' AND name != 'schema_migrations'").all() as Array<{ name: string }>;
  copy.transaction(() => { for (const { name } of tables) copy.prepare(`DELETE FROM "${name}"`).run(); })();
  copy.close();
}

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  empty(join(folder, 'test.db'));
  Object.assign(process.env, {
    CRYPTO_DB: join(folder, 'test.db'),
    NODE_ENV: 'test',
    AUTH_MODE: 'shared-password',
    AUTH_USERNAME: 'mark',
    AUTH_SESSION_SECRET: 's'.repeat(48),
    AUTH_COOKIE_SECURE: 'false',
    SOURCE_PROCESSING_ENABLED: 'false',
    INTELLIGENCE_AUTO_REFRESH_HOURS: '0',
  });
  for (const name of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY_FILE', 'TURNSTILE_SECRET_KEY_FILE', 'HERMES_BASE_URL', 'OPENAI_API_KEY']) delete process.env[name];
  auth = await import('../src/request-auth.js');
  process.env.AUTH_PASSWORD_HASH = auth.createPasswordRecord(OWNER_PASSWORD);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('siteverify')) return new Response(JSON.stringify({ success: turnstile.passes }), { status: 200, headers: { 'content-type': 'application/json' } });
    outside.push(String(url));
    throw new Error('Nothing outside may be called.');
  }));
  database = await import('../src/db.js');
  guests = await import('../src/guest-access.js');
  app = (await import('../src/index.js')).app;
  await app.ready();

  for (const [index, item] of [ARTICLE, SHOW, FORWARDED, ...Object.values(PRIVATE)].entries()) addSource(item, `2026-12-0${index + 1}T00:00:00Z`);
  addEvent(ARTICLE, ARTICLE.event, 'Lendex moved its treasury to a new multisig.', '2026-02-01');
  addEvent(ARTICLE, 'guest-article-e1', 'Lendex says the move cut its costs.', '2026-02-02');
  addEvent(SHOW, SHOW.event, 'A host expects more treasuries to follow Lendex.', '2026-02-03');
  addEvent(SHOW, 'guest-show-e1', 'A host doubts the Lendex numbers.', '2026-02-04');
  addEvent(SHOW, 'guest-show-e2', 'A host mentions Lendex once in passing.', null);
  addEvent(FORWARDED, FORWARDED.event, 'A forwarded podcast says Lendex moved its treasury.', '2026-03-01');
  // Mark's own material, each piece marked so a leak shows up in any answer.
  for (const [index, item] of Object.values(PRIVATE).entries()) addEvent(item, item.event, `${MARKER}${item.type.toUpperCase()}-CLAIM about Lendex.`, `2035-0${index + 1}-01`);
  database.run('UPDATE events SET mark_notes = ?, detailed_notes = ?, raw_text = ? WHERE id = ?', `${MARKER}MARK-NOTE`, `${MARKER}DETAILED-NOTE`, `${MARKER}FULL-TEXT`, PUBLIC_EVENT);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'source', 'content', 'ingested', 'x', ?)", ARTICLE.source, `${MARKER}FULL-TEXT of the article`);
  database.run("INSERT INTO event_evidence (event_id, source_id, fingerprint, quote) VALUES (?, ?, 'guest-test', ?)", PUBLIC_EVENT, ARTICLE.source, QUOTE);
  database.run("INSERT INTO note_revisions (event_id, revision, text, author, created_at) VALUES (?, 7, ?, 'mark', '2026-12-01T00:00:00Z')", PUBLIC_EVENT, `${MARKER}NOTE-REVISION`);
  for (const other of [PRIVATE.note.event, 'guest-article-e1']) database.run('INSERT INTO event_connections (from_event_id, to_event_id, resolved) VALUES (?, ?, 1)', PUBLIC_EVENT, other);

  const claim = (event: string) => `${event}:0`;
  setMeta('topics.organization.v2', {
    version: 2, generated_at: '2026-12-01T00:00:00Z', generated_by: 'mark', prompt_revision: 1, categories: {}, topics: [
      topic('open', 'stablecoins', 'Lendex moved its treasury', [claim(ARTICLE.event), claim('guest-article-e1'), claim(FORWARDED.event)]),
      topic('also-open', 'payments', 'Hosts expect others to follow', [claim(SHOW.event)]),
      // Mixes both kinds, so its title was written from the note too.
      topic('mixed', 'defi', `${MARKER}MIXED-TITLE`, [claim('guest-show-e1'), claim(PRIVATE.note.event)]),
      topic('private', 'macro', `${MARKER}PRIVATE-TOPIC`, [claim(PRIVATE.unknown.event)]),
    ],
  });
  setMeta('topics.analysis.open', analysisOf('open', [claim(ARTICLE.event)], [{ topic: 'also-open', text: 'Others may follow.' }, { topic: 'private', text: `${MARKER}CONNECTION` }]));
  // Written while a private claim was still in the topic.
  setMeta('topics.analysis.also-open', analysisOf('also-open', [claim(SHOW.event), claim(PRIVATE.note.event)], []));
  const round = { stage: 'seed', investors: [], valuation_text: null, valuation_usd: null, added_at: '2026-12-01T00:00:00Z' };
  setMeta('venture.rounds.v1', { version: 1, rounds: [
    { ...round, id: 'r1', refs: [claim(PRIVATE.telegram.event)], event_id: PRIVATE.telegram.event, source_id: PRIVATE.telegram.source, company: `${MARKER}ROUND`, amount_text: '$5M', amount_usd: 5e6 },
    { ...round, id: 'r2', refs: [claim(PRIVATE.note.event), claim(PUBLIC_EVENT)], event_id: PRIVATE.note.event, source_id: PRIVATE.note.source, company: 'Lendex', amount_text: '$9M', amount_usd: 9e6 },
  ] });
  guests.forgetGuestView();

  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'mark', password: OWNER_PASSWORD, turnstileToken: '' } });
  expect(login.statusCode).toBe(200);
  ownerCookie = cookieFrom(login);
  const reading = await inject(ownerCookie, 'POST', '/api/topics/open/reading', { read: true, bookmarked: true });
  expect(reading.statusCode).toBe(200);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await app?.close();
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

const enter = (ip = '198.51.100.7', turnstileToken = 'human') => app.inject({ method: 'POST', url: '/api/auth/guest', headers: { 'cf-connecting-ip': ip }, payload: { turnstileToken } });
let visitor = 0;
async function newGuest() {
  const response = await enter(`192.0.2.${++visitor}`);
  expect(response.statusCode).toBe(200);
  return cookieFrom(response);
}

describe('coming in as a guest', () => {
  it('takes one request and no password, for 24 hours', async () => {
    expect((await app.inject({ url: '/api/auth/config' })).json().guests).toBe(true);
    const response = await enter();
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['set-cookie'])).toMatch(/HttpOnly.*SameSite=Lax; Max-Age=86400/);
    const session = (await inject(cookieFrom(response), 'GET', '/api/auth/session')).json();
    expect(session).toEqual({ authenticated: true, actor: 'guest', role: 'guest' });
    expect((await inject(ownerCookie, 'GET', '/api/auth/session')).json()).toMatchObject({ role: 'owner', actor: 'mark' });

    const now = Date.now();
    const token = auth.issueSession('guest', 'guest', 's'.repeat(48), now, guests.GUEST_SESSION_MS, 'guest');
    expect(auth.verifySession(token, 's'.repeat(48), now + guests.GUEST_SESSION_MS - 1)?.role).toBe('guest');
    expect(auth.verifySession(token, 's'.repeat(48), now + guests.GUEST_SESSION_MS)).toBeNull();
  });

  it('needs the human check when the site has one', async () => {
    process.env.TURNSTILE_SITE_KEY = 'site';
    process.env.TURNSTILE_SECRET_KEY = 'secret';
    try {
      turnstile.passes = false;
      expect((await enter('198.51.100.20')).json().error).toBe('verification_failed');
      turnstile.passes = true;
      expect((await enter('198.51.100.20', '')).statusCode).toBe(400);
      expect((await enter('198.51.100.20')).statusCode).toBe(200);
    } finally {
      delete process.env.TURNSTILE_SITE_KEY;
      delete process.env.TURNSTILE_SECRET_KEY;
      turnstile.passes = true;
    }
  });

  it('is limited to 20 entries in ten minutes from one address, without touching his sign-in', async () => {
    const codes: number[] = [];
    for (let n = 0; n < 21; n += 1) codes.push((await enter('198.51.100.30')).statusCode);
    expect(codes.filter((code) => code === 200)).toHaveLength(20);
    expect(codes.at(-1)).toBe(429);
    const mark = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'cf-connecting-ip': '198.51.100.30' }, payload: { username: 'mark', password: OWNER_PASSWORD } });
    expect(mark.statusCode).toBe(200);
  });

  it('counts visits by day and keeps nothing about the visitor', async () => {
    const before = guests.guestOverview().visits[new Date().toISOString().slice(0, 10)] ?? 0;
    await newGuest();
    expect(guests.guestOverview().visits[new Date().toISOString().slice(0, 10)]).toBe(before + 1);
    expect(database.one<{ n: number }>("SELECT count(*) n FROM app_settings WHERE value LIKE '%192.0.2.%'")!.n).toBe(0);
    expect(database.one<{ n: number }>("SELECT count(*) n FROM audit_log WHERE actor = 'guest'")!.n).toBe(0);
  });

  it('cannot be turned into Mark', async () => {
    const token = decodeURIComponent((await newGuest()).split('=')[1]);
    const [body, signature] = token.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const changed = `${Buffer.from(JSON.stringify({ ...payload, sub: 'mark', role: undefined })).toString('base64url')}.${signature}`;
    expect((await inject(`crypto_session=${encodeURIComponent(changed)}`, 'GET', '/api/topics')).statusCode).toBe(401);
    // Releases before guests read only version 1, so a rollback cannot turn a guest into Mark.
    expect(payload).toMatchObject({ v: 2, role: 'guest' });
    // Even properly signed, a session that names the guest without the guest role is refused.
    expect(auth.verifySession(auth.issueSession('guest', 'guest', 's'.repeat(48)), 's'.repeat(48))).toBeNull();
    expect(auth.verifySession(auth.issueSession('mark', 'mark', 's'.repeat(48), undefined, undefined, 'guest'), 's'.repeat(48))).toBeNull();
  });
});

describe('what a guest can reach', () => {
  it('is five reading APIs, and nothing else on the server', async () => {
    const cookie = await newGuest();
    const source = readFileSync(resolve('src/index.ts'), 'utf8');
    const routes = [...source.matchAll(/app\.(get|post|put|patch|delete)\(\s*['`]([^'`]+)['`]/g)].map((match) => [match[1].toUpperCase(), match[2]] as const);
    expect(routes.length).toBeGreaterThan(90);
    expect([...guests.GUEST_ROUTES].every((allowed) => routes.some(([method, path]) => `${method} ${path}` === allowed))).toBe(true);
    const open = (path: string) => path.startsWith('/api/auth/') || path.startsWith('/api/health') || path.startsWith('/api/internal/telegram-sync');
    for (const [method, path] of routes.filter(([, item]) => item.startsWith('/api/') && !open(item))) {
      const url = path.replace(/:([a-zA-Z_]+)/g, (_, name) => (name === 'tag' ? 'open' : path.includes('sources') ? ARTICLE.source : name === 'id' ? PUBLIC_EVENT : 'x'));
      const response = await inject(cookie, method, url, method === 'GET' || method === 'DELETE' ? undefined : {}, `203.0.113.${(routes.length % 200) + 1}`);
      expect([method, path, response.statusCode]).toEqual([method, path, guests.GUEST_ROUTES.has(`${method} ${path}`) ? 200 : 403]);
    }
    for (const url of ['/api/not-a-route', '/api/topics/', '/api/brief', '//api/brief', '/api/%62rief', '/%61pi/brief', '/API/brief']) {
      const response = await inject(cookie, 'GET', url);
      expect([url, response.body.includes('telegram_sync')]).toEqual([url, false]);
    }
    expect((await inject(cookie, 'GET', '/%61pi/brief')).statusCode).toBe(403);
    expect((await inject(cookie, 'POST', '/api/topics/open/ask', { question: 'What moved?' })).statusCode).toBe(403);
    expect(outside).toEqual([]);
    expect(hermes.agentCalls).toBe(0);
  });

  it('is limited to 240 pages a minute from one address', async () => {
    const cookie = await newGuest();
    let last = 0;
    for (let n = 0; n < 241; n += 1) last = (await inject(cookie, 'GET', '/api/venture/rounds', undefined, '198.51.100.99')).statusCode;
    expect(last).toBe(429);
    expect((await inject(ownerCookie, 'GET', '/api/venture/rounds', undefined, '198.51.100.99')).statusCode).toBe(200);
  });

  it('has only topics whose every claim is public', async () => {
    const cookie = await newGuest();
    const owner = (await inject(ownerCookie, 'GET', '/api/topics')).json();
    const guest = await inject(cookie, 'GET', '/api/topics');
    expect(guest.body).not.toContain(MARKER);
    const tags = (body: any) => body.topics.map((item: any) => item.tag).sort();
    expect(tags(owner)).toEqual(['also-open', 'mixed', 'open', 'private']);
    expect(tags(guest.json())).toEqual(['also-open', 'open']);
    // Public claims waiting for a topic are listed; the mixed topic's public claim is not among them.
    expect(guest.json().unsorted.map((item: any) => item.event_id)).toEqual(['guest-show-e2']);
    expect(guest.json().categories.reduce((sum: number, item: any) => sum + item.topic_count, 0)).toBe(2);
    expect(owner.topics.find((item: any) => item.tag === 'open').reading).toMatchObject({ read: true, bookmarked: true });
    for (const item of guest.json().topics) expect(item).not.toHaveProperty('reading');

    const page = await inject(cookie, 'GET', '/api/topics?tag=open');
    expect(page.body).not.toContain(MARKER);
    expect(page.json().claims.map((item: any) => item.event_id).sort()).toEqual([ARTICLE.event, 'guest-article-e1', FORWARDED.event]);
    expect(page.json().claims.find((item: any) => item.event_id === FORWARDED.event).source_channel).toBeNull();
    expect(page.json().claims.find((item: any) => item.event_id === ARTICLE.event)).toMatchObject({ source_channel: 'Lendex Daily', source_url: 'https://example.com/lendex' });
    expect(page.json().analysis).toMatchObject({ thesis: 'The argument of open.' });
    expect(page.json().analysis.connections.map((item: any) => item.topic)).toEqual(['also-open']);
    expect(page.json()).not.toHaveProperty('reading');
    for (const tag of ['private', 'mixed', 'made-up']) expect([tag, (await inject(cookie, 'GET', `/api/topics?tag=${tag}`)).statusCode]).toEqual([tag, 404]);
    // An analysis that also rests on a private claim is not shown.
    expect((await inject(ownerCookie, 'GET', '/api/topics?tag=also-open')).json().analysis).toBeTruthy();
    expect((await inject(cookie, 'GET', '/api/topics?tag=also-open')).json().analysis).toBeNull();
    // Nor is one from before the site had release dates, which gives upload dates as the day things were said.
    const { said: _said, ...old } = analysisOf('open', [`${ARTICLE.event}:0`], []);
    setMeta('topics.analysis.open', old);
    guests.forgetGuestView();
    expect((await inject(ownerCookie, 'GET', '/api/topics?tag=open')).json().analysis).toMatchObject({ thesis: 'The argument of open.', dates_changed: true });
    expect((await inject(cookie, 'GET', '/api/topics?tag=open')).json().analysis).toBeNull();
  });

  it('cuts supporting passages to a short quote', async () => {
    const cookie = await newGuest();
    const claim = (await inject(cookie, 'GET', '/api/topics?tag=open')).json().claims.find((item: any) => item.event_id === PUBLIC_EVENT);
    expect(claim.evidence_quote.length).toBeLessThanOrEqual(301);
    expect(claim.evidence_quote.endsWith('…')).toBe(true);
    const dossier = (await inject(cookie, 'GET', `/api/timeline/${PUBLIC_EVENT}/dossier`)).json();
    expect(dossier.evidence_quote.length).toBeLessThanOrEqual(301);
  });

  it('has a Timeline of public claims, with mention counts to match', async () => {
    const cookie = await newGuest();
    const owner = (await inject(ownerCookie, 'GET', '/api/timeline')).json();
    const guest = await inject(cookie, 'GET', '/api/timeline');
    expect(guest.body).not.toContain(MARKER);
    const ids = (body: any) => [...body.pins, ...body.undated].map((row: any) => row.event_id).sort();
    const open = [ARTICLE.event, 'guest-article-e1', SHOW.event, 'guest-show-e1', 'guest-show-e2', FORWARDED.event].sort();
    expect(ids(guest.json())).toEqual(open);
    expect(ids(owner)).toEqual([...open, ...Object.values(PRIVATE).map((item) => item.event)].sort());
    expect(owner.bounds.max).toBe('2035-04-01');
    expect(guest.json().bounds).toEqual({ min: '2026-02-01', max: '2026-03-01' });
    expect(guest.json().event_count).toBe(5);
    const mentions = (body: any) => body.pins.find((row: any) => row.event_id === PUBLIC_EVENT).reference_count;
    expect(mentions(owner)).toBe(2);
    expect(mentions(guest.json())).toBe(1);

    expect((await inject(cookie, 'GET', `/api/timeline/${PRIVATE.note.event}/dossier`)).statusCode).toBe(404);
    const dossier = await inject(cookie, 'GET', `/api/timeline/${PUBLIC_EVENT}/dossier`);
    expect(dossier.statusCode).toBe(200);
    expect(dossier.body).not.toContain(MARKER);
    expect(dossier.body).not.toContain(PRIVATE.note.event);

    // A release date Mark adds moves the source to the day it came out, for guests too and at once; a private source stays hidden.
    const said = async (who: string) => (await inject(who, 'GET', '/api/timeline')).json().said.map((row: any) => [row.source_id, row.released_on]);
    expect([await said(ownerCookie), await said(cookie)]).toEqual([[], []]);
    for (const source of [ARTICLE.source, PRIVATE.note.source]) expect((await inject(ownerCookie, 'PUT', `/api/sources/${source}/release-date`, { released_on: '2024-09-13' })).statusCode).toBe(200);
    expect((await said(ownerCookie)).sort()).toEqual([[ARTICLE.source, '2024-09-13'], [PRIVATE.note.source, '2024-09-13']].sort());
    expect(await said(cookie)).toEqual([[ARTICLE.source, '2024-09-13']]);
    for (const source of [ARTICLE.source, PRIVATE.note.source]) await inject(ownerCookie, 'PUT', `/api/sources/${source}/release-date`, { released_on: '' });
  });

  it('describes a public source without its text, and hides every private one', async () => {
    const cookie = await newGuest();
    const source = await inject(cookie, 'GET', `/api/sources/${ARTICLE.source}`);
    expect(source.body).not.toContain(MARKER);
    expect(Object.keys(source.json()).sort()).toEqual(['captured_at', 'events', 'released_on', 'source_id', 'source_type', 'source_url', 'title']);
    expect(source.json().events.map((event: any) => Object.keys(event).sort().join())).toEqual(['id,summary', 'id,summary']);
    expect((await inject(ownerCookie, 'GET', `/api/sources/${ARTICLE.source}`)).body).toContain(`${MARKER}FULL-TEXT`);
    expect((await inject(cookie, 'GET', `/api/sources/${FORWARDED.source}`)).statusCode).toBe(200);
    for (const item of Object.values(PRIVATE)) expect([item.source, (await inject(cookie, 'GET', `/api/sources/${item.source}`)).statusCode]).toEqual([item.source, 404]);
  });

  it('has only the funding rounds public claims report', async () => {
    const guest = await inject(await newGuest(), 'GET', '/api/venture/rounds');
    expect((await inject(ownerCookie, 'GET', '/api/venture/rounds')).json().rounds).toHaveLength(2);
    expect(guest.body).not.toContain(MARKER);
    expect(guest.json().rounds).toMatchObject([{ id: 'r2', event_id: PUBLIC_EVENT, refs: [`${PUBLIC_EVENT}:0`] }]);
  });
});

describe('the rules for one source', () => {
  it('goes by kind, and by a public link for recordings', () => {
    const can = (source_type: string | null, source_url: string | null = null) => guests.isPublicSource({ source_type, source_url });
    for (const type of ['podcast', 'transcript', 'youtube', 'youtube_video', 'article', 'x_article', 'tweet']) expect([type, can(type)]).toEqual([type, true]);
    for (const type of ['note', 'telegram', 'telegram_video', 'news_forward', 'social', 'report', 'pdf', 'audio', 'video', '', null]) expect([type, can(type)]).toEqual([type, false]);
    expect(can('audio', 'https://www.choppingblock.xyz/ep')).toBe(true);
    expect(can('audio', 'recorded at DAST')).toBe(false);
    expect(can('note', 'https://example.com/a')).toBe(false);
  });

  it('passes on only clean web links', () => {
    expect(guests.publicUrl('https://x.com/a/status/1')).toBe('https://x.com/a/status/1');
    for (const bad of ['https://coindesk.com (paywalled)', 'javascript:alert(1)', 'https://t.me/c/123/4', 'https://user:pw@example.com', 'http://localhost/x', '', null]) expect([bad, guests.publicUrl(bad)]).toEqual([bad, null]);
  });
});

describe('the controls Mark has', () => {
  it('hide or show one source, with its topics, at once', async () => {
    const cookie = await newGuest();
    const topics = async () => (await inject(cookie, 'GET', '/api/topics')).json().topics.map((item: any) => item.tag).sort();
    const before = ['also-open', 'open'];
    expect(await topics()).toEqual(before);
    expect((await inject(ownerCookie, 'GET', `/api/sources/${ARTICLE.source}`)).json().guests).toEqual({ can_read: true });
    expect((await inject(ownerCookie, 'PUT', `/api/guest-access/sources/${ARTICLE.source}`, { show: false })).json()).toEqual({ can_read: false });
    expect(await topics()).toEqual(['also-open']);
    expect((await inject(cookie, 'GET', `/api/sources/${ARTICLE.source}`)).statusCode).toBe(404);
    await inject(ownerCookie, 'PUT', `/api/guest-access/sources/${ARTICLE.source}`, { show: true });
    expect(await topics()).toEqual(before);
    expect(guests.guestOverview().choices).toBe(0);
    // The other way round: a note he chooses to show brings its mixed topic back.
    await inject(ownerCookie, 'PUT', `/api/guest-access/sources/${PRIVATE.note.source}`, { show: true });
    expect(await topics()).toEqual(['also-open', 'mixed', 'open']);
    await inject(ownerCookie, 'PUT', `/api/guest-access/sources/${PRIVATE.note.source}`, { show: false });
    expect(await topics()).toEqual(before);
    expect((await inject(ownerCookie, 'PUT', '/api/guest-access/sources/none', { show: true })).statusCode).toBe(404);
  });

  it('show what guests can and cannot read', async () => {
    const access = (await inject(ownerCookie, 'GET', '/api/guest-access')).json();
    expect(access).toMatchObject({ available: true, on: true, topics: { shown: 2, total: 4 } });
    expect(access.sources).toEqual({ shown: { article: 1, podcast: 2 }, kept: { note: 1, telegram: 1, pdf: 1, 'audio without a link': 1 } });
  });

  it('turn guest access off, which signs every guest out, and on again', async () => {
    const cookie = await newGuest();
    expect((await inject(ownerCookie, 'PUT', '/api/guest-access', { on: false })).json()).toEqual({ on: false });
    expect((await inject(cookie, 'GET', '/api/topics')).statusCode).toBe(401);
    expect((await inject(cookie, 'GET', '/api/auth/session')).json().authenticated).toBe(false);
    expect((await app.inject({ url: '/api/auth/config' })).json().guests).toBe(false);
    expect((await enter('198.51.100.40')).statusCode).toBe(403);
    expect((await inject(ownerCookie, 'GET', '/api/topics')).statusCode).toBe(200);
    await inject(ownerCookie, 'PUT', '/api/guest-access', { on: true });
    expect((await enter('198.51.100.40')).statusCode).toBe(200);
    database.run("UPDATE app_settings SET value = 'not json' WHERE key = 'auth.guest_access'");
    expect(guests.guestsAllowed()).toBe(false);
    database.run("DELETE FROM app_settings WHERE key = 'auth.guest_access'");
  });
});

describe('answers kept for a minute', () => {
  it('are built once for everyone, never for an address that leads nowhere', () => {
    guests.forgetGuestView();
    let built = 0;
    const read = (now: number) => guests.guestView('k', () => { built += 1; return { built }; }, now);
    expect([read(0), read(59_999), read(60_000)]).toEqual(['{"built":1}', '{"built":1}', '{"built":2}']);
    expect(guests.guestView('nowhere', () => null)).toBeNull();
    guests.forgetGuestView();
  });

  it('never let a note added a moment ago through', async () => {
    const cookie = await newGuest();
    guests.forgetGuestView();
    guests.readableByGuests();
    const fresh: Item = { source: 'guest-fresh', type: 'note', channel: 'dashboard', event: 'guest-fresh-e0' };
    addSource(fresh, '2026-12-20T00:00:00Z');
    addEvent(fresh, fresh.event, `${MARKER}FRESH-CLAIM about Lendex.`, '2026-02-02');
    for (const url of ['/api/topics', '/api/timeline']) expect([url, (await inject(cookie, 'GET', url)).body.includes(MARKER)]).toEqual([url, false]);
    expect((await inject(cookie, 'GET', '/api/sources/guest-fresh')).statusCode).toBe(404);
  });
});
