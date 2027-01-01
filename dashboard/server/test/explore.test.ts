import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The Explore page: a question, its answer from the research, the questions
 * that lead on from it, and the trail they make. The tests run on a copy of the
 * database that is emptied and given an invented law and an invented market, so
 * they mean the same on any corpus. OpenAI is a stand-in that answers what each
 * test sets; Hermes fails the test if called.
 */
vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
  generateWithHermes: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
}));

type Kind = 'look' | 'web' | 'answer' | 'compare' | 'confirm' | 'mend' | 'river' | 'ideas' | 'prep';
type Request = { kind: Kind; model: string; effort: string; instructions: string; input: string };
const requests: Request[] = [];
/** What the stand-in answers, by kind; a list is used up one by one, its last answer stays. */
const answers: Record<Kind, Array<unknown | ((request: Request) => unknown)>> = { look: [], web: [], answer: [], compare: [], confirm: [], mend: [], river: [], ideas: [], prep: [] };
let webPages: Array<{ url: string; title?: string }> = [];
let fail: Partial<Record<Kind, { status: number; code: string }>> = {};
let hold: Partial<Record<Kind, Promise<void>>> = {};

const folder = mkdtempSync(join(tmpdir(), 'explore-'));
let database: typeof import('../src/db.js');
let organization: typeof import('../src/topic-organization.js');
let trails: typeof import('../src/explore-trail.js');
let answering: typeof import('../src/explore-answer.js');
let sorting: typeof import('../src/explore-sources.js');
let timeline: typeof import('../src/timeline-events.js');
let ai: typeof import('../src/ai-client.js');
let jobs: typeof import('../src/explore-jobs.js');
let access: typeof import('../src/guest-access.js');
let pieces: typeof import('../src/prep-piece.js');
let app: import('fastify').FastifyInstance;
let ownerCookie = '';
let guestCookie = '';
const inject = (cookie: string, method: string, url: string, payload?: unknown) =>
  app.inject({ method: method as any, url, headers: { cookie, 'cf-connecting-ip': '203.0.113.7' }, ...(payload === undefined ? {} : { payload: payload as any }) });
const owner = (method: string, url: string, payload?: unknown) => inject(ownerCookie, method, url, payload);

const source = (letter: string) => `sha256:${letter.repeat(64)}`;
const FIRST = source('a'), VOTE = source('b'), SLIP = source('c'), SHOW = source('d'), BLOG = source('e'), NIGHT = source('f');
const [BILL, PASSED, RELL, LEAVES, BAN, REWARDS, HALF, NEVER, ORLO, DOUBT, OTHER] = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11'].map((day) => `2026-01-${day}-0001`);
const CLAIMS: Array<[string, string, number, string]> = [
  [BILL, FIRST, 4, 'Senator Ines Calder introduced the Harbor Act in February 2025, with a route for issuers that are not banks.'],
  [PASSED, VOTE, 4, 'The Harbor Act passed the Senate 68 to 30 in June 2025.'],
  [RELL, VOTE, 3, 'Treasury official Tomas Rell said the Harbor Act could move $900 billion of deposits.'],
  [LEAVES, SLIP, 4, 'Ines Calder said she will leave the Senate in January 2027.'],
  [BAN, SLIP, 4, 'Banks asked for a ban on interest for holders of payment coins, Marlow Dean said.'],
  [REWARDS, SLIP, 3, 'Ada Renner said Harborpay keeps paying rewards, because the Harbor Act only stops issuers.'],
  [HALF, SHOW, 4, 'Ada Renner said Harborpay keeps half of the interest on its coin and pays the rest to shops.'],
  [NEVER, SHOW, 3, 'Marlow Dean argued that holders never see the interest, because the platform keeps it.'],
  [ORLO, SHOW, 3, 'Orlo pays its holders 3% a year, said Ada Renner.'],
  [DOUBT, BLOG, 2, 'The writer doubts that customers would move deposits for 3% a year.'],
  [OTHER, NIGHT, 1, 'A trader said Tessaro quotes tokenized bonds at night.'],
];
const ref = (event: string) => `${event}:0`;
const WHO = "who is behind the harbor act, do they still have any power and whats their position?";
const ASKED = 'Who is behind the Harbor Act, what do they want, and do they still have power?';
const LOOK = { question: ASKED, topics: [1], words: ['Ines Calder', 'Tomas Rell'], trail: 'The Harbor Act' };

/** Ids as they come out for the first question: the topic's four claims by weight and newest, then what its words find. */
const PEOPLE = (change: Record<string, unknown> = {}) => ({
  bears: ['c1', 'c2', 'c3', 'c4'], points: [],
  table: {
    columns: ['Power', 'Position'],
    groups: [
      { name: 'On the way out', mark: 'less power', tone: 'down', rows: [{ name: 'Ines Calder', who: 'Senator who wrote it', cells: ['She leaves the Senate in January 2027.[c1]', 'For it. She introduced it in February 2025.[c3]'] }] },
      { name: 'Carrying it out', mark: 'deciding', tone: 'now', rows: [{ name: 'Tomas Rell', who: 'Treasury official', cells: [null, 'For it. He said it could move $900 billion of deposits.[c4]'] }] },
    ],
  },
  take: 'Ines Calder wrote it and leaves the Senate in January 2027. The Treasury carries it out.', line: 'The senator who wrote the Harbor Act is leaving, and the Treasury takes over.',
  open: 'Your sources do not say who takes over from Calder.', search: 'who replaces Ines Calder Senate Harbor Act',
  next: [{ question: 'Why did banks want to ban interest for coin holders?', claims: ['c5'] }, { question: 'Who keeps the interest on a payment coin today?', claims: [] }, { question: 'What could the Treasury still change about the Harbor Act?', claims: ['c4'] }],
  gives: { S1: 'That Calder is leaving', S2: 'How the vote went' }, names: ['Harbor Act', 'Ines Calder', 'Nobody Inc'],
  ...change,
});
const POINTS = (change: Record<string, unknown> = {}) => ({
  bears: ['c1', 'c2'], table: null,
  points: [
    { head: 'The banks wanted it banned', lines: ['They asked for a ban on interest for holders, Marlow Dean says.[c1]'] },
    { head: 'Harborpay found a way around', lines: ['It keeps paying rewards, because the law only stops issuers, says Ada Renner.[c2]'] },
  ],
  take: 'Banks fear for their deposits, and Harborpay wants to keep paying rewards.', line: 'Under the law the fight is about who may pay interest.', open: null, search: null,
  next: [{ question: 'Would customers really move their deposits for 3% a year?', claims: ['c2'] }], gives: {}, names: ['Harborpay'], ...change,
});

/** What a request is, by how its instructions open. */
const KINDS: Array<[RegExp, Kind]> = [
  [/^You help Mark go deep on a question/, 'look'], [/^You answer Mark's questions from his own crypto research/, 'answer'], [/^Some lines of an answer do not hold up/, 'mend'],
  [/^You compare texts with their sources/, 'compare'], [/^A first reader compared texts/, 'confirm'], [/^You show Mark how everything/, 'river'], [/^You suggest questions/, 'ideas'],
];
const sent = (kind: Kind) => requests.filter((request) => request.kind === kind);
/** One part of a request, by its heading. */
const part = (request: Request, heading: string) => new RegExp(`(?:^|\\n\\n)${heading}[^\\n]*\\n([\\s\\S]*?)(?=\\n\\n[A-Z][A-Z ]{3,}|$)`).exec(request.input)?.[1] ?? null;

const finished = async (id: string) => vi.waitFor(async () => {
  const job = (await owner('GET', `/api/explore/jobs/${id}`)).json();
  if (job.status === 'running') throw new Error('still running');
  return job;
}, { timeout: 5_000, interval: 2 });
/** Asks a first question and waits for its answer. */
async function started(body: Record<string, unknown> = {}) {
  const response = await owner('POST', '/api/explore/trails', { question: WHO, ...body });
  const { trail, stop, job } = response.json();
  return { trail: trail.id as string, stop: stop as string, job: await finished(job.id) };
}
/** Goes on from a stop and waits for the answer. */
async function next(trail: string, body: Record<string, unknown>) {
  const { stop, job } = (await owner('POST', `/api/explore/trails/${trail}/stops`, body)).json();
  return { stop: stop as string, job: job && await finished(job.id) };
}
const answerOf = async (trail: string, stop: string) => (await owner('GET', `/api/explore/trails/${trail}/stops/${stop}`)).json().answer;
const stopsOf = async (trail: string) => (await owner('GET', `/api/explore/trails/${trail}`)).json().trail.stops as any[];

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
    const kind: Kind = body.tools ? 'web' : KINDS.find(([opening]) => opening.test(body.instructions))?.[1] ?? 'prep';
    const request: Request = { kind, model: body.model, effort: body.reasoning.effort, instructions: body.instructions, input: body.input };
    requests.push(request);
    if (hold[kind]) await hold[kind];
    const fault = fail[kind];
    if (fault) return reply({ error: { code: fault.code, message: 'provider detail that must not be shown' } }, fault.status);
    const list = answers[kind];
    const given = list.length > 1 ? list.shift() : list[0];
    const answer = typeof given === 'function' ? given(request) : given;
    const output: any[] = [{ type: 'message', content: [{ type: 'output_text', text: typeof answer === 'string' ? answer : JSON.stringify(answer ?? {}) }] }];
    if (kind === 'web') output.unshift({ type: 'web_search_call', action: { type: 'search', sources: webPages.map((page) => ({ url: page.url })) } });
    return reply({ id: 'r', status: 'completed', output, usage: { input_tokens: 100, output_tokens: 50 } });
  }));
  database = await import('../src/db.js');
  organization = await import('../src/topic-organization.js');
  trails = await import('../src/explore-trail.js');
  answering = await import('../src/explore-answer.js');
  sorting = await import('../src/explore-sources.js');
  timeline = await import('../src/timeline-events.js');
  ai = await import('../src/ai-client.js');
  jobs = await import('../src/explore-jobs.js');
  access = await import('../src/guest-access.js');
  pieces = await import('../src/prep-piece.js');
  app = (await import('../src/index.js')).app;
  await app.ready();
  ai.openAITiming.pollMs = 1;

  const add = (id: string, title: string, released: string | null, url: string | null = null) => database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin, released_on, source_url)
    VALUES (?, 'test', 'podcast', 'dashboard', '2031-07-09T00:00:00Z', ?, 'ingested', ?, ?)`, id, title, released, url);
  add(FIRST, 'Money that moves on a Sunday', '2025-02-08');
  add(VOTE, 'The_vote on the Harbor Act.docx', '2025-06-20', 'https://shows.example/vote');
  add(SLIP, 'The Harbor Act rules slip', '2026-09-18');
  add(SHOW, 'Who keeps the interest', '2026-11-11');
  add(BLOG, 'Notes on deposits', null);
  add(NIGHT, 'Bonds after dark', '2026-10-01');
  for (const [id, from, significance, words] of CLAIMS) {
    database.run(`INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin) VALUES (?, ?, '2031-07-09T00:00:00Z', 'podcast', 'dashboard', ?, 'defi', ?, 'ingested')`, id, from, words, significance);
    database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, words);
    database.run('INSERT INTO event_evidence (event_id, source_id, fingerprint, quote) VALUES (?, ?, ?, ?)', id, from, id, `So what we heard is that ${words}`);
  }
  database.run("INSERT INTO event_dates (event_id, position, date, precision, label, sort_key, span_end) VALUES (?, 0, '2025-06', 'month', 'the vote', '2025-06-01', '2025-06-30')", PASSED);
  const topic = (key: string, title: string, events: string[]) => ({ key, category: 'defi' as const, title, dek: `${title}.`, description: '', claims: events.map(ref), created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' });
  organization.writeJson(organization.ORGANIZATION_KEY, {
    version: 2, generated_at: '2026-12-01T00:00:00Z', generated_by: 'mark', prompt_revision: 1, categories: {},
    topics: [topic('act', 'The Harbor Act lets companies that are not banks issue payment coins', [BILL, PASSED, RELL, LEAVES]), topic('interest', 'Platforms keep most of the interest on payment coins', [BAN, REWARDS, HALF, NEVER, ORLO]),
      topic('deposits', 'Few customers would move deposits for interest', [DOUBT]), topic('bonds', 'Tessaro quotes tokenized bonds at night', [OTHER]), topic('empty', 'A topic whose claims are gone', ['2025-01-01-0009'])],
  });
  const finding = (n: number, title: string, date: string, weight: 1 | 2 | 3) => ({ n, title, what: `${title}.`, category: 'policy', weight, names: [], quote: `So what we heard is that ${CLAIMS[1][3]}`, words: ['June 2025'], date, precision: 'day' as const, trust: 3 as const, known: null });
  timeline.saveRecord({ version: 1, source_id: VOTE, read_at: '2026-12-01T00:00:00Z', released_on: '2025-06-20', from: 'ai', parts: 1, failed_parts: 0, left_out: {}, findings: [finding(1, 'The Senate passes the Harbor Act', '2025-06-17', 3), finding(2, 'Meridian opens a bakery', '2025-06-18', 1)] });
  timeline.saveEvents([{ id: 'ev-vote', findings: [`${VOTE}#1`], created_at: '2026-12-01' }, { id: 'ev-bakery', findings: [`${VOTE}#2`], created_at: '2026-12-01' }]);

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

beforeEach(() => {
  for (const { id } of trails.allTrails()) trails.removeTrail('mark', id);
  database.run("DELETE FROM generation_meta WHERE key = 'explore.ideas'");
  jobs.asking.limit = new access.RateLimit(1_000, 60_000);
  requests.length = 0;
  for (const kind of Object.keys(answers) as Kind[]) answers[kind] = [];
  answers.look = [LOOK];
  answers.answer = [PEOPLE()];
  answers.compare = [{ issues: [] }];
  webPages = [];
  fail = {};
  hold = {};
});

describe('a first question', () => {
  it('is on its trail at once, answered from the claims of the topics picked, and shown before it is compared', async () => {
    let compare = () => undefined as void;
    hold.compare = new Promise((done) => { compare = done; });
    const response = await owner('POST', '/api/explore/trails', { question: WHO });
    expect(response.statusCode).toBe(200);
    const { trail, stop, job } = response.json();
    expect(trail).toMatchObject({ at: 's1', name: 'New trail', web: true, stops: [{ id: 's1', from: null, question: WHO, by: 'mark', visited: false, take: null, job: job.id }] });
    await vi.waitFor(async () => { if (!(await owner('GET', `/api/explore/jobs/${job.id}`)).json().early) throw new Error('not yet'); });
    const early = await answerOf(trail.id, stop);
    expect(early).toMatchObject({ checked: null, take: PEOPLE().take });
    compare();
    expect(await finished(job.id)).toMatchObject({ status: 'done', result: { trail: trail.id, stop: 's1' } });

    const answer = await answerOf(trail.id, stop);
    expect(answer).toMatchObject({
      checked: true, doubts: [], fixed: 0, looked_up: null, open: 'Your sources do not say who takes over from Calder.', model: 'gpt-6.2-sol', river: false, found: 0,
      counts: { claims: 4, sources: 3, since: '2025-02-08' }, topics: [{ key: 'act', title: 'The Harbor Act lets companies that are not banks issue payment coins', claims: 4 }], more_topics: 0,
      names: [{ name: 'Harbor Act', claims: 4 }, { name: 'Ines Calder', claims: 2 }], gives: { [SLIP]: 'That Calder is leaving', [VOTE]: 'How the vote went' },
    });
    expect(answer.table.groups.map((group: any) => [group.name, group.mark, group.tone, group.rows[0].name, group.rows[0].who])).toEqual([['On the way out', 'less power', 'down', 'Ines Calder', 'Senator who wrote it'], ['Carrying it out', 'deciding', 'now', 'Tomas Rell', 'Treasury official']]);
    expect(answer.table.groups[0].rows[0].cells[0]).toEqual({ text: 'She leaves the Senate in January 2027.', cites: [{ at: 38, ids: ['c1'] }], marks: [] });
    expect(answer.table.groups[1].rows[0].cells[0]).toBeNull();
    // Only what is cited is kept with the answer; everything that bears on the question is counted.
    expect(answer.items.map((item: any) => [item.id, item.claim.ref])).toEqual([['c1', ref(LEAVES)], ['c3', ref(BILL)], ['c4', ref(RELL)]]);
    expect(answer.bears).toEqual([LEAVES, BILL, RELL, PASSED].map(ref));
  });

  it('gets a wording that can be read alone, a name for its trail, and the questions that lead on', async () => {
    const { trail } = await started();
    const view = (await owner('GET', `/api/explore/trails/${trail}`)).json().trail;
    expect(view.name).toBe('The Harbor Act');
    expect(view.stops[0]).toMatchObject({ question: ASKED, asked: WHO, visited: true, take: PEOPLE().take, line: PEOPLE().line });
    expect(view.stops.slice(1).map((stop: any) => [stop.from, stop.question, stop.by, stop.visited, stop.claims])).toEqual([
      ['s1', 'Why did banks want to ban interest for coin holders?', 'site', false, 1], ['s1', 'Who keeps the interest on a payment coin today?', 'site', false, 0], ['s1', 'What could the Treasury still change about the Harbor Act?', 'site', false, 1],
    ]);
  });

  it('reads the titles first, then each source once with its claims under it', async () => {
    await started();
    const look = sent('look')[0];
    expect(look).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    // The titles are the same every time, so they open the request.
    expect(look.input.startsWith('TOPICS\n1 The Harbor Act lets companies')).toBe(true);
    expect(look.input).not.toContain('A topic whose claims are gone');
    expect(part(look, 'QUESTION')?.split('\n')[0]).toBe(WHO);
    const answer = sent('answer')[0];
    expect(answer).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    expect(part(answer, 'SOURCES')!.split('\n').slice(0, 3)).toEqual(['S1 2026-09-18 The Harbor Act rules slip', 'S2 2025-06-20 The vote on the Harbor Act', 'S3 2025-02-08 Money that moves on a Sunday']);
    expect(part(answer, 'CLAIMS')!.split('\n').slice(0, 4)).toEqual([
      `c1 S1: ${CLAIMS[3][3]}`, `c2 S2 @2025-06: ${CLAIMS[1][3]}`, `c3 S3: ${CLAIMS[0][3]}`, `c4 S2: ${CLAIMS[2][3]}`,
    ]);
    expect(part(answer, 'HIS WORDS')).toBe(WHO);
    expect(part(answer, 'QUESTION')?.split('\n')[0]).toBe(ASKED);
    expect(answer.instructions).toContain('HOW MARK WANTS IT\nAnswering: The way a colleague');
  });

  it('keeps his own words when the new wording brings in something of its own', async () => {
    for (const [question, name] of [['Who is behind the Harbor Act, and what does Priya Nadar want?', 'What Nadar wants'], ['Who is behind the Harbor Act and its 75 rules?', 'The 75 rules']]) {
      answers.look = [{ ...LOOK, question, trail: name }];
      const { trail } = await started();
      const view = (await owner('GET', `/api/explore/trails/${trail}`)).json().trail;
      expect(view.stops[0]).toMatchObject({ question: WHO, asked: null });
      // Without a usable name it goes by the first words of the question.
      expect(view.name).toBe('who is behind the harbor act, do they …');
    }
  });

  it('looks only in topics there are, and says when it does not know the day of a source', async () => {
    answers.look = [{ question: 'Is that likely?', topics: [99, 0, -1, 1.5, 'x', 3], words: [] }];
    const { job } = await started({ question: 'is that likely' });
    expect(job.status).toBe('done');
    expect(part(sent('answer')[0], 'SOURCES')).toBe('S1 day unknown Notes on deposits');
    expect(part(sent('answer')[0], 'CLAIMS')).toBe(`c1 S1: ${CLAIMS[9][3]}`);
  });

  it('may put a name right that the research has, and leaves the wording alone once there is an answer', async () => {
    answers.look = [{ question: 'Who is Ada Renner, and what does she want from the Harbor Act?', topics: [1], words: [] }];
    const { trail, stop } = await started({ question: 'who is ada rener and what does she want' });
    expect((await stopsOf(trail))[0]).toMatchObject({ question: 'Who is Ada Renner, and what does she want from the Harbor Act?', asked: 'who is ada rener and what does she want' });
    answers.look = [{ question: 'What does Ada Renner want?', topics: [1], words: [] }];
    await next(trail, { stop, again: true });
    expect((await stopsOf(trail))[0].question).toBe('Who is Ada Renner, and what does she want from the Harbor Act?');
  });

  it('says plainly when nothing in the research is anywhere near, without paying for an answer', async () => {
    answers.look = [{ question: 'Which penguins eat krill?', topics: [], words: ['penguin colonies'], trail: 'Penguins' }];
    const { trail, stop, job } = await started({ question: 'Which penguins eat krill?' });
    expect(job.status).toBe('done');
    expect(sent('answer')).toHaveLength(0);
    expect(await answerOf(trail, stop)).toMatchObject({ take: "Your sources don't say anything on this yet.", parts: [], table: null, open: 'No claim in your research comes close to this question.', search: 'Which penguins eat krill?', bears: [], items: [], checked: true });
  });

  it('asks once more when the answer cannot be read, and gives up with a reason and the question kept', async () => {
    answers.answer = ['Sorry, here is my answer in words.', PEOPLE()];
    const first = await started();
    expect(first.job.status).toBe('done');
    expect(sent('answer')).toHaveLength(2);
    expect(sent('answer')[1].input).toContain('The last answer could not be read.');

    answers.answer = [{ take: 'Too little.' }];
    const second = await started({ question: 'Who voted for the Harbor Act?' });
    expect(second.job).toMatchObject({ status: 'failed', error: { code: 'not_usable', message: 'The AI did not give an answer that could be read. Try again.' } });
    expect((await stopsOf(second.trail))[0]).toMatchObject({ visited: false, job: null });
    // Trying again answers the same stop.
    answers.answer = [PEOPLE()];
    const again = await next(second.trail, { stop: second.stop });
    expect(again).toMatchObject({ stop: second.stop, job: { status: 'done' } });
    expect((await stopsOf(second.trail))[0].visited).toBe(true);
  });

  it('says what went wrong without repeating the provider, and keeps the question', async () => {
    fail = { answer: { status: 429, code: 'insufficient_quota' } };
    const { trail, job } = await started();
    expect(job).toMatchObject({ status: 'failed', error: { code: 'ai_unavailable', message: 'The AI provider reported that the account is out of credits.' } });
    expect(JSON.stringify(job)).not.toContain('provider detail');
    expect((await stopsOf(trail))[0]).toMatchObject({ question: ASKED, visited: false });
  });
});

describe('the check of an answer', () => {
  it('writes only the lines again that do not hold up, and says how many', async () => {
    answers.answer = [POINTS({ points: [
      { head: 'The banks wanted it banned', lines: ['They asked for a ban on interest for holders, Marlow Dean says.[c1]', 'It would cost them $700 billion.[c1]'] },
      { head: 'Harborpay found a way around', lines: ['It keeps paying rewards, because the law only stops issuers, says Ada Renner.[c2]', 'It will stop doing so next year.'] },
    ] })];
    answers.look = [{ question: 'Why do banks and Harborpay fight over interest?', topics: [2], words: [], trail: 'Interest on coins' }];
    answers.mend = [{ lines: [{ line: 'p0.1', text: 'It would move deposits, they fear.[c1]' }, { line: 'p1.1', text: null }] }];
    const { trail, stop } = await started({ question: 'why do banks and harborpay fight over interest' });
    const mend = sent('mend');
    expect(mend).toHaveLength(1);
    const lines = part(mend[0], 'LINES')!.split('\n').map((line) => JSON.parse(line));
    expect(lines.map((line) => [line.line, line.text])).toEqual([['p0.1', 'It would cost them $700 billion.[c1]'], ['p1.1', 'It will stop doing so next year.']]);
    expect(lines[0].problems[0]).toContain('the figure 700 is not in the evidence');
    expect(lines[1].problems).toEqual(['This line has no id. Add the id of the evidence that says it, or give null.']);
    const answer = await answerOf(trail, stop);
    expect(answer.parts.map((part: any) => [part.head, part.lines.map((line: any) => line.text)])).toEqual([
      ['The banks wanted it banned', ['They asked for a ban on interest for holders, Marlow Dean says.', 'It would move deposits, they fear.']],
      ['Harborpay found a way around', ['It keeps paying rewards, because the law only stops issuers, says Ada Renner.']],
    ]);
    expect(answer).toMatchObject({ fixed: 2, doubts: [], checked: true });
    // Only the part that was written again is compared again.
    expect(sent('compare')).toHaveLength(2);
    expect(sent('compare')[1].input).toContain('Part 1:');
    expect(sent('compare')[1].input).not.toContain('Harborpay found a way around');
  });

  const INTEREST = { question: 'Why do banks and Harborpay fight over interest?', topics: [2], words: [], trail: 'Interest on coins' };
  const fight = async () => { answers.look = [INTEREST]; return started({ question: 'why do banks and harborpay fight over interest' }); };
  /** The two parts with ids that fit the topic's claims: c1 what Harborpay keeps, c2 the ban, c3 what Orlo pays, c4 what holders never see, c5 the rewards. */
  const FIGHT = (change: Record<string, unknown> = {}) => POINTS({
    bears: ['c2', 'c5'],
    points: [{ head: 'The banks wanted it banned', lines: ['They asked for a ban on interest for holders, Marlow Dean says.[c2]'] }, { head: 'Harborpay found a way around', lines: ['It keeps paying rewards, because the law only stops issuers, says Ada Renner.[c5]'] }],
    ...change,
  });

  it('has a line that says something else than its source written again, and compares it again', async () => {
    answers.answer = [FIGHT({ points: [{ head: 'The banks wanted it banned', lines: ['Ada Renner asked for a ban on interest for holders.[c2]'] }] })];
    answers.compare = [{ issues: [{ where: 'Part 1', says: 'Ada Renner asked for a ban', source: 'Banks asked for it, Marlow Dean said.' }] }, { issues: [] }];
    answers.confirm = [{ verdicts: [{ id: 1, because: 'someone else', right: true }] }];
    answers.mend = [{ lines: [{ line: 'p0.0', text: 'Banks asked for a ban on interest for holders, says Marlow Dean.[c2]' }] }];
    const { trail, stop } = await fight();
    expect(sent('mend')[0].input).toContain('This line says \\"Ada Renner asked for a ban\\". The evidence does not: Banks asked for it, Marlow Dean said. Say only what the evidence says, or leave it out.');
    const answer = await answerOf(trail, stop);
    expect(answer.parts[0].lines[0].text).toBe('Banks asked for a ban on interest for holders, says Marlow Dean.');
    expect(answer).toMatchObject({ fixed: 1, doubts: [], checked: true });
  });

  it('keeps a line that still does not hold up, with what is wrong beside it', async () => {
    answers.answer = [FIGHT({ points: [{ head: 'The banks wanted it banned', lines: ['They asked for a ban on interest for holders, Marlow Dean says.[c2]', 'It would cost them $700 billion.[c2]'] }] })];
    answers.mend = [{ lines: [{ line: 'p0.1', text: 'It could cost them $700 billion.[c2]' }] }];
    const { trail, stop } = await fight();
    const answer = await answerOf(trail, stop);
    expect(answer.parts[0].lines[1].text).toBe('It could cost them $700 billion.');
    expect(answer).toMatchObject({ fixed: 0, checked: true, doubts: [{ at: 'p0.1', text: 'This line gives the figure 700, which the sources it cites do not have. Check it before you use it.' }] });
    // It gets a second chance, and no third.
    expect(sent('mend')).toHaveLength(2);
    expect(JSON.parse(part(sent('mend')[1], 'LINES')!).text).toBe('It could cost them $700 billion.[c2]');
  });

  it('writes a line a second time when the first did not help', async () => {
    answers.answer = [FIGHT({ take: 'Banks fear for $700 billion.', points: [{ head: 'The banks wanted it banned', lines: ['They asked for a ban on interest for holders, Marlow Dean says.[c2]', 'It would cost them $700 billion.[c2]'] }] })];
    answers.mend = [
      { lines: [{ line: 'p0.1', text: 'It could cost them $700 billion.[c2]' }, { line: 'take', text: 'Banks fear for their deposits.' }] },
      { lines: [{ line: 'p0.1', text: 'They fear for their deposits.[c2]' }] },
    ];
    const { trail, stop } = await fight();
    expect(part(sent('mend')[1], 'LINES')!.split('\n')).toHaveLength(1);
    expect(await answerOf(trail, stop)).toMatchObject({ take: 'Banks fear for their deposits.', parts: [{ lines: [{}, { text: 'They fear for their deposits.' }] }], doubts: [], fixed: 2 });
  });

  it('gives up when nothing comes back for a line', async () => {
    answers.answer = [FIGHT({ take: 'Banks fear for $700 billion.', line: 'The fight costs $6 billion.' })];
    answers.mend = [{ lines: [] }];
    const { trail, stop } = await fight();
    expect(sent('mend')).toHaveLength(1);
    // Even then a step of the trail is never told with what does not hold up in it.
    expect(await answerOf(trail, stop)).toMatchObject({ take: 'Banks fear for $700 billion.', line: 'Banks fear for $700 billion.', fixed: 0, doubts: [{ at: 'take' }] });
  });

  it('checks the headings, the groups and the line for the trail like everything else', async () => {
    answers.answer = [FIGHT({ line: 'The fight costs $6 billion.', points: [{ head: 'Banks want $700 billion', lines: ['They asked for a ban on interest for holders, Marlow Dean says.[c2]'] }] })];
    answers.mend = [{ lines: [{ line: 'p0', text: 'Banks want a ban' }, { line: 'line', text: null }] }];
    const { trail, stop } = await fight();
    expect(part(sent('mend')[0], 'LINES')!.split('\n').map((line) => JSON.parse(line).line)).toEqual(['line', 'p0']);
    // A story line nothing is left of is told by the answer in short.
    expect(await answerOf(trail, stop)).toMatchObject({ parts: [{ head: 'Banks want a ban' }], line: FIGHT().take, fixed: 2 });
    requests.length = 0;
    answers.look = [LOOK];
    answers.answer = [PEOPLE({ table: { ...PEOPLE().table, groups: [{ ...PEOPLE().table.groups[0], name: 'The 40 senators on their way out' }] } })];
    answers.mend = [{ lines: [{ line: 'g0', text: 'On the way out' }] }];
    const second = await started();
    expect((await answerOf(second.trail, second.stop)).table.groups[0].name).toBe('On the way out');
  });

  it('tells a step of the trail with the answer in short when the step does not hold up', async () => {
    answers.answer = [FIGHT({ line: 'The fight costs $6 billion.' })];
    answers.mend = [{ lines: [{ line: 'line', text: 'The fight costs $7 billion.' }] }];
    const { trail, stop } = await fight();
    expect(await answerOf(trail, stop)).toMatchObject({ line: FIGHT().take, doubts: [], fixed: 0 });
    expect((await stopsOf(trail))[0].line).toBe(FIGHT().take);
  });

  it('says what is wrong with a line while it is still being compared', async () => {
    let release = () => undefined as void;
    hold.compare = new Promise((done) => { release = done; });
    answers.look = [INTEREST];
    answers.answer = [FIGHT({ take: 'Banks fear for $700 billion.' })];
    const { trail, stop, job } = (await owner('POST', '/api/explore/trails', { question: 'why do they fight over interest' })).json();
    await vi.waitFor(async () => { if (!(await owner('GET', `/api/explore/jobs/${job.id}`)).json().early) throw new Error('not yet'); });
    expect(await answerOf(trail.id, stop)).toMatchObject({ checked: null, doubts: [{ at: 'take', text: 'This line gives the figure 700, which the sources it cites do not have. Check it before you use it.' }] });
    release();
    await finished(job.id);
  });

  it('moves a doubt along when a line before it went', async () => {
    answers.answer = [FIGHT({ points: [{ head: 'The banks wanted it banned', lines: ['Banks have 9 lobbyists.', 'It would cost them $700 billion.[c2]'] }] })];
    answers.mend = [{ lines: [{ line: 'p0.0', text: null }] }];
    const { trail, stop } = await fight();
    const answer = await answerOf(trail, stop);
    expect(answer.parts[0].lines.map((line: any) => line.text)).toEqual(['It would cost them $700 billion.']);
    expect(answer.doubts.map((doubt: any) => doubt.at)).toEqual(['p0.0']);
    expect(answer.fixed).toBe(1);
  });

  it('says that it was not compared when that could not be done, and is still there', async () => {
    fail = { compare: { status: 500, code: 'server_error' } };
    answers.answer = [FIGHT()];
    const { trail, stop, job } = await fight();
    expect(job.status).toBe('done');
    expect(await answerOf(trail, stop)).toMatchObject({ checked: false, doubts: [], take: FIGHT().take });
  });

  it('stays as it is when writing the lines again fails', async () => {
    fail = { mend: { status: 500, code: 'server_error' } };
    answers.answer = [FIGHT({ take: 'Banks fear for $700 billion.' })];
    const { trail, stop, job } = await fight();
    expect(job.status).toBe('done');
    const answer = await answerOf(trail, stop);
    expect(answer).toMatchObject({ take: 'Banks fear for $700 billion.', fixed: 0 });
    expect(answer.doubts.map((doubt: any) => doubt.at)).toEqual(['take']);
  });

  it('shows the second model a row with its columns, and mends a cell, a name and who that is', async () => {
    answers.answer = [PEOPLE({ table: { columns: ['Power', 'Position'], groups: [{ name: 'On the way out', mark: 'less power', tone: 'down', rows: [
      { name: 'Ines Calder', who: 'Senator who wrote it', cells: ['She leaves the Senate in March 2029.[c1]', 'For it.[c3]'] }, { name: 'Rell Nadarov', who: 'Knows Priya Nadar', cells: ['Treasury official.[c4]', null] }, { name: 'Ada Renner', who: '', cells: [null, null] },
    ] }] } })];
    answers.mend = [{ lines: [{ line: 'g0.0.0', text: 'She leaves the Senate in January 2027.[c1]' }, { line: 'g0.1', text: 'Tomas Rell' }] }];
    const { trail, stop } = await started();
    const texts = sent('compare')[0].input;
    expect(texts).toContain('Group 1:\nOn the way out (less power): Ines Calder, Rell Nadarov\n');
    expect(texts).not.toContain('Ada Renner');
    expect(texts).toContain('Row 1.1:\nInes Calder\nWho that is: Senator who wrote it\nPower: She leaves the Senate in March 2029.[c1]\nPosition: For it.[c3]');
    const [group] = (await answerOf(trail, stop)).table.groups;
    expect(group.rows[0].cells[0].text).toBe('She leaves the Senate in January 2027.');
    // Who someone is cannot be told from the evidence: that goes at once, without asking for it again.
    expect(group.rows[1]).toMatchObject({ name: 'Tomas Rell', who: '' });
    expect(part(sent('mend')[0], 'LINES')!.split('\n').map((line) => JSON.parse(line).line)).toEqual(['g0.0.0', 'g0.1']);
  });

  it('leaves out what it cannot mend: a way on, a name, a source\'s part and a state that the evidence does not have', async () => {
    answers.answer = [PEOPLE({
      next: [{ question: 'What does Priya Nadar want?', claims: [] }, { question: 'And then?', claims: [] }, { question: 'Tell me more about the Harbor Act', claims: [] }, { question: ASKED, claims: [] }, { question: 'Who keeps the interest on a payment coin today?', claims: ['c9', 'c1', 'w1'] }],
      gives: { S1: 'What Priya Nadar said', S2: 'How the vote went', S9: 'Nothing' }, names: ['Priya Nadar', 'Harbor Act'], open: 'Nothing on what Priya Nadar wants.',
      table: { ...PEOPLE().table, groups: [{ ...PEOPLE().table.groups[0], mark: '51 votes', tone: 'sideways' }] },
    })];
    const { trail, stop } = await started();
    const answer = await answerOf(trail, stop);
    expect((await stopsOf(trail)).slice(1).map((item) => item.question)).toEqual(['Who keeps the interest on a payment coin today?']);
    expect(answer).toMatchObject({ names: [{ name: 'Harbor Act' }], open: null });
    expect(answer.gives).toEqual({ [VOTE]: 'How the vote went' });
    expect(answer.table.groups[0]).toMatchObject({ mark: '', tone: null });
    // A name can also lose its claims later, when a source is deleted or read again.
    const saved = trails.loadAnswer(trail, stop)!;
    expect(saved.names).toEqual(['Harbor Act']);
    trails.saveAnswer({ ...saved, names: ['Gone since', 'Harbor Act'] });
    expect((await answerOf(trail, stop)).names).toEqual([{ name: 'Harbor Act', claims: 4 }]);
  });
});

describe('an answer that is too much', () => {
  it('is cut to what a page can hold', async () => {
    const times = (count: number, make: (index: number) => unknown) => Array.from({ length: count }, (_, index) => make(index));
    answers.answer = [PEOPLE({
      points: times(12, (part) => ({ head: `Part ${'abcdefghijkl'[part as number]}`, lines: times(9, () => 'She leaves the Senate in January 2027.[c1]') })),
      table: { columns: times(7, (index) => `Column ${'abcdefg'[index as number]}`), groups: times(9, () => ({ name: 'On the way out', rows: times(20, () => ({ name: 'Ines Calder', who: '', cells: times(7, () => 'She leaves the Senate in January 2027.[c1]') })) })) },
      next: times(12, (index) => ({ question: `What would the ${'abcdefghijkl'[index as number]} side say to that?`, claims: [] })), names: ['Harbor Act', 'Ines Calder', 'Senate', 'Treasury', 'Tomas Rell', 'Ada Renner', 'Marlow Dean', 'Harborpay', 'Orlo', 'Tessaro'],
    })];
    const { trail, stop } = await started();
    const answer = await answerOf(trail, stop);
    expect([answer.parts.length, answer.parts[0].lines.length, answer.table.columns.length, answer.table.groups.length, answer.table.groups[0].rows.length, answer.table.groups[0].rows[0].cells.length, answer.names.length]).toEqual([8, 6, 4, 6, 12, 4, 8]);
    expect((await stopsOf(trail)).filter((item) => item.from === stop)).toHaveLength(5);
  });
});

describe('going on from an answer', () => {
  const INTEREST = { question: 'Why did banks want to ban interest for coin holders?', topics: [2], words: ['Harborpay'] };

  it('opens a door with the claims it was proposed with first, and tells the AI what he has learned', async () => {
    const { trail } = await started();
    const [, door] = await stopsOf(trail);
    requests.length = 0;
    answers.look = [{ ...INTEREST, question: 'Something else entirely about banks?' }];
    answers.answer = [POINTS()];
    const { stop, job } = await next(trail, { stop: door.id });
    expect(job.status).toBe('done');
    const look = sent('look')[0];
    expect(part(look, 'PATH')).toBe(`1 ${ASKED}\n  ${PEOPLE().take}`);
    expect(part(look, 'LAST ANSWER')).toContain('Ines Calder (Senator who wrote it). Power: She leaves the Senate in January 2027.');
    expect(look.instructions).not.toContain('trail: what the subject is called');
    const answer = sent('answer')[0];
    // The door was proposed with c5 of the first answer: the ban. It comes first.
    expect(part(answer, 'CLAIMS')!.split('\n')[0]).toBe(`c1 S1: ${CLAIMS.find(([id]) => id === (door.claims ? BAN : ''))?.[3]}`);
    expect(part(answer, 'ON THE TRAIL')!.split('\n')).toEqual([ASKED, 'Who keeps the interest on a payment coin today?', 'What could the Treasury still change about the Harbor Act?']);
    // A question the site proposed is whole already, so it keeps its words.
    expect((await stopsOf(trail)).find((item) => item.id === stop)).toMatchObject({ question: door.question, asked: null, by: 'site', visited: true });
    expect((await owner('GET', `/api/explore/trails/${trail}`)).json().trail.at).toBe(door.id);
  });

  it('shows an answer that is there without asking for it again', async () => {
    const { trail, stop } = await started();
    requests.length = 0;
    const response = (await owner('POST', `/api/explore/trails/${trail}/stops`, { stop })).json();
    expect(response).toMatchObject({ stop, job: null });
    expect(requests).toHaveLength(0);
    expect((await owner('POST', `/api/explore/trails/${trail}/stops`, { stop, again: true })).json().job).toMatchObject({ kind: 'answer', status: 'running' });
  });

  it('has a question answered again by the stronger model when he asks for it, lines written again included', async () => {
    const { trail, stop } = await started();
    requests.length = 0;
    answers.answer = [PEOPLE({ take: 'It cost $5 billion.' })];
    answers.mend = [{ lines: [{ line: 'take', text: 'Ines Calder wrote it.' }] }];
    const { job } = await next(trail, { stop, stronger: true });
    expect(job.status).toBe('done');
    expect([...sent('answer'), ...sent('mend')].map((request) => request.model)).toEqual(['gpt-6.2-astra', 'gpt-6.2-astra']);
    expect(sent('look')[0].model).toBe('gpt-6.2-sol');
    expect(await answerOf(trail, stop)).toMatchObject({ model: 'gpt-6.2-astra', take: 'Ines Calder wrote it.', fixed: 1 });
  });

  it('knows a question he typed before, however he wrote it, and one that is a door already', async () => {
    const { trail } = await started();
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const typed = await next(trail, { from: 's1', question: 'who KEEPS the interest on a payment coin today' });
    const stops = await stopsOf(trail);
    expect(stops.filter((stop) => /who keeps the interest/i.test(stop.question))).toHaveLength(1);
    expect(typed.stop).toBe('s3');
    requests.length = 0;
    expect((await owner('POST', `/api/explore/trails/${trail}/stops`, { from: 's1', question: 'Who keeps the interest on a payment coin today??' })).json()).toMatchObject({ stop: 's3', job: null });
    expect(requests).toHaveLength(0);
  });

  it('answers a question about words he marked from the claims behind them', async () => {
    const { trail } = await started();
    requests.length = 0;
    answers.look = [{ question: 'What did Tomas Rell base the $900 billion on?', topics: [], words: [] }];
    const passage = 'He said it could move $900 billion of deposits.';
    const { stop } = await next(trail, { from: 's1', question: 'what is that based on', passage });
    expect(part(sent('look')[0], 'PASSAGE')).toBe(passage);
    expect(part(sent('answer')[0], 'PASSAGE')).toBe(passage);
    expect(part(sent('answer')[0], 'CLAIMS')!.split('\n')[0]).toBe(`c1 S1: ${CLAIMS[2][3]}`);
    expect((await stopsOf(trail)).find((item) => item.id === stop)).toMatchObject({ question: 'What did Tomas Rell base the $900 billion on?', asked: 'what is that based on', passage });
    expect((await owner('GET', `/api/explore/trails/${trail}`)).json().trail.at).toBe(stop);
    // The same words on the same passage are the question he asked before; on other words they are a new one.
    requests.length = 0;
    const ask = async (words: string) => (await owner('POST', `/api/explore/trails/${trail}/stops`, { from: 's1', question: 'What is THAT based on?', passage: words })).json();
    expect(await ask(passage)).toMatchObject({ stop, job: null });
    expect(requests).toHaveLength(0);
    // Those from the claim behind a number, which no line has, lead to that claim.
    const other = await ask('with a route for issuers that are not banks');
    expect(other.stop).not.toBe(stop);
    await finished(other.job.id);
    expect(part(sent('answer')[0], 'CLAIMS')!.split('\n')[0]).toBe(`c1 S1: ${CLAIMS[0][3]}`);
  });

  it('finds the claim he marked on another page, before anything else', async () => {
    answers.look = [{ question: 'Why is that so?', topics: [1], words: [] }];
    await started({ question: 'why is that so', passage: 'holders never see the interest, because the platform keeps it.' });
    expect(part(sent('answer')[0], 'CLAIMS')!.split('\n')[0]).toBe(`c1 S1: ${CLAIMS[7][3]}`);
  });

  it('proposes nothing twice, and drops only doors nobody opened when a question is answered again', async () => {
    const { trail } = await started();
    const [, first] = await stopsOf(trail);
    answers.look = [INTEREST];
    answers.answer = [POINTS({ next: [{ question: ASKED, claims: [] }, { question: 'What could the Treasury still change about the Harbor Act?', claims: [] }, { question: 'Would customers really move their deposits for 3% a year?', claims: [] }] })];
    await next(trail, { stop: first.id });
    expect((await stopsOf(trail)).filter((stop) => stop.from === first.id).map((stop) => stop.question)).toEqual(['Would customers really move their deposits for 3% a year?']);
    answers.look = [LOOK];
    answers.answer = [PEOPLE({ next: [{ question: 'What happens to the Harbor Act after January 2027?', claims: [] }] })];
    await next(trail, { stop: 's1', again: true });
    const stops = (await stopsOf(trail)).filter((stop) => stop.from === 's1');
    expect(stops.map((stop) => [stop.id, stop.question])).toEqual([[first.id, first.question], ['s6', 'What happens to the Harbor Act after January 2027?']]);
  });

  it('keeps what he did while an answer was still being written', async () => {
    let release = () => undefined as void;
    hold.look = new Promise((done) => { release = done; });
    const { trail, stop, job } = (await owner('POST', '/api/explore/trails', { question: WHO })).json();
    await vi.waitFor(() => { if (!sent('look').length) throw new Error('not yet'); });
    // Pressed again and again: the same job, not a second one, and it does not count as another question.
    jobs.asking.limit = new access.RateLimit(1, 60_000);
    for (let turn = 0; turn < 3; turn++) expect((await owner('POST', `/api/explore/trails/${trail.id}/stops`, { stop })).json().job.id).toBe(job.id);
    await owner('PATCH', `/api/explore/trails/${trail.id}`, { name: 'My own name' });
    release();
    await finished(job.id);
    const view = (await owner('GET', `/api/explore/trails/${trail.id}`)).json().trail;
    expect(view.name).toBe('My own name');
    expect(view.stops[0].visited).toBe(true);
  });

  it('leaves nothing behind when the trail was deleted in the meantime', async () => {
    let release = () => undefined as void;
    hold.answer = new Promise((done) => { release = done; });
    const { trail, job } = (await owner('POST', '/api/explore/trails', { question: WHO })).json();
    await vi.waitFor(() => { if (!sent('answer').length) throw new Error('not yet'); });
    expect((await owner('DELETE', `/api/explore/trails/${trail.id}`)).json()).toEqual({ deleted: trail.id });
    release();
    expect(await finished(job.id)).toMatchObject({ status: 'failed', error: { code: 'not_found' } });
    expect(database.all("SELECT key FROM generation_meta WHERE key LIKE 'explore.%'")).toEqual([]);
  });
});

describe('the web', () => {
  const NEWS = { fact: 'Lena Forsberg takes over the committee that oversees the Harbor Act in January 2027.', date: '2026-12-14', page: 'https://news.example/forsberg', title: 'Forsberg to lead the committee' };

  it('is searched only when he asks for it, and what it brings is marked and carried along', async () => {
    const { trail, stop } = await started();
    expect(sent('web')).toHaveLength(0);
    webPages = [{ url: NEWS.page, title: NEWS.title }];
    answers.web = [{ facts: [NEWS, { fact: 'A fact from a page nobody opened, about the Harbor Act.', page: 'https://nowhere.example/x', title: 'x', date: null }] }];
    answers.answer = [PEOPLE({ open: null, search: null, points: [{ head: 'Who comes after her', lines: ['Lena Forsberg takes over the committee in January 2027.[w1]'] }] })];
    requests.length = 0;
    await next(trail, { stop, web: true });
    const web = sent('web')[0];
    expect(part(web, 'MISSING')).toBe('who replaces Ines Calder Senate Harbor Act');
    expect(web.input).toContain(`QUESTION\n${WHO}`);
    expect(web.instructions).toContain('facts: up to 12, the most useful first.');
    expect(part(sent('answer')[0], 'OUTSIDE FACTS')).toBe(`w1 2026-12-14 (${NEWS.title}): ${NEWS.fact}`);
    const answer = await answerOf(trail, stop);
    expect(answer.looked_up).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(answer).toMatchObject({ found: 1, open: null });
    expect(answer.items.at(-1)).toEqual({ id: 'w1', kind: 'web', picked: true, fact: { fact: NEWS.fact, date: NEWS.date, url: NEWS.page, title: NEWS.title, picked: true } });
    // Asked again without the web it still has what was found, and the same fact found again is there once.
    requests.length = 0;
    await next(trail, { stop, again: true });
    await next(trail, { stop, web: true });
    expect(sent('answer').map((request) => part(request, 'OUTSIDE FACTS'))).toEqual([`w1 2026-12-14 (${NEWS.title}): ${NEWS.fact}`, `w1 2026-12-14 (${NEWS.title}): ${NEWS.fact}`]);
    expect(await answerOf(trail, stop)).toMatchObject({ found: 1, looked_up: answer.looked_up });
    // The next question on the way has it too, without another search.
    requests.length = 0;
    answers.look = [{ question: 'What does Lena Forsberg want?', topics: [], words: [] }];
    answers.answer = [POINTS()];
    await next(trail, { from: stop, question: 'what does she want' });
    expect(sent('web')).toHaveLength(0);
    expect(part(sent('answer')[0], 'OUTSIDE FACTS')).toContain(NEWS.fact);
  });

  it('gets the way to a question he typed, and never the answers from his research', async () => {
    const { trail, stop } = await started();
    answers.look = [{ question: 'What does Ines Calder plan next?', topics: [], words: [] }];
    answers.answer = [POINTS()];
    answers.web = [{ facts: [] }];
    requests.length = 0;
    await next(trail, { from: stop, question: 'what does she plan next', web: true });
    expect(sent('web')[0].input).toContain(`PATH\n1 ${ASKED}\n  ${PEOPLE().take}\n\nwhat does she plan next`);
    expect(part(sent('web')[0], 'MISSING')).toBe('what does she plan next');
    expect(sent('web')[0].input).not.toContain('$900 billion');
    // A question the site wrote is whole, so it goes alone.
    requests.length = 0;
    await next(trail, { stop: 's3', web: true });
    expect(sent('web')[0].input).not.toContain('PATH');
    expect(sent('web')[0].input).toContain('QUESTION\nWho keeps the interest on a payment coin today?');
  });

  it('can be searched with a first question; when that fails, the answer from his sources still comes', async () => {
    fail = { web: { status: 500, code: 'server_error' } };
    const { trail, stop, job } = await started({ web: true });
    expect(job.status).toBe('done');
    expect(await answerOf(trail, stop)).toMatchObject({ looked_up: null, no_web: true, take: PEOPLE().take });
    fail = {};
    answers.web = [{ facts: [] }];
    await next(trail, { stop, web: true });
    const answer = await answerOf(trail, stop);
    expect(answer.no_web).toBeUndefined();
    expect(answer.looked_up).not.toBeNull();
  });
});

describe('a trail', () => {
  it('is renamed, put in order and deleted by him', async () => {
    const { trail } = await started();
    const change = (body: unknown) => owner('PATCH', `/api/explore/trails/${trail}`, body);
    expect((await change({ name: '  Who  runs the Act ' })).json().trail.name).toBe('Who runs the Act');
    expect((await change({ name: 'x' })).json()).toMatchObject({ error: 'no_name' });
    expect((await change({ at: 's2' })).json().trail.at).toBe('s2');
    // A question put aside goes with everything behind it, and he is not left standing there.
    answers.look = [{ question: 'x', topics: [2], words: [] }];
    answers.answer = [POINTS()];
    await next(trail, { stop: 's2' });
    expect((await stopsOf(trail)).map((stop) => stop.id)).toEqual(['s1', 's2', 's3', 's4', 's5']);
    await change({ at: 's5' });
    const aside = (await change({ aside: 's2' })).json().trail;
    expect(aside.stops.map((stop: any) => stop.id)).toEqual(['s1', 's3', 's4']);
    expect(aside.at).toBe('s1');
    expect((await change({ aside: 's2', on: false })).json().trail.stops).toHaveLength(5);
    expect((await change({ aside: 's1' })).statusCode).toBe(409);
    expect((await change({ at: 's99' })).json()).toMatchObject({ error: 'not_found' });
    expect((await owner('DELETE', `/api/explore/trails/${trail}`)).statusCode).toBe(200);
    expect((await owner('GET', `/api/explore/trails/${trail}`)).statusCode).toBe(404);
    expect(database.all("SELECT key FROM generation_meta WHERE key LIKE 'explore.%'")).toEqual([]);
  });

  it('stands on the start page with where he stopped and what is open, the last one first', async () => {
    const first = await started();
    const second = await started({ question: 'Who voted for it?' });
    await new Promise((done) => setTimeout(done, 3));
    await owner('PATCH', `/api/explore/trails/${first.trail}`, { at: 's1' });
    const page = (await owner('GET', '/api/explore')).json();
    expect(page.trails.map((trail: any) => trail.id)).toEqual([first.trail, second.trail]);
    expect(page.trails[0]).toMatchObject({ name: 'The Harbor Act', question: ASKED, last: ASKED, at: 's1', visited: 1, open: 3 });
    expect(page).toMatchObject({ web: true, model: 'gpt-6.2-sol', made_at: null, ideas: [] });
    await owner('PATCH', `/api/explore/trails/${first.trail}`, { aside: 's3' });
    expect((await owner('GET', '/api/explore')).json().trails[0]).toMatchObject({ id: first.trail, visited: 1, open: 2 });
    // Until there are ideas, his strongest topics stand there.
    expect(page.topics[0]).toEqual({ key: 'interest', title: 'Platforms keep most of the interest on payment coins', claims: 5, sources: 2, newest: '2026-11-11' });
  });

  it('refuses an empty question, an unknown trail and too much at once', async () => {
    expect((await owner('POST', '/api/explore/trails', { question: ' ? ' })).json()).toMatchObject({ error: 'no_question' });
    expect((await owner('POST', '/api/explore/trails/tnowhere/stops', { stop: 's1' })).statusCode).toBe(404);
    expect((await owner('GET', '/api/explore/trails/..%2f..%2fetc')).statusCode).toBe(404);
    expect((await owner('GET', '/api/explore/jobs/none')).json()).toMatchObject({ error: 'job_lost' });
    let release = () => undefined as void;
    hold.look = new Promise((done) => { release = done; });
    const running = await Promise.all(['Who voted for it?', 'Who paid for it?', 'Who wrote it down?', 'Who lost by it?'].map(async (question) => (await owner('POST', '/api/explore/trails', { question })).json().job.id));
    const refused = await owner('POST', '/api/explore/trails', { question: 'Who won by it?' });
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ error: 'busy', message: 'Explore is already working on four things. Wait for one to finish.' });
    // Nothing is written down for a question that could not be started.
    expect(trails.allTrails()).toHaveLength(4);
    release();
    await Promise.all(running.map(finished));
  });

  it('has room for 150 questions, proposed ones included', async () => {
    const { trail } = await started();
    trails.propose(trail, 's1', Array.from({ length: 200 }, (_, index) => ({ question: `What happened on day ${index}?`, begins: [] })));
    expect(trails.loadTrail(trail).stops).toHaveLength(150);
    const refused = await owner('POST', `/api/explore/trails/${trail}/stops`, { from: 's1', question: 'One more question?' });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'trail_full', message: 'This trail is very long. Start a new one from here.' });
    expect(trails.loadTrail(trail).stops).toHaveLength(150);
  });

  it('asks an AI at most twenty times a minute; looking at what is there does not count', async () => {
    const { trail, stop } = await started();
    jobs.asking.limit = new access.RateLimit(1, 60_000);
    for (let turn = 0; turn < 5; turn++) expect((await owner('POST', `/api/explore/trails/${trail}/stops`, { stop })).statusCode).toBe(200);
    expect((await owner('POST', `/api/explore/trails/${trail}/stops`, { stop: 's2' })).statusCode).toBe(200);
    const refused = await owner('POST', `/api/explore/trails/${trail}/stops`, { stop: 's3' });
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toMatchObject({ error: 'rate_limited' });
    // It is still only a door: nothing was started for it.
    expect((await stopsOf(trail)).find((item) => item.id === 's3')).toMatchObject({ visited: false, job: null });
  });

  it('is closed to guests', async () => {
    const { trail } = await started();
    for (const [method, url] of [['GET', '/api/explore'], ['POST', '/api/explore/trails'], ['GET', `/api/explore/trails/${trail}`], ['PATCH', `/api/explore/trails/${trail}`], ['DELETE', `/api/explore/trails/${trail}`], ['POST', `/api/explore/trails/${trail}/stops`],
      ['GET', `/api/explore/trails/${trail}/stops/s1`], ['GET', `/api/explore/trails/${trail}/stops/s1/sources`], ['GET', `/api/explore/trails/${trail}/prep`], ['POST', '/api/explore/jobs'], ['GET', '/api/explore/jobs/x']]) {
      expect([url, (await inject(guestCookie, method, url, method === 'GET' ? undefined : {})).statusCode]).toEqual([url, 403]);
    }
    expect(trails.allTrails()).toHaveLength(1);
  });
});

describe('where a trail starts', () => {
  it('reads the claims of the topic, the source or the event he came from first', async () => {
    const claimsOf = (start: any) => answering.claimsOfStart(start, organization.loadClaims()).map((claim) => claim.event_id);
    expect(claimsOf({ kind: 'topic', id: 'interest' })).toEqual([HALF, BAN, NEVER, ORLO, REWARDS]);
    expect(claimsOf({ kind: 'source', id: SHOW })).toEqual([HALF, NEVER, ORLO]);
    // An event has no claims of its own: those of its sources that are about it.
    expect(claimsOf({ kind: 'event', id: 'ev-vote' })).toEqual([PASSED, RELL]);
    expect(claimsOf({ kind: 'event', id: 'ev-gone' })).toEqual([]);
    expect(claimsOf(null)).toEqual([]);

    answers.look = [{ question: 'What is there to know about who keeps the interest?', topics: [], words: [], trail: 'Interest' }];
    answers.answer = [POINTS({ bears: [] })];
    await started({ question: 'Platforms keep most of the interest on payment coins', start: { kind: 'topic', id: 'interest' } });
    expect(part(sent('answer')[0], 'CLAIMS')!.split('\n').slice(0, 5).map((line) => line.replace(/^c\d+ S\d+: /, ''))).toEqual([HALF, BAN, NEVER, ORLO, REWARDS].map((id) => CLAIMS.find((claim) => claim[0] === id)![3]));
  });

  it('keeps only a start that can be one', async () => {
    for (const start of [{ kind: 'planet', id: 'x' }, { kind: 'topic' }, { kind: 'topic', id: 'x'.repeat(300) }, 'interest', null]) expect(trails.loadTrail((await started({ start })).trail).start).toBeNull();
    expect(trails.loadTrail((await started({ start: { kind: 'source', id: SHOW, title: 'x' } })).trail).start).toEqual({ kind: 'source', id: SHOW });
  });

  it('counts a name only where it is written as one', () => {
    const claims = organization.loadClaims();
    expect(answering.claimsWith('Harbor Act', claims).map((claim) => claim.event_id)).toEqual([BILL, PASSED, RELL, REWARDS]);
    expect(answering.claimsWith('harbor act', claims)).toHaveLength(4);
    expect(answering.claimsWith('Interest', claims)).toHaveLength(0);
    expect(answering.claimsWith('interest', claims).length).toBeGreaterThan(2);
    expect(answering.claimsWith('Orlo', claims)).toHaveLength(1);
    expect(answering.claimsWith('??', claims)).toEqual([]);
  });

  it('counts a person by the last name as well, and nobody else of that name', () => {
    const say = (text: string, index: number) => ({ ref: `x:${index}`, text }) as any;
    const claims = ['Ines Calder wrote the bill.', "Senator Calder's bill passed.", 'Critics of Calder left early.', 'Calder and Lind agree.', 'Tom Calder runs a bakery.', 'Calder Rowe left.', 'Mrs. Calder said so.', 'The act came late.'].map(say);
    const about = (name: string, rows = claims) => answering.claimsAbout(name, rows).map((claim: any) => Number(claim.ref.slice(2)));
    expect(about('Ines Calder')).toEqual([0, 1, 2, 3, 6]);
    expect(about('Tom Calder')).toEqual([1, 2, 3, 4, 6]);
    expect(about('Calder')).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // A last word that is also written small is no last name, and neither is one of a name in capitals.
    expect(about('Harbor Act', [...claims, say('The Harbor Act passed.', 8), say('Another Act failed.', 9), say('Act now.', 10)])).toEqual([8]);
    expect(about('HARBOR Act', [say('Act now.', 0), say('The HARBOR Act passed.', 1)])).toEqual([1]);
    expect(about('Ines Calder', [])).toEqual([]);
  });
});

describe('how the sources feed into a question', () => {
  const INTEREST = { question: 'Who keeps the interest on a payment coin?', topics: [2], words: ['Orlo'], trail: 'Interest' };
  /** Ids for sorting: what the answer counts, then the rest of the topic, then what its words find. */
  const RIVER = (request: Request, change: Record<string, unknown> = {}) => {
    const id = (event: string) => part(request, 'CLAIMS')!.split('\n').find((line) => line.endsWith(CLAIMS.find((claim) => claim[0] === event)![3]))!.split(' ')[0];
    return {
      rows: [{ name: 'Who keeps it', note: 'platforms and shops', claims: [id(HALF), id(NEVER), 'c99'] }, { name: 'Who pays it out', note: 'coins that share it', claims: [id(ORLO), id(HALF)] }, { name: 'The fight over it', note: 'banks against Priya Nadar', claims: [id(BAN), id(REWARDS)] }, { name: 'Empty', note: '', claims: [] }],
      changed: `In September 2026 the talk was about a ban.[${id(BAN)}] By November 2026 it was about who gets how much.[${id(HALF)}, ${id(NEVER)}]`,
      apart: [{ q: 'Do holders ever see the interest?', sides: [{ say: 'No', lines: [{ text: 'Marlow Dean argues that the platform keeps it.', claim: id(NEVER) }] }, { say: 'At Orlo they do', lines: [{ text: 'Orlo pays holders 3% a year, says Ada Renner.', claim: id(ORLO) }, { text: 'It pays 8% on Sundays.', claim: id(ORLO) }] }] }, { q: 'One side only?', sides: [{ say: 'Yes', lines: [{ text: 'Banks asked for a ban, says Marlow Dean.', claim: id(BAN) }] }] }],
      missing: 'Nothing says what a holder of a Harborpay coin gets.', search: 'Harborpay coin holder interest', events: [{ id: 'e1', label: 'Harbor Act passes Senate' }, { id: 'e7', label: 'Nothing' }], ...change,
    };
  };
  const sorted = async (trail: string, stop: string) => finished((await owner('POST', '/api/explore/jobs', { kind: 'river', trail, stop })).json().id);
  const view = async (trail: string, stop: string) => (await owner('GET', `/api/explore/trails/${trail}/stops/${stop}/sources`)).json();

  it('sorts every claim that bears on it once, over time, with what changed, who disagrees and what is missing', async () => {
    answers.look = [INTEREST];
    answers.answer = [POINTS({ bears: ['c1'], points: [{ head: 'Harborpay shares it', lines: ['It keeps half and pays the rest to shops, says Ada Renner.[c1]'] }], names: ['Harborpay'] })];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    expect(await view(trail, stop)).toEqual({ question: INTEREST.question, river: null });
    expect((await answerOf(trail, stop)).counts.claims).toBe(1);
    answers.river = [(request: Request) => RIVER(request)];
    const job = await sorted(trail, stop);
    expect(job).toMatchObject({ status: 'done', result: { trail, stop } });
    expect(sent('river')[0]).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    const { question, river } = await view(trail, stop);
    expect(question).toBe(INTEREST.question);
    expect(river.rows.map((row: any) => [row.name, row.note, row.claims.map((claim: any) => claim.ref)])).toEqual([
      ['Who keeps it', 'platforms and shops', [ref(HALF), ref(NEVER)]], ['Who pays it out', 'coins that share it', [ref(ORLO)]], ['The fight over it', '', [ref(BAN), ref(REWARDS)]],
    ]);
    expect(river.rows[0].claims[0]).toMatchObject({ who: 'Ada Renner', said: '2026-11-11', source: 'Who keeps the interest', source_id: SHOW });
    expect(river.counts).toEqual({ claims: 5, sources: 2 });
    // The ids it came with say what to compare it with; the page does without them, and only those claims are sent.
    expect(river.changed).toBe('In September 2026 the talk was about a ban. By November 2026 it was about who gets how much.');
    expect(sent('compare').at(-1)!.input.split('\nEVIDENCE\n')[1].split('\n').filter((line) => line.startsWith('{'))).toHaveLength(4);
    expect(sent('compare').at(-1)!.input).not.toContain('One side only?');
    // A line with a figure its claim does not have goes; a disagreement needs two sides.
    expect(river.apart).toHaveLength(1);
    expect(river.apart[0].sides.map((side: any) => [side.say, side.lines.map((line: any) => [line.text, line.claim.ref])])).toEqual([['No', [['Marlow Dean argues that the platform keeps it.', ref(NEVER)]]], ['At Orlo they do', [['Orlo pays holders 3% a year, says Ada Renner.', ref(ORLO)]]]]);
    expect(river.events).toEqual([{ date: '2025-06-17', label: 'Harbor Act passes Senate' }]);
    // The answer counts them from now on, so that both say the same number.
    expect(await answerOf(trail, stop)).toMatchObject({ river: true, counts: { claims: 5, sources: 2 } });
  });

  it('keeps every claim the answer cites, also one the sorting left out, and no longer counts what does not belong', async () => {
    answers.look = [INTEREST];
    // c1 is what Harborpay keeps, c2 the ban; the last two are only said to bear on it.
    answers.answer = [POINTS({ bears: ['c1', 'c2', 'c3', 'c4'], points: [{ head: 'Harborpay shares it', lines: ['It keeps half and pays the rest to shops, says Ada Renner.[c1]', 'Banks asked for a ban, says Marlow Dean.[c2]'] }] })];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    expect((await answerOf(trail, stop)).counts.claims).toBe(4);
    answers.river = [(request: Request) => ({ rows: [{ name: 'Who keeps it', note: 'platforms and shops', claims: RIVER(request).rows[0].claims.slice(0, 1) }] })];
    await sorted(trail, stop);
    const { river } = await view(trail, stop);
    expect(river.rows.map((row: any) => [row.name, row.claims.map((claim: any) => claim.ref)])).toEqual([['Who keeps it', [ref(HALF)]], ['Also in the answer', [ref(BAN)]]]);
    expect(river).toMatchObject({ counts: { claims: 2 }, changed: null, apart: [], missing: null, events: [] });
    expect((await answerOf(trail, stop)).counts.claims).toBe(2);
  });

  it('makes nothing up in any of its parts, and marks a day once', async () => {
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    answers.river = [(request: Request) => {
      const river = RIVER(request);
      return {
        ...river, rows: [{ ...river.rows[0], name: 'What Priya Nadar wants' }, river.rows[1]], apart: [{ ...river.apart[0], q: 'Does Priya Nadar ever see the interest?' }],
        missing: 'Nothing on what Priya Nadar wants.', events: [{ id: 'e1', label: 'Priya Nadar steps in' }, { id: 'e1', label: 'The vote' }],
      };
    }];
    await sorted(trail, stop);
    const { river } = await view(trail, stop);
    expect(river.rows.map((row: any) => row.name)).toEqual(['Also on this', 'Who pays it out', 'Also in the answer']);
    expect(river).toMatchObject({ apart: [], missing: null, events: [{ date: '2025-06-17', label: 'The Senate passes the Harbor Act' }] });
  });

  it('still opens when claims are gone since', async () => {
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    answers.river = [(request: Request) => RIVER(request)];
    await sorted(trail, stop);
    const saved = trails.loadAnswer(trail, stop)!;
    const [item] = saved.river!.apart;
    const gone = { text: 'He said so.', claim: 'gone:0' };
    trails.saveAnswer({ ...saved, river: { ...saved.river!, rows: [...saved.river!.rows, { name: 'Gone', note: '', claims: ['gone:0'] }], apart: [
      { q: 'Do holders ever see the interest?', sides: [{ ...item.sides[0], lines: [...item.sides[0].lines, gone] }, item.sides[1], { say: 'Maybe', lines: [gone] }] }, { q: 'Is one side left?', sides: [item.sides[0], { say: 'No', lines: [gone] }] },
    ] } });
    const { river } = await view(trail, stop);
    expect(river.rows).toHaveLength(3);
    expect(river.apart.map((entry: any) => entry.sides.map((side: any) => side.lines.length))).toEqual([[1, 1]]);
  });

  it('leaves out what does not say the same as its source', async () => {
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    answers.river = [(request: Request) => RIVER(request)];
    answers.compare = [{ issues: [{ where: 'What changed', says: 'By November 2026 it was about who gets how much', source: 'Nobody said when that was.' }, { where: 'Disagreement 1', says: 'Orlo pays holders 3% a year', source: 'It pays shops.' }] }];
    answers.confirm = [{ verdicts: [] }];
    await sorted(trail, stop);
    expect((await view(trail, stop)).river).toMatchObject({ changed: null, apart: [] });
  });

  it('says nothing about what changed without the claims that show it', async () => {
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    for (const changed of ['In September 2026 the talk was about a ban, and now it is not.', 'In March 2019 nobody talked about it.[c1]', 7]) {
      answers.river = [(request: Request) => RIVER(request, { changed, apart: [] })];
      await sorted(trail, stop);
      expect((await view(trail, stop)).river.changed).toBeNull();
    }
  });

  it('belongs to one answer: a new answer needs it sorted again, and one that came in between is not mixed up', async () => {
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const { trail, stop } = await started({ question: 'who keeps the interest' });
    answers.river = [(request: Request) => RIVER(request)];
    await sorted(trail, stop);
    await next(trail, { stop, again: true });
    expect((await view(trail, stop)).river).toBeNull();
    let release = () => undefined as void;
    hold.river = new Promise((done) => { release = done; });
    const job = (await owner('POST', '/api/explore/jobs', { kind: 'river', trail, stop })).json();
    // Pressed twice, it is sorted once.
    expect((await owner('POST', '/api/explore/jobs', { kind: 'river', trail, stop })).json().id).toBe(job.id);
    await vi.waitFor(() => { if (sent('river').length < 2) throw new Error('not yet'); });
    await next(trail, { stop, again: true });
    release();
    expect(await finished(job.id)).toMatchObject({ status: 'failed', error: { code: 'changed' } });
    expect((await view(trail, stop)).river).toBeNull();
  });

  it('is kept when it was sorted while the lines were still being compared', async () => {
    let release = () => undefined as void;
    hold.compare = new Promise((done) => { release = done; });
    answers.look = [INTEREST];
    answers.answer = [POINTS()];
    const { trail, stop, job } = (await owner('POST', '/api/explore/trails', { question: 'who keeps the interest' })).json();
    await vi.waitFor(async () => { if (!(await owner('GET', `/api/explore/jobs/${job.id}`)).json().early) throw new Error('not yet'); });
    answers.river = [(request: Request) => RIVER(request, { changed: null, apart: [] })];
    await sorted(trail.id, stop);
    expect((await owner('GET', `/api/explore/jobs/${job.id}`)).json().status).toBe('running');
    release();
    await finished(job.id);
    expect(await answerOf(trail.id, stop)).toMatchObject({ checked: true, river: true, counts: { claims: 5 } });
  });

  it('needs an answer and usable themes', async () => {
    fail = { answer: { status: 500, code: 'server_error' } };
    const { trail, stop } = await started();
    expect(await sorted(trail, stop)).toMatchObject({ status: 'failed', error: { code: 'no_answer' } });
    fail = {};
    await next(trail, { stop });
    answers.river = [{ rows: [{ name: 'x', claims: ['c77'] }] }];
    expect(await sorted(trail, stop)).toMatchObject({ status: 'failed', error: { code: 'not_usable' } });
    expect((await owner('POST', '/api/explore/jobs', { kind: 'nonsense' })).json()).toMatchObject({ error: 'invalid_job' });
  });
});

describe('questions to start from', () => {
  it('are written on his click from the strongest topics, counted anew, and gone once he asked them', async () => {
    // The market has four topics, two short of what a set of ideas needs.
    expect(await finished((await owner('POST', '/api/explore/jobs', { kind: 'ideas' })).json().id)).toMatchObject({ status: 'failed', error: { code: 'few_topics' } });
    const kept = organization.activeOrganizationV2()!;
    const more = (key: string, events: string[]) => ({ ...kept.topics[0], key, title: `More on ${key}`, claims: events.map(ref) });
    organization.writeJson(organization.ORGANIZATION_KEY, { ...kept, topics: [...kept.topics, more('banks', [BAN]), more('shops', [HALF])] });
    try {
      answers.ideas = [(request: Request) => {
        const number = (title: string) => Number(part(request, 'TOPICS')!.split('\n').find((line) => line.includes(title))!.split(' ')[0]);
        return { ideas: [
          { question: 'Who really keeps the interest on a payment coin?', topics: [number('Platforms keep most'), number('More on shops')] }, { question: 'What does Priya Nadar want from the Harbor Act?', topics: [number('The Harbor Act lets')] },
          { question: 'Who really keeps the interest on a payment coin?', topics: [number('More on banks')] }, { question: 'Interest', topics: [1] }, { question: 'What did the Harbor Act change for banks?', topics: [number('The Harbor Act lets'), number('More on banks'), 99] }, { question: 'What happens at night in the bond market?', topics: [99] },
        ] };
      }];
      expect(await finished((await owner('POST', '/api/explore/jobs', { kind: 'ideas' })).json().id)).toMatchObject({ status: 'done', result: { ideas: 2 } });
      expect(part(sent('ideas')[0], 'TOPICS')).toContain('(5 claims, newest 2026-11-11) Platforms keep most of the interest on payment coins');
      const page = (await owner('GET', '/api/explore')).json();
      expect(page.ideas).toEqual([{ question: 'Who really keeps the interest on a payment coin?', claims: 5, sources: 2, newest: '2026-11-11' }, { question: 'What did the Harbor Act change for banks?', claims: 5, sources: 3, newest: '2026-09-18' }]);
      expect(page.topics).toEqual([]);
      await started({ question: 'who really keeps the interest on a payment coin' });
      expect((await owner('GET', '/api/explore')).json().ideas).toHaveLength(1);
    } finally { organization.writeJson(organization.ORGANIZATION_KEY, kept); }
  });
});

describe('writing from a trail', () => {
  const choices = { topic: null, format: 'x', audience: 'payments', audience_note: '', tones: ['sharp'], goal: 'conversation' };

  it('takes what the stops he ticked rest on into Prep, in turns, with the story in the order of the trail', async () => {
    const { trail } = await started();
    answers.look = [{ question: 'Why did banks want to ban interest for coin holders?', topics: [2], words: [] }];
    answers.answer = [POINTS()];
    await next(trail, { stop: 's2' });
    const all = (await owner('GET', `/api/explore/trails/${trail}/prep`)).json();
    expect(all).toMatchObject({
      question: ASKED, trail: { id: trail, name: 'The Harbor Act', story: [PEOPLE().line, POINTS().line] }, outside: [],
      coverage: { text: 'From your trail "The Harbor Act": 2 stops, with the 4 claims that their answers rest on.', missing: null, names: [] },
    });
    // The first two of each stop are ticked; each says what it was used for.
    expect(all.connections.map((item: any) => [item.why, item.picked])).toEqual([['Ines Calder: power', true], ['The banks wanted it banned', true], ['Ines Calder: position', true], ['Tomas Rell: position', false]]);
    const one = (await owner('GET', `/api/explore/trails/${trail}/prep?stops=s2`)).json();
    expect(one).toMatchObject({ question: 'Why did banks want to ban interest for coin holders?', trail: { story: [POINTS().line] } });
    expect(one.connections).toHaveLength(2);
    // All that one search of the web can bring comes along, and Prep takes it.
    const saved = trails.loadAnswer(trail, 's2')!;
    const facts = Array.from({ length: 14 }, (_, index) => ({ fact: `Fact number ${index} about the Harbor Act and its rules.`, date: null, url: `https://news.example/${index}`, title: 'News', picked: true }));
    trails.saveAnswer({ ...saved, items: [...saved.items, ...facts.map((fact, index) => ({ id: `w${index + 1}`, kind: 'web' as const, picked: true, fact }))], parts: [{ head: 'From outside', lines: facts.map((fact, index) => ({ text: fact.fact, cites: [{ at: 10, ids: [`w${index + 1}`] }], marks: [] })) }] });
    const withFacts = (await owner('GET', `/api/explore/trails/${trail}/prep?stops=s2`)).json();
    expect(withFacts.outside).toHaveLength(12);
    expect(pieces.outsideFrom(withFacts.outside)).toHaveLength(12);
    trails.saveAnswer(saved);
    // An open question has nothing to write from.
    expect((await owner('GET', `/api/explore/trails/${trail}/prep?stops=s3`)).json()).toMatchObject({ error: 'no_stops' });

    // Prep tells the writer the steps, and the piece keeps where it came from.
    answers.prep = [{ answer: { short: 'Ines Calder wrote it and is leaving.', parts: [{ head: 'Who wrote it', text: 'Ines Calder introduced it in February 2025.[c1]' }, { head: 'What banks wanted', text: 'A ban on interest for holders.[c2]' }], open: null }, drafts: [{ about: 'She leaves', posts: ['The senator who wrote the Harbor Act is leaving.\n\nWho will defend it now?'], openings: [], tones: [] }], deeper: [], better: null, careful: [] }];
    const job = (await owner('POST', '/api/prep/jobs', { kind: 'write', drafts: 1, settings: { ...choices, question: all.question, trail: all.trail }, connections: all.connections, coverage: all.coverage, outside: [] })).json();
    const done = await vi.waitFor(async () => { const now = (await owner('GET', `/api/prep/jobs/${job.id}`)).json(); if (now.status === 'running') throw new Error('running'); return now; });
    expect(done.status).toBe('done');
    const written = sent('prep').at(-1)!;
    expect(written.input).toContain(`WHAT MARK WORKED OUT (he went through this subject step by step before he came here; the evidence for each step is below)\n1 ${PEOPLE().line}\n2 ${POINTS().line}\nThe answer holds all of it; a step about something else than its other parts gets a part of its own.`);
    const piece = (await owner('GET', `/api/workflows/${done.result.id}`)).json().revisions[0].result;
    expect(piece.settings.trail).toEqual(all.trail);
  });

  it('gives an outside fact along with where it is from', async () => {
    webPages = [{ url: 'https://news.example/f', title: 'Forsberg to lead' }];
    answers.web = [{ facts: [{ fact: 'Lena Forsberg takes over the committee in January 2027.', date: '2026-12-14', page: 'https://news.example/f', title: 'Forsberg to lead' }] }];
    answers.answer = [POINTS({ points: [{ head: 'Who comes next', lines: ['Lena Forsberg takes over the committee in January 2027.[w1]'] }] })];
    const { trail } = await started({ web: true });
    const taken = (await owner('GET', `/api/explore/trails/${trail}/prep`)).json();
    expect(taken.outside).toEqual([{ fact: 'Lena Forsberg takes over the committee in January 2027.', date: '2026-12-14', url: 'https://news.example/f', title: 'Forsberg to lead', picked: true }]);
    expect(taken.connections).toEqual([]);
    expect(taken.coverage.text).toBe('From your trail "The Harbor Act": 1 stop, with the 0 claims and 1 fact from the web that its answer rests on.');
  });
});

describe('Control center', () => {
  it('lists Explore as a job and as a page whose instruction Mark can change', async () => {
    const page = (await owner('GET', '/api/ai/connection')).json();
    expect((page.jobs ?? []).find((job: any) => job.task === 'crypto_explore')).toMatchObject({ label: 'Explore', route: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'medium' } });
    const prompts = await import('../src/prompt-controls.js');
    expect(prompts.getPromptControl('explore')).toMatchObject({ label: 'Explore', customized: false });
    prompts.savePromptControl('explore', `${prompts.getPageInstructions('explore')}\n\nAlways say it in the words of a sailor.`, 'mark');
    await started();
    expect(sent('answer')[0].instructions).toContain('Always say it in the words of a sailor.');
    prompts.restorePromptControl('explore', 'mark');
  });

  it('answers with the model picked for Explore, and the page is told which one that is', async () => {
    const { trail, stop } = await started();
    const views = async () => [(await owner('GET', '/api/explore')).json(), (await owner('GET', `/api/explore/trails/${trail}`)).json().trail].map((view) => view.model);
    expect(await views()).toEqual(['gpt-6.2-sol', 'gpt-6.2-sol']);
    const page = (await owner('GET', '/api/ai/connection')).json();
    const jobs = Object.fromEntries(page.jobs.map((job: any) => [job.task, job.route]));
    const save = async (model: string) => expect((await owner('PUT', '/api/ai/connection', { jobs: { ...jobs, crypto_explore: { via: 'openai', model, reasoning: 'medium' } } })).statusCode).toBe(200);
    await save('gpt-6.2-astra');
    try {
      expect(await views()).toEqual(['gpt-6.2-astra', 'gpt-6.2-astra']);
      requests.length = 0;
      await next(trail, { stop, again: true });
      // Only the answers: finding the claims and comparing the lines stay with the lighter model.
      expect([sent('look')[0].model, sent('answer')[0].model, sent('compare')[0].model]).toEqual(['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.2-sol']);
    } finally { await save('gpt-6.2-sol'); }
  });
});
