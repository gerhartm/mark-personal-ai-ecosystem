import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Guest passes: Mark makes a one-time password in Control center, a guest signs
 * in with it once and reads Topics and the Timeline for 24 hours. These tests
 * run the whole server (app.inject) on a copy of the fixture database with
 * Mark's own material added: a note, a Telegram message, a source of a kind no
 * rule names, his note on a claim, a note revision and a reading mark. Each
 * carries a "ZEPHYR-" marker, and no answer to a guest may contain one.
 * OpenAI is a stand-in; Hermes fails the test if it is called.
 */
const hermes = vi.hoisted(() => ({ agentCalls: 0 }));
vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { hermes.agentCalls++; throw new Error('Guest passes should not call the Hermes agent.'); }),
}));

const openai = { calls: [] as Array<{ method: string; path: string; body: any }> };
const folder = mkdtempSync(join(tmpdir(), 'guest-access-'));
const OWNER_PASSWORD = 'owner-password-for-tests';
const MARKER = 'ZEPHYR-';

let database: typeof import('../src/db.js');
let guests: typeof import('../src/guest-access.js');
let auth: typeof import('../src/request-auth.js');
let app: import('fastify').FastifyInstance;
let ownerCookie = '';

const PRIVATE = {
  note: { source: 'src-private-note', type: 'note', channel: 'dashboard', event: 'src-private-note-e0' },
  telegram: { source: 'src-private-tg', type: 'telegram', channel: 'telegram', event: 'src-private-tg-e0' },
  unknown: { source: 'src-private-pdf', type: 'pdf', channel: 'upload', event: 'src-private-pdf-e0' },
};
/** A podcast Mark sent through Satoshi on Telegram: a podcast, so guests read it. */
const FORWARDED = { source: 'src-tg-podcast', type: 'podcast', channel: 'telegram', event: 'src-tg-podcast-e0' };
const PUBLIC_EVENT = 'src-000-e0';

const cookieFrom = (response: { headers: Record<string, unknown> }) => String(response.headers['set-cookie'] ?? '').split(';')[0];
const inject = (cookie: string, method: string, url: string, payload?: unknown, ip = '203.0.113.1') =>
  app.inject({ method: method as any, url, headers: { cookie, 'cf-connecting-ip': ip }, ...(payload === undefined ? {} : { payload: payload as any }) });

function cloneEvent(from: string, id: string, sourceId: string, type: string, channel: string, text: string, date: string) {
  const row = database.one<Record<string, unknown>>('SELECT * FROM events WHERE id = ?', from)!;
  const copy = { ...row, id, source_id: sourceId, source_type: type, source_channel: channel, summary: text, mark_notes: null, detailed_notes: null };
  const columns = Object.keys(copy);
  database.run(`INSERT INTO events (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`, ...columns.map((column) => (copy as any)[column]));
  database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, text);
  database.run(`INSERT INTO event_dates (event_id, position, date, precision, label, category, sort_key, span_end) VALUES (?, 0, ?, 'day', ?, 'event', ?, ?)`,
    id, date, text, date, date);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'summary', 'ingested', ?, ?)",
    id, text, `${text} zephyr lendex treasury`);
}

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  Object.assign(process.env, {
    CRYPTO_DB: join(folder, 'test.db'),
    NODE_ENV: 'test',
    AUTH_MODE: 'shared-password',
    AUTH_USERNAME: 'mark',
    AUTH_SESSION_SECRET: 's'.repeat(48),
    AUTH_COOKIE_SECURE: 'false',
    SOURCE_PROCESSING_ENABLED: 'false',
    INTELLIGENCE_AUTO_REFRESH_HOURS: '0',
    OPENAI_API_KEY: 'sk-test-0123456789abcdefghijklmnop',
    OPENAI_BASE_URL: 'https://openai.test/v1',
  });
  for (const name of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY_FILE', 'TURNSTILE_SECRET_KEY_FILE', 'HERMES_BASE_URL']) delete process.env[name];
  auth = await import('../src/request-auth.js');
  process.env.AUTH_PASSWORD_HASH = auth.createPasswordRecord(OWNER_PASSWORD);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = String(url).replace('https://openai.test/v1', '');
    const call = { method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : null };
    openai.calls.push(call);
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (call.method === 'POST' && path === '/responses') return reply({ id: 'resp_1', status: 'queued' });
    if (call.method === 'GET' && path === '/responses/resp_1') {
      return reply({ id: 'resp_1', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"answer":"Lendex moved funds [src-000-e0]."}' }] }], usage: { input_tokens: 10, output_tokens: 10 } });
    }
    return reply({ id: 'resp_1', deleted: true });
  }));
  database = await import('../src/db.js');
  const ai = await import('../src/ai-client.js');
  ai.openAITiming.pollMs = 1;
  guests = await import('../src/guest-access.js');
  app = (await import('../src/index.js')).app;
  await app.ready();

  // Mark's own material, each piece marked so a leak shows up in any answer.
  for (const [index, item] of [PRIVATE.note, PRIVATE.telegram, PRIVATE.unknown, FORWARDED].entries()) {
    const title = item === FORWARDED ? 'Forwarded Lendex podcast' : `${MARKER}${item.type.toUpperCase()}-TITLE`;
    database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin)
      VALUES (?, 'test', ?, ?, '2031-01-0${index + 1}T00:00:00Z', ?, 'ingested')`, item.source, item.type, item.channel, title);
    const text = item === FORWARDED ? 'Forwarded podcast says Lendex moved its treasury.' : `${MARKER}${item.type.toUpperCase()}-CLAIM about Lendex.`;
    cloneEvent(PUBLIC_EVENT, item.event, item.source, item.type, item.channel, text, item === FORWARDED ? '2026-03-01' : `2035-0${index + 1}-01`);
  }
  database.run('UPDATE events SET mark_notes = ?, detailed_notes = ? WHERE id = ?', `${MARKER}MARK-NOTE`, `${MARKER}DETAILED-NOTE`, PUBLIC_EVENT);
  database.run("INSERT INTO note_revisions (event_id, revision, text, author, created_at) VALUES (?, 7, ?, 'mark', '2031-01-01T00:00:00Z')", PUBLIC_EVENT, `${MARKER}NOTE-REVISION`);
  database.run('INSERT INTO event_connections (from_event_id, to_event_id, resolved) VALUES (?, ?, 1)', PUBLIC_EVENT, PRIVATE.note.event);
  database.run('INSERT INTO event_connections (from_event_id, to_event_id, resolved) VALUES (?, ?, 1)', PUBLIC_EVENT, 'src-000-e1');

  const read = (key: string) => JSON.parse(database.one<{ value: string }>('SELECT value FROM generation_meta WHERE key = ?', key)!.value);
  const write = (key: string, value: unknown) => database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', key, JSON.stringify(value));
  const organization = read('topics.organization.v2');
  const first = organization.topics.find((topic: any) => topic.key === 'iso-topic-1');
  first.claims.push(`${PRIVATE.note.event}:0`, `${PRIVATE.telegram.event}:0`, `${FORWARDED.event}:0`);
  organization.topics.push({ ...first, key: 'iso-private', title: `${MARKER}PRIVATE-TOPIC`, dek: '', description: '', claims: [`${PRIVATE.unknown.event}:0`, `${PRIVATE.note.event}:0`] });
  write('topics.organization.v2', organization);
  const firstAnalysis = read('topics.analysis.iso-topic-1');
  firstAnalysis.connections.push({ topic: 'iso-private', relation: 'context', text: `${MARKER}CONNECTION` });
  write('topics.analysis.iso-topic-1', firstAnalysis);
  const secondAnalysis = read('topics.analysis.iso-topic-2');
  secondAnalysis.claims.push(`${PRIVATE.note.event}:0`);
  write('topics.analysis.iso-topic-2', secondAnalysis);
  write('venture.rounds.v1', { version: 1, rounds: [
    { id: 'r1', refs: [`${PRIVATE.telegram.event}:0`], event_id: PRIVATE.telegram.event, source_id: PRIVATE.telegram.source, company: `${MARKER}ROUND`, amount_text: '$5M', amount_usd: 5e6, stage: 'seed', investors: [], valuation_text: null, valuation_usd: null, added_at: '2031-01-01T00:00:00Z' },
    { id: 'r2', refs: [`${PRIVATE.note.event}:0`, `${PUBLIC_EVENT}:0`], event_id: PRIVATE.note.event, source_id: PRIVATE.note.source, company: 'Lendex', amount_text: '$9M', amount_usd: 9e6, stage: 'seed', investors: [], valuation_text: null, valuation_usd: null, added_at: '2031-01-02T00:00:00Z' },
  ] });
  guests.forgetReadableByGuests();

  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'mark', password: OWNER_PASSWORD, turnstileToken: '' } });
  expect(login.statusCode).toBe(200);
  ownerCookie = cookieFrom(login);
  const reading = await inject(ownerCookie, 'POST', '/api/topics/iso-topic-1/reading', { read: true, bookmarked: true });
  expect(reading.statusCode).toBe(200);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await app?.close();
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

async function newGuest(label = 'Friend') {
  const made = await inject(ownerCookie, 'POST', '/api/guest-passes', { label });
  expect(made.statusCode).toBe(201);
  const { pass, password } = made.json();
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'cf-connecting-ip': '198.51.100.7' }, payload: { username: 'guest', password, turnstileToken: '' } });
  expect(login.statusCode).toBe(200);
  return { pass, password, cookie: cookieFrom(login), setCookie: String(login.headers['set-cookie']) };
}

describe('guest passes', () => {
  it('makes a readable one-time password, shows it once and keeps only its hash', async () => {
    const made = guests.createGuestPass('mark', '  Dinner   friends ');
    expect(made.password).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}(-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}){2}$/);
    expect(made.pass).toMatchObject({ label: 'Dinner friends', status: 'unused', used_at: null });
    const stored = database.one<{ value: string }>("SELECT value FROM app_settings WHERE key = 'auth.guest_passes'")!.value;
    expect(stored).not.toContain(made.password);
    expect(stored).not.toContain(made.password.replace(/-/g, ''));
    expect(JSON.stringify(guests.listGuestPasses())).not.toMatch(/scrypt|hash/);
    expect(database.one<{ n: number }>("SELECT count(*) n FROM audit_log WHERE action = 'guest.pass.create' AND detail_json LIKE ?", `%${made.password}%`)?.n ?? 0).toBe(0);
  });

  it('opens one session only, reading the password without case or dashes', async () => {
    const { pass, password } = guests.createGuestPass('mark', 'Once');
    const typed = password.replace(/-/g, ' ').toLowerCase();
    const first = await guests.redeemGuestPass(typed);
    expect(first).toMatchObject({ id: pass.id, status: 'active' });
    expect(await guests.redeemGuestPass(password)).toBeNull();
    expect(await guests.redeemGuestPass('AAAA-BBBB-CCCC')).toBeNull();
  });

  it('expires an unused password after 7 days and ends a session after 24 hours', async () => {
    const now = Date.now();
    const { pass, password } = guests.createGuestPass('mark', 'Late', now);
    expect(await guests.redeemGuestPass(password, now + guests.GUEST_PASS_UNUSED_MS + 1)).toBeNull();
    expect(guests.listGuestPasses(now + guests.GUEST_PASS_UNUSED_MS + 1).find((item) => item.id === pass.id)?.status).toBe('expired');
    const used = guests.createGuestPass('mark', 'Day', now);
    const session = await guests.redeemGuestPass(used.password, now);
    expect(session?.session_until).toBe(new Date(now + guests.GUEST_SESSION_MS).toISOString());
    expect(guests.listGuestPasses(now + guests.GUEST_SESSION_MS + 1).find((item) => item.id === used.pass.id)?.status).toBe('ended');
  });

  it('allows 20 questions a UTC day per pass', () => {
    const { pass } = guests.createGuestPass('mark', 'Asker');
    const day = Date.parse('2031-05-05T23:00:00Z');
    for (let n = 1; n <= 20; n += 1) expect(guests.takeGuestAsk(pass.id, day)).toEqual({ allowed: true, left: 20 - n });
    expect(guests.takeGuestAsk(pass.id, day).allowed).toBe(false);
    expect(guests.takeGuestAsk(pass.id, day + 2 * 60 * 60 * 1000)).toEqual({ allowed: true, left: 19 });
  });

  it('caps unused passes at 20', () => {
    const unused = guests.listGuestPasses().filter((item) => item.status === 'unused').length;
    for (let n = unused; n < guests.GUEST_PASS_LIMIT; n += 1) guests.createGuestPass('mark', `Spare ${n}`);
    expect(() => guests.createGuestPass('mark', 'One too many')).toThrow(/already 20 unused/);
    for (const item of guests.listGuestPasses().filter((pass) => pass.status === 'unused')) guests.revokeGuestPass('mark', item.id);
  });

  it('only listed kinds are public; Telegram messages, notes and unnamed kinds stay Mark\'s', () => {
    for (const type of ['podcast', 'transcript', 'youtube', 'article', 'blog', 'tweet']) expect(guests.isPublicSource({ source_type: type })).toBe(true);
    for (const type of ['note', 'telegram', 'pdf', '', null]) expect(guests.isPublicSource({ source_type: type })).toBe(false);
  });
});

describe('a guest on the site', () => {
  it('signs in once with the password, as "guest", for 24 hours', async () => {
    const { password, setCookie, cookie } = await newGuest('Sign-in');
    expect(setCookie).toContain('Max-Age=86400');
    expect(setCookie).toContain('HttpOnly');
    const again = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'cf-connecting-ip': '198.51.100.8' }, payload: { username: 'guest', password, turnstileToken: '' } });
    expect(again.statusCode).toBe(401);
    const asMark = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'cf-connecting-ip': '198.51.100.9' }, payload: { username: 'mark', password, turnstileToken: '' } });
    expect(asMark.statusCode).toBe(401);
    const session = (await inject(cookie, 'GET', '/api/auth/session')).json();
    expect(session).toMatchObject({ authenticated: true, role: 'guest', actor: 'guest', guest: { label: 'Sign-in', asks_left: 20 } });
    expect((await inject(ownerCookie, 'GET', '/api/auth/session')).json()).toMatchObject({ authenticated: true, role: 'owner' });
  });

  it('is refused every API except the reading ones, whatever the API', async () => {
    const { cookie } = await newGuest('Routes');
    const source = readFileSync(resolve('src/index.ts'), 'utf8');
    const routes = [...source.matchAll(/app\.(get|post|put|patch|delete)\(\s*['`]([^'`]+)['`]/g)].map((match) => [match[1].toUpperCase(), match[2]] as const);
    expect(routes.length).toBeGreaterThan(90);
    for (const allowed of guests.GUEST_ROUTES) expect(routes.map(([method, path]) => `${method} ${path}`)).toContain(allowed);
    const exempt = (path: string) => path.startsWith('/api/auth/') || path.startsWith('/api/health') || path.startsWith('/api/internal/telegram-sync');
    for (const [method, path] of routes.filter(([, path]) => path.startsWith('/api/') && !exempt(path))) {
      const url = path.replace(/:([a-zA-Z_]+)/g, (_, name) => (name === 'tag' ? 'iso-topic-1' : name === 'id' && path.includes('sources') ? 'src-000' : name === 'id' ? PUBLIC_EVENT : 'x'));
      const response = await inject(cookie, method, url, method === 'GET' || method === 'DELETE' ? undefined : (path.endsWith('/ask') ? { question: 'What moved?' } : {}));
      if (guests.GUEST_ROUTES.has(`${method} ${path}`)) expect([method, path, response.statusCode]).not.toEqual([method, path, 403]);
      else expect([method, path, response.statusCode, response.json().error]).toEqual([method, path, 403, 'guest_not_allowed']);
    }
    expect((await inject(cookie, 'GET', '/api/not-a-route')).statusCode).toBe(403);
    expect((await inject(cookie, 'GET', '/api/topics/')).statusCode).toBe(403);
  });

  it('reads Topics without Mark\'s material, reading marks or private-only topics', async () => {
    const { cookie } = await newGuest('Topics');
    const owner = (await inject(ownerCookie, 'GET', '/api/topics')).json();
    const guest = await inject(cookie, 'GET', '/api/topics');
    expect(guest.body).not.toContain(MARKER);
    const ownerFirst = owner.topics.find((topic: any) => topic.tag === 'iso-topic-1');
    const guestFirst = guest.json().topics.find((topic: any) => topic.tag === 'iso-topic-1');
    expect(ownerFirst.reading).toMatchObject({ read: true, bookmarked: true });
    expect(guestFirst.reading).toBeUndefined();
    expect(guestFirst.claim_count).toBe(ownerFirst.claim_count - 2);
    expect(owner.topics.some((topic: any) => topic.tag === 'iso-private')).toBe(true);
    expect(guest.json().topics.some((topic: any) => topic.tag === 'iso-private')).toBe(false);

    const page = await inject(cookie, 'GET', '/api/topics?tag=iso-topic-1');
    expect(page.body).not.toContain(MARKER);
    const refs = page.json().claims.map((claim: any) => claim.event_id);
    expect(refs).toContain(FORWARDED.event);
    expect(refs).not.toContain(PRIVATE.note.event);
    expect(page.json().analysis.connections.map((connection: any) => connection.topic)).not.toContain('iso-private');
    expect(page.json().sources.map((source: any) => source.source_id)).not.toContain(PRIVATE.note.source);
    expect((await inject(ownerCookie, 'GET', '/api/topics?tag=iso-topic-1')).body).toContain(`${MARKER}CONNECTION`);
    expect((await inject(cookie, 'GET', '/api/topics?tag=iso-private')).json()).toBeNull();
    // An analysis written from any of Mark's own claims is not shown to a guest at all.
    expect((await inject(ownerCookie, 'GET', '/api/topics?tag=iso-topic-2')).json().analysis).toBeTruthy();
    expect((await inject(cookie, 'GET', '/api/topics?tag=iso-topic-2')).json().analysis).toBeNull();
  });

  it('reads the Timeline and its dossiers without Mark\'s material', async () => {
    const { cookie } = await newGuest('Timeline');
    const owner = (await inject(ownerCookie, 'GET', '/api/timeline')).json();
    const guest = await inject(cookie, 'GET', '/api/timeline');
    expect(guest.body).not.toContain(MARKER);
    const ids = (body: any) => new Set([...body.pins.map((pin: any) => pin.event_id), ...body.captures.map((row: any) => row.id), ...body.undated.map((row: any) => row.event_id)]);
    for (const item of Object.values(PRIVATE)) {
      expect(ids(owner).has(item.event)).toBe(true);
      expect(ids(guest.json()).has(item.event)).toBe(false);
    }
    expect(ids(guest.json()).has(FORWARDED.event)).toBe(true);
    expect(owner.bounds.max >= '2035-01-01').toBe(true);
    expect(guest.json().bounds.max < '2035-01-01').toBe(true);
    expect(guest.json().event_count).toBe(owner.event_count - 3);

    expect((await inject(cookie, 'GET', `/api/timeline/${PRIVATE.note.event}/dossier`)).statusCode).toBe(404);
    const ownerDossier = await inject(ownerCookie, 'GET', `/api/timeline/${PUBLIC_EVENT}/dossier`);
    expect(ownerDossier.body).toContain(PRIVATE.note.event);
    const dossier = await inject(cookie, 'GET', `/api/timeline/${PUBLIC_EVENT}/dossier`);
    expect(dossier.statusCode).toBe(200);
    expect(dossier.body).not.toContain(MARKER);
    expect(dossier.body).not.toContain(PRIVATE.note.event);
  });

  it('opens a claim only to find its source, and marks nothing read', async () => {
    const { cookie } = await newGuest('Claims');
    const before = database.one<{ n: number }>('SELECT count(*) n FROM read_state')!.n;
    const claim = await inject(cookie, 'GET', `/api/events/${PUBLIC_EVENT}`);
    expect(claim.json()).toEqual({ id: PUBLIC_EVENT, source_id: 'src-000' });
    expect(database.one<{ n: number }>('SELECT count(*) n FROM read_state')!.n).toBe(before);
    for (const item of Object.values(PRIVATE)) expect((await inject(cookie, 'GET', `/api/events/${item.event}`)).statusCode).toBe(404);
    const ownerClaim = await inject(ownerCookie, 'GET', `/api/events/${PUBLIC_EVENT}`);
    expect(ownerClaim.body).toContain(`${MARKER}NOTE-REVISION`);
  });

  it('reads public sources without processing details, and never Mark\'s own', async () => {
    const { cookie } = await newGuest('Sources');
    const source = await inject(cookie, 'GET', '/api/sources/src-000');
    expect(source.statusCode).toBe(200);
    expect(source.body).not.toContain(MARKER);
    expect(source.json()).not.toHaveProperty('processing');
    expect((await inject(ownerCookie, 'GET', '/api/sources/src-000')).body).toContain(`${MARKER}DETAILED-NOTE`);
    expect((await inject(cookie, 'GET', `/api/sources/${FORWARDED.source}`)).statusCode).toBe(200);
    for (const item of Object.values(PRIVATE)) expect((await inject(cookie, 'GET', `/api/sources/${item.source}`)).statusCode).toBe(404);
  });

  it('sees funding rounds only as public claims report them', async () => {
    const { cookie } = await newGuest('Rounds');
    const owner = (await inject(ownerCookie, 'GET', '/api/venture/rounds')).json().rounds;
    const guest = await inject(cookie, 'GET', '/api/venture/rounds');
    expect(owner.map((round: any) => round.id).sort()).toEqual(['r1', 'r2']);
    expect(guest.body).not.toContain(MARKER);
    expect(guest.json().rounds).toHaveLength(1);
    expect(guest.json().rounds[0]).toMatchObject({ id: 'r2', event_id: PUBLIC_EVENT, refs: [`${PUBLIC_EVENT}:0`] });
  });

  it('asks about public research only, up to 20 a day, and nothing goes into Mark\'s Ask history', async () => {
    const { cookie, pass } = await newGuest('Ask');
    const history = database.one<{ n: number }>('SELECT count(*) n FROM ask_history')!.n;
    openai.calls.length = 0;
    const owner = await inject(ownerCookie, 'POST', '/api/topics/iso-topic-3/ask', { question: 'What about zephyr and the lendex treasury?' });
    expect(owner.json().results.map((hit: any) => hit.canonical_id)).toContain(PRIVATE.note.event);
    expect(database.one<{ n: number }>('SELECT count(*) n FROM ask_history')!.n).toBe(history + 1);

    openai.calls.length = 0;
    const answer = await inject(cookie, 'POST', '/api/topics/iso-topic-3/ask', { question: 'What about zephyr and the lendex treasury?' });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ mode: 'answered', asks_left: 19 });
    expect(answer.json()).not.toHaveProperty('history_id');
    expect(answer.body).not.toContain(MARKER);
    const sent = JSON.stringify(openai.calls.filter((call) => call.method === 'POST' && call.path === '/responses').map((call) => call.body));
    expect(sent).toContain('A guest Mark invited');
    expect(sent).not.toContain(MARKER);
    expect(sent).not.toContain(PRIVATE.note.event);
    expect(database.one<{ n: number }>('SELECT count(*) n FROM ask_history')!.n).toBe(history + 1);
    expect((await inject(cookie, 'POST', '/api/topics/iso-private/ask', { question: 'What is in here?' })).statusCode).toBe(404);

    for (let n = 0; n < 19; n += 1) guests.takeGuestAsk(pass.id);
    const refused = await inject(cookie, 'POST', '/api/topics/iso-topic-3/ask', { question: 'One more?' });
    expect(refused.statusCode).toBe(429);
    expect(refused.json().error).toBe('guest_ask_limit');
    expect((await inject(cookie, 'GET', '/api/auth/session')).json().guest.asks_left).toBe(0);
    expect(hermes.agentCalls).toBe(0);
  });

  it('keeps a note added a moment ago from a guest, before the lists are worked out again', async () => {
    const { cookie } = await newGuest('Fresh');
    expect((await inject(cookie, 'GET', '/api/topics')).statusCode).toBe(200);
    database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin)
      VALUES ('src-fresh-note', 'test', 'note', 'dashboard', '2031-02-01T00:00:00Z', '${MARKER}FRESH-TITLE', 'ingested')`);
    cloneEvent(PUBLIC_EVENT, 'src-fresh-note-e0', 'src-fresh-note', 'note', 'dashboard', `${MARKER}FRESH-CLAIM about Lendex.`, '2026-02-02');
    const read = (key: string) => JSON.parse(database.one<{ value: string }>('SELECT value FROM generation_meta WHERE key = ?', key)!.value);
    const organization = read('topics.organization.v2');
    organization.topics.find((topic: any) => topic.key === 'iso-topic-3').claims.push('src-fresh-note-e0:0');
    database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', 'topics.organization.v2', JSON.stringify(organization));
    for (const url of ['/api/topics', '/api/topics?tag=iso-topic-3', '/api/timeline', '/api/events/src-fresh-note-e0', '/api/sources/src-fresh-note']) {
      const response = await inject(cookie, 'GET', url);
      expect([url, response.body.includes(MARKER)]).toEqual([url, false]);
    }
    expect((await inject(ownerCookie, 'GET', '/api/topics?tag=iso-topic-3')).body).toContain(`${MARKER}FRESH-CLAIM`);
  });

  it('is signed out the moment Mark revokes the pass', async () => {
    const { cookie, pass } = await newGuest('Revoked');
    expect((await inject(cookie, 'GET', '/api/topics')).statusCode).toBe(200);
    const revoked = await inject(ownerCookie, 'POST', `/api/guest-passes/${pass.id}/revoke`, {});
    expect(revoked.json().pass.status).toBe('revoked');
    expect((await inject(cookie, 'GET', '/api/topics')).statusCode).toBe(401);
    expect((await inject(cookie, 'GET', '/api/auth/session')).json()).toMatchObject({ authenticated: false });
  });

  it('cannot open a guest session for a pass that does not exist, or turn one into Mark', async () => {
    const forged = auth.issueSession('guest', 'guest:0123456789abcdef01', 's'.repeat(48), Date.now(), 60_000, '0123456789abcdef01');
    expect((await inject(`crypto_session=${encodeURIComponent(forged)}`, 'GET', '/api/topics')).statusCode).toBe(401);
    const { cookie } = await newGuest('Shape');
    const token = decodeURIComponent(cookie.split('=')[1]);
    const [body] = token.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    delete payload.role;
    const changed = `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${token.split('.')[1]}`;
    expect((await inject(`crypto_session=${encodeURIComponent(changed)}`, 'GET', '/api/topics')).statusCode).toBe(401);
    expect(auth.verifySession(auth.issueSession('mark', 'mark', 's'.repeat(48)).replace(/^[^.]+/, Buffer.from(JSON.stringify({ ...payload, role: undefined, pass: 'abcdefgh1' })).toString('base64url')), 's'.repeat(48))).toBeNull();
  });

  it('shows Mark the passes and what guests see, never a password', async () => {
    const listed = await inject(ownerCookie, 'GET', '/api/guest-passes');
    expect(listed.statusCode).toBe(200);
    const body = listed.json();
    expect(body.available).toBe(true);
    expect(body.visibility.shown).toMatchObject({ article: 9, 'podcast via Telegram': 1 });
    expect(body.visibility.hidden).toMatchObject({ telegram: 1, pdf: 1 });
    expect(body.visibility.mixed_topics.count).toBeGreaterThanOrEqual(1);
    expect(body.visibility.mixed_topics.titles.length).toBeLessThanOrEqual(5);
    expect(listed.body).not.toMatch(/scrypt|"hash"|password/);
    expect((await inject(ownerCookie, 'POST', '/api/guest-passes/nope/revoke', {})).statusCode).toBe(404);
  });
});
