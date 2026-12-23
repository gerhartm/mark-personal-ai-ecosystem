import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * When a source came out, apart from when it was added here. These tests run on
 * a copy of the database that is emptied and given the records below, so they
 * mean the same on any corpus. Every source is uploaded on a day in 2031 that
 * appears nowhere else: no AI request may contain it, and no page may show it
 * as the day something was said. OpenAI is a stand-in that writes a valid
 * analysis page from the request it is sent; Hermes fails the test if called.
 */
const UPLOADED = '2031-07-09';
const NOW = Date.parse('2026-12-23T12:00:00Z');
const requests: Array<{ model: string; instructions: string; input: string }> = [];
/** Wording put into the next pages' argument, to try dates and time words the checks should catch. */
const argue: string[] = [];

vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
  generateWithHermes: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
}));

const rows = (input: string, name: string) => (input.split(`\n${name}\n`)[1] ?? '').split('\n\n')[0].split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
function page(input: string) {
  const ids = rows(input, 'CLAIMS').map((claim) => claim.id);
  const passages = rows(input, 'PASSAGES').filter((entry) => entry.passage);
  return {
    thesis: argue.shift() ?? 'Lendex and its rivals now compete on how well each one walls off the risk of its lending pools.',
    points: [
      { text: 'The hosts tie the movement of deposits to the design choices each venue makes.', claims: ids.slice(0, 1) },
      { text: 'A second source describes the same shift from another angle, which makes it a pattern.', claims: ids.slice(-1) },
    ],
    counterpoints: [],
    quotes: passages.slice(0, 2).map((entry) => ({ claim: entry.claims[0], text: entry.passage, speaker: null })),
    meaning: 'Design choices decide where capital is safe, so capital moves to the venue where its risk is easiest to price and to contain when something breaks.',
    why_it_matters: 'For investors, the design of a venue becomes an early sign of where deposits go. For builders, risk controls become a feature that wins deposits.',
    contested: 'How large the shift is, and whether it lasts beyond one cycle, is still unclear.',
    watch: ['Whether more venues adopt walled-off pools after the next stress event.'], connections: [],
  };
}

const folder = mkdtempSync(join(tmpdir(), 'release-dates-'));
let database: typeof import('../src/db.js');
let dates: typeof import('../src/release-dates.js');
let analysis: typeof import('../src/topic-analysis.js');
let jobs: typeof import('../src/topic-analysis-job.js');
let organization: typeof import('../src/topic-organization.js');
let tools: typeof import('../src/tools.js');
let app: import('fastify').FastifyInstance;
let ownerCookie = '';
const PASSWORD = 'owner-password-for-tests';

const SHOW = 'dates-show';
const ARTICLE = 'dates-article';
const UNKNOWN = 'dates-unknown';
const NOTE = 'dates-note';
const CHOPPING = 'dates-chopping';
const claim = (event: string) => `${event}:0`;
const inject = (cookie: string, method: string, url: string, payload?: unknown) =>
  app.inject({ method: method as any, url, headers: { cookie, 'cf-connecting-ip': '203.0.113.9' }, ...(payload === undefined ? {} : { payload: payload as any }) });
const owner = (method: string, url: string, payload?: unknown) => inject(ownerCookie, method, url, payload);
const stored = (id: string) => database.one<any>('SELECT released_on, released_via, released_url FROM sources WHERE source_id = ?', id);
const write = (options: { model?: string; keepOther?: boolean } = {}) =>
  analysis.writeTopicAnalysis('lendex', 'mark', { text: analysis.DEFAULT_ANALYSIS_INSTRUCTION, revision: 1 }, options);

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
  process.env.AUTH_PASSWORD_HASH = auth.createPasswordRecord(PASSWORD);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
    const reply = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url) !== 'https://openai.test/v1/responses') return reply({ id: 'r', deleted: true });
    const body = JSON.parse(init.body);
    requests.push({ model: body.model, instructions: body.instructions, input: body.input });
    return reply({ id: 'r', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(page(body.input)) }] }], usage: { input_tokens: 1, output_tokens: 1 } });
  }));
  database = await import('../src/db.js');
  dates = await import('../src/release-dates.js');
  organization = await import('../src/topic-organization.js');
  analysis = await import('../src/topic-analysis.js');
  jobs = await import('../src/topic-analysis-job.js');
  tools = await import('../src/tools.js');
  app = (await import('../src/index.js')).app;
  await app.ready();

  const addSource = (id: string, type: string, title: string) => database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin)
    VALUES (?, 'test', ?, 'Test channel', ?, ?, 'ingested')`, id, type, `${UPLOADED}T00:00:00Z`, title);
  const addClaim = (source: string, event: string, text: string, about?: [string, string, string]) => {
    database.run(`INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin)
      VALUES (?, ?, ?, 'podcast', 'Test channel', ?, 'defi', 3, 'ingested')`, event, source, `${UPLOADED}T00:00:00Z`, text);
    database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', event, text);
    database.run("INSERT INTO event_evidence (event_id, source_id, fingerprint, quote) VALUES (?, ?, ?, ?)", event, source, event, `So the deposits came in because each pool walls off its own risk, and that is what ${event} shows.`);
    if (about) database.run(`INSERT INTO event_dates (event_id, position, date, precision, label, category, sort_key, span_end) VALUES (?, 0, ?, ?, ?, 'event', ?, ?)`, event, about[0], about[1], text, about[2], about[2]);
  };
  addSource(SHOW, 'podcast', 'The Lendex episode');
  addSource(ARTICLE, 'article', 'Lendex walls off its pools');
  addSource(UNKNOWN, 'podcast', 'An episode nobody has looked up');
  addSource(NOTE, 'note', 'A private note on Lendex');
  addSource(CHOPPING, 'podcast', 'The Chopping Block on Lendex');
  addClaim(SHOW, 'show-1', 'A host says Lendex drew deposits after it walled off each pool.');
  addClaim(SHOW, 'show-2', 'A host says Lendex was attacked in the spring.', ['2026-Q2', 'quarter', '2026-04-01']);
  addClaim(ARTICLE, 'article-1', 'Lendex says its new pools cut losses.');
  addClaim(UNKNOWN, 'unknown-1', 'A guest expects more venues to copy Lendex.');
  addClaim(NOTE, 'note-1', 'A note says Lendex may raise money.');
  const topic = (key: string, title: string, events: string[]) => ({
    key, category: 'defi', title, dek: `${title} in one line.`, description: '', claims: events.map(claim), created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  });
  organization.writeJson(organization.ORGANIZATION_KEY, {
    version: 2, generated_at: '2026-12-01T00:00:00Z', generated_by: 'mark', prompt_revision: 1, categories: {},
    topics: [topic('lendex', 'Lendex walls off the risk of its pools', ['show-1', 'show-2', 'article-1', 'unknown-1']), topic('second', 'Hosts expect others to follow Lendex', ['show-1', 'unknown-1'])],
  });
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'cf-connecting-ip': '203.0.113.9' }, payload: { username: 'mark', password: PASSWORD } });
  ownerCookie = String(login.headers['set-cookie'] ?? '').split(';')[0];
  expect(login.statusCode).toBe(200);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  for (const name of ['OPENAI_API_KEY', 'OPENAI_BASE_URL']) delete process.env[name];
  await app?.close();
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('reading a release date', () => {
  it('takes a day, a month or a year, and refuses anything else', () => {
    for (const good of ['2024-09-13', '2024-09', '2016', '2026-12-24']) expect(dates.parseReleaseDate(good, NOW)).toBe(good);
    for (const bad of ['', 'yesterday', '13/09/2024', '2024-9-13', '2024-02-31', '2024-13', '1999', '2026-12-26', '2027', `${UPLOADED}`]) {
      expect(() => dates.parseReleaseDate(bad, NOW), bad).toThrow(dates.ReleaseDateError);
    }
  });
});

describe('saving release dates', () => {
  it('saves many at once, all or none, and says what changed', async () => {
    const good = { source_id: SHOW, released_on: '2024-09-13', released_via: 'Apple Podcasts', released_url: 'https://podcasts.apple.com/us/podcast/x' };
    for (const [body, status] of [
      [{ sources: [good, { source_id: ARTICLE, released_on: 'last week' }] }, 400],
      [{ sources: [good, { source_id: 'not-here', released_on: '2024-09-13' }] }, 404],
      [{ sources: [good, good] }, 400],
      [{ sources: [{ ...good, released_url: 'javascript:alert(1)' }] }, 400],
      [{ sources: [] }, 400], [{}, 400],
    ] as const) expect([body, (await owner('PUT', '/api/sources/release-dates', body)).statusCode]).toEqual([body, status]);
    expect(stored(SHOW).released_on).toBeNull();

    const saved = await owner('PUT', '/api/sources/release-dates', { sources: [good, { source_id: ARTICLE, released_on: '2026-10', released_via: 'the article' }] });
    expect(saved.json()).toEqual({ saved: 2, unchanged: 0 });
    expect(stored(SHOW)).toEqual({ released_on: '2024-09-13', released_via: 'Apple Podcasts', released_url: good.released_url });
    expect((await owner('PUT', '/api/sources/release-dates', { sources: [good] })).json()).toEqual({ saved: 0, unchanged: 1 });
    expect(database.all("SELECT target FROM audit_log WHERE action = 'source.release_date' ORDER BY target")).toEqual([{ target: ARTICLE }, { target: SHOW }]);
  });

  it("lets Mark change or clear one source's date, and nobody else", async () => {
    const url = `/api/sources/${ARTICLE}/release-date`;
    expect((await owner('PUT', url, { released_on: '2026-10-02' })).json()).toEqual({ released_on: '2026-10-02', released_via: 'Mark', released_url: null });
    expect((await owner('PUT', url, { released_on: '2031-01-01' })).json().message).toMatch(/in the future/);
    expect((await owner('PUT', url, { released_on: '' })).json().released_on).toBeNull();
    expect((await owner('PUT', url, { released_on: '2026-10' })).statusCode).toBe(200);
    expect((await owner('PUT', '/api/sources/not-here/release-date', { released_on: '2026-10' })).statusCode).toBe(404);
    expect((await inject('', 'PUT', url, { released_on: '2020' })).statusCode).toBe(401);
    expect(stored(ARTICLE).released_on).toBe('2026-10');
  });
});

describe('what an AI job is told about dates', () => {
  it('gives every job when a claim was said and what date it is about, never the upload date', async () => {
    const topic = organization.activeOrganizationV2()!.topics[0];
    const claims = organization.loadClaims({ refs: topic.claims, withEvidence: true });
    expect(Object.fromEntries(claims.map((row) => [row.event_id, dates.claimDates(row)]))).toEqual({
      'show-1': { said: '2024-09-13', about: null }, 'show-2': { said: '2024-09-13', about: '2026-Q2' },
      'article-1': { said: '2026-10', about: null }, 'unknown-1': { said: null, about: null },
    });
    const { titleInput } = await import('../src/topic-titles.js');
    const { checkInput } = await import('../src/topic-merge.js');
    const { buildAskContext, buildTopicAskContext } = await import('../src/ask-context.js');
    const { eventRecord, buildStudioContext } = await import('../src/studio.js');
    const { choppingBlockSources } = await import('../src/creator-material.js');
    const prompts: Record<string, string> = {
      analysis: analysis.analysisPrompt(analysis.analysisInput(topic, organization.activeOrganizationV2()!), NOW),
      titles: titleInput([{ alias: 't1', topic, claims }]),
      duplicates: checkInput(['t1'], () => topic, () => claims),
      ask: (await buildAskContext('What did the hosts say about Lendex?', [SHOW, UNKNOWN])).input,
      topicAsk: (await buildTopicAskContext({ question: 'Why?', highlight: '', surrounding: '', history: [], topic: { title: topic.title, dek: topic.dek, events: claims.map((row) => ({ id: row.event_id, title: row.text, snippet: row.text })) } })).input,
      savedWork: JSON.stringify([eventRecord('show-1'), eventRecord('unknown-1')]),
      bots: JSON.stringify(choppingBlockSources()),
    };
    const prep = async (sources: string[]) => (await buildStudioContext({ template_type: 'speaking_prep', focus: 'Lendex pools', date_from: null, date_to: null, writing_lens: 'mark', source_ids: sources })).prompt;
    Object.assign(prompts, { prep: await prep([]), prepFromSources: await prep([SHOW, UNKNOWN]) });
    for (const [name, prompt] of Object.entries(prompts)) expect([name, prompt.includes('2031')]).toEqual([name, false]);
    expect(prompts.bots).toBe(JSON.stringify([{ source_id: CHOPPING, title: 'The Chopping Block on Lendex', said: '' }]));
    for (const name of ['analysis', 'titles', 'duplicates', 'ask', 'topicAsk', 'savedWork', 'prep', 'prepFromSources']) expect([name, prompts[name].includes('"said":"2024-09-13"')]).toEqual([name, true]);
    expect(prompts.analysis.startsWith('TODAY\n2026-12-23\n\nTOPIC\n')).toBe(true);
    expect(prompts.ask).toContain('Today is ');
  });

  it('dates a source card by its release date, and leaves it empty when that is not known', async () => {
    const { sourceCard } = await import('../src/workflows.js');
    const id = `sha256:${'7'.repeat(64)}`;
    database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin) VALUES (?, 'test', 'podcast', ?, 'Uploaded late', 'ingested')`, id, `${UPLOADED}T00:00:00Z`);
    expect(sourceCard(id)).toMatchObject({ id, kind: 'source', when: '' });
    dates.setReleaseDate('mark', id, { released_on: '2024-09-13' }, NOW);
    expect(sourceCard(id)).toMatchObject({ when: '2024-09-13' });
    expect(sourceCard('show-1')).toMatchObject({ when: '2024-09-13' });
    expect(sourceCard('unknown-1')).toMatchObject({ when: '' });
  });
});

describe('dates in an analysis page', () => {
  const support = 'said 2024-09-13 about 2026-Q2 and the passage says it launched on October 29, 2024';
  it('accepts a date the evidence gives, as precisely as it gives it', () => {
    for (const good of ['In September 2024 he said so.', 'On September 13, 2024 he said so.', 'It launched on Oct. 29, 2024.', 'It launched in October 2024.', 'No date here, in May or later.']) {
      expect([good, analysis.inventedDates(good, support)]).toEqual([good, []]);
    }
    expect(analysis.inventedDates('On September 14, 2024 and in December 2026 he said so.', support)).toEqual(['September 14, 2024', 'December 2026']);
  });
  it('spots wording that means something else later, but not ordinary wording', () => {
    for (const bad of ['Tokens are down this year.', 'It ships next quarter.', 'He said so last week.']) expect([bad, analysis.driftingTime(bad)]).not.toEqual([bad, null]);
    for (const good of ['Over the next year, more venues will copy it.', 'In the last quarter of 2026 it grew.', 'A year later it grew.']) expect([good, analysis.driftingTime(good)]).toEqual([good, null]);
  });
  it('leaves out a development or a link that gives a date nobody gave, or a drifting time', () => {
    const active = organization.activeOrganizationV2()!;
    const input = analysis.analysisInput(active.topics[0], active);
    const fine = 'Whether more venues adopt walled-off pools after the next stress event.';
    const link = (text: string) => ({ topic: 'second', relation: 'context', text });
    const check = (watch: string[], connections: unknown[]) => analysis.validateAnalysis({ ...page(analysis.analysisPrompt(input, NOW)), watch, connections }, input);
    const kept = check([fine], [link('In September 2024 the same hosts said that others would copy the design.')]);
    expect([kept.hard, kept.dropped, kept.analysis.watch, kept.analysis.connections.length]).toEqual([[], [], [fine], 1]);
    for (const bad of ['In July 2031 the same hosts said that others would copy the design.', 'The same hosts expect others to copy the design of its pools this year.']) {
      const checked = check([fine, bad], [link(bad)]);
      expect([bad, checked.dropped, checked.analysis.watch, checked.analysis.connections]).toEqual([bad, ['a watch item', 'connection to second'], [fine], []]);
    }
  });
  it('sends an upload date or a drifting time back once, then saves the corrected page', async () => {
    requests.length = 0;
    argue.push('On July 9, 2031 a host said Lendex walls off the risk of each of its lending pools.', 'In September 2024 a host said Lendex walls off the risk of each of its lending pools.');
    expect((await write()).analysis.thesis).toMatch(/^In September 2024/);
    expect(requests).toHaveLength(2);
    expect(requests[1].input).toMatch(/gives a date that is not in the evidence \(July 9, 2031\)/);
    argue.push('Deposits at Lendex are up this year because it walls off the risk of each lending pool.');
    await write();
    expect(requests.at(-1)!.input).toMatch(/says "this year", which means something else/);
    expect(requests[0].instructions).toMatch(/you are writing on TODAY/);
  });
});

describe('when a page is due because of its dates', () => {
  const due = () => analysis.analysisTargets(organization.activeOrganizationV2()!).map((target) => target.key);
  it('is current until a date it was given changes, and due when it is from before release dates', async () => {
    await write();
    expect(due()).toEqual(['second']);
    dates.setReleaseDate('mark', UNKNOWN, { released_on: '2025-01-20' }, NOW);
    expect(due()).toEqual(['lendex', 'second']);
    expect(tools.listTopics(undefined, 'lendex')).toMatchObject({ analysis: { dates_changed: true, out_of_date: true, new_claims: 0 } });
    await write();
    expect(tools.listTopics(undefined, 'lendex')).toMatchObject({ analysis: { dates_changed: false, out_of_date: false } });
    // A note's date is nothing to this page.
    dates.setReleaseDate('mark', NOTE, { released_on: '2026-05-13' }, NOW);
    expect(due()).toEqual(['second']);
    const { said, ...before } = analysis.storedAnalysis('lendex')!;
    expect(said).toEqual({ [ARTICLE]: '2026-10', [SHOW]: '2024-09-13', [UNKNOWN]: '2025-01-20' });
    organization.writeJson('topics.analysis.lendex', before);
    expect(due()).toEqual(['lendex', 'second']);
    expect(analysis.analysisSummary()).toMatchObject({ written: 1, out_of_date: 1, missing: 1 });
    await write();
  });
});

describe('writing one page with another model', () => {
  const connection = (model: string) => owner('PUT', '/api/ai/connection', { jobs: { crypto_analysis: { via: 'openai', model, reasoning: 'high' } } });
  const finish = async () => { expect(await jobs.processTopicAnalysisJob()).toBe(true); return jobs.topicAnalysisStatus(); };
  const shown = () => tools.listTopics(undefined, 'lendex') as any;

  it('keeps the version it replaces, and lets Mark put it back', async () => {
    expect((await connection('gpt-6.2-sol')).statusCode).toBe(200);
    await write();
    expect(shown()).toMatchObject({ analysis: { written_with: { model: 'gpt-6.2-sol' } }, analysis_kept: null, page_models: ['gpt-6.2-sol', 'gpt-6-astra'] });
    expect((await owner('POST', '/api/topics/lendex/analysis', { model: 'gpt-2' })).statusCode).toBe(400);
    expect((await owner('POST', '/api/topics/lendex/analysis', { model: 'gpt-6-astra' })).statusCode).toBe(202);
    requests.length = 0;
    expect(await finish()).toMatchObject({ status: 'ready', mode: 'one', written: 1 });
    expect(requests.map((request) => request.model)).toEqual(['gpt-6-astra']);
    expect(shown()).toMatchObject({ analysis: { written_with: { model: 'gpt-6-astra', chosen: true } }, analysis_kept: { written_with: { model: 'gpt-6.2-sol' }, out_of_date: false } });

    expect((await owner('POST', '/api/topics/lendex/analysis/use-kept')).json()).toEqual({ model: 'gpt-6.2-sol' });
    expect(shown()).toMatchObject({ analysis: { written_with: { model: 'gpt-6.2-sol' } }, analysis_kept: { written_with: { model: 'gpt-6-astra' } } });
    await owner('POST', '/api/topics/lendex/analysis/use-kept');
    expect((await owner('POST', '/api/topics/second/analysis/use-kept')).statusCode).toBe(404);
  });

  it('stays on the model Mark chose when the page is filled in again, and drops the version without the new claims', async () => {
    requests.length = 0;
    expect((await owner('POST', '/api/prompt-controls/analysis/write', { mode: 'list', topics: ['second', 'lendex', 'second'] })).statusCode).toBe(202);
    expect(await finish()).toMatchObject({ status: 'ready', mode: 'list', listed: 3 - 1, written: 2, failures: [] });
    expect(requests.map((request) => request.model).sort()).toEqual(['gpt-6-astra', 'gpt-6.2-sol']);
    expect(shown()).toMatchObject({ analysis: { written_with: { model: 'gpt-6-astra', chosen: true } }, analysis_kept: null });
    // Picking the job's own model again ends the exception.
    await owner('POST', '/api/topics/lendex/analysis', { model: 'gpt-6.2-sol' });
    await finish();
    expect(shown().analysis.written_with).toEqual({ via: 'openai', model: 'gpt-6.2-sol', reasoning: 'high' });
  });

  it('refuses a list it cannot write, and stops when Mark says so, keeping what is written', async () => {
    for (const topics of [undefined, [], ['lendex', 'gone']]) expect((await owner('POST', '/api/prompt-controls/analysis/write', { mode: 'list', topics })).statusCode).toBe(400);
    const saved = { ...jobs.ANALYSIS_CONCURRENCY };
    jobs.ANALYSIS_CONCURRENCY.openai = 1;
    try {
      await owner('POST', '/api/prompt-controls/analysis/write', { mode: 'list', topics: ['lendex', 'second'] });
      const run = jobs.processTopicAnalysisJob();
      expect((await owner('POST', '/api/prompt-controls/analysis/stop')).json()).toMatchObject({ status: 'running', stopping: true });
      expect(await run).toBe(true);
    } finally {
      Object.assign(jobs.ANALYSIS_CONCURRENCY, saved);
    }
    expect(jobs.topicAnalysisStatus()).toMatchObject({ status: 'ready', written: 1, stopped: true, stopped_by: 'mark', stopping: false });
  });
});

describe('the Timeline', () => {
  it('lists each source on the day it came out, apart from the dates events happened on', async () => {
    const timeline = (await owner('GET', '/api/timeline')).json();
    expect(timeline.pins.map((pin: any) => [pin.event_id, pin.date])).toEqual([['show-2', '2026-Q2']]);
    const entry = (id: string) => timeline.said.find((row: any) => row.source_id === id);
    expect(entry(SHOW)).toMatchObject({ title: 'The Lendex episode', released_on: '2024-09-13', precision: 'day', sort_key: '2024-09-13' });
    expect(entry(SHOW).claims.map((row: any) => row.event_id)).toEqual(['show-1', 'show-2']);
    expect(entry(ARTICLE)).toMatchObject({ released_on: '2026-10', precision: 'month', sort_key: '2026-10-01' });
    expect(timeline.undated).toEqual([]);
    await owner('PUT', `/api/sources/${UNKNOWN}/release-date`, { released_on: '' });
    const after = (await owner('GET', '/api/timeline')).json();
    expect(after.undated.map((row: any) => row.event_id)).toEqual(['unknown-1']);
    expect(after.said.some((row: any) => row.source_id === UNKNOWN)).toBe(false);
    expect(JSON.stringify(after.said)).not.toContain('2031');
    expect((await owner('GET', '/api/timeline?from=2025-01-01')).json().said.map((row: any) => row.source_id).sort()).toEqual([ARTICLE, NOTE].sort());
  });

  it('opens a claim with the day it was said', async () => {
    const dossier = (await owner('GET', '/api/timeline/show-1/dossier')).json();
    expect(dossier).toMatchObject({ event: { date: null, said_on: '2024-09-13' }, sources: [{ source_id: SHOW, when: '2024-09-13' }] });
    expect((await owner('GET', '/api/timeline/unknown-1/dossier')).json()).toMatchObject({ event: { said_on: null }, sources: [{ when: null }] });
  });

  it('shows a guest the public sources only', async () => {
    const guests = await import('../src/guest-access.js');
    const seen = guests.guestTimeline(tools.timeline(undefined, undefined, guests.readableByGuests(Date.now() + 60_000))) as any;
    expect(seen.said.map((row: any) => row.source_id).sort()).toEqual([ARTICLE, SHOW].sort());
    expect(Object.keys(seen.said[0]).sort()).toEqual(['claims', 'precision', 'released_on', 'sort_key', 'source_id', 'source_type', 'source_url', 'title']);
    expect(guests.guestMayUse('PUT', '/api/sources/:id/release-date')).toBe(false);
  });
});
