import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The Timeline of what happened: reading sources for events, telling the same
 * event from a similar one, choosing its date, and showing it. Runs on a copy
 * of the database that is emptied and given the made-up sources below. Every
 * source was uploaded on a day in 2031 that appears nowhere else; no request
 * may contain it. OpenAI is a stand-in that answers from `events` (what each
 * source says happened) and `sameAs` (titles that are one event).
 */
const UPLOADED = '2031-07-09';
const MARKER = 'ZZPRIVATE';
type Row = Record<string, unknown>;
const requests: Array<{ kind: 'read' | 'file'; model: string; instructions: string; input: string }> = [];
/** Rows per source title; a list of lists gives the answers in turn. */
let events: Record<string, Row[] | Row[][]> = {};
let sameAs: Array<[RegExp, RegExp]> = [];
/** Fails the next requests of a kind: 'http' for an error, 'text' for an unreadable answer. */
let failing: Array<{ kind: 'read' | 'file'; how: 'http' | 'text'; title?: string }> = [];
let holdReads: Promise<void> | null = null;
/** The next answers to a comparison, whatever was asked. */
let sayAnyway: Array<{ n: string; as: string }> | null = null;

vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
  generateWithHermes: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
}));

const lines = (input: string, from: string, to?: string) => (input.split(`${from}\n`)[1] ?? '').split(to ? `\n${to}` : '\u0000')[0].split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
function answerFor(input: string): { kind: 'read' | 'file'; body: unknown; title: string } {
  if (input.startsWith('SOURCE\n')) {
    const title = JSON.parse(input.split('\n')[1]).title as string;
    const blocks = lines(input, 'BLOCKS');
    const rows = events[title] ?? [];
    const turn = Array.isArray(rows[0]) ? ((rows as Row[][]).length > 1 ? (rows as Row[][]).shift()! : (rows as Row[][])[0]) : rows as Row[];
    return { kind: 'read', title, body: { events: turn.map(({ at, ...row }) => ({ happened: true, known: null, weight: 2, names: [], category: 'defi', words: [], date: null, precision: null,
      block: blocks.find((block: any) => block.text.includes(String(at)))?.id ?? 9_999, ...row })) } };
  }
  if (sayAnyway) return { kind: 'file', title: '', body: { same: sayAnyway } };
  const fresh = lines(input, 'NEW', 'ALREADY THERE');
  const there = lines(input, 'ALREADY THERE');
  const titleOf = new Map<string, string>([...fresh.map((row: any) => [row.n, row.title] as const), ...there.map((row: any) => [row.e, row.title] as const)]);
  const same = fresh.flatMap((row: any) => {
    const match = (row.maybe ?? []).find((id: string) => sameAs.some(([a, b]) => (a.test(row.title) && b.test(titleOf.get(id)!)) || (b.test(row.title) && a.test(titleOf.get(id)!))));
    return match ? [{ n: row.n, as: match }] : [];
  });
  return { kind: 'file', title: '', body: { same } };
}

const folder = mkdtempSync(join(tmpdir(), 'timeline-events-'));
let database: typeof import('../src/db.js');
let reading: typeof import('../src/timeline-reading.js');
let timeline: typeof import('../src/timeline-events.js');
let jobs: typeof import('../src/timeline-events-job.js');
let organization: typeof import('../src/topic-organization.js');
let guests: typeof import('../src/guest-access.js');
let app: import('fastify').FastifyInstance;
let ownerCookie = '';
let guestCookie = '';
const inject = (cookie: string, method: string, url: string, payload?: unknown) =>
  app.inject({ method: method as any, url, headers: { cookie, 'cf-connecting-ip': `203.0.113.${1 + Math.floor(Math.random() * 250)}` }, ...(payload === undefined ? {} : { payload: payload as any }) });
const owner = (method: string, url: string, payload?: unknown) => inject(ownerCookie, method, url, payload);

const SHOW = 'tl-show', ARTICLE = 'tl-article', LATER = 'tl-later', NOTE = 'tl-note', UNKNOWN = 'tl-unknown', OLD = 'tl-old';
const TEXT: Record<string, string> = {
  [SHOW]: ['# Transcript', 'Host: So late last week Harbor told everyone that attackers took $93 million out of its lending vaults, and the vaults have been closed since then.',
    'Guest: It reminds me of October 10, when nineteen billion dollars of leverage was wiped out in one night and nobody slept.',
    'Host: And next month Lendex wants to launch its card, we will see. I think the fees are too high, that is my opinion on it anyway.',
    'Guest: Back when Vantage collapsed everyone said the same thing about custody, and here we are again talking about it.'].join('\n\n'),
  [ARTICLE]: ['# Harbor loses $93 million', 'On Thursday, Harbor said that $93 million was taken from three of its vaults through a stolen admin key.',
    'The Vantage exchange filed for bankruptcy in November 2022, which is still the largest failure of its kind.',
    '#### Legal Disclosure:\n\nThis document was prepared by a research firm. The quarter ended September 30, 2025 is described in the filing of November 10, 2025.'].join('\n\n'),
  [LATER]: ['# Transcript', 'Host: Remember the Harbor hack last fall, that ninety three million that went missing from the vaults? They paid everyone back in January.',
    'Guest: And in March Lendex launched the card after all, which I did not expect to happen so soon.'].join('\n\n'),
  [NOTE]: `${MARKER} my own note: Harbor hack, $93 million gone on Thursday, I had money in there. ${MARKER} Met the Lendex founder on Monday, they closed a round of $40 million.`,
  [UNKNOWN]: 'Speaker: Last week Quarry bought a small payments company, and in 2024 Quarry had raised $12 million from its first investors in the company.',
  [OLD]: 'A stub of the imported item, without its text.',
};

beforeAll(async () => {
  const path = join(folder, 'test.db');
  copyFileSync(resolve('../data/crypto-intelligence.db'), path);
  const copy = new Database(path);
  copy.pragma('foreign_keys = OFF');
  const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'search_index_%' AND name != 'schema_migrations'").all() as Array<{ name: string }>;
  copy.transaction(() => { for (const { name } of tables) copy.prepare(`DELETE FROM "${name}"`).run(); })();
  copy.close();
  Object.assign(process.env, {
    CRYPTO_DB: path, NODE_ENV: 'test', AUTH_MODE: 'shared-password', AUTH_USERNAME: 'mark', AUTH_SESSION_SECRET: 's'.repeat(48), AUTH_COOKIE_SECURE: 'false',
    SOURCE_PROCESSING_ENABLED: 'false', INTELLIGENCE_AUTO_REFRESH_HOURS: '0', OPENAI_API_KEY: `sk-${'t'.repeat(40)}`, OPENAI_BASE_URL: 'https://openai.test/v1',
  });
  for (const name of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY_FILE', 'TURNSTILE_SECRET_KEY_FILE', 'HERMES_BASE_URL', 'OPENAI_API_KEY_FILE']) delete process.env[name];
  const auth = await import('../src/request-auth.js');
  process.env.AUTH_PASSWORD_HASH = auth.createPasswordRecord('owner-password-for-tests');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (String(url) !== 'https://openai.test/v1/responses') return reply({ id: 'r', deleted: true });
    const body = JSON.parse(init.body);
    const { kind, title, body: answer } = answerFor(body.input);
    requests.push({ kind, model: body.model, instructions: body.instructions, input: body.input });
    if (kind === 'read' && holdReads) await holdReads;
    const fault = failing.findIndex((item) => item.kind === kind && (!item.title || item.title === title));
    if (fault >= 0) {
      const [{ how }] = failing.splice(fault, 1);
      if (how === 'http') return reply({ error: { code: 'server_error', message: 'provider detail' } }, 500);
      return reply({ id: 'r', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"nothing":true}' }] }], usage: {} });
    }
    return reply({ id: 'r', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer) }] }], usage: { input_tokens: 100_000, output_tokens: 10_000 } });
  }));
  database = await import('../src/db.js');
  organization = await import('../src/topic-organization.js');
  timeline = await import('../src/timeline-events.js');
  reading = await import('../src/timeline-reading.js');
  jobs = await import('../src/timeline-events-job.js');
  guests = await import('../src/guest-access.js');
  app = (await import('../src/index.js')).app;
  await app.ready();
  organization.timing.retryPauseMs = 0;

  const add = (id: string, type: string, title: string, released: string | null, origin = 'ingested') => {
    database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin, released_on) VALUES (?, 'test', ?, 'Test channel', ?, ?, ?, ?)`, id, type, `${UPLOADED}T00:00:00Z`, title, origin, released);
    database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'source', 'content', ?, ?, ?)", id, origin, title, TEXT[id]);
  };
  add(SHOW, 'transcript', 'The Harbor episode', '2026-10-02');
  add(ARTICLE, 'article', 'The Harbor article', '2026-10-02');
  add(LATER, 'transcript', 'A look back', '2027-04-06');
  add(NOTE, 'note', `${MARKER} note`, '2026-10-03');
  add(UNKNOWN, 'transcript', 'A clip without a date', null);
  add(OLD, 'article', 'An imported item', null, 'migrated');
  database.run(`INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin) VALUES ('${UPLOADED}-0001', ?, ?, 'article', 'Test channel', 'Harbor lost money and Tidepool launched.', 'defi', 4, 'migrated')`, OLD, `${UPLOADED}T00:00:00Z`);
  const date = (position: number, on: string, precision: string, label: string, sort: string, end = sort) =>
    database.run(`INSERT INTO event_dates (event_id, position, date, precision, label, category, sort_key, span_end) VALUES ('${UPLOADED}-0001', ?, ?, ?, ?, 'event', ?, ?)`, position, on, precision, label, sort, end);
  date(0, '2026-09-20', 'day', 'Harbor vaults drained', '2026-09-20');
  date(1, '2025-01', 'quarter', 'Tidepool launches its exchange', '2025-01-01');
  database.run(`INSERT INTO event_entities (event_id, entity_type, value) VALUES ('${UPLOADED}-0001', 'protocol_or_entity', 'Harbor')`);
  database.run(`INSERT INTO event_entities (event_id, entity_type, value) VALUES ('${UPLOADED}-0001', 'protocol_or_entity', 'Tidepool')`);

  const cookie = (response: any) => String([response.headers['set-cookie']].flat()[0]).split(';')[0];
  ownerCookie = cookie(await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'mark', password: 'owner-password-for-tests', turnstileToken: '' } }));
  guestCookie = cookie(await app.inject({ method: 'POST', url: '/api/auth/guest', headers: { 'cf-connecting-ip': '198.51.100.9' }, payload: { turnstileToken: 'human' } }));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await app?.close();
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

/** What each made-up source says happened, as the AI would answer. */
const FOUND = (): typeof events => ({
  'The Harbor episode': [
    { at: 'Harbor told', title: 'Harbor loses $93 million from its vaults', what: 'Harbor said attackers took $93 million out of its lending vaults and closed them.', words: ['late last week'], date: '2026-09-25', precision: 'about', names: ['Harbor'], category: 'security_exploits', weight: 3 },
    { at: 'October 10', title: 'Leveraged bets are wiped out in one night', what: 'Nineteen billion dollars of leveraged positions were closed in a single night.', words: ['October 10'], date: '2025-10-10', precision: 'day', names: [], category: 'markets_trading', weight: 3 },
    { at: 'Lendex wants', title: 'Lendex launches its card', what: 'Lendex plans to launch its card.', happened: false, names: ['Lendex'] },
    { at: 'Vantage collapsed', title: 'Vantage exchange collapses', what: 'The Vantage exchange collapsed, and people blamed custody.', names: ['Vantage'], known: '2022-11-11', weight: 3 },
  ],
  'The Harbor article': [
    { at: 'On Thursday', title: 'Harbor hacked for $93 million through a stolen key', what: 'Harbor said $93 million was taken from three of its vaults through a stolen admin key.', words: ['On Thursday'], date: '2026-10-01', precision: 'day', names: ['Harbor'], category: 'security_exploits', weight: 3 },
    { at: 'Vantage exchange', title: 'Vantage exchange files for bankruptcy', what: 'The Vantage exchange filed for bankruptcy, the largest failure of its kind.', words: ['in November 2022'], date: '2022-11-11', precision: 'day', names: ['Vantage'], known: '2022-11-11', category: 'institutions_tradfi', weight: 3 },
  ],
  'A look back': [
    { at: 'Harbor hack', title: 'Harbor vaults hacked for $93 million', what: 'About $93 million went missing from the Harbor vaults.', words: ['last fall'], date: '2026-Q4', precision: 'quarter', names: ['Harbor'], category: 'security_exploits' },
    { at: 'paid everyone', title: 'Harbor pays its depositors back', what: 'Harbor paid back everyone who lost money in its vaults.', words: ['in January'], date: '2027-01', precision: 'month', names: ['Harbor'] },
    { at: 'Lendex launched', title: 'Lendex launches its card', what: 'Lendex launched its card, sooner than some expected.', words: ['in March'], date: '2027-03', precision: 'month', names: ['Lendex'], category: 'payments' },
  ],
  [`${MARKER} note`]: [
    { at: 'Harbor hack', title: 'Harbor hack takes $93 million', what: `${MARKER} had money in Harbor when $93 million was taken.`, words: ['on Thursday'], date: '2026-10-01', precision: 'day', names: ['Harbor'] },
    { at: 'Lendex founder', title: `Lendex closes a round of $40 million`, what: `${MARKER} Lendex closed a round of $40 million.`, words: ['on Monday'], date: '2026-09-28', precision: 'day', names: ['Lendex'], category: 'venture' },
  ],
  'A clip without a date': [
    { at: 'Last week', title: 'Quarry buys a payments company', what: 'Quarry bought a small payments company.', words: ['Last week'], date: '2026-12-15', precision: 'about', names: ['Quarry'], category: 'venture' },
    { at: 'Last week', title: 'Quarry raises $12 million', what: 'Quarry raised $12 million from its first investors.', words: ['in 2024'], date: '2024', precision: 'year', names: ['Quarry'], category: 'venture' },
  ],
});
const SAME: typeof sameAs = [[/^Harbor (?:loses|hacked|vaults|hack )/, /^Harbor (?:loses|hacked|vaults|hack )/], [/^Vantage/, /^Vantage/]];
const everything = [SHOW, ARTICLE, LATER, NOTE, UNKNOWN];

function reset() {
  database.run("DELETE FROM generation_meta WHERE key LIKE 'timeline.%'");
  database.run("DELETE FROM app_settings WHERE key LIKE 'timeline.%' OR key = 'ai.usage'");
  timeline.forgetTimelineEvents();
  guests.forgetGuestView();
  requests.length = 0;
  failing = [];
  holdReads = null;
  sayAnyway = null;
  events = FOUND();
  sameAs = SAME;
}
beforeEach(reset);
const finish = async () => { while (await jobs.processTimelineJob()) { /* until nothing is queued */ } return jobs.timelineEventsStatus() as any; };
const readAll = async (mode: 'all' | 'list' = 'all') => { jobs.queueTimelineRead('mark', mode, mode === 'list' ? everything : undefined); return finish(); };
const titles = () => timeline.eventViews().map((view) => [view.title, view.when?.date ?? null, view.when?.by ?? null, view.findings.length]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
const eventId = (pattern: RegExp) => timeline.eventViews().find((view) => pattern.test(view.title))!.id;

describe('reading a source', () => {
  it('sends the text and the release date, never the upload date or the fine print', async () => {
    await reading.readSource(ARTICLE);
    const [request] = requests;
    expect(request).toMatchObject({ kind: 'read', model: 'gpt-6.2-sol' });
    expect(request.input).toContain('CAME OUT\n2026-10-02');
    expect(request.input).not.toContain('2031');
    expect(request.input).toContain('On Thursday, Harbor said');
    expect(request.input).not.toMatch(/Legal Disclosure|November 10, 2025/);
    expect(request.instructions).toContain('MetaDAO');
    expect(request.instructions).toContain(`WHAT TO LIST\n${timeline.DEFAULT_TIMELINE_INSTRUCTION}`);
  });

  it('keeps each event with the words that date it, cut to what they support', async () => {
    const record = await reading.readSource(SHOW);
    expect(record.findings.map((item) => [item.title, item.date, item.precision, item.trust, item.known])).toEqual([
      ['Harbor loses $93 million from its vaults', '2026-09-25', 'about', 1, null],
      ['Leveraged bets are wiped out in one night', '2025-10-10', 'day', 2, null],
      ['Vantage exchange collapses', null, null, null, '2022-11-11'],
    ]);
    expect(record.findings[0].quote).toContain('late last week Harbor told everyone');
    // A plan is not something that happened.
    expect(record.left_out).toEqual({ not_happened: 1 });
    // November 2022 is all the article says, whatever day the AI knows.
    expect((await reading.readSource(ARTICLE)).findings[1]).toMatchObject({ date: '2022-11', precision: 'month', trust: 3, known: '2022-11-11' });
  });

  it('gives no date to "last week" when nobody knows when the source came out', async () => {
    expect((await reading.readSource(UNKNOWN)).findings.map((item) => [item.title, item.date])).toEqual([['Quarry buys a payments company', null], ['Quarry raises $12 million', '2024']]);
  });

  it('places news without a day about when its source came out, and marks that as an estimate', async () => {
    const news = { at: 'Harbor told', title: 'Harbor loses $93 million from its vaults', what: 'Harbor said attackers took $93 million.', names: ['Harbor'], news: true };
    const read = async (row: Row) => { events = { 'The Harbor episode': [{ ...news, ...row }] }; const [finding] = (await reading.readSource(SHOW)).findings; return [finding.date, finding.precision, finding.trust, finding.news ?? false]; };
    expect(await read({})).toEqual(['2026-09-27', 'about', 0, true]);
    // Words that only say it is recent, and a guess of the AI's own, make it no firmer.
    expect(await read({ words: ['and nobody slept'], date: '2026-09-24', precision: 'about' })).toEqual(['2026-09-24', 'about', 0, true]);
    // What the source does say wins: a day about then, a named month, or a time that was not this week.
    expect(await read({ words: ['late last week'], date: '2026-09-25', precision: 'about' })).toEqual(['2026-09-25', 'about', 1, false]);
    expect(await read({ words: ['October 10'], date: '2025-10-10', precision: 'day' })).toEqual(['2025-10-10', 'day', 2, false]);
    // Not news, no day: no date.
    expect(await read({ news: false })).toEqual([null, null, null, false]);
  });

  it('has an entry that fails a check written again once, and leaves it out if it fails again', async () => {
    const good = { at: 'October 10', title: 'Leveraged bets are wiped out in one night', what: 'Nineteen billion dollars of leveraged positions were closed in a single night.', words: ['October 10'], date: '2025-10-10', precision: 'day' };
    const cases: Array<[string, Row]> = [
      ['figures', { ...good, title: 'Leveraged bets of $21 billion are wiped out' }], ['names', { ...good, title: 'Traders on Binance are wiped out in one night' }],
      // A name that opens the title is caught through the names it lists.
      ['names', { ...good, title: 'Binance traders are wiped out in one night', names: ['Binance'] }],
      ['copied', { ...good, words: ['on the tenth of October'] }], ['today', { ...good, what: 'Nineteen billion dollars of leverage was closed, and it is still felt today.' }],
      ['block', { ...good, block: 77 }], ['category', { ...good, category: 'gossip' }], ['3 to 12 words', { ...good, title: 'Wiped out' }],
    ];
    for (const [about, bad] of cases) {
      requests.length = 0;
      events = { 'The Harbor episode': [[bad], [good]] };
      const record = await reading.readSource(SHOW);
      expect([about, requests.length, requests[1]?.input.includes('CORRECT YOUR ANSWER'), requests[1]?.input.split('CORRECT YOUR ANSWER')[1]?.includes(about)]).toEqual([about, 2, true, true]);
      expect(record.findings.map((item) => item.title)).toEqual([good.title]);
      events = { 'The Harbor episode': [[bad], [bad]] };
      expect(await reading.readSource(SHOW)).toMatchObject({ findings: [], left_out: { failed_check: 1 } });
    }
    // What the AI trips over is counted, by check.
    events = { 'The Harbor episode': [[good, { ...good, title: 'Traders on Binance lose it all in a night' }, { ...good, block: 77 }], []] };
    expect((await reading.readSource(SHOW)).corrected).toEqual({ names: 1, block: 1 });
  });

  it('understands numbers said in words and names a transcript spells by ear', () => {
    expect(reading.spokenNumbers('ninety three million, one point five billion, a hundred and forty, two and a half percent, a billion, half a billion and nineteen')).toBe('93 million, 1.5 billion, 140, 2.5 percent, 1 billion, 0.5 billion, 19');
    const heard = 'So hyper liquid passed Salana, and Palmer Lucky said the Fed was fine with it.';
    for (const name of ['Hyperliquid', 'Solana', 'Palmer Luckey', 'Federal Reserve chair of the US']) expect([name, reading.namesMissing(name, `${heard} Federal Reserve US`)]).toEqual([name, []]);
    expect(reading.namesMissing('Binance', heard)).toEqual(['Binance']);
    expect(reading.namesMissing('Fed', 'Food is good')).toEqual(['Fed']);
  });

  it('keeps the sentences about the event, not the whole passage', () => {
    const passage = 'We talked about fees for a while and nobody agreed on them. Late last week Harbor said that $93.5 million was gone. The vaults are closed and depositors are waiting for news about their money. Then we moved on to something else entirely, which was the weather in Lisbon and the food there. It was a long conversation, and it went on for another hour without a clear end to it.';
    const text = reading.excerpt(passage, ['late last week'], 'Harbor loses $93.5 million');
    expect(text).toBe('Late last week Harbor said that $93.5 million was gone. The vaults are closed and depositors are waiting for news about their money. Then we moved on to something else entirely, which was the weather in Lisbon and the food there.');
    expect(passage).toContain(text);
    // Without words that date it, the sentence that shares the most with the title.
    expect(reading.excerpt(passage, [], 'Depositors wait for news of their money')).toContain('depositors are waiting for news');
    expect(reading.excerpt('One sentence only', ['nowhere'], 'x')).toBe('One sentence only');
    // "Just" stands in the first sentence too, and inside "adjust", but only the last is about this.
    const talk = 'It is a lot older than just this one argument about the front end and who keeps the fees from it, and they will not adjust it for anyone in that group. The company got the same complaints for years on end from everyone who held the token, and nobody there ever gave them an answer that they liked, not in the forum and not on any of the calls they held about it. A vote on unification just passed at Quarry.';
    expect(reading.excerpt(talk, ['just'], 'Quarry holders pass the unification vote')).toMatch(/A vote on unification just passed at Quarry\.$/);
    expect(reading.excerpt(talk, ['just'], 'Quarry holders pass the unification vote')).not.toContain('front end');
  });

  it('refuses a date its words do not give, and keeps the event', async () => {
    events = { 'The Harbor episode': [{ at: 'Harbor told', title: 'Harbor loses $93 million from its vaults', what: 'Harbor said attackers took $93 million.', words: ['late last week'], date: '2025-02-21', precision: 'day', names: ['Harbor'] }] };
    expect((await reading.readSource(SHOW)).findings).toMatchObject([{ title: 'Harbor loses $93 million from its vaults', date: null }]);
  });

  it('reads a long source in parts and says what earlier parts already gave', async () => {
    const filler = 'Host: We talk about nothing in particular for a while and then a little longer than that. ';
    // More than two hours of talk go in one request, with room for more events than a short one.
    const [whole, ...none] = reading.partsOf(`${TEXT[SHOW]}\n\n${filler.repeat(1_450)}`);
    expect([none.length, reading.mostEvents(whole), reading.mostEvents(reading.partsOf(TEXT[SHOW])[0])]).toEqual([0, 30, 6]);
    const long = `${TEXT[SHOW]}\n\n${filler.repeat(2_000)}`;
    const [first, ...rest] = reading.partsOf(long);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest[0][0]).toEqual(first.at(-1));
    expect([first, ...rest].every((part) => part.reduce((sum, block) => sum + block.text.length, 0) <= reading.READ_LIMITS.partChars + 1_000)).toBe(true);
    database.run('UPDATE search_index SET body = ? WHERE canonical_id = ?', long, SHOW);
    try {
      const record = await reading.readSource(SHOW);
      expect(record.parts).toBe(rest.length + 1);
      expect(requests[0].input).toContain('PART 1 of 2\nLIMIT 30\nALREADY LISTED\n[]\n');
      expect(requests[1].input).toContain('ALREADY LISTED\n["Harbor loses $93 million from its vaults"');
    } finally { database.run('UPDATE search_index SET body = ? WHERE canonical_id = ?', TEXT[SHOW], SHOW); }
  });
});

describe('the same event in several sources', () => {
  it('becomes one entry, with the firmest date and every source', async () => {
    await readAll('list');
    expect(titles()).toEqual([
      // Two podcasts, an article and a note; the article's "On Thursday" is a day, "late last week" is not.
      ['Harbor hacked for $93 million through a stolen key', '2026-10-01', 'said', 4],
      ['Harbor pays its depositors back', '2027-01', 'said', 1],
      ['Lendex closes a round of $40 million', '2026-09-28', 'said', 1],
      ['Lendex launches its card', '2027-03', 'said', 1],
      ['Leveraged bets are wiped out in one night', '2025-10-10', 'said', 1],
      ['Quarry buys a payments company', null, null, 1],
      ['Quarry raises $12 million', '2024', 'said', 1],
      // The sources say November 2022; the day is what the AI knows.
      ['Vantage exchange files for bankruptcy', '2022-11-11', 'known', 2],
    ]);
    // The AI compares titles and dates; it never sees where an entry came from.
    const compare = requests.filter((request) => request.kind === 'file').map((request) => request.input).join('\n');
    expect(compare).not.toMatch(/2031|tl-|event_[0-9a-f]/);
  });

  it('shows a finer date that fits the firmest one, and lets a known day replace an estimate only when it is this news', async () => {
    const [harbor] = FOUND()['The Harbor episode'] as Row[];
    const both = async (first: Row, second: Row) => {
      reset();
      events = { ...Object.fromEntries(Object.keys(events).map((title) => [title, []])), 'The Harbor episode': [{ ...harbor, words: [], date: null, precision: null, news: true, ...first }], 'A look back': [{ ...(FOUND()['A look back'] as Row[])[0], ...second }] };
      await readAll('list');
      const [view] = timeline.eventViews();
      return [view.findings.length, view.when?.date, view.when?.by, view.when?.known_differs ?? null];
    };
    // "In September" from the later episode, and about the 27th from the one that had it as news.
    expect(await both({}, { words: ['last fall'], date: '2026-Q3', precision: 'quarter' })).toEqual([2, '2026-09-27', 'news', null]);
    // A later source that also calls it news does not move it.
    expect(await both({}, { words: [], date: null, precision: null, news: true })).toEqual([2, '2026-09-27', 'news', null]);
    expect(await both({ news: false, words: [], date: null }, { words: [], date: null, precision: null, news: true })).toEqual([2, '2027-04-01', 'news', null]);
    // A day known from elsewhere, days before the episode, is this hack; one from years before is an earlier hack.
    expect(await both({ known: '2026-09-24' }, { words: [], date: null })).toEqual([2, '2026-09-24', 'known', null]);
    expect(await both({ known: '2019-05-07' }, { words: [], date: null })).toEqual([2, '2026-09-27', 'news', '2019-05-07']);
  });

  it('joins only entries it was asked to compare, and never what happened at another time', async () => {
    // The stand-in calls everything about Harbor the same; repayment and hack are close, so that is its call. A hack in another year is not offered.
    events = {
      'The Harbor episode': [{ at: 'Harbor told', title: 'Harbor loses $93 million from its vaults', what: 'Attackers took $93 million out of the Harbor vaults.', words: ['late last week'], date: '2026-09-25', precision: 'about', names: ['Harbor'] }],
      'A look back': [{ at: 'Harbor hack', title: 'Harbor vaults hacked for $93 million', what: 'About $93 million went missing from the Harbor vaults.', words: ['last fall'], date: '2026-Q4', precision: 'quarter', names: ['Harbor'], known: '2024-02-02' }],
    };
    sameAs = [[/Harbor/, /Harbor/]];
    await readAll('list');
    expect(titles().filter(([title]) => String(title).includes('Harbor')).length).toBe(2);
  });

  it('does not take the AI\'s word for a match it was not offered', async () => {
    sayAnyway = Array.from({ length: 30 }, (_, index) => ({ n: `n${index + 2}`, as: 'n1' }));
    await readAll('list');
    // Nothing else is about one night of closed positions, so nothing was offered for it.
    expect(titles().find(([title]) => title === 'Leveraged bets are wiped out in one night')).toEqual(['Leveraged bets are wiped out in one night', '2025-10-10', 'said', 1]);
  });

  it('keeps what was read when comparing fails, and finishes the next time', async () => {
    failing = [{ kind: 'file', how: 'http' }];
    const status = await readAll('list');
    expect(status).toMatchObject({ status: 'ready', read: 5, error: expect.stringContaining('Run it again') });
    expect(status.events.unfiled).toBeGreaterThan(0);
    expect(JSON.stringify(status)).not.toContain('provider detail');
    requests.length = 0;
    expect((await readAll()).events.unfiled).toBe(0);
    // Nothing is read twice.
    expect(requests.filter((request) => request.kind === 'read')).toEqual([]);
  });

  it('brings in the imported dates, and trusts them least', async () => {
    const status = await readAll();
    expect(status.sources).toMatchObject({ read: 5, imported: 1, waiting: 0, changed: 0 });
    const views = timeline.eventViews();
    // The imported September 20 joins the hack without moving it.
    expect(views.find((view) => /stolen key/.test(view.title))).toMatchObject({ when: { date: '2026-10-01', by: 'said' }, findings: { length: 5 } });
    expect(views.find((view) => view.title === 'Tidepool launches its exchange')).toMatchObject({ when: { date: '2025-Q1', precision: 'quarter', by: 'import' } });
    // An imported day that is only the day it was captured is about that day.
    database.run("UPDATE event_dates SET date = ?, sort_key = ? WHERE position = 0", UPLOADED, UPLOADED);
    try {
      reset();
      reading.addImportedDates();
      expect(timeline.readRecords().get(OLD)!.findings.find((item) => item.title === 'Harbor vaults drained')).toMatchObject({ date: UPLOADED, precision: 'about', trust: -1 });
    } finally { database.run("UPDATE event_dates SET date = '2026-09-20', sort_key = '2026-09-20' WHERE position = 0"); }
  });

  it('lists dates that disagree for a look, and events without one', async () => {
    events['The Harbor article'] = [{ ...(FOUND()['The Harbor article'] as Row[])[0], known: '2026-08-14' }];
    const status = await readAll('list');
    expect(status.check).toEqual([expect.objectContaining({ title: 'Harbor hacked for $93 million through a stolen key', date: '2026-10-01', known: '2026-08-14' })]);
    expect(status.undated).toEqual([expect.objectContaining({ title: 'Quarry buys a payments company', date: null })]);
  });

  it('takes what a source said before out of its events when the source is read again', async () => {
    await readAll('list');
    // The article now gives its two events the other way round.
    events['The Harbor article'] = [...(FOUND()['The Harbor article'] as Row[])].reverse();
    jobs.queueTimelineRead('mark', 'list', [ARTICLE]);
    await finish();
    for (const [event, sources] of [['Harbor hacked', 4], ['Vantage', 2]] as const) {
      const view = timeline.eventViews().find((item) => item.title.startsWith(event))!;
      expect([event, view.findings.length, view.findings.filter((finding) => !finding.title.startsWith(event.split(' ')[0]))]).toEqual([event, sources, []]);
    }
  });

  it('keeps what Mark changed when the only source of an event is read again', async () => {
    await readAll('list');
    const [paid, card] = [eventId(/pays its depositors/), eventId(/launches its card/)];
    timeline.editEvent('mark', paid, { hidden: true });
    timeline.editEvent('mark', card, { date: '2027-03-09' });
    // The second time the AI tells them in other words and another order, and drops the one with his date.
    events['A look back'] = [{ at: 'paid everyone', title: 'Harbor repays the depositors of its vaults', what: 'Harbor paid back everyone who had lost money in its vaults.', words: ['in January'], date: '2027-01', precision: 'month', names: ['Harbor'] },
      (FOUND()['A look back'] as Row[])[0]];
    jobs.queueTimelineRead('mark', 'list', [LATER]);
    await finish();
    const views = timeline.eventViews();
    expect(views.find((view) => view.id === paid)).toMatchObject({ hidden: true, title: 'Harbor repays the depositors of its vaults', findings: { length: 1 } });
    expect(views.filter((view) => /repays/.test(view.title)).length).toBe(1);
    expect(views.find((view) => /stolen key/.test(view.title))!.findings.length).toBe(4);
    expect(views.some((view) => view.id === card)).toBe(false);
    // Nothing of his goes to an event that is not the same.
    expect(views.filter((view) => view.hidden || view.when?.by === 'mark').map((view) => view.id)).toEqual([paid]);
  });

  it('reads a source again when its release date changes, and replaces what it said', async () => {
    await readAll('list');
    const before = titles().length;
    database.run("UPDATE sources SET released_on = '2026-12-20' WHERE source_id = ?", UNKNOWN);
    try {
      expect((jobs.timelineEventsStatus() as any)).toMatchObject({ remaining: 1, sources: { changed: 1, waiting: 0 } });
      requests.length = 0;
      // This time the AI gives them the other way round, with one more.
      const [bought, raised] = FOUND()['A clip without a date'] as Row[];
      events['A clip without a date'] = [raised, bought, { ...bought, title: 'Quarry names its payments company', what: 'The company Quarry bought is a small payments company.', words: [], date: null, precision: null }];
      await readAll();
      expect(requests.filter((request) => request.kind === 'read').length).toBe(1);
      const quarry = () => timeline.eventViews().filter((view) => /^Quarry/.test(view.title)).map((view) => [view.title, view.when?.date ?? null, view.findings[0].what]).sort();
      expect(quarry()).toEqual([
        ['Quarry buys a payments company', '2026-12-15', 'Quarry bought a small payments company.'],
        ['Quarry names its payments company', null, 'The company Quarry bought is a small payments company.'],
        ['Quarry raises $12 million', '2024', 'Quarry raised $12 million from its first investors.'],
      ]);
      // The import came in with "all"; nothing is there twice.
      expect(titles().length).toBe(before + 2);
    } finally { database.run('UPDATE sources SET released_on = NULL WHERE source_id = ?', UNKNOWN); }
  });
});

describe('a run', () => {
  const start = (body: unknown) => owner('POST', '/api/prompt-controls/timeline/read', body);

  it('offers to read sources again after the instruction changed, and leaves them alone when it is put back', async () => {
    const instruct = (instructions: string) => owner('PUT', '/api/prompt-controls/timeline', { instructions });
    const older = () => { const status = jobs.timelineEventsStatus() as any; return [status.sources.older, status.remaining]; };
    await readAll();
    expect(older()).toEqual([0, 0]);
    try {
      expect((await instruct('List only hacks and thefts, and leave out everything else that a source says happened, however big.')).statusCode).toBe(200);
      expect(older()).toEqual([5, 5]);
      // The site itself never does that: it would cost money nobody asked it to spend.
      timeline.setTimelineLive('mark', true);
      expect(jobs.queueNewSources()).toBe(false);
      requests.length = 0;
      expect((await start({ mode: 'all' })).statusCode).toBe(202);
      expect(await finish()).toMatchObject({ read: 5, sources: { older: 0 } });
      expect(requests.filter((request) => request.kind === 'read').every((request) => request.instructions.includes('WHAT TO LIST\nList only hacks'))).toBe(true);
      expect((await owner('POST', '/api/prompt-controls/timeline/restore')).statusCode).toBe(200);
      expect(older()).toEqual([5, 5]);
      await instruct('List only hacks and thefts, and leave out everything else that a source says happened, however big.');
      expect(older()).toEqual([0, 0]);
    } finally { for (const table of ['prompt_settings', 'prompt_revisions']) database.run(`DELETE FROM ${table} WHERE page_id = 'timeline'`); }
  });

  it('estimates what is left by how long it is, at what the last long run cost', async () => {
    // A long source that had not been counted before, read on its own.
    database.run("INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin, released_on) VALUES ('tl-long', 'test', 'transcript', 'Test channel', '2031-07-09T00:00:00Z', 'A long talk', 'ingested', '2026-10-02')");
    database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES ('tl-long', 'source', 'content', 'ingested', 'A long talk', ?)", Array.from({ length: 1_000 }, (_, index) => `Speaker: This is sentence number ${index}, about the weather in Lisbon and nothing that happened there.`).join('\n\n'));
    try {
      const before = jobs.timelineEventsStatus() as any;
      const size = database.one<{ n: number }>("SELECT length(body) AS n FROM search_index WHERE canonical_id = 'tl-long'")!.n;
      expect(before.estimate).toBeCloseTo(0.85 / 262_000 * size, 1);
      jobs.queueTimelineRead('mark', 'list', ['tl-long']);
      const status = await finish();
      const read = timeline.readRecords().get('tl-long')!;
      expect(size).toBeGreaterThan(60_000);
      // Each made-up answer costs 30 cents: 100,000 tokens in and 10,000 out at Sol's price.
      expect(status.spent.dollars).toBeCloseTo(0.3 * requests.length, 2);
      jobs.queueTimelineRead('mark', 'list', [ARTICLE]);
      await finish();
      timeline.saveRecord({ ...read, instruction: 'an earlier one' });
      // A short run after it changes nothing about the rate.
      const again = jobs.timelineEventsStatus() as any;
      expect(again.sources.older).toBe(1);
      expect(again.estimate).toBeCloseTo(status.spent.dollars, 1);
    } finally {
      database.run("DELETE FROM sources WHERE source_id = 'tl-long'");
      database.run("DELETE FROM search_index WHERE canonical_id = 'tl-long'");
    }
  });

  it('reads the sources it is given, says what it cost, and lists the one that failed', async () => {
    failing = [{ kind: 'read', how: 'text', title: 'A look back' }, { kind: 'read', how: 'text', title: 'A look back' }];
    expect((await start({ mode: 'list', sources: [SHOW, LATER, SHOW] })).statusCode).toBe(202);
    const status = await finish();
    expect(status).toMatchObject({ status: 'ready', mode: 'list', listed: 2, read: 1, found: 3, failures: [{ source_id: LATER, title: 'A look back', reason: 'The AI gave no usable answer for this source.' }] });
    // Three requests of 100,000 in and 10,000 out were counted at Sol's price; the unreadable ones reported nothing.
    expect(status.spent.dollars).toBeCloseTo(status.spent.dollars, 2);
    expect(status.spent.calls).toBeGreaterThanOrEqual(3);
    // The article, the note, the undated clip and the one that failed; the imported item is taken in without a request.
    expect(status.remaining).toBe(4);
  });

  it('refuses a list it cannot read, and a second run beside the first', async () => {
    for (const body of [{}, { mode: 'some' }, { mode: 'list' }, { mode: 'list', sources: [] }, { mode: 'list', sources: [SHOW, 'gone'] }]) expect((await start(body)).statusCode).toBe(400);
    expect((await start({ mode: 'list', sources: [SHOW] })).statusCode).toBe(202);
    expect((await start({ mode: 'all' })).statusCode).toBe(409);
    // The model stays what the run started with, until it is done.
    const connection = () => owner('PUT', '/api/ai/connection', { jobs: { crypto_timeline: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'high' } } });
    expect((await connection()).statusCode).toBe(409);
    await finish();
    expect((await connection()).statusCode).toBe(200);
  });

  it('ends after two sources without any answer, keeping the rest for later', async () => {
    jobs.READ_CONCURRENCY.openai = 1;
    try {
      failing = Array.from({ length: 2 }, () => ({ kind: 'read' as const, how: 'http' as const }));
      jobs.queueTimelineRead('mark', 'list', everything);
      expect(await finish()).toMatchObject({ status: 'ready', read: 0, stopped: true, stopped_by: 'silence', failures: { length: 2 } });
      expect(requests.length).toBe(2);
    } finally { jobs.READ_CONCURRENCY.openai = 4; }
  });

  it('stops when Mark says so, once what is being read is done', async () => {
    jobs.READ_CONCURRENCY.openai = 1;
    let release = () => {};
    holdReads = new Promise<void>((done) => { release = done; });
    try {
      jobs.queueTimelineRead('mark', 'list', everything);
      const running = jobs.processTimelineJob();
      await vi.waitFor(() => expect(requests.length).toBe(1));
      expect((await owner('POST', '/api/prompt-controls/timeline/stop')).json()).toMatchObject({ stopping: true });
      release();
      await running;
      expect(jobs.timelineEventsStatus()).toMatchObject({ status: 'ready', read: 1, stopped: true, stopped_by: 'mark', events: { unfiled: 0 } });
    } finally { release(); jobs.READ_CONCURRENCY.openai = 4; }
  });

  it('reads new sources by itself only once the Timeline shows these events, and only what came in since', async () => {
    expect(jobs.queueNewSources()).toBe(false);
    await readAll('list');
    // Not even a source whose date changed, while the Timeline shows the imported dates.
    database.run("UPDATE sources SET released_on = '2026-12-20' WHERE source_id = ?", UNKNOWN);
    expect(jobs.queueNewSources()).toBe(false);
    database.run('UPDATE sources SET released_on = NULL WHERE source_id = ?', UNKNOWN);
    database.run("DELETE FROM generation_meta WHERE key = ?", `${timeline.READ_PREFIX}${LATER}`);
    timeline.forgetTimelineEvents();
    timeline.setTimelineLive('mark', true);
    // It is on, and these were here before (their upload dates are moved to say so).
    database.run("UPDATE sources SET captured_at = '2020-01-01T00:00:00Z'");
    try {
      expect(jobs.queueNewSources()).toBe(false);
      database.run("UPDATE sources SET captured_at = '2031-07-09T00:00:00Z' WHERE source_id = ?", LATER);
      expect(jobs.queueNewSources()).toBe(true);
      expect(await finish()).toMatchObject({ mode: 'auto', read: 1, status: 'ready' });
      expect(jobs.queueNewSources()).toBe(false);
    } finally { database.run("UPDATE sources SET captured_at = '2031-07-09T00:00:00Z'"); }
  });
});

describe('the Timeline', () => {
  const pins = async (cookie: string, query = '') => (await inject(cookie, 'GET', `/api/timeline${query}`)).json();
  const live = (on: boolean) => owner('POST', '/api/prompt-controls/timeline/live', { on });

  it('keeps the imported dates until Mark puts the events on it, and goes back when he takes them off', async () => {
    expect((await live(true)).statusCode).toBe(409);
    await readAll();
    const imported = await pins(ownerCookie);
    expect(imported.pins.map((pin: any) => pin.label)).toEqual(['Tidepool launches its exchange', 'Harbor vaults drained']);
    const preview = await pins(ownerCookie, '?preview=1');
    expect(preview).toMatchObject({ found: true, event_count: 8 });
    expect(preview.pins.map((pin: any) => [pin.label, pin.date, pin.precision, pin.reference_count])).toContainEqual(['Harbor hacked for $93 million through a stolen key', '2026-10-01', 'day', 5]);
    // Without a date there is no place for it.
    expect(JSON.stringify(preview.pins)).not.toContain('Quarry buys');
    expect(preview.pins.map((pin: any) => pin.sort_key)).toEqual([...preview.pins.map((pin: any) => pin.sort_key)].sort());
    expect((await live(true)).json().live.on).toBe(true);
    expect((await pins(ownerCookie)).pins).toEqual(preview.pins);
    await live(false);
    expect((await pins(ownerCookie)).pins).toEqual(imported.pins);
    expect(database.one<any>("SELECT count(*) AS n FROM event_dates")!.n).toBe(2);
  });

  it('opens an event with how its date is known and what each source says', async () => {
    await readAll();
    const window = (await owner('GET', `/api/timeline/${eventId(/stolen key/)}/dossier`)).json();
    expect(window).toMatchObject({
      found: true, event: { title: 'Harbor hacked for $93 million through a stolen key', date: '2026-10-01', reference_count: 5 },
      dated: { by: 'said', words: ['On Thursday'], source_title: 'The Harbor article', released_on: '2026-10-02', others: [] },
    });
    expect(window.sources[0]).toMatchObject({ source_id: ARTICLE, when: '2026-10-02', passage: expect.stringContaining('On Thursday, Harbor said') });
    const vantage = (await owner('GET', `/api/timeline/${eventId(/Vantage/)}/dossier`)).json();
    expect(vantage.dated).toMatchObject({ by: 'known', said: { date: '2022-11', precision: 'month' } });
    reset();
    events = { 'The Harbor episode': [{ ...(FOUND()['The Harbor episode'] as Row[])[0], words: [], date: null, precision: null, news: true }] };
    await readAll('list');
    expect((await owner('GET', `/api/timeline/${eventId(/Harbor/)}/dossier`)).json().dated).toMatchObject({ by: 'news', words: [], source_title: 'The Harbor episode', released_on: '2026-10-02' });
  });

  it('lets Mark set a date, take an event off, and undo both', async () => {
    await readAll();
    const id = eventId(/Quarry buys/);
    expect((await owner('PATCH', `/api/timeline/${id}`, { date: '2026-02-31' })).statusCode).toBe(400);
    expect((await owner('PATCH', '/api/timeline/event_gone', { hidden: true })).statusCode).toBe(404);
    expect((await owner('PATCH', `/api/timeline/${id}`, { date: '2026-12-15' })).json()).toMatchObject({ event: { date: '2026-12-15', precision: 'day' }, dated: { by: 'mark' } });
    const shown = async () => (await pins(ownerCookie, '?preview=1')).pins.some((pin: any) => pin.event_id === id);
    expect(await shown()).toBe(true);
    await owner('PATCH', `/api/timeline/${id}`, { hidden: true });
    expect(await shown()).toBe(false);
    // What he changed survives another run.
    await readAll();
    expect(await shown()).toBe(false);
    expect((jobs.timelineEventsStatus() as any).hidden).toEqual([expect.objectContaining({ id, title: 'Quarry buys a payments company' })]);
    await owner('PATCH', `/api/timeline/${id}`, { hidden: false });
    expect(await shown()).toBe(true);
    await owner('PATCH', `/api/timeline/${id}`, { date: null });
    expect(await shown()).toBe(false);
  });

  it('shows a guest nothing before that, then only what public sources say, in their words', async () => {
    events['The Harbor article'] = [{ ...(FOUND()['The Harbor article'] as Row[])[0], known: '2026-08-14' }, (FOUND()['The Harbor article'] as Row[])[1]];
    await readAll();
    const harbor = eventId(/stolen key/), round = eventId(/Lendex closes/);
    const early = await pins(guestCookie, '?preview=1');
    expect(early.pins.map((pin: any) => pin.label)).toEqual(['Tidepool launches its exchange', 'Harbor vaults drained']);
    expect((await inject(guestCookie, 'GET', `/api/timeline/${harbor}/dossier`)).statusCode).toBe(404);
    await live(true);
    const seen = await inject(guestCookie, 'GET', '/api/timeline');
    expect(seen.body).not.toContain(MARKER);
    expect(seen.json().pins.some((pin: any) => pin.event_id === round)).toBe(false);
    expect(seen.json().pins.find((pin: any) => pin.event_id === harbor).reference_count).toBe(4);
    const window = await inject(guestCookie, 'GET', `/api/timeline/${harbor}/dossier`);
    expect(window.body).not.toContain(MARKER);
    expect(window.json().sources.map((source: any) => source.source_id)).not.toContain(NOTE);
    // The date the AI has its doubts about is for Mark to look at.
    expect(window.body).not.toMatch(/known_differs|2026-08-14/);
    expect((await owner('GET', `/api/timeline/${harbor}/dossier`)).json().dated.known_differs).toBe('2026-08-14');
    expect((await inject(guestCookie, 'GET', `/api/timeline/${round}/dossier`)).statusCode).toBe(404);
    for (const [method, url] of [['GET', '/api/prompt-controls/timeline/events'], ['POST', '/api/prompt-controls/timeline/read'], ['POST', '/api/prompt-controls/timeline/live'], ['PATCH', `/api/timeline/${harbor}`]]) expect([url, (await inject(guestCookie, method, url, {})).statusCode]).toEqual([url, 403]);
    // Hidden by Mark, hidden for everyone, at once.
    await owner('PATCH', `/api/timeline/${harbor}`, { hidden: true });
    expect((await pins(guestCookie)).pins.some((pin: any) => pin.event_id === harbor)).toBe(false);
    expect((await inject(guestCookie, 'GET', `/api/timeline/${harbor}/dossier`)).statusCode).toBe(404);
  });

  it('takes the wording and the date from public sources only, when a private one knows more', async () => {
    events['The Harbor article'] = [];
    events[`${MARKER} note`] = [{ ...(FOUND()[`${MARKER} note`] as Row[])[0], weight: 3 }];
    events['The Harbor episode'] = [{ ...(FOUND()['The Harbor episode'] as Row[])[0], weight: 1 }];
    events['A look back'] = [];
    await readAll('list');
    await live(true);
    const mine = (await pins(ownerCookie)).pins.find((pin: any) => /Harbor/.test(pin.label));
    expect(mine).toMatchObject({ label: 'Harbor hack takes $93 million', date: '2026-10-01', precision: 'day' });
    const theirs = (await pins(guestCookie)).pins.find((pin: any) => /Harbor/.test(pin.label));
    expect(theirs).toMatchObject({ event_id: mine.event_id, label: 'Harbor loses $93 million from its vaults', date: '2026-09-25', precision: 'about', reference_count: 1 });
  });
});
