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
    expect(trail).toMatchObject({ at: 's1', name: WHO.slice(0, 60), stops: [{ id: 's1', from: null, question: WHO, by: 'mark', visited: false, take: null, job: job.id }] });
    await vi.waitFor(async () => { if (!(await owner('GET', `/api/explore/jobs/${job.id}`)).json().early) throw new Error('not yet'); });
    const early = await answerOf(trail.id, stop);
    expect(early).toMatchObject({ checked: null, take: PEOPLE().take });
    compare();
    expect(await finished(job.id)).toMatchObject({ status: 'done', result: { trail: trail.id, stop: 's1' } });

    const answer = await answerOf(trail.id, stop);
    expect(answer).toMatchObject({
      checked: true, doubts: [], fixed: 0, looked_up: null, open: 'Your sources do not say who takes over from Calder.', model: 'gpt-6.2-astra', river: false, found: 0,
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
    expect(answer).toMatchObject({ model: 'gpt-6.2-astra', effort: 'medium' });
    expect(part(answer, 'SOURCES')!.split('\n').slice(0, 3)).toEqual(['S1 2026-09-18 The Harbor Act rules slip', 'S2 2025-06-20 The vote on the Harbor Act', 'S3 2025-02-08 Money that moves on a Sunday']);
    expect(part(answer, 'CLAIMS')!.split('\n').slice(0, 4)).toEqual([
      `c1 S1: ${CLAIMS[3][3]}`, `c2 S2 @2025-06: ${CLAIMS[1][3]}`, `c3 S3: ${CLAIMS[0][3]}`, `c4 S2: ${CLAIMS[2][3]}`,
    ]);
    expect(part(answer, 'HIS WORDS')).toBe(WHO);
    expect(part(answer, 'QUESTION')?.split('\n')[0]).toBe(ASKED);
    expect(answer.instructions).toContain('HOW MARK WANTS IT\nAnswering: The way a colleague');
  });

  it('keeps his own words when the new wording brings in something of its own', async () => {
    answers.look = [{ ...LOOK, question: 'Who is behind the Harbor Act, and what does Priya Nadar want?', trail: 'What Nadar wants' }];
    const { trail } = await started();
    const view = (await owner('GET', `/api/explore/trails/${trail}`)).json().trail;
    expect(view.stops[0]).toMatchObject({ question: WHO, asked: null });
    expect(view.name).toBe(WHO.slice(0, 60));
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
    expect(mend[0]).toMatchObject({ model: 'gpt-6.2-astra' });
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
      { name: 'Ines Calder', who: 'Senator who wrote it', cells: ['She leaves the Senate in March 2029.[c1]', 'For it.[c3]'] }, { name: 'Rell Nadarov', who: 'Knows Priya Nadar', cells: ['Treasury official.[c4]', null] },
    ] }] } })];
    answers.mend = [{ lines: [{ line: 'g0.0.0', text: 'She leaves the Senate in January 2027.[c1]' }, { line: 'g0.1', text: 'Tomas Rell' }] }];
    const { trail, stop } = await started();
    const texts = sent('compare')[0].input;
    expect(texts).toContain('Group 1:\nOn the way out (less power): Ines Calder, Rell Nadarov');
    expect(texts).toContain('Row 1.1:\nInes Calder\nWho that is: Senator who wrote it\nPower: She leaves the Senate in March 2029.[c1]\nPosition: For it.[c3]');
    const [group] = (await answerOf(trail, stop)).table.groups;
    expect(group.rows[0].cells[0].text).toBe('She leaves the Senate in January 2027.');
    // Who someone is cannot be told from the evidence: that goes at once, without asking for it again.
    expect(group.rows[1]).toMatchObject({ name: 'Tomas Rell', who: '' });
    expect(part(sent('mend')[0], 'LINES')!.split('\n').map((line) => JSON.parse(line).line)).toEqual(['g0.0.0', 'g0.1']);
  });

  it('leaves out what it cannot mend: a way on, a name, a source\'s part and a state that the evidence does not have', async () => {
    answers.answer = [PEOPLE({
      next: [{ question: 'What does Priya Nadar want?', claims: [] }, { question: 'Tell me more', claims: [] }, { question: ASKED, claims: [] }, { question: 'Who keeps the interest on a payment coin today?', claims: ['c9', 'c1', 'w1'] }],
      gives: { S1: 'What Priya Nadar said', S2: 'How the vote went', S9: 'Nothing' }, names: ['Priya Nadar', 'Harbor Act'], open: 'Nothing on what Priya Nadar wants.',
      table: { ...PEOPLE().table, groups: [{ ...PEOPLE().table.groups[0], mark: '51 votes', tone: 'sideways' }] },
    })];
    const { trail, stop } = await started();
    const answer = await answerOf(trail, stop);
    expect((await stopsOf(trail)).slice(1).map((item) => item.question)).toEqual(['Who keeps the interest on a payment coin today?']);
    expect(answer).toMatchObject({ gives: { [VOTE]: 'How the vote went' }, names: [{ name: 'Harbor Act' }], open: null });
    expect(answer.table.groups[0]).toMatchObject({ mark: '', tone: null });
  });
});
