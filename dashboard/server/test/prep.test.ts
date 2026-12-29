import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The Prep page: finding what the research holds on a question, writing hook
 * versions, test drafts and talking points from it, and checking them. The
 * tests run on a copy of the database that is emptied and given an invented
 * market below, so they mean the same on any corpus. OpenAI is a stand-in that
 * answers what each test sets; Hermes fails the test if called.
 */
vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
  generateWithHermes: vi.fn(async () => { throw new Error('Hermes should not be called.'); }),
}));

type Kind = 'topics' | 'connections' | 'web' | 'write' | 'compare' | 'confirm' | 'cut';
type Request = { kind: Kind; model: string; effort: string; instructions: string; input: string };
const requests: Request[] = [];
/** What the stand-in answers, by kind; a list is used up one by one, its last answer stays. */
const answers: Record<Kind, Array<unknown | ((request: Request) => unknown)>> = { topics: [], connections: [], web: [], write: [], compare: [], confirm: [], cut: [] };
let webPages: Array<{ url: string; title?: string }> = [];
let fail: Partial<Record<Kind, { status: number; code: string }>> = {};
let hold: Promise<void> | null = null;

const folder = mkdtempSync(join(tmpdir(), 'prep-'));
let database: typeof import('../src/db.js');
let organization: typeof import('../src/topic-organization.js');
let text: typeof import('../src/prep-text.js');
let settings: typeof import('../src/prep-settings.js');
let evidence: typeof import('../src/prep-evidence.js');
let research: typeof import('../src/prep-research.js');
let writing: typeof import('../src/prep-write.js');
let blogs: typeof import('../src/prep-blog.js');
let plan: typeof import('../src/prep-plan.js');
let shared: typeof import('../src/prep-piece.js');
let prompts: typeof import('../src/prompt-controls.js');
let app: import('fastify').FastifyInstance;
let ownerCookie = '';
let guestCookie = '';
const inject = (cookie: string, method: string, url: string, payload?: unknown) =>
  app.inject({ method: method as any, url, headers: { cookie, 'cf-connecting-ip': '203.0.113.7' }, ...(payload === undefined ? {} : { payload: payload as any }) });
const owner = (method: string, url: string, payload?: unknown) => inject(ownerCookie, method, url, payload);

const SHOW = `sha256:${'a'.repeat(64)}`, FILING = `sha256:${'b'.repeat(64)}`, NEWS = `sha256:${'d'.repeat(64)}`;
const WEEKEND = '2026-09-18-0001', KYC = '2026-09-18-0002', FUNDS = '2026-05-01-0001', REPAID = '2026-05-01-0002', PLAN = '2026-10-26-0001', OPEN = '2026-10-26-0002';
const CLAIMS: Array<[string, string, number, string]> = [
  [WEEKEND, SHOW, 4, 'Ada Renner said Harborpay funds cards around the clock, including weekends and bank holidays, using stablecoins.'],
  [KYC, SHOW, 3, "Ada Renner said Harborpay can reuse a bank's KYC to open stablecoin wallets quickly."],
  [FUNDS, FILING, 4, "Quillex's filing shows about $60 billion of institutional capital stranded in pre-funded accounts."],
  [REPAID, FILING, 3, 'Quillex repaid liquidation losses of $57 million as a one-time decision after a corrupted input cut its mark price 18.7%.'],
  [PLAN, NEWS, 4, 'Marlow Dean said the regulated exchange NORVIK plans a 24/7 retail perps market with Perp[ABC], pending approval.'],
  [OPEN, NEWS, 3, 'Open interest in perps on tokenized stocks is $4.9 billion, and two venues hold almost 90% of it, a report found.'],
  // In no topic, and with no word of the question: a name the research knows, but no evidence for these pieces.
  ['2026-05-01-0003', FILING, 1, 'A trader said Tessaro quotes tokenized bonds at night.'],
];
const ref = (event: string) => `${event}:0`;
const QUESTION = 'How can harborpay capitalize on NORVIK\'s announcement with perp[abc]?';
const choices = { question: QUESTION, topic: null, format: 'x', audience: 'payments', audience_note: '', tones: ['spicy', 'serious'], goal: 'conversation', harder: '', openers: ['question', 'nobody'] };
const picked = [{ ref: ref(WEEKEND), why: 'A market that never closes needs money that moves when banks do not.', picked: true }, { ref: ref(FUNDS), why: 'What it costs to fund a venue in advance.', picked: true }, { ref: ref(REPAID), why: 'The risk a regulated venue has to fix.', picked: false }];
const outside = [{ fact: 'NORVIK and Perp[ABC] announced a planned US-regulated perps market on 29 October 2026, pending approval.', date: '2026-10-29', url: 'https://news.example/norvik', title: 'Norvik plans a perps market', picked: true }];

/** c1 weekend funding, c2 the filing, c3 the repayment, w1 the announcement: the ids a pack made from `picked` and `outside` gives. */
const HARD = 'I have a question:\nis it possible to fund a regulated market on a Sunday without pre-funding?\n\n<spicy>On bank rails, no. On stablecoin rails, yes.</spicy> <serious>Harborpay already funds cards through weekends and holidays.[c1]</serious>\n\nNORVIK\'s planned market needs exactly that.[w1] Who owns that at a broker?';
const FLIP = 'Nobody tells you this:\n<spicy>most people read NORVIK\'s deal as a trading story. It is a payments story.</spicy>\n\n<serious>About $60 billion of institutional capital sits stranded in pre-funded accounts, per Quillex\'s filing.[c2]</serious>\n\nWhich of your clients would move that money first?';
const HOOKS = [
  { id: 'plain', text: "What NORVIK's perps market means for stablecoin payments." },
  { id: 'number', text: 'What a perps market that never closes means for $60 billion in pre-funded accounts.[c2]' },
  { id: 'flip', text: "Most people read NORVIK's deal as a trading story. It is a payments story: $60 billion already sits in pre-funded accounts.[c2]" },
  { id: 'hard', text: 'Is it possible to fund a regulated market on a Sunday without pre-funding a dollar?' },
];
const NOTES = [{ tone: 'spicy', how: 'takes a side, bank rails against stablecoin rails' }, { tone: 'serious', how: 'the proof is one sourced fact' }];
const draft = (hook: string, post: string | string[]) => ({ hook, posts: [post].flat(), pays_off: 'asks the hard question, and the next line answers it', tones: NOTES });
const POSTS = (change: Record<string, unknown> = {}) => ({
  harder: 'a regulated market, on a Sunday, with no pre-funding', hooks: HOOKS, drafts: [draft('hard', HARD), draft('flip', FLIP)],
  spicier: { text: "Quillex called its repayment a one-time decision. A regulated market can't run on one-time decisions.[c3]" },
  careful: ['"Planned" stays, because the market still needs approval.'], could_name: 'Quillex', ...change,
});
const POINTS = {
  title: 'What a market that never closes means for Harborpay',
  open: 'NORVIK plans a regulated perps market with Perp[ABC], pending approval.[w1] The interesting part for Harborpay is not the venue. It is who moves the money when banks are closed.',
  points: [
    { say: 'A market that never closes needs money that does not wait for Monday.', back: 'Harborpay already funds cards around the clock, including weekends and bank holidays.[c1]', why: 'That is a funding story to take to the brokers that bring customers.' },
    { say: 'Pre-funding is the hidden cost.', back: 'About $60 billion of institutional capital sits stranded in pre-funded accounts, per Quillex.[c2]', why: 'Freeing part of that $60 billion is a pitch for a CFO.' },
    { say: 'Pricing has to survive a bad input.', back: 'Quillex repaid $57 million after a corrupted input cut its mark price 18.7%.[c3]', why: 'A regulated operator is the answer to exactly that.' },
  ],
  pushback: [{ they: 'Perps are a crypto niche.', you: 'They were. Open interest in perps on tokenized stocks is $4.9 billion now.[c4]' }, { they: 'Banks will do this themselves.', you: 'Some will. None funds cards through a bank holiday today, as far as I know.[c1]' }],
  ask: ['Are brokers asking you for weekend funding yet?', 'Who owns that problem at a broker?', 'What would a pilot need from us?'],
  close: 'If NORVIK gets approval, can I send you a one-pager on who needs weekend funding first?', line: 'Norvik built the market. Stablecoin rails decide whether money can reach it on a Sunday.',
  careful: ['Say planned: the market still needs approval.[w1]'], tones: NOTES,
};
/** The four claims of the pack for talking points: c4 is the open interest, found by the words of the question. */
const forPoints = [...picked, { ref: ref(OPEN), why: 'How big the market is that would need funding.', picked: false }];

/** The claims a request offers to choose from. */
const claimLines = (request: Request): any[] => request.input.split('\nCLAIMS\n')[1].split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
const kindOf = (body: any): Kind => (body.tools ? 'web' : /^You compare texts with their sources/.test(body.instructions) ? 'compare' : /^A first reader compared texts/.test(body.instructions) ? 'confirm' : /^Each text in TEXTS is too long/.test(body.instructions) ? 'cut' : /TOPICS lists every topic/.test(body.instructions) ? 'topics' : /which claims from Mark's own crypto research/.test(body.instructions) ? 'connections' : 'write');
const sent = (kind: Kind) => requests.filter((request) => request.kind === kind);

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
    const kind = kindOf(body);
    const request: Request = { kind, model: body.model, effort: body.reasoning.effort, instructions: body.instructions, input: body.input };
    requests.push(request);
    if (hold) await hold;
    const fault = fail[kind];
    if (fault) return reply({ error: { code: fault.code, message: 'provider detail that must not be shown' } }, fault.status);
    const list = answers[kind];
    const next = list.length > 1 ? list.shift() : list[0];
    const answer = typeof next === 'function' ? next(request) : next;
    const output: any[] = [{ type: 'message', content: [{ type: 'output_text', text: typeof answer === 'string' ? answer : JSON.stringify(answer ?? {}) }] }];
    if (kind === 'web') output.unshift({ type: 'web_search_call', action: { type: 'search', sources: webPages.map((page) => ({ url: page.url })) } });
    return reply({ id: 'r', status: 'completed', output, usage: { input_tokens: 100, output_tokens: 50 } });
  }));
  database = await import('../src/db.js');
  organization = await import('../src/topic-organization.js');
  text = await import('../src/prep-text.js');
  settings = await import('../src/prep-settings.js');
  evidence = await import('../src/prep-evidence.js');
  research = await import('../src/prep-research.js');
  writing = await import('../src/prep-write.js');
  blogs = await import('../src/prep-blog.js');
  plan = await import('../src/prep-plan.js');
  shared = await import('../src/prep-piece.js');
  prompts = await import('../src/prompt-controls.js');
  app = (await import('../src/index.js')).app;
  await app.ready();
  (await import('../src/ai-client.js')).openAITiming.pollMs = 1;

  const source = (id: string, type: string, title: string, released: string, url: string | null) => database.run(`INSERT INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin, released_on, source_url)
    VALUES (?, 'test', ?, 'dashboard', '2031-07-09T00:00:00Z', ?, 'ingested', ?, ?)`, id, type, title, released, url);
  source(SHOW, 'podcast', 'The_weekend money episode.docx', '2026-09-18', 'https://shows.example/weekend');
  source(FILING, 'article', "Notes on Quillex's filing", '2026-05-01', null);
  source(NEWS, 'podcast', 'Perps go legal', '2026-10-26', null);
  for (const [id, from, significance, words] of CLAIMS) {
    database.run(`INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin) VALUES (?, ?, '2031-07-09T00:00:00Z', 'podcast', 'dashboard', ?, 'defi', ?, 'ingested')`, id, from, words, significance);
    database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, words);
    database.run('INSERT INTO event_evidence (event_id, source_id, fingerprint, quote) VALUES (?, ?, ?, ?)', id, from, id, `And so we told them that ${words} That is what I would say about ${id}.`);
  }
  const topic = (key: string, title: string, events: string[]) => ({ key, category: 'defi' as const, title, dek: `${title}.`, description: '', claims: events.map(ref), created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' });
  organization.writeJson(organization.ORGANIZATION_KEY, {
    version: 2, generated_at: '2026-12-01T00:00:00Z', generated_by: 'mark', prompt_revision: 1, categories: {},
    topics: [topic('cards', 'Harborpay funds cards through weekends', [WEEKEND, KYC]), topic('stranded', 'Capital sits stranded in accounts funded in advance', [FUNDS]),
      topic('repaid', 'Quillex repaid a pricing failure once', [REPAID]), topic('norvik', 'A regulated exchange plans a perps market', [PLAN, OPEN]), topic('empty', 'A topic whose claims are gone', ['2026-01-01-0009'])],
  });
  organization.writeJson('topics.analysis.stranded', { version: 1, topic_key: 'stranded', counterpoints: [{ text: 'A venue that keeps funds overnight still needs a buffer, whatever moves the money.', claims: [ref(REPAID)] }, { text: 'An objection whose claim is gone.', claims: ['2026-01-01-0009:0'] }] });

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
  requests.length = 0;
  for (const kind of Object.keys(answers) as Kind[]) answers[kind] = [];
  answers.compare = [{ issues: [] }];
  webPages = [];
  fail = {};
  hold = null;
  research.forgetResearch();
});

describe('a draft\'s text', () => {
  const ids = new Set(['c1', 'c2', 'w1']);
  const spans = (marked: import('../src/prep-text.js').Marked) => marked.marks.map((mark) => [mark.tone, marked.text.slice(mark.start, mark.end)]);
  const before = (marked: import('../src/prep-text.js').Marked) => marked.cites.map((cite) => [marked.text.slice(Math.max(0, cite.at - 9), cite.at), cite.ids.join()]);

  it('takes the ids and tags out and keeps the places they belong to', () => {
    const marked = text.readMarked('<spicy>On bank rails, no.</spicy> Cards run through holidays [c1]. More[c1][c2] and [w1, c2]', ids, ['spicy']);
    expect(marked.text).toBe('On bank rails, no. Cards run through holidays. More and');
    expect(spans(marked)).toEqual([['spicy', 'On bank rails, no.']]);
    expect(before(marked)).toEqual([['holidays.', 'c1'], ['ays. More', 'c1,c2'], [' More and', 'w1,c2']]);
  });

  it('joins citations that end up in the same place', () => {
    expect(text.readMarked('<spicy>Yes.[c1]</spicy>[c2] No.', ids, ['spicy'])).toMatchObject({ text: 'Yes. No.', cites: [{ at: 4, ids: ['c1', 'c2'] }] });
  });

  it('names an id that is not in the evidence, and drops tags of tones that were not picked', () => {
    const marked = text.readMarked('A <wry>dry</wry> line.[c9] And <b>bold</b> [a note]', ids, ['spicy']);
    expect(marked).toMatchObject({ text: 'A dry line. And bold [a note]', cites: [], marks: [], unknown: ['c9'] });
  });

  it('never lets two marks overlap, and closes one that was left open', () => {
    const marked = text.readMarked('<spicy>One <serious>two</serious> three</spicy> four <spicy>five', ids, ['spicy', 'serious']);
    expect(spans(marked)).toEqual([['spicy', 'One'], ['serious', 'two'], ['spicy', 'three'], ['spicy', 'five']]);
  });

  it('turns dashes between clauses into commas and keeps ranges', () => {
    expect(text.readMarked('It is slow — very slow – and costs $57–$80 million, 2024 – 2026.', ids).text).toBe('It is slow, very slow, and costs $57–$80 million, 2024–2026.');
  });

  it('writes the ids and tags back so that a later change starts from the same text', () => {
    const raw = 'I have a question:\n<spicy>is it possible?</spicy>[c1]\n\nYes.[w1, c2] So it is.';
    const marked = text.readMarked(raw, ids, ['spicy']);
    expect(text.writeMarked(marked)).toBe(raw);
  });

  it('takes Markdown out, also around a single word', () => {
    expect(text.readMarked('## A *planned* market, **not** a `live` one: 2 * 3 * 4 [c1]', ids).text).toBe('A planned market, not a live one: 2 * 3 * 4');
  });

  it('counts a post the way X does', () => {
    expect(text.postLength('Plain text, "quotes" and a dash–')).toBe(32);
    expect(text.postLength('…')).toBe(2);
    expect(text.postLength('a 漢 😀')).toBe(7);
    expect(text.postLength('see https://example.com/a/very/long/address/that/goes/on')).toBe(27);
    expect(text.postLength('one\n\ntwo')).toBe(8);
  });

  it('keeps marks and citations where their words still are after an edit', () => {
    const marked = text.readMarked('<spicy>On bank rails, no.</spicy> Cards already run through weekends and holidays.[c1] That is new.[c2]', ids, ['spicy']);
    const moved = text.moveMarks(marked, 'Plainly: On bank rails, no. Cards already run through weekends and holidays. It is old.');
    expect(spans(moved)).toEqual([['spicy', 'On bank rails, no.']]);
    expect(before(moved)).toEqual([['holidays.', 'c1']]);
    expect(text.moveMarks(marked, 'Something else altogether.')).toEqual({ text: 'Something else altogether.', cites: [], marks: [] });
    // Of two places with the same words, the nearer one.
    const twice = text.readMarked('Money moves on Sunday. Then again, money moves on Sunday.[c1]', ids);
    expect(text.moveMarks(twice, 'Money moves on Sunday. Then again, money moves on Sunday. Yes.').cites).toEqual([{ at: 57, ids: ['c1'] }]);
  });
});

describe('the choices on the page', () => {
  it('refuses what cannot be made and keeps the order the tones were picked in', () => {
    expect(settings.prepSettings({ ...choices, tones: ['serious', 'spicy'], question: '  Who   pays? ' })).toMatchObject({ question: 'Who pays?', tones: ['serious', 'spicy'], audience: 'payments', openers: ['question', 'nobody'] });
    for (const [change, code] of [[{ question: ' ' }, 'no_question'], [{ format: 'podcast' }, 'invalid_format'], [{ goal: 'win' }, 'invalid_goal'], [{ tones: ['spicy', 'neutral'] }, 'tones_clash'], [{ tones: ['serious', 'playful'] }, 'tones_clash'],
      [{ tones: ['spicy', 'sharp', 'wry'] }, 'too_many_tones'], [{ openers: ['question', 'nobody', 'bet'] }, 'too_many_openers']] as Array<[object, string]>) {
      expect(() => settings.prepSettings({ ...choices, ...change }), code).toThrow(expect.objectContaining({ code }));
    }
    // An audience or opener that does not exist is left out; talking points have no openers.
    expect(settings.prepSettings({ ...choices, audience: 'everyone', openers: ['shout'] })).toMatchObject({ audience: null, openers: [] });
    expect(settings.prepSettings({ ...choices, format: 'points' }).openers).toEqual([]);
    expect(settings.audienceText({ audience: 'payments', audience_note: 'They know rails, not perps' })).toBe('Payments and fintech operators. They know rails, not perps');
  });

  it('gives the opener that asks to the draft that asks', () => {
    const pair = (...openers: any[]) => [writing.openerFor({ openers }, 'hard'), writing.openerFor({ openers }, 'flip')];
    expect(pair('question', 'nobody')).toEqual(['question', 'nobody']);
    expect(pair('nobody', 'question')).toEqual(['question', 'nobody']);
    expect(pair('bet', 'whatif')).toEqual(['whatif', 'bet']);
    // Two of a kind go in the order they were picked; one alone goes where it fits.
    expect(pair('cost', 'bet')).toEqual(['cost', 'bet']);
    expect(pair('whatif', 'question')).toEqual(['whatif', 'question']);
    expect(pair('question')).toEqual(['question', null]);
    expect(pair('nobody')).toEqual([null, 'nobody']);
    expect(pair()).toEqual([null, null]);
    expect([writing.openerFor({ openers: ['nobody', 'question'] }, 'number'), writing.openerFor({ openers: ['nobody', 'question'] }, 'plain')]).toEqual(['question', 'nobody']);
  });

  it('keeps presets by name', async () => {
    const saved = await owner('POST', '/api/prep/presets', { name: 'Payments, spicy', settings: choices });
    expect(saved.json().presets).toEqual([{ id: expect.any(String), name: 'Payments, spicy', settings: { format: 'x', audience: 'payments', audience_note: '', tones: ['spicy', 'serious'], goal: 'conversation', openers: ['question', 'nobody'] } }]);
    const again = (await owner('POST', '/api/prep/presets', { name: 'payments, SPICY', settings: { ...choices, goal: 'persuade' } })).json().presets;
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ id: saved.json().presets[0].id, settings: { goal: 'persuade' } });
    expect((await owner('POST', '/api/prep/presets', { name: 'x', settings: choices })).statusCode).toBe(400);
    expect((await owner('DELETE', `/api/prep/presets/${again[0].id}`)).json().presets).toEqual([]);
    expect((await owner('DELETE', `/api/prep/presets/${again[0].id}`)).statusCode).toBe(404);
  });

  it('has room for twelve presets', () => {
    for (let number = 1; number <= settings.PREP_LIMITS.presets; number++) settings.savePreset('mark', { name: `Preset ${number}`, settings: choices });
    expect(() => settings.savePreset('mark', { name: 'One more', settings: choices })).toThrow(expect.objectContaining({ code: 'too_many_presets' }));
    // One that is there already can still be changed.
    expect(settings.savePreset('mark', { name: 'Preset 3', settings: { ...choices, goal: 'noticed' } })[2].settings.goal).toBe('noticed');
    for (const preset of settings.prepPresets()) settings.deletePreset('mark', preset.id);
    expect(settings.prepPresets()).toEqual([]);
  });

  it('has an instruction for every tone and goal, and refuses a page that loses one', () => {
    const entries = settings.readEntries(settings.DEFAULT_PREP_TONES);
    expect([...entries.keys()]).toEqual([...settings.PREP_TONES, ...settings.PREP_GOALS].map((item) => item.label));
    expect(settings.entryFor('Wry', 'Wry: My own words.\nOn two lines.\n\nSpicy: Yes.')).toBe('My own words.\nOn two lines.');
    expect(settings.entryFor('Sharp', 'Wry: My own words.')).toBe(entries.get('Sharp'));
    expect(() => prompts.savePromptControl('prep_tones', settings.DEFAULT_PREP_TONES.replace('Wry: ', 'Dry: '), 'mark')).toThrow(/Missing: Wry\./);
    expect(settings.voiceLine(settings.DEFAULT_PREP_INSTRUCTION)).toBe('Sophisticated but conversational; well read, never stiff or MBA-speak.');
    expect(settings.voiceLine('Write plainly.\nMore.')).toBe('Write plainly.');
  });
});

describe('what the research holds', () => {
  it('finds the names in a question however they are typed', () => {
    const names = evidence.nameCounts('how can harborpay capitalize on the Norvik\'s announcement with perp[abc], and what about Zorblax');
    expect(names).toEqual([{ name: 'Harborpay', claims: 2, newest: '2026-09-18' }, { name: 'NORVIK', claims: 1, newest: '2026-10-26' }, { name: 'Perp[ABC]', claims: 1, newest: '2026-10-26' }, { name: 'Zorblax', claims: 0, newest: null }]);
    expect(evidence.nameCounts('perpabc and perp abc').map((item) => item.name)).toEqual(['ABC']);
    expect(research.coverageLine(names)).toBe('Your research mentions Harborpay in 2 claims (newest Sep 18, 2026), NORVIK in 1 claim (newest Oct 26, 2026), Perp[ABC] in 1 claim (newest Oct 26, 2026). No claim mentions Zorblax.');
    expect(research.coverageLine([])).toBe('');
  });

  it('does not take a word for a name because it opens a sentence, unless it always does', () => {
    // "Open interest in perps ..." starts a claim.
    expect(evidence.nameCounts('who has open positions')).toEqual([]);
    const said = (...texts: string[]) => texts.map((words) => ({ text: words, said_on: '2026-05-01' })) as any[];
    expect(evidence.nameCounts('what does zara think', said('Zara said one.', 'Zara said two.'))).toEqual([]);
    expect(evidence.nameCounts('what does zara think', said('Zara said one.', 'Zara said two.', 'Zara said three.'))).toEqual([{ name: 'Zara', claims: 3, newest: '2026-05-01' }]);
  });

  it('counts a company called like a thing only where it is the company', () => {
    const said = (...texts: string[]) => texts.map((words, index) => ({ text: words, said_on: `2026-0${index + 1}-01` })) as any[];
    const claims = said('Ada said Ferry moved $2 billion.', 'Ferry was bought in 2024.', 'Moving coins over a ferry takes minutes.', 'Two ferries were hacked.', 'Ada Cole runs Ferry.');
    expect(evidence.nameCounts('what does ferry do next', claims)).toEqual([{ name: 'Ferry', claims: 3, newest: '2026-05-01' }]);
  });

  it('takes no more than seven claims from one topic, and always open for no figure', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ ref: `m${index}:0`, text: `Claim number ${index}.`, source: 'A source', significance: 3, said_on: null })) as any[];
    expect(evidence.candidateClaims({ question: 'something else', topics: [{ claims: many.map((claim) => claim.ref) } as any], phrases: [] }, many)).toHaveLength(evidence.CANDIDATES.topic);
    expect(evidence.missingFigures('It trades 24/7 and costs 30 cents.', 'It never closes.')).toEqual(['30']);
    // A time of day sets a scene; it is no figure anyone could check.
    expect(evidence.missingFigures('It is 11 p.m. on a Saturday, 11:30 pm at the latest, and 12 banks are closed.', 'Banks close.')).toEqual(['12']);
  });

  it('ranks claims by the rare words they share with the question, and by whole phrases', () => {
    const claims = organization.loadClaims();
    expect(evidence.rankClaims(claims, 'Who funds cards on weekends?')[0].ref).toBe(ref(WEEKEND));
    expect(evidence.rankClaims(claims, 'anything', ['pre-funded accounts'])[0].ref).toBe(ref(FUNDS));
    expect(evidence.rankClaims(claims, 'How is it that they do this?')).toEqual([]);
  });

  it('offers the claims of the topics picked first, then the best matches, without those already shown', () => {
    const topics = evidence.topicChoices();
    expect(topics.map((topic) => topic.key)).toEqual(['cards', 'stranded', 'repaid', 'norvik']);
    const offered = evidence.candidateClaims({ question: 'perps on tokenized stocks', topics: [topics[1]], phrases: ['mark price'], exclude: [ref(OPEN)] });
    expect(offered.map((claim) => claim.ref)).toEqual([ref(FUNDS), ref(REPAID), ref(PLAN), ref('2026-05-01-0003')]);
  });

  it('packs the ticked claims first, then the others, objections from the topic pages and outside facts', () => {
    const chosen = settings.prepSettings(choices);
    const pack = evidence.buildPack(chosen, [{ ref: ref(FUNDS), why: 'The cost.', picked: false }, { ref: ref(WEEKEND), why: 'The rails.', picked: true }, { ref: 'gone:0', why: 'Gone.', picked: true }], [...outside, { ...outside[0], fact: 'Not ticked, so not used at all.', picked: false }]);
    expect(pack.items.slice(0, 2).map((item) => [item.id, item.picked, item.kind === 'claim' && item.claim.ref])).toEqual([['c1', true, ref(WEEKEND)], ['c2', false, ref(FUNDS)]]);
    expect(pack.items.filter((item) => item.kind === 'web').map((item) => item.id)).toEqual(['w1']);
    expect(pack.items[0]).toMatchObject({ claim: { source: 'The weekend money episode', said: '2026-09-18', url: 'https://shows.example/weekend' }, why: 'The rails.' });
    expect(pack.items[0].kind === 'claim' && pack.items[0].passage).toContain('And so we told them');
    // Harborpay is in the question, so its other claim comes along too.
    expect(pack.items.some((item) => item.kind === 'claim' && item.claim.ref === ref(KYC))).toBe(true);
    expect(pack.counterpoints).toEqual([]);
    const objected = evidence.buildPack(chosen, [{ ref: ref(FUNDS), why: 'The cost.', picked: true }], []);
    const repaid = objected.items.find((item) => item.kind === 'claim' && item.claim.ref === ref(REPAID))!;
    expect(objected.counterpoints).toEqual([{ text: 'A venue that keeps funds overnight still needs a buffer, whatever moves the money.', ids: [repaid.id] }]);
    const request = evidence.packText(pack, 'x');
    expect(request.indexOf('BUILD ON THESE')).toBeLessThan(request.indexOf('MORE CLAIMS'));
    expect(request).toContain('"outside_fact":"NORVIK and Perp[ABC] announced');
    expect(request).not.toContain('Not ticked');
    expect(request).not.toContain('2031');
  });
});

describe('finding connections', () => {
  const connect = (list: Array<[string, string]>, more: Record<string, unknown> = {}) => (request: Request) => {
    const ids = new Map(claimLines(request).map((row) => [row.claim, row.id]));
    return { connections: list.map(([event, why]) => ({ id: ids.get(CLAIMS.find(([id]) => id === event)?.[3] ?? '') ?? event, why })), coverage: 'Your research has nothing on the announcement itself. The closest is a claim from October 2026 on the plan.', missing: 'NORVIK Perp[ABC] announcement', harder: 'a regulated market, on a Sunday, with no pre-funding.', ...more };
  };

  it('picks topics by their titles, then claims with a reason, and says what is missing', async () => {
    answers.topics = [{ topics: [2, 4, 99, 'x'], words: ['weekend funding'] }];
    answers.connections = [connect([[FUNDS, 'What it costs to fund a venue in advance.'], [WEEKEND, 'A market that never closes needs money that moves.'], [PLAN, 'The plan the question is about.'], [OPEN, 'How big the market is.'], ['c99', 'Not one of the claims at all.'], [FUNDS, 'The same claim a second time.']])];
    const found = await research.findConnections(settings.prepSettings(choices));
    expect(sent('topics')[0]).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    expect(sent('topics')[0].input).toContain('TOPICS\n1 Harborpay funds cards through weekends\n2 Capital sits stranded in accounts funded in advance\n3 Quillex repaid a pricing failure once\n4 A regulated exchange plans a perps market');
    expect(sent('topics')[0].input).toContain('AUDIENCE\nPayments and fintech operators');
    expect(sent('connections')[0].input).toContain('"said":"2026-05-01"');
    expect(found.connections.map((item) => [item.ref, item.picked])).toEqual([[ref(FUNDS), true], [ref(WEEKEND), true], [ref(PLAN), true], [ref(OPEN), false]]);
    expect(found.connections[1]).toMatchObject({ why: 'A market that never closes needs money that moves.', source: 'The weekend money episode', said: '2026-09-18' });
    expect(found.coverage).toMatchObject({ missing: 'NORVIK Perp[ABC] announcement', names: [expect.objectContaining({ name: 'Harborpay' }), expect.objectContaining({ name: 'NORVIK' }), expect.objectContaining({ name: 'Perp[ABC]' })] });
    expect(found.coverage.text).toMatch(/^Your research has nothing on the announcement/);
    expect(found.harder).toBe('a regulated market, on a Sunday, with no pre-funding');

    // The same question again costs nothing; another one does.
    await research.findConnections(settings.prepSettings({ ...choices, tones: [], goal: 'persuade' }));
    expect(requests).toHaveLength(2);
    await research.findConnections(settings.prepSettings({ ...choices, audience_note: 'Banks' }));
    expect(requests).toHaveLength(4);
  });

  it('never shows a reason, a summary or a harder setting with a figure or date nobody gave', async () => {
    answers.topics = [{ topics: [1], words: [] }];
    answers.connections = [connect([[WEEKEND, 'It covers 75% of all cards already.'], [KYC, 'Reused checks are the fastest way in.']], { coverage: 'The newest claim is from March 2025 and names 12 banks.', harder: 'a market with 500 banks' })];
    const found = await research.findConnections(settings.prepSettings(choices));
    expect(found.connections.map((item) => item.ref)).toEqual([ref(KYC)]);
    expect(found.coverage.text).toMatch(/^Your research mentions Harborpay in 2 claims .*The closest claims are below\.$/);
    expect(found.harder).toBe('');
  });

  it('takes the ids the AI chooses by out of what Mark reads', async () => {
    expect(research.withoutIds('The closest are the plan (c7), the filing from May 2026 (c70) and a talk (c3, 2026; exact date unknown).')).toBe('The closest are the plan, the filing from May 2026 and a talk (2026; exact date unknown).');
    expect(research.withoutIds('Claims c1, c2 and c14 say so. See [c9, w2].')).toBe('Claims say so. See.');
    expect(research.withoutIds('The W3C and C4 stay.')).toBe('The W3C and C4 stay.');
    answers.topics = [{ topics: [1], words: [] }];
    answers.connections = [connect([[WEEKEND, 'With c2 it shows money that moves when banks do not.']], { coverage: 'Two claims come close: the weekend one (c1) and the one on KYC (c2, September 2026).', harder: 'a Sunday (c1)' })];
    const found = await research.findConnections(settings.prepSettings(choices));
    expect(found.connections[0].why).toBe('With it shows money that moves when banks do not.');
    expect(found.coverage.text).toBe('Two claims come close: the weekend one and the one on KYC (September 2026).');
    expect(found.harder).toBe('a Sunday');
    expect(sent('connections')[0].instructions).toContain('never write one in why or coverage');
  });

  it('asks once more when no connection was usable, and finds others when asked for more', async () => {
    answers.topics = [{ topics: [1], words: [] }];
    answers.connections = [{ connections: [{ id: 'c77', why: 'Not a claim here at all.' }], coverage: '', missing: null, harder: '' }, connect([[WEEKEND, 'Money that moves when banks do not.']])];
    const found = await research.findConnections(settings.prepSettings(choices));
    expect(sent('connections')).toHaveLength(2);
    expect(sent('connections')[1].input).toMatch(/no usable connection/);
    expect(found.connections.map((item) => item.ref)).toEqual([ref(WEEKEND)]);
    answers.connections = [connect([[KYC, 'Reused checks are the fastest way in.']])];
    const more = await research.findConnections(settings.prepSettings(choices), [ref(WEEKEND)]);
    expect(sent('topics').at(-1)!.input).toContain('ALREADY SHOWN (pick topics and words that lead somewhere else)\nAda Renner said Harborpay funds cards');
    expect(sent('connections').at(-1)!.input.split('\nCLAIMS\n')[1]).not.toContain('funds cards around the clock');
    expect(more.connections).toEqual([expect.objectContaining({ ref: ref(KYC), picked: false })]);
  });

  it('starts from the topic it was opened from', async () => {
    answers.topics = [{ topics: [], words: [] }];
    answers.connections = [connect([[REPAID, 'The risk a regulated venue has to fix.']])];
    const found = await research.findConnections(settings.prepSettings({ ...choices, question: 'Repayments', topic: 'repaid' }));
    expect(found.connections.map((item) => item.ref)).toEqual([ref(REPAID)]);
  });

  it('takes an outside fact only with a page the search returned, and none from the future', async () => {
    const page = 'https://news.example/norvik';
    webPages = [{ url: `${page}?utm_source=x` }, { url: 'https://news.example/other' }];
    answers.web = [`Here it is: ${JSON.stringify({ facts: [
      { fact: 'NORVIK and Perp[ABC] announced a planned perps market, pending approval (https://news.example/norvik).', date: '2026-10-29', page, title: 'Norvik plans' },
      { fact: 'A fact with a page nobody returned in the search.', date: '2026-10-29', page: 'https://elsewhere.example/a', title: 'x' },
      { fact: 'A fact that is dated a long time after today.', date: '2099-01-01', page, title: 'x' },
      { fact: 'A fact whose page gives no day for it at all.', date: null, page: 'https://news.example/other', title: 'Other' }] })}`];
    const facts = await research.findOutside(QUESTION, 'NORVIK announcement');
    expect(sent('web')[0].input).toContain('MISSING\nNORVIK announcement');
    expect(facts).toEqual([
      { fact: 'NORVIK and Perp[ABC] announced a planned perps market, pending approval.', date: '2026-10-29', url: page, title: 'Norvik plans', picked: true },
      { fact: 'A fact whose page gives no day for it at all.', date: null, url: 'https://news.example/other', title: 'Other', picked: true },
    ]);
    answers.web = ['Nothing certain, sorry.'];
    expect(await research.findOutside(QUESTION, '')).toEqual([]);
    // Without the key there is nothing to search with.
    const key = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try { await expect(research.findOutside(QUESTION, '')).rejects.toMatchObject({ code: 'no_web', status: 409 }); } finally { process.env.OPENAI_API_KEY = key; }
  });
});

describe('writing a post', () => {
  const write = (change: Record<string, unknown> = {}, body: Record<string, unknown> = {}) => writing.writePiece('mark', { settings: { ...choices, ...change }, connections: picked, outside, ...body });

  it('writes four hook versions and two test drafts from the evidence, and saves them', async () => {
    answers.write = [POSTS()];
    const piece = await write({}, { coverage: { text: 'Nothing on the announcement itself.', missing: 'the announcement', names: [{ name: 'Harborpay', claims: 2, newest: '2026-09-18' }] } });
    expect(requests.map((item) => item.kind)).toEqual(['write', 'compare']);
    const [request] = requests;
    expect(request).toMatchObject({ kind: 'write', model: 'gpt-6.2-astra', effort: 'medium' });
    // Only what was picked is sent, the first tone for structure and the second for texture.
    expect(request.instructions).toContain('First: Spicy. Take a clear side');
    expect(request.instructions).toContain('Second: Serious. Lead with the figure');
    expect(request.instructions).toContain('GOAL\nStart a conversation. Take a position');
    expect(request.instructions).not.toContain('Teacher');
    expect(request.instructions).toContain('Voice: Sophisticated but conversational');
    expect(request.instructions).toContain('Hook versions: Four');
    expect(request.instructions).not.toContain('Talking points: Made to be said');
    expect(request.input).toContain('OPENERS\nhard: I have a question\nflip: Nobody tells you this');
    expect(request.input).toContain('"id":"c1","claim":"Ada Renner said Harborpay funds cards');

    expect(piece).toMatchObject({ version: 2, revision: 0, format: 'x', model: 'gpt-6.2-astra', harder: 'a regulated market, on a Sunday, with no pre-funding', could_name: null, warnings: [], points: null });
    expect(piece.hooks.map((hook) => hook.id)).toEqual(['plain', 'number', 'flip', 'hard']);
    expect(piece.drafts.map((item) => [item.hook, item.opener, item.posts[0].text.slice(0, item.opener_end)])).toEqual([['hard', 'question', 'I have a question:'], ['flip', 'nobody', 'Nobody tells you this:']]);
    const [first] = piece.drafts;
    expect(first.posts[0].text).not.toMatch(/\[|<|>/);
    expect(first.posts[0].marks.map((mark) => mark.tone)).toEqual(['spicy', 'serious']);
    expect(first.tones).toEqual(NOTES);
    expect(piece.spicier?.cites[0].ids).toEqual(['c3']);
    expect(piece.careful).toEqual(['"Planned" stays, because the market still needs approval.']);
    expect(piece.coverage).toMatchObject({ missing: 'the announcement' });
    expect(piece.connections[0]).toMatchObject({ ref: ref(WEEKEND), picked: true, source: 'The weekend money episode' });

    const stored = (await owner('GET', `/api/workflows/${piece.id}`)).json();
    expect(stored.revisions[0].result).toEqual(piece);
    expect(stored.draft.revisions[0]).toMatchObject({ author: 'OpenAI gpt-6.2-astra' });
    expect(stored.draft.revisions[0].body).toContain(`weekends and holidays. [${WEEKEND}]`);
    const listed = (await owner('GET', '/api/workflows')).json().results.find((row: any) => row.id === piece.id);
    expect(listed).toMatchObject({ kind: 'prep', format: 'x', focus: QUESTION, template_type: 'x_post' });
  });

  it('has what does not pass written again once, and uses the better answer', async () => {
    answers.write = [POSTS({ drafts: [draft('hard', HARD.replace('Harborpay already funds', 'Tessaro funds 75% of')), draft('flip', FLIP)] }), POSTS()];
    const piece = await write();
    expect(sent('write')).toHaveLength(2);
    const again = sent('write')[1].input;
    expect(again).toContain('* Test A: the figure 75 is not in the evidence. Leave it out.');
    expect(again).toContain('* Test A: Tessaro is not in the evidence or the question. Leave that name out.');
    expect(again).toContain('YOUR LAST ANSWER\n{"harder"');
    expect(piece.warnings).toEqual([]);
    expect(piece.drafts[0].posts[0].text).toContain('Harborpay already funds');
  });

  it('has five angles weighed before it writes, and keeps those that rest on evidence', async () => {
    answers.write = [POSTS({ angles: [{ id: 'c2', angle: 'They think funding is free; $60 billion sits still, so it is the cost to attack.' }, { id: '[w1]', angle: 'They read a trading story; it is a payments story for whoever funds it.' }, { id: 'c99', angle: 'This one rests on nothing in the evidence at all.' }, { id: 'c1', angle: 'Too short.' }] })];
    const piece = await write();
    expect(piece.angles?.map((angle) => angle.id)).toEqual(['c2', 'w1']);
    expect(sent('write')[0].instructions).toContain('angles: before anything else, five different ones');
    expect(sent('write')[0].instructions).toContain('Return JSON only: {"angles":[{"id":"c4"');
    expect(sent('write')[0].instructions).toContain('Two examples of the form');
    answers.write = [{ drafts: [draft('hard', HARD), draft('flip', FLIP)] }];
    const next = await writing.changePiece('mark', { id: piece.id, note: 'Shorter' });
    expect(sent('write').at(-1)!.instructions).not.toContain('angles:');
    expect(next.angles).toEqual(piece.angles);
  });

  it('has each sentence compared with its source, and what does not match written again', async () => {
    const wrong = FLIP.replace("per Quillex's filing", 'because brokers asked for it');
    answers.write = [POSTS({ drafts: [draft('hard', HARD), draft('flip', wrong)] }), POSTS()];
    answers.compare = [{ issues: [{ where: 'Test B', says: 'because brokers asked for it', source: 'The filing gives the amount and no reason [c2]' }] }, { issues: [] }];
    const piece = await write();
    expect(requests.map((request) => request.kind)).toEqual(['write', 'compare', 'confirm', 'write', 'compare']);
    const [compare] = sent('compare');
    expect(compare).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    expect(compare.input).toContain('The hook version "Add a number":\nWhat a perps market that never closes means for $60 billion in pre-funded accounts.[c2]');
    expect(compare.input).toContain('Test B:\nNobody tells you this:');
    expect(compare.input).toContain('The spicier line:\n');
    expect(compare.input).toContain('EVIDENCE\n{"id":"c1","claim":"Ada Renner said');
    // The text goes without its tone tags, and the reasons an AI gave for a claim are no evidence.
    expect(compare.input).not.toMatch(/<spicy>|why_it_connects|What it costs to fund a venue/);
    expect(sent('write')[1].input).toContain('* Test B says "because brokers asked for it". The evidence does not: The filing gives the amount and no reason. Say only what the evidence says, or leave it out.');
    expect(piece).toMatchObject({ warnings: [], mismatches: [], compared: true });
  });

  it('warns about what still does not match, until Mark takes those words out', async () => {
    const issue = { where: 'Test B', says: 'It is a payments story', source: 'Nobody in the evidence calls it that' };
    answers.write = [POSTS()];
    answers.compare = [{ issues: [issue, { where: 'Test A', says: 'words that are in no text here', source: 'Something else entirely' }, { where: 'Test A', says: 'Harborpay already funds cards', source: '' }] }];
    const piece = await write();
    expect(sent('write')).toHaveLength(2);
    // The same words stand in a hook version, but it was Test B that was named.
    expect(piece.warnings).toEqual(['Test B says "It is a payments story". Its source says something else: Nobody in the evidence calls it that.']);
    expect(piece.mismatches).toHaveLength(1);
    const text = (hook: string, words: string) => owner('PUT', '/api/prep/text', { id: piece.id, hook, post: 0, text: words }).then((response) => response.json());
    const first = await text('hard', `${piece.drafts[0].posts[0].text} Yes?`);
    expect(first).toMatchObject({ compared: false, warnings: piece.warnings });
    const second = await text('flip', piece.drafts[1].posts[0].text.replace('It is a payments story.', ''));
    expect(second).toMatchObject({ compared: false, warnings: [], mismatches: [] });
  });

  it('finds the text an AI names wrongly by its words, and drops a sharper line that does not hold up', async () => {
    answers.write = [POSTS()];
    answers.compare = [{ issues: [{ where: 'Draft 2', says: 'About $60 billion of institutional capital', source: 'The filing says about $60 billion was stranded' }] }];
    expect((await write()).warnings).toEqual([expect.stringMatching(/^Test B says "About \$60 billion/)]);
    answers.write = [POSTS()];
    answers.compare = [{ issues: [{ where: 'The spicier line', says: "A regulated market can't run on one-time decisions", source: 'The evidence says nothing about regulated markets' }] }];
    const calm = await write();
    expect(calm).toMatchObject({ spicier: null, warnings: [], compared: true });
  });

  it('takes no notice of a report that does not hold up at a second look', async () => {
    const fine = { where: 'Test A', says: 'Harborpay already funds cards through weekends', source: 'The claim says around the clock' };
    const wrong = { where: 'Test B', says: 'It is a payments story', source: 'Nobody in the evidence calls it that' };
    answers.write = [POSTS()];
    answers.compare = [{ issues: [fine] }];
    answers.confirm = [{ verdicts: [{ id: 1, because: 'the passage says so', right: false }] }];
    const piece = await write();
    // Nothing is left, so nothing is written again.
    expect(requests.map((request) => request.kind)).toEqual(['write', 'compare', 'confirm']);
    expect(piece).toMatchObject({ warnings: [], mismatches: [], fixed: [], compared: true });
    const [look] = sent('confirm');
    expect(look).toMatchObject({ model: 'gpt-6.2-sol', effort: 'medium' });
    expect(look.input).toMatch(/^REPORTED\n\{"id":1,"where":"Test A","says":"Harborpay already funds cards through weekends","reader":"The claim says around the clock\."\}\n\nTEXTS\nTest A:\nI have a question:/);
    // Only the text the report is about, and all of the evidence.
    expect(look.input).not.toContain('Test B:');
    expect(look.input).toContain('EVIDENCE\n{"id":"c1"');

    answers.write = [POSTS()];
    answers.compare = [{ issues: [fine, wrong] }, { issues: [] }];
    const half = await write();
    expect(sent('write').at(-1)!.input).toContain('* Test B says "It is a payments story"');
    expect(sent('write').at(-1)!.input).not.toContain('* Test A says');
    expect(half).toMatchObject({ warnings: [], fixed: ['Test B says "It is a payments story". Its source says something else: Nobody in the evidence calls it that.'] });
  });

  it('counts every report when the second look has no answer', async () => {
    answers.write = [POSTS()];
    answers.compare = [{ issues: [{ where: 'Test B', says: 'It is a payments story', source: 'Nobody in the evidence calls it that' }] }];
    fail.confirm = { status: 500, code: 'server_error' };
    expect((await write()).warnings).toEqual([expect.stringMatching(/^Test B says "It is a payments story"/)]);
    fail.confirm = undefined;
    answers.write = [POSTS()];
    for (const verdicts of [[{ id: 7, right: false }], [{ id: 1, right: 'no' }], [{ id: 1 }], [null], 'fine']) {
      answers.confirm = [{ verdicts }];
      expect((await write()).warnings, JSON.stringify(verdicts)).toHaveLength(1);
    }
  });

  const LONG = HARD.replace('Who owns that at a broker?', 'And that is before anyone has said a word about what happens to all of the collateral over a long holiday weekend. Who owns that at a broker?');
  it('cuts a post that is too long before it is compared, instead of having it all written again', async () => {
    expect(text.postLength(text.readMarked(LONG, new Set(['c1', 'w1']), ['spicy', 'serious']).text)).toBeGreaterThan(280);
    answers.write = [POSTS({ drafts: [draft('hard', LONG), draft('flip', FLIP)] })];
    answers.cut = [{ texts: [{ id: 1, text: HARD }] }];
    const piece = await write();
    expect(requests.map((request) => request.kind)).toEqual(['write', 'cut', 'compare']);
    expect(sent('cut')[0]).toMatchObject({ model: 'gpt-6.2-sol' });
    expect(sent('cut')[0].input).toMatch(/^TEXTS\n\{"id":1,"now":3\d\d,"most":280,"text":"I have a question:\\nis it possible/);
    expect(sent('cut')[0].input).toContain('holidays.</serious>[c1]');
    expect(sent('compare')[0].input).not.toContain('long holiday weekend');
    expect(piece.drafts[0]).toMatchObject({ opener: 'question', opener_end: 18 });
    expect(piece.drafts[0].posts[0].text).toMatch(/exactly that\. Who owns that at a broker\?$/);
    expect(piece.drafts[0].posts[0].cites.map((cite) => cite.ids)).toEqual([['c1'], ['w1']]);
    expect(piece).toMatchObject({ warnings: [], fixed: [expect.stringMatching(/^Test A was 3\d\d characters, so it was cut to 2\d\d\.$/)] });
  });

  it('does not take a cut that says something else', async () => {
    const cut = async (words: string) => {
      answers.write = [POSTS({ drafts: [draft('hard', LONG), draft('flip', FLIP)] })];
      answers.cut = [{ texts: [{ id: 1, text: words }] }];
      const piece = await write();
      expect(piece.fixed).toEqual([]);
      return piece.warnings;
    };
    const tooLong = [expect.stringMatching(/^Test A is 3\d\d characters; the limit is 280\.$/)];
    expect(await cut(HARD.replace('already funds', 'and 12 banks fund'))).toEqual(tooLong);
    expect(await cut(HARD.replace('Harborpay already funds cards through weekends', 'Nobody else moves any cash on such days'))).toEqual(tooLong);
    // Half of it gone is no cut any more, and an id nobody gave stands for nothing.
    expect(await cut(HARD.replace(/<serious>[\s\S]*$/, '[c1]'))).toEqual(tooLong);
    expect(await cut(HARD.replace('[c1]', '[c1][c99]'))).toEqual(tooLong);
    expect(await cut(HARD.replace('I have a question:\nis', 'Is'))).toEqual(tooLong);
    expect(await cut(HARD.replace(/\[[cw]1\]/g, ''))).toEqual(tooLong);
    expect(await cut(LONG)).toEqual(tooLong);
    expect(await cut('')).toEqual(tooLong);
    fail.cut = { status: 500, code: 'server_error' };
    expect(await cut(HARD)).toEqual(tooLong);
  });

  it('counts a LinkedIn post the way LinkedIn does, not the way X does', async () => {
    const shown = (words: string) => text.readMarked(words, new Set(['c1', 'w1']), ['spicy', 'serious']).text;
    let long = `${HARD}\n\nEach € has to wait.`;
    while (shown(`${long} Each € has to wait.`).length <= settings.PREP_LIMITS.linkedin) long += ' Each € has to wait.';
    // X counts a euro sign as two.
    expect(text.postLength(shown(long))).toBeGreaterThan(settings.PREP_LIMITS.linkedin);
    answers.write = [POSTS({ drafts: [draft('hard', long), draft('flip', FLIP)] })];
    const piece = await write({ format: 'linkedin' });
    expect(sent('cut')).toEqual([]);
    expect(piece.warnings.filter((warning) => /characters/.test(warning))).toEqual([]);
  });

  it('tells the second answer what the first was cut to', async () => {
    answers.write = [POSTS({ drafts: [draft('hard', LONG), draft('flip', FLIP.replace('[c2]', '[c1]'))] }), POSTS()];
    answers.cut = [{ texts: [{ id: 1, text: HARD }] }];
    const piece = await write();
    expect(sent('write')[1].input).toContain(`* Test A was too long. It has been cut to this, so write it like this: ${JSON.stringify(text.writeMarked(text.readMarked(HARD, new Set(['c1', 'w1']), ['spicy', 'serious'])))}`);
    expect(piece.fixed).toEqual(['Test B gives the figure 60, which the sources it cites do not have. Check it before you use it.']);
  });

  it('writes one draft on the hook version asked for, with the opener picked for it', async () => {
    answers.write = [POSTS({ drafts: [draft('number', "I bet you didn't know this:\n<spicy>$60 billion sits still.</spicy> <serious>That is what pre-funded accounts hold.[c2]</serious> Who would move it first?")] })];
    const piece = await write({ openers: ['bet'] }, { tests: ['number', 'nonsense'] });
    expect(sent('write')[0].input).toContain("OPENERS\nnumber: I bet you didn't know this\n\nWRITE\nOnly one test draft this time, built on the hook version number");
    expect(sent('write')[0].instructions).toContain('write the hook versions and the draft from those');
    expect(piece.drafts.map((item) => [item.hook, item.opener, item.opener_end > 0])).toEqual([['number', 'bet', true]]);
    expect(piece.hooks).toHaveLength(4);
    expect(piece.warnings).toEqual([]);
    // Two at the most, whatever is asked for; and a blog post starts another way.
    answers.write = [POSTS()];
    expect((await write({}, { tests: ['hard', 'flip', 'number'] })).drafts).toHaveLength(2);
    expect(sent('write').at(-1)!.input).toMatch(/OPENERS\nhard: .*\nflip: .*\n\n/);
    await expect(write({ format: 'blog' })).rejects.toMatchObject({ code: 'invalid_format' });
  });

  it('saves a piece that could not be compared, and says so', async () => {
    answers.write = [POSTS()];
    fail.compare = { status: 500, code: 'server_error' };
    const piece = await write();
    expect(sent('write')).toHaveLength(1);
    expect(piece).toMatchObject({ warnings: [], compared: false, mismatches: [] });
  });

  it('keeps the first answer when the second is worse', async () => {
    const wrong = HARD.replace('Harborpay already funds', 'Tessaro already funds');
    answers.write = [POSTS({ drafts: [draft('hard', wrong), draft('flip', FLIP)] }), POSTS({ drafts: [draft('hard', wrong.replace('weekends', '80% of weekends')), draft('flip', FLIP)] })];
    const piece = await write();
    expect(sent('write')).toHaveLength(2);
    expect(piece.warnings).toEqual(['Test A names Tessaro, which neither your question nor the evidence mentions.']);
  });

  it('saves what still fails with a warning Mark can check', async () => {
    const long = `${HARD} ${'And on it goes. '.repeat(6)}`;
    answers.write = [POSTS({ drafts: [draft('hard', long), draft('flip', FLIP.replace('[c2]', '[c1]').replace('Nobody tells you this:', 'Here is a thing:'))] })];
    const piece = await write();
    expect(sent('write')).toHaveLength(2);
    expect(sent('write')[1].input).toContain('Test B: the figure 60 is not in the evidence cited there. c2 may have it: cite the right item, or leave the figure out.');
    expect(piece.warnings).toEqual([
      expect.stringMatching(/^Test A is \d{3} characters; the limit is 280\.$/),
      'Test B does not start with its opener, "Nobody tells you this".',
      'Test B gives the figure 60, which the sources it cites do not have. Check it before you use it.',
    ]);
    // What is still wrong was not put right.
    expect(piece.fixed).toEqual([]);
  });

  it('catches emoji, hashtags, links, invented dates and quotes nobody said', async () => {
    const bad = `${HARD.replace('Who owns that at a broker?', '')}🚀 #perps https://x.example In March 2024 Ada said “we will replace every bank by Sunday”. Agreed?`;
    answers.write = [POSTS({ drafts: [draft('hard', bad), draft('flip', FLIP)] })];
    const { warnings } = await write();
    expect(warnings).toEqual(expect.arrayContaining(['Test A has an emoji.', 'Test A has a hashtag.', 'Test A has a link.', 'Test A gives the date March 2024, which no source has.', 'Test A puts "we will replace every bank by Sunday" in quotation marks, but no source has those exact words.']));
    const exact = HARD.replace('Who owns that at a broker?', 'Ada: “funds cards around the clock, including weekends”.[c1] Agreed?');
    answers.write = [POSTS({ drafts: [draft('hard', exact), draft('flip', FLIP)] })];
    expect((await write()).warnings.filter((warning) => /quotation/.test(warning))).toEqual([]);
  });

  it('says when a draft cites nothing or talks about the research', async () => {
    answers.write = [POSTS({ drafts: [draft('hard', HARD.replace(/\[[cw]1\]/g, '')), draft('flip', FLIP.replace('Which of your clients would move that money first?', 'My research shows who pays. Who moves first?'))] })];
    expect((await write()).warnings).toEqual(['Test A cites no evidence.', 'Test B talks about the research itself ("My research shows").']);
  });

  it('has nothing against his own reading or the words of the trade', async () => {
    const plain = HARD.replace('Who owns that at a broker?', 'My reading: ACH rests. Whose job?');
    answers.write = [POSTS({ drafts: [draft('hard', plain), draft('flip', FLIP)] })];
    expect((await write()).warnings).toEqual([]);
    expect(sent('write')).toHaveLength(1);
  });

  it('gives LinkedIn 1,300 characters and says when a post is longer', async () => {
    const long = `${HARD}\n\n${'Money that waits for Monday is money that cannot trade on Sunday. '.repeat(9)}Who owns that at a broker?`;
    answers.write = [POSTS({ drafts: [draft('hard', long), draft('flip', `${FLIP}\n\n${'It adds up. '.repeat(100)}Who pays?`)] })];
    const piece = await write({ format: 'linkedin' });
    expect(piece.drafts[0].posts[0].text.length).toBeGreaterThan(800);
    expect(piece.warnings).toEqual([expect.stringMatching(/^Test B is 1,\d{3} characters; the limit is 1,300\.$/)]);
    expect(sent('write')[0].instructions).toContain('Each draft is one LinkedIn post of 700 to 1,300 characters');
  });

  it('follows the words Mark gives a tone, and takes outside facts only from a web address', async () => {
    prompts.savePromptControl('prep_tones', settings.DEFAULT_PREP_TONES.replace('Spicy: ', 'Spicy: Name the loser. '), 'mark');
    answers.write = [POSTS()];
    const piece = await write({}, { outside: [...outside, { ...outside[0], fact: 'A fact with an address that is no web page.', url: 'javascript:alert(1)' }] });
    prompts.savePromptControl('prep_tones', settings.DEFAULT_PREP_TONES, 'mark');
    expect(sent('write')[0].instructions).toContain('First: Spicy. Name the loser. Take a clear side');
    expect(piece.outside.map((item) => item.url)).toEqual(['https://news.example/norvik']);
  });

  it('does not write again over a tone that is not marked or a missing question', async () => {
    answers.write = [POSTS({ drafts: [draft('hard', HARD.replace(/<\/?serious>/g, '')), draft('flip', FLIP.replace('Which of your clients would move that money first?', 'That is all.'))] })];
    const piece = await write();
    expect(sent('write')).toHaveLength(1);
    expect(piece.warnings).toEqual([]);
  });

  it('leaves out a spicier line that does not hold up, and one nobody asked for', async () => {
    answers.write = [POSTS({ spicier: { text: 'Quillex lost 99% of its users over it, and nobody there will say so.[c3]' } })];
    expect((await write()).spicier).toBeNull();
    answers.write = [POSTS({ spicier: { text: 'Quillex called its repayment a one-time decision, and nobody asked why.' } })];
    expect((await write()).spicier).toBeNull();
    answers.write = [POSTS({ drafts: [draft('hard', HARD.replace(/<\/?spicy>/g, '')), draft('flip', FLIP.replace(/<\/?spicy>/g, ''))] })];
    const calm = await write({ tones: ['serious'] });
    expect(calm.spicier).toBeNull();
    expect(sent('write').at(-1)!.instructions).not.toContain('spicier');
  });

  it('suggests a name only when the evidence has it and the drafts do not', async () => {
    answers.write = [POSTS({ could_name: 'Perp[ABC]' })];
    expect((await write()).could_name).toBe('Perp[ABC]');
    answers.write = [POSTS({ could_name: 'Tessaro' })];
    expect((await write()).could_name).toBeNull();
  });

  it('writes threads of five to seven posts, without the numbers the AI put on them', async () => {
    const posts = [HARD.split('\n\n')[0], '<spicy>Banks close. Markets that never close do not wait for them.</spicy>', '<serious>Harborpay funds cards around the clock.[c1]</serious>', 'About $60 billion sits in pre-funded accounts.[c2]', 'So who at a broker owns weekend funding?'];
    answers.write = [POSTS({ drafts: [draft('hard', posts.map((post, index) => `${index + 1}/5 ${post}`)), draft('flip', posts.slice(0, 3))] })];
    const piece = await write({ format: 'thread' });
    expect(piece.drafts[0].posts.map((post) => post.text.slice(0, 14))).toEqual(['I have a quest', 'Banks close. M', 'Harborpay fund', 'About $60 bill', 'So who at a br']);
    expect(piece.drafts[0].opener_end).toBe(18);
    expect(piece.warnings).toEqual(expect.arrayContaining(['Test B has 3 posts instead of 5 to 7.']));
    expect(sent('write')[0].instructions).toContain('Each draft is a thread of 5 to 7 posts');
  });

  it('looks for connections itself when none were sent', async () => {
    answers.topics = [{ topics: [1, 2], words: [] }];
    answers.connections = [(request: Request) => ({ connections: [{ id: claimLines(request)[0].id, why: 'Money that moves when banks do not.' }], coverage: 'One claim is close to the question, from September 2026.', missing: null, harder: 'on a Sunday, with no pre-funding' })];
    answers.write = [POSTS({ hooks: HOOKS.map((hook) => ({ ...hook, text: hook.text.replace(/\$60 billion|\[c2\]/g, 'money') })), drafts: [draft('hard', HARD.replace('[w1]', '')), draft('flip', FLIP.replace(/About.*?\[c2\]/, 'Money sits still over a weekend.[c1]'))] })];
    const piece = await write({}, { connections: [], outside: [] });
    expect(requests.map((request) => request.kind)).toEqual(['topics', 'connections', 'write', 'compare']);
    expect(piece.connections).toEqual([expect.objectContaining({ ref: ref(WEEKEND), picked: true })]);
    expect(piece.coverage?.text).toBe('One claim is close to the question, from September 2026.');
    expect(sent('write')[0].input).toContain('HARDER\non a Sunday, with no pre-funding');
  });

  it('refuses to write from nothing, and reports an AI that does not answer without its own words', async () => {
    answers.topics = [{ topics: [], words: [] }];
    answers.connections = [{ connections: [], coverage: '', missing: null, harder: '' }];
    await expect(write({ question: 'Zzyzx?' }, { connections: [], outside: [] })).rejects.toMatchObject({ code: 'no_evidence', status: 409 });
    answers.write = ['not json at all'];
    await expect(write()).rejects.toMatchObject({ code: 'not_usable', status: 503 });
    const before = database.one<{ n: number }>('SELECT count(*) AS n FROM workflow_results')!.n;
    fail.write = { status: 429, code: 'insufficient_quota' };
    const job = (await owner('POST', '/api/prep/jobs', { kind: 'write', settings: choices, connections: picked, outside })).json();
    const done = await finished(job.id);
    expect(done).toMatchObject({ status: 'failed', error: { code: 'ai_unavailable', message: 'The AI provider reported that the account is out of credits.' } });
    expect(JSON.stringify(done)).not.toContain('provider detail');
    expect(database.one<{ n: number }>('SELECT count(*) AS n FROM workflow_results')!.n).toBe(before);
  });
});

async function finished(id: string) {
  for (let tries = 0; tries < 200; tries++) {
    const job = (await owner('GET', `/api/prep/jobs/${id}`)).json();
    if (job.status !== 'running') return job;
    await new Promise((next) => setTimeout(next, 5));
  }
  throw new Error('The job did not finish.');
}

describe('changing a piece', () => {
  const start = async () => { answers.write = [POSTS()]; return writing.writePiece('mark', { settings: choices, connections: picked, outside }); };

  it('rewrites the drafts as asked, from the text as it stands, and keeps the hook versions', async () => {
    const piece = await start();
    answers.write = [{ drafts: [draft('hard', HARD.replace('On bank rails, no. ', '')), draft('flip', FLIP)], careful: [] }];
    const next = await writing.changePiece('mark', { id: piece.id, note: 'Shorter' });
    const request = sent('write').at(-1)!;
    expect(request.input).toContain('CHANGE\nShorter\nChange only what CHANGE asks for');
    expect(request.input).toContain(JSON.stringify({ hook: 'hard', posts: [HARD], pays_off: NOTES && 'asks the hard question, and the next line answers it', tones: NOTES }).slice(0, 120));
    expect(request.instructions).not.toContain('hooks: the four versions');
    expect(next).toMatchObject({ id: piece.id, revision: 1, hooks: piece.hooks, careful: piece.careful });
    expect(next.drafts[0].posts[0].text).not.toContain('On bank rails, no.');
    expect(writing.loadPiece(piece.id, 0).drafts[0].posts[0].text).toContain('On bank rails, no.');
    await expect(writing.changePiece('mark', { id: piece.id, note: ' ' })).rejects.toMatchObject({ code: 'no_change' });
  });

  it('keeps a warning about a hook version while only the drafts change', async () => {
    answers.write = [POSTS()];
    answers.compare = [{ issues: [{ where: 'The hook version "Plain topic"', says: 'means for stablecoin payments', source: 'The evidence says nothing about payments' }] }];
    const piece = await writing.writePiece('mark', { settings: choices, connections: picked, outside });
    expect(piece.warnings).toEqual([expect.stringMatching(/^The hook version "Plain topic" says "means for stablecoin payments"/)]);
    answers.write = [{ drafts: [draft('hard', HARD), draft('flip', FLIP)] }];
    answers.compare = [{ issues: [] }];
    const next = await writing.changePiece('mark', { id: piece.id, note: 'Shorter' });
    expect(next).toMatchObject({ warnings: piece.warnings, mismatches: piece.mismatches, compared: true });
    // A draft keeps the opener it has, even when today's rule would give it another.
    expect(sent('write').at(-1)!.input).toContain('OPENERS\nhard: I have a question\nflip: Nobody tells you this');
  });

  it('leaves a draft the opener it has, whatever today\'s rule would give it', async () => {
    const piece = await start();
    // Pieces from before 27 December 2026 have their openers in the order they were picked.
    const [hard, flip] = piece.drafts;
    const old = { ...piece, settings: { ...piece.settings, openers: ['nobody', 'question'] }, drafts: [{ ...hard, opener: 'nobody' }, { ...flip, opener: 'question' }] };
    database.run('UPDATE workflow_results SET response_json = ? WHERE draft_id = ?', JSON.stringify(old), piece.id);
    const swapped = { drafts: [draft('hard', HARD.replace('I have a question:', 'Nobody tells you this:')), draft('flip', FLIP.replace('Nobody tells you this:', 'I have a question:'))] };
    answers.write = [swapped];
    const next = await writing.changePiece('mark', { id: piece.id, note: 'Shorter' });
    expect(sent('write').at(-1)!.input).toContain('OPENERS\nhard: Nobody tells you this\nflip: I have a question');
    expect(next.drafts.map((item) => [item.opener, item.opener_end > 0])).toEqual([['nobody', true], ['question', true]]);
    answers.write = [{ drafts: [draft('flip', `${FLIP.replace('Nobody tells you this:', 'I have a question:')} ${'It adds up. '.repeat(40)}Who pays?`)] }];
    const post = await writing.convertDraft('mark', { id: piece.id, hook: 'flip', format: 'linkedin' });
    expect(sent('write').at(-1)!.input).toContain('OPENERS\nflip: I have a question');
    expect(post.drafts[0].opener).toBe('question');
  });

  it('opens with two other openers when asked', async () => {
    const piece = await start();
    answers.write = [{ drafts: [draft('hard', HARD.replace('I have a question:', "I bet you didn't know this:").replace(' Who owns that at a broker?', ' Who owns it?')), draft('flip', FLIP.replace('Nobody tells you this:', 'This will cost you money:'))] }];
    const next = await writing.changePiece('mark', { id: piece.id, openers: ['bet', 'cost'] });
    expect(sent('write').at(-1)!.input).toContain("OPENERS\nhard: I bet you didn't know this\nflip: This will cost you money");
    expect(next.settings.openers).toEqual(['bet', 'cost']);
    expect(next.drafts.map((item) => [item.opener, item.opener_end > 0])).toEqual([['bet', true], ['cost', true]]);
    expect(next.warnings).toEqual([]);
  });

  it('drafts another hook version next to the two there are', async () => {
    const piece = await start();
    answers.write = [{ drafts: [draft('number', 'I have a question:\n<spicy>why does $60 billion sit still?</spicy> <serious>That is what pre-funded accounts hold.[c2]</serious> Who would move it first?')] }];
    const next = await writing.draftHook('mark', { id: piece.id, hook: 'number' });
    expect(sent('write').at(-1)!.input).toContain('built on this hook version (id number): What a perps market that never closes means for $60 billion in pre-funded accounts.[c2]');
    expect(next.drafts.map((item) => item.hook)).toEqual(['hard', 'flip', 'number']);
    expect(next.drafts[0]).toEqual(piece.drafts[0]);
    await expect(writing.draftHook('mark', { id: piece.id, hook: 'number' })).rejects.toMatchObject({ code: 'drafted' });
  });

  it('turns a draft into another format as a piece of its own, with the spicier line when asked', async () => {
    const piece = await start();
    const posts = [HARD.split('\n\n')[0], '<spicy>Banks close.</spicy>', '<serious>Harborpay funds cards around the clock.[c1]</serious>', "Quillex called its repayment a one-time decision.[c3]", 'So who at a broker owns weekend funding?'];
    answers.write = [{ drafts: [draft('hard', posts)], careful: ['Keep "planned".'] }];
    const thread = await writing.convertDraft('mark', { id: piece.id, hook: 'hard', format: 'thread', line: true });
    expect(sent('write').at(-1)!.input).toContain('Turn DRAFT into an X thread.');
    expect(sent('write').at(-1)!.input).toContain('Work this line in where it fits: Quillex called its repayment a one-time decision.');
    expect(thread).toMatchObject({ revision: 0, format: 'thread', from: { id: piece.id, format: 'x' }, settings: { format: 'thread' }, spicier: null });
    expect(thread.id).not.toBe(piece.id);
    expect(thread.drafts).toHaveLength(1);
    expect(thread.hooks).toEqual(piece.hooks);
    expect(writing.loadPiece(piece.id).revision).toBe(0);
    await expect(writing.convertDraft('mark', { id: piece.id, hook: 'hard', format: 'x' })).rejects.toMatchObject({ code: 'invalid_format' });
  });

  it('calls a draft that stood alone by its test once another stands next to it', async () => {
    const piece = await start();
    const long = 'It never closes. '.repeat(20);
    answers.write = [{ drafts: [draft('hard', [HARD.split('\n\n')[0], '<spicy>Banks close.</spicy>', `<serious>Harborpay funds cards around the clock.[c1]</serious> ${long}`, 'Quillex called it once.[c3]', 'Who at a broker owns it?'])] }];
    const alone = await writing.convertDraft('mark', { id: piece.id, hook: 'hard', format: 'thread' });
    expect(alone.warnings).toEqual([expect.stringMatching(/^The draft, post 3 is \d+ characters/)]);
    answers.write = [{ drafts: [draft('flip', [FLIP.split('\n\n')[0], 'One.', 'Two.', 'Three.[c2]', 'Who pays?'])] }];
    const both = await writing.draftHook('mark', { id: alone.id, hook: 'flip' });
    expect(both.warnings).toEqual([expect.stringMatching(/^Test A, post 3 is \d+ characters/)]);
  });

  it('keeps a text Mark edited himself, checks its figures and moves the marks with it', async () => {
    const piece = await start();
    const edited = `${piece.drafts[0].posts[0].text.replace('Who owns that at a broker?', 'It moves 45% of it.')}`;
    const response = await owner('PUT', '/api/prep/text', { id: piece.id, hook: 'hard', post: 0, text: edited });
    expect(response.statusCode).toBe(200);
    const next = response.json();
    expect(next).toMatchObject({ revision: 1, warnings: ['Test A gives the figure 45, which the sources it cites do not have. Check it before you use it.'] });
    expect(next.drafts[0]).toMatchObject({ edited: true, opener_end: 18 });
    expect(next.drafts[0].posts[0].cites).toHaveLength(2);
    expect(next.drafts[1]).toEqual(piece.drafts[1]);
    // The same text again is no new revision.
    expect((await owner('PUT', '/api/prep/text', { id: piece.id, hook: 'hard', post: 0, text: edited })).json().revision).toBe(1);
    expect((await owner('PUT', '/api/prep/text', { id: piece.id, hook: 'plain', post: 0, text: 'x' })).statusCode).toBe(404);
  });

  it('reads an older brief but does not change it', async () => {
    database.run("INSERT INTO content_drafts (id, template_type, focus, raw_output, created_at, updated_at, origin) VALUES ('draft_old', 'speaking_prep', 'An old brief', 'Old', '2026-01-01', '2026-01-01', 'ingested')");
    database.run("INSERT INTO workflow_results (draft_id, revision, kind, response_json, input_json, created_at) VALUES ('draft_old', 0, 'prep', ?, '{}', '2026-01-01')", JSON.stringify({ id: 'draft_old', revision: 0, overview: 'Old', points: [], sources: [] }));
    expect(() => writing.loadPiece('draft_old')).toThrow(expect.objectContaining({ code: 'old_brief', status: 409 }));
    expect(() => writing.loadPiece('nothing')).toThrow(expect.objectContaining({ code: 'not_found', status: 404 }));
    expect((await owner('GET', '/api/workflows/draft_old')).json().revisions[0].result.overview).toBe('Old');
  });
});

describe('talking points', () => {
  const write = (answer: unknown) => { answers.write = [answer]; return writing.writePiece('mark', { settings: { ...choices, format: 'points', audience: null, audience_note: 'a partnerships lead at Harborpay', goal: 'expertise', tones: ['serious', 'sharp'] }, connections: forPoints, outside }); };

  it('writes an opener, points with evidence, answers, questions and a close', async () => {
    const piece = await write(POINTS);
    expect(sent('write')).toHaveLength(1);
    expect(sent('write')[0].instructions).toContain('You write talking points for a meeting');
    expect(sent('write')[0].instructions).not.toContain('hooks: the four versions');
    expect(sent('write')[0].instructions).toContain('Talking points: Made to be said');
    expect(sent('write')[0].instructions).not.toContain('Hook versions: Four');
    expect(sent('write')[0].input).toContain('AUDIENCE\na partnerships lead at Harborpay');
    expect(sent('write')[0].input).toContain('MORE CLAIMS (for the other points');
    expect(piece).toMatchObject({ format: 'points', drafts: [], hooks: [], warnings: [], points: { title: POINTS.title, line: POINTS.line } });
    expect(piece.points!.points.map((point) => point.back.cites[0].ids)).toEqual([['c1'], ['c2'], ['c3']]);
    expect(piece.points!.pushback[0]).toMatchObject({ they: 'Perps are a crypto niche.', you: { cites: [{ ids: ['c4'] }] } });
    expect(piece.points!.seconds).toBeGreaterThan(30);
    expect(database.one<{ template_type: string }>('SELECT template_type FROM content_drafts WHERE id = ?', piece.id)!.template_type).toBe('speaking_prep');
  });

  it('has every part compared with its source under its own name', async () => {
    answers.compare = [{ issues: [{ where: 'Answer 2', says: 'None funds cards through a bank holiday today', source: 'The claim is about Harborpay, not about banks' }] }];
    const piece = await write(POINTS);
    expect(sent('compare')[0].input).toMatch(/TEXTS\nThe opener:\n[\s\S]*Point 1:\nA market that never closes needs money[\s\S]*Answer 2:\n[\s\S]*The close:\n[\s\S]*A note:\n/);
    expect(piece.warnings).toEqual(['Answer 2 says "None funds cards through a bank holiday today". Its source says something else: The claim is about Harborpay, not about banks.']);
    expect(sent('write')[0].instructions).not.toContain('Two examples of the form');
  });

  it('checks each part against what it cites, and counts what backs a point up for the whole point', async () => {
    const piece = await write({ ...POINTS, points: [...POINTS.points.slice(0, 2), { ...POINTS.points[2], back: 'It repaid $88 million, which Tessaro praised.[c3]' }] });
    expect(sent('write')).toHaveLength(2);
    expect(piece.warnings).toEqual(['Point 3 gives the figure 88, which the sources it cites do not have. Check it before you use it.', 'Point 3 names Tessaro, which neither your question nor the evidence mentions.']);
    const thin = await write({ ...POINTS, points: POINTS.points.slice(0, 2).map((point) => ({ ...point, back: point.back.replace(/\[c\d\]/, '') })) });
    expect(thin.warnings).toEqual(expect.arrayContaining(['There are 2 points instead of at least 3.', 'Point 1 has nothing that backs it up.']));
  });

  it('rewrites them as asked', async () => {
    const piece = await write(POINTS);
    answers.write = [{ ...POINTS, line: 'Rails decide who trades on a Sunday.' }];
    const next = await writing.changePiece('mark', { id: piece.id, note: 'A shorter last line' });
    expect(sent('write').at(-1)!.input).toContain('CURRENT\n{"title":"What a market that never closes means for Harborpay"');
    expect(next).toMatchObject({ revision: 1, points: { line: 'Rails decide who trades on a Sunday.' } });
    await expect(writing.convertDraft('mark', { id: piece.id, format: 'x' })).rejects.toMatchObject({ code: 'invalid_format' });
  });
});

describe('a blog post', () => {
  const settingsFor = { ...choices, format: 'blog', tones: ['story', 'teacher'], goal: 'expertise', openers: ['question'], length: 'medium' };
  const ARGUMENT = 'People read the plan as a trading story, but whoever funds the market on a Sunday decides who can use it.';
  const OUTLINE = (change: Record<string, unknown> = {}) => ({
    angles: [{ id: 'c2', angle: 'They think funding is free; money that waits is the cost to attack.' }, { id: 'c99', angle: 'This one rests on nothing in the evidence at all.' }], argument: ARGUMENT,
    titles: [{ id: 'flip', text: 'The market that never closes needs money that does not either' }, { id: 'hard', text: 'A Sunday market has a bank problem. Stablecoins fix it.' }, { id: 'number', text: '$60 billion sits in pre-funded accounts' }],
    sections: [
      { title: 'Saturday, 11 p.m.', about: 'A scene: the market is open and the bank is not.', words: 150, ids: [] },
      { title: '2. What NORVIK announced', about: 'The plan in plain words, and that it still needs approval.', words: 150, ids: ['w1'] },
      { title: 'Why bank hours break it', about: 'What it costs to fund a venue in advance.', words: 250, ids: ['c2'] },
      { title: 'Who already moves money on a Sunday', about: 'Harborpay funds cards through weekends.', words: 250, ids: ['[c1]', 'c1', 'c77'] },
      { title: 'What could go wrong', about: 'Quillex repaid a pricing failure once.', words: 200, ids: ['c3'] },
    ],
    add: [{ id: 'c4', section: 3, why: 'Shows how big the market is that would need funding.' }, { id: 'c1', section: 2, why: 'It is used already, so it is left out.' }, { id: 'c99', section: 2, why: 'It is not in the evidence at all.' }],
    checks: ['It says "plans", not "launches": approval is pending.', 'Short.', 'The opening scene reads as an illustration.'],
    ...change,
  });
  const many = (words: string, times: number) => Array.from({ length: times }, () => words).join(' ');
  const SCENE = `<story>Picture a trader on a Saturday night. The market is open and her bank is not.</story>\n\n${many('She waits, and the money waits with her.', 10)}`;
  const COST = `<teacher>Pre-funding means parking cash at the venue in advance.</teacher> About $60 billion of institutional capital sits stranded that way, per Quillex's filing.[c2]\n\n${many('Cash that waits cannot trade.', 30)}`;
  const RAILS = `<story>Some money already moves on a Sunday.</story> Harborpay funds cards around the clock, including weekends and bank holidays.[c1]\n\n${many('Nobody at the till notices.', 30)}`;
  const part = (id: string, words: string) => ({ id, text: words, tones: [{ tone: 'story', how: 'opens on a moment' }] });
  const plan_ = async (change: Record<string, unknown> = {}) => { answers.write = [OUTLINE(change)]; return blogs.writeOutline('mark', { settings: settingsFor, connections: forPoints, outside }); };
  const titles = (piece: import('../src/prep-piece.js').PrepPiece) => piece.blog!.sections.map((section) => section.title);

  it('comes as three titles and an outline that says what each section is built on', async () => {
    const piece = await plan_();
    expect(requests.map((request) => request.kind)).toEqual(['write', 'compare']);
    const [{ instructions, input }] = requests;
    expect(instructions).toContain('You plan a blog post of about 1,200 words');
    expect(instructions).toContain('sections: 5 to 6, in the order they are read');
    expect(instructions).toContain('Blog post: One story for one reader.');
    expect(instructions).not.toMatch(/Hook versions: Four|Talking points: Made|CURRENT is the outline/);
    expect(instructions).toContain('First: Story. Open on a specific moment');
    expect(input).toContain('MORE CLAIMS (for the other sections');
    expect(input).not.toContain('OPENERS');
    expect(sent('compare')[0].input).toContain('The title "Number first":\n$60 billion sits in pre-funded accounts\n\nSection 1:\nSaturday, 11 p.m.: A scene: the market is open and the bank is not.\n\nSection 2:\nWhat NORVIK announced: The plan in plain words, and that it still needs approval. [w1]');
    expect(piece).toMatchObject({ format: 'blog', revision: 0, drafts: [], hooks: [], points: null, warnings: [], compared: true, settings: { openers: [], length: 'medium' } });
    const blog = piece.blog!;
    expect(sent('compare')[0].input).toContain(`TEXTS\nThe argument:\n${ARGUMENT}\n\nThe title "A contrast":`);
    expect(instructions).toContain('angles: before anything else, four different ones');
    expect([blog.argument, piece.angles]).toEqual([ARGUMENT, [{ id: 'c2', text: 'They think funding is free; money that waits is the cost to attack.' }]]);
    expect(blog.title).toBe('The market that never closes needs money that does not either');
    expect(blog.titles.map((title) => title.id)).toEqual(['flip', 'hard', 'number']);
    // Together they come to 1,000 words, so each gets a fifth more.
    expect(blog.sections.map(({ id, title, words, ids, body }) => [id, title, words, ids, body])).toEqual([
      ['s1', 'Saturday, 11 p.m.', 180, [], null], ['s2', 'What NORVIK announced', 180, ['w1'], null], ['s3', 'Why bank hours break it', 300, ['c2'], null],
      ['s4', 'Who already moves money on a Sunday', 300, ['c1'], null], ['s5', 'What could go wrong', 240, ['c3'], null]]);
    expect(blog.add).toEqual([{ id: 'c4', section: 's3', why: 'Shows how big the market is that would need funding.' }]);
    expect(blog.checks).toEqual([{ text: 'It says "plans", not "launches": approval is pending.', done: false }, { text: 'The opening scene reads as an illustration.', done: false }]);
    expect(database.one<{ template_type: string }>('SELECT template_type FROM content_drafts WHERE id = ?', piece.id)!.template_type).toBe('blog_post');
    expect((await owner('GET', '/api/workflows')).json().results.find((row: any) => row.id === piece.id)).toMatchObject({ kind: 'prep', format: 'blog' });
  });

  it('is planned again when a section has nothing to build on or a title says what nobody said', async () => {
    const bad = OUTLINE();
    bad.sections[4] = { ...bad.sections[4], ids: ['c99'] };
    bad.titles[2].text = '$75 billion sits in pre-funded accounts';
    answers.write = [bad, OUTLINE()];
    const piece = await blogs.writeOutline('mark', { settings: settingsFor, connections: forPoints, outside });
    expect(sent('write')[1].input).toContain('* The title "Number first": the figure 75 is not in the evidence. Leave it out.');
    expect(sent('write')[1].input).toContain('* Section 5 has nothing from the evidence to build on.');
    // What was put right names a section by its heading, because sections move.
    expect(piece).toMatchObject({ warnings: [], fixed: [expect.stringMatching(/figure 75/), '"What could go wrong" has nothing from the evidence to build on.'] });
    // What stays wrong is kept where it belongs: with the section, or with the titles.
    answers.write = [{ ...bad, titles: OUTLINE().titles.slice(0, 2), argument: 'Tessaro decides who can trade on a Sunday, and nobody says so.' }];
    const left = await blogs.writeOutline('mark', { settings: settingsFor, connections: forPoints, outside });
    expect(left.warnings).toEqual(['The title "Number first" is missing.', 'The argument names Tessaro, which neither your question nor the evidence mentions.']);
    answers.write = [OUTLINE({ argument: '' })];
    expect((await blogs.writeOutline('mark', { settings: settingsFor, connections: forPoints, outside })).warnings).toEqual(['The outline does not say what the post argues.']);
    expect(left.blog!.sections[4].warnings).toEqual(['This section has nothing from the evidence to build on.']);
    // Two sections do not hold a story of 1,200 words.
    answers.write = [OUTLINE({ sections: OUTLINE().sections.slice(0, 2) }), OUTLINE()];
    expect((await blogs.writeOutline('mark', { settings: settingsFor, connections: forPoints, outside })).fixed).toEqual(['The outline has 2 sections instead of at least 5.']);
  });

  it('has one section written at a time, from the outline and what is written so far', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s1', SCENE)] }];
    const first = await blogs.writeSections('mark', { id: piece.id, sections: ['s1'] });
    const request = sent('write').at(-1)!;
    expect(request.input).toContain(`TITLE\nThe market that never closes needs money that does not either\n\nARGUMENT\n${ARGUMENT}\n\nOUTLINE\n{"id":"s1","place":1,"title":"Saturday, 11 p.m."`);
    expect(request.input).toContain('"built_on":["c2"],"state":"not written yet"');
    expect(request.input).toContain('\n\nWRITE\ns1\n\n');
    expect(request.input).not.toMatch(/WRITTEN SO FAR|CURRENT|CHANGE/);
    expect(request.instructions).toContain('You write sections of the blog post in OUTLINE');
    expect(request.instructions).toContain('such as <story>...</story>');
    expect(first.revision).toBe(1);
    expect(first.blog!.sections[0]).toMatchObject({ id: 's1', warnings: [], compared: true, tones: [{ tone: 'story', how: 'opens on a moment' }, { tone: 'teacher', how: '' }], body: { marks: [{ tone: 'story', start: 0 }] } });
    expect(first.blog!.sections[0].body!.text).toMatch(/^Picture a trader on a Saturday night\. The market is open and her bank is not\.\n\nShe waits/);
    answers.write = [{ sections: [part('s3', COST)] }];
    const second = await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    expect(sent('write').at(-1)!.input).toContain('WRITTEN SO FAR\n{"id":"s1","text":"<story>Picture a trader');
    expect(sent('compare').at(-1)!.input).toMatch(/^TEXTS\nSection 3:\nPre-funding means parking cash/);
    expect(second.blog!.sections.map((section) => Boolean(section.body))).toEqual([true, false, true, false, false]);
    expect(second.blog!.sections[2].body!.cites).toEqual([{ at: expect.any(Number), ids: ['c2'] }]);
    // The outline's own text is what an older screen shows for a section without one.
    expect((await owner('GET', `/api/workflows/${piece.id}`)).json().draft.revisions[0].body).toContain('## What NORVIK announced\n\nThe plan in plain words');
    await expect(blogs.writeSections('mark', { id: piece.id, sections: ['s99'] })).rejects.toMatchObject({ code: 'nothing_to_write' });
    await expect(writing.changePiece('mark', { id: piece.id, note: 'Shorter' })).rejects.toMatchObject({ code: 'invalid_format' });
  });

  it('has the rest written in one go, and only what is wrong written again', async () => {
    const piece = await plan_({ sections: OUTLINE().sections.slice(0, 4) });
    answers.write = [{ sections: [part('s1', SCENE)] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s1'] });
    const news = `<story>A regulated exchange wants in.</story> NORVIK and Perp[ABC] announced a planned market on 29 October 2026, pending approval.[w1]\n\n${many('It is a plan and no more.', 20)}`;
    answers.write = [
      { sections: [part('s2', `What NORVIK announced\n${news}`), part('s3', COST.replace('$60 billion', '$65 billion')), part('s4', RAILS)] },
      { sections: [part('s3', COST)] },
    ];
    const before = requests.length;
    const whole = await blogs.writeSections('mark', { id: piece.id, rest: true });
    expect(requests.slice(before).map((request) => request.kind)).toEqual(['write', 'compare', 'write', 'compare']);
    expect(sent('write').at(-2)!.input).toContain('WRITE\ns2, s3, s4');
    expect(sent('write').at(-1)!.input).toContain('* Section 3: the figure 65 is not in the evidence');
    expect(sent('write').at(-1)!.input).toMatch(/Return the JSON with only the sections that have something to fix/);
    expect(whole.blog!.sections.map((section) => [section.id, section.body!.text.slice(0, 20), section.warnings])).toEqual([
      ['s1', 'Picture a trader on ', []], ['s2', 'A regulated exchange', []], ['s3', 'Pre-funding means pa', []], ['s4', 'Some money already m', []]]);
    expect(whole).toMatchObject({ revision: 2, fixed: ['"Why bank hours break it" gives the figure 65, which the sources it cites do not have. Check it before you use it.'] });
    await expect(blogs.writeSections('mark', { id: piece.id, rest: true })).rejects.toMatchObject({ code: 'nothing_to_write' });
  });

  it('asks again for a section that did not come, and for a sentence that stands in two of them', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s1', SCENE)] }, { sections: [part('s3', COST)] }];
    const both_ = await blogs.writeSections('mark', { id: piece.id, sections: ['s1', 's3'] });
    expect(sent('write').at(-1)!.input).toContain('* Section 3 is missing.');
    expect(both_.blog!.sections.map((section) => Boolean(section.body))).toEqual([true, false, true, false, false]);
    expect(both_.fixed).toEqual(['"Why bank hours break it" is missing.']);
    const again = `${RAILS} The market is open and her bank is not. The desk that funds it waits until Monday morning comes.`;
    answers.write = [{ sections: [part('s4', again), part('s5', `<story>Quillex paid once.</story>[c3] ${many('Prices went wrong for an hour.', 30)} The desk that funds it waits until Monday morning comes. 🚀 #perps`)] }];
    const twice = await blogs.writeSections('mark', { id: piece.id, sections: ['s4', 's5'] });
    expect(twice.blog!.sections.map((section) => section.warnings)).toEqual([[], [], [], ['This section repeats a sentence of "Saturday, 11 p.m.".'],
      ['This section has an emoji.', 'This section has a hashtag.', 'This section repeats a sentence of "Who already moves money on a Sunday".']]);
  });

  it('keeps what is wrong with the section it is in, wherever that moves', async () => {
    const piece = await plan_();
    const bare = COST.replace('.[c2]', '.').replace("per Quillex's filing", 'as Tessaro says');
    answers.write = [{ sections: [part('s3', `${bare} ${many('And on it goes without an end.', 80)}`)] }];
    const wrong = await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    const warnings = ['This section gives the figure 60, which the sources it cites do not have. Check it before you use it.', 'This section names Tessaro, which neither your question nor the evidence mentions.', 'This section cites no evidence.', expect.stringMatching(/^This section has \d{3} words instead of about 300\.$/)];
    expect(wrong.blog!.sections[2].warnings).toEqual(warnings);
    expect(wrong.warnings).toEqual([]);
    const moved = (await owner('PUT', '/api/prep/outline', { id: piece.id, order: ['s3', 's1', 's2', 's4', 's5'] })).json();
    expect(moved.blog.sections[0]).toMatchObject({ id: 's3', warnings });
    // A sentence that stands in another section already is said once too often.
    answers.write = [{ sections: [part('s4', `${RAILS} Pre-funding means parking cash at the venue in advance.`)] }];
    const twice = await blogs.writeSections('mark', { id: piece.id, sections: ['s4'] });
    expect(twice.blog!.sections[3].warnings).toEqual(['This section repeats a sentence of "Why bank hours break it".']);
  });

  it('puts what the second AI finds with the section it is in, under the name the page uses', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s3', COST)] }];
    answers.compare = [{ issues: [{ where: 'Section 3', says: 'Cash that waits cannot trade', source: 'The filing says nothing about trading' }] }];
    const next = await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    expect(next.blog!.sections[2]).toMatchObject({ compared: true, warnings: ['This section says "Cash that waits cannot trade". Its source says something else: The filing says nothing about trading.'], mismatches: [{ where: 's3' }] });
    // After an edit it goes with its words.
    const edit = (words: string) => owner('PUT', '/api/prep/section', { id: piece.id, section: 's3', text: words }).then((response) => response.json());
    const body = next.blog!.sections[2].body!.text;
    expect((await edit(`${body} Yes.`)).blog.sections[2]).toMatchObject({ edited: true, compared: false, warnings: [expect.stringMatching(/cannot trade/)] });
    const clean = await edit(`${body.split('\n\n')[0]} It moves 45% of it.`);
    expect(clean.blog.sections[2]).toMatchObject({ warnings: ['This section gives the figure 45, which the sources it cites do not have. Check it before you use it.'], mismatches: [], body: { cites: [{ ids: ['c2'] }] } });
    expect(clean.revision).toBe(3);
    expect((await edit(clean.blog.sections[2].body.text)).revision).toBe(3);
    expect((await owner('PUT', '/api/prep/section', { id: piece.id, section: 's1', text: 'Not written yet.' })).statusCode).toBe(404);
    expect((await owner('PUT', '/api/prep/section', { id: piece.id, section: 's3', text: ' ' })).statusCode).toBe(400);
  });

  it('writes a section again as asked, from the text as it stands', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s3', COST)] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    await blogs.writeSections('mark', { id: piece.id, sections: ['s3'], note: 'Shorter, and start with the number' });
    expect(sent('write').at(-1)!.input).toContain(`CURRENT\n${JSON.stringify({ id: 's3', text: COST })}\n\nCHANGE\nShorter, and start with the number\nChange only what CHANGE asks for`);
    blogs.editSection('mark', { id: piece.id, section: 's3', text: 'My own words, and nothing else.' });
    expect(writing.loadPiece(piece.id).blog!.sections[2].edited).toBe(true);
    const anew = await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    expect(sent('write').at(-1)!.input).toContain('CHANGE\nWrite it again from another side');
    // It is the AI's text again, not one of his own.
    expect(anew.blog!.sections[2].edited).toBeUndefined();
    // For one that is not written yet, the note is what to keep in mind.
    answers.write = [{ sections: [part('s1', SCENE)] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s1'], note: 'Set it in Lagos' });
    expect(sent('write').at(-1)!.input).toContain('CHANGE\nSet it in Lagos\n\nWRITE\ns1');
  });

  it('puts the text into the outline as it is by the time it is written', async () => {
    const piece = await plan_();
    let release = () => undefined as void;
    answers.write = [{ sections: [part('s1', SCENE), part('s3', COST)] }];
    hold = new Promise((done) => { release = () => done(); });
    const running = blogs.writeSections('mark', { id: piece.id, sections: ['s1', 's3'] });
    blogs.arrangeBlog('mark', { id: piece.id, order: ['s3', 's2', 's1', 's4', 's5'] });
    blogs.arrangeBlog('mark', { id: piece.id, remove: 's1' });
    blogs.arrangeBlog('mark', { id: piece.id, title: 'A title of my own' });
    release();
    const done = await running;
    expect(titles(done)).toEqual(['Why bank hours break it', 'What NORVIK announced', 'Who already moves money on a Sunday', 'What could go wrong']);
    expect(done.blog!.sections[0].body!.text).toMatch(/^Pre-funding means/);
    expect(done.blog!.title).toBe('A title of my own');
    expect(done.revision).toBe(1);
  });

  it('lets Mark change the plan without an AI and without a new revision', async () => {
    const piece = await plan_();
    const change = (body: Record<string, unknown>) => owner('PUT', '/api/prep/outline', { id: piece.id, ...body });
    expect((await change({ title: '  A better   title ' })).json().blog.title).toBe('A better title');
    expect((await change({ argument: ' Whoever funds  it decides. ' })).json().blog.argument).toBe('Whoever funds it decides.');
    expect(titles((await change({ order: ['s2', 's1', 's9'] })).json())).toEqual(['What NORVIK announced', 'Saturday, 11 p.m.', 'Why bank hours break it', 'Who already moves money on a Sunday', 'What could go wrong']);
    expect((await change({ section: { id: 's1', title: 'Saturday night', words: 90_000 } })).json().blog.sections[1]).toMatchObject({ title: 'Saturday night', about: 'A scene: the market is open and the bank is not.', words: 500 });
    const added = (await change({ insert: { after: 's2', title: 'Who is behind it', about: 'Who runs the exchange.' } })).json().blog.sections;
    expect(added[1]).toMatchObject({ id: 's6', title: 'Who is behind it', ids: [], body: null });
    const used = (await change({ use: { id: 'c4', section: 's6' } })).json().blog;
    expect([used.sections[1].ids, used.add]).toEqual([['c4'], []]);
    expect((await change({ check: { index: 1, done: true } })).json().blog.checks.map((check: any) => check.done)).toEqual([false, true]);
    const dropped = (await change({ remove: 's6' })).json();
    expect([dropped.revision, dropped.blog.sections.length]).toEqual([0, 5]);
    expect((await owner('GET', `/api/workflows/${piece.id}`)).json().revisions).toHaveLength(1);
    for (const [body, code] of [[{ title: ' ' }, 'no_title'], [{ argument: ' ' }, 'no_argument'], [{ remove: 's77' }, 'not_found'], [{ use: { id: 'c99', section: 's1' } }, 'not_found'], [{ check: { index: 9 } }, 'not_found'], [{ insert: { title: '' } }, 'no_title'], [{ section: { id: 's1', title: '' } }, 'no_title'], [{}, 'no_change']] as Array<[object, string]>) expect((await change(body as any)).json().error, code).toBe(code);

    // A section that is written takes a revision of its own to go, so its text can be found again.
    answers.write = [{ sections: [part('s3', COST)] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    const gone = (await change({ remove: 's3' })).json();
    expect([gone.revision, gone.blog.sections.some((section: any) => section.id === 's3')]).toEqual([2, false]);
    expect(writing.loadPiece(piece.id, 1).blog!.sections.some((section) => section.body)).toBe(true);
    // Only a blog post has an outline.
    answers.write = [POSTS()];
    const other = await writing.writePiece('mark', { settings: choices, connections: picked, outside });
    expect((await owner('PUT', '/api/prep/outline', { id: other.id, title: 'A title for a post' })).json()).toMatchObject({ error: 'no_blog' });
  });

  it('offers no evidence for a section that is gone, and builds one on six pieces at the most', async () => {
    const piece = await plan_();
    expect(piece.blog!.add.map((item) => item.section)).toEqual(['s3']);
    const six = ['c1', 'c2', 'c3', 'w1', 'c5', 'c6'];
    shared.updatePiece({ ...piece, blog: { ...piece.blog!, sections: piece.blog!.sections.map((section) => (section.id === 's4' ? { ...section, ids: six } : section)) } });
    expect(() => blogs.arrangeBlog('mark', { id: piece.id, use: { id: 'c4', section: 's4' } })).toThrow(expect.objectContaining({ code: 'too_much' }));
    // One it is built on already changes nothing.
    expect(blogs.arrangeBlog('mark', { id: piece.id, use: { id: 'c1', section: 's4' } }).blog!.sections[3].ids).toEqual(six);
    expect(blogs.arrangeBlog('mark', { id: piece.id, remove: 's3' }).blog!.add).toEqual([]);
  });

  it('has room for twelve sections and never loses the last one', async () => {
    const piece = await plan_();
    for (let number = 6; number <= blogs.BLOG_LIMITS.sections; number++) blogs.arrangeBlog('mark', { id: piece.id, insert: { title: `Section number ${number}` } });
    expect(() => blogs.arrangeBlog('mark', { id: piece.id, insert: { title: 'One more' } })).toThrow(expect.objectContaining({ code: 'too_many_sections' }));
    for (const { id } of writing.loadPiece(piece.id).blog!.sections.slice(1)) blogs.arrangeBlog('mark', { id: piece.id, remove: id });
    expect(() => blogs.arrangeBlog('mark', { id: piece.id, remove: 's1' })).toThrow(expect.objectContaining({ code: 'last_section' }));
  });

  it('says above the outline what is wrong with the heading of a section that is written', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s3', COST)] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    const { sections } = OUTLINE();
    const headed = OUTLINE({ sections: [...sections.slice(0, 2).map((section, index) => ({ ...section, id: `s${index + 1}` })), { ...sections[2], id: 's3', title: 'The $75 billion that waits' }, ...sections.slice(3).map((section, index) => ({ ...section, id: `s${index + 4}`, title: index ? 'What Tessaro did wrong' : section.title }))] });
    answers.write = [headed];
    answers.compare = [{ issues: [{ where: 'Section 3', says: 'The $75 billion that waits', source: 'The filing says about $60 billion' }] }];
    const next = await blogs.changeOutline('mark', { id: piece.id, note: 'Better headings' });
    // The text of section 3 passed its own checks, so what is wrong with its heading is said once, above.
    expect(next.warnings).toEqual(['"The $75 billion that waits" gives the figure 75, which the sources it cites do not have. Check it before you use it.', '"The $75 billion that waits" says "The $75 billion that waits". Its source says something else: The filing says about $60 billion.']);
    expect(next.mismatches).toEqual([{ where: '"The $75 billion that waits"', says: 'The $75 billion that waits', source: 'The filing says about $60 billion.' }]);
    expect(next.blog!.sections.map((section) => section.warnings)).toEqual([[], [], [], [], ['This section names Tessaro, which neither your question nor the evidence mentions.']]);
  });

  it('changes the outline as asked and leaves what is written in place', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s3', COST)] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    blogs.arrangeBlog('mark', { id: piece.id, check: { index: 0, done: true } });
    const { sections } = OUTLINE();
    answers.write = [OUTLINE({ sections: [{ ...sections[2], id: 's3', title: 'The price of waiting' }, { ...sections[0], id: 's1' }, { ...sections[1], id: 's3' }, { ...sections[4] }] })];
    const next = await blogs.changeOutline('mark', { id: piece.id, note: 'Start with the cost' });
    const request = sent('write').at(-1)!;
    expect(request.input).toContain('CHANGE\nStart with the cost\nChange only what CHANGE asks for');
    expect(request.input).toContain(`CURRENT\n{"argument":${JSON.stringify(ARGUMENT)},"titles":[`);
    expect(request.input).toContain('"id":"s3","title":"Why bank hours break it","about":"What it costs to fund a venue in advance.","words":300,"ids":["c2"],"written":true');
    expect(request.instructions).toContain('CURRENT is the outline there is, with its argument.');
    // An id that comes twice counts once; the other is a new section.
    expect(next.blog!.sections.map((section) => [section.id, section.title, Boolean(section.body)])).toEqual([['s3', 'The price of waiting', true], ['s1', 'Saturday, 11 p.m.', false], ['s6', 'What NORVIK announced', false], ['s7', 'What could go wrong', false]]);
    expect(next.blog!.checks[0].done).toBe(true);
    expect(next.blog!.title).toBe(piece.blog!.title);
    await expect(blogs.changeOutline('mark', { id: piece.id, note: '' })).rejects.toMatchObject({ code: 'no_change' });
    blogs.arrangeBlog('mark', { id: piece.id, title: 'My own words' });
    answers.write = [OUTLINE({ argument: undefined, titles: OUTLINE().titles.map((title) => ({ ...title, text: `${title.text} again` })) })];
    const other = await blogs.changeOutline('mark', { id: piece.id, note: 'Other titles' });
    // His own title stays, and so does an argument that did not come back.
    expect([other.blog!.title, other.blog!.argument, other.warnings]).toEqual(['My own words', ARGUMENT, []]);
    // One he picked from the three goes when the three do.
    blogs.arrangeBlog('mark', { id: piece.id, title: other.blog!.titles[1].text });
    answers.write = [OUTLINE()];
    expect((await blogs.changeOutline('mark', { id: piece.id, note: 'The first titles again' })).blog!.title).toBe(OUTLINE().titles[0].text);
  });

  it('keeps the warnings of a section that is written when the outline changes', async () => {
    const piece = await plan_();
    answers.write = [{ sections: [part('s3', COST.replace('.[c2]', '.'))] }];
    const { blog } = await blogs.writeSections('mark', { id: piece.id, sections: ['s3'] });
    expect(blog!.sections[2].warnings).toEqual([expect.stringMatching(/^This section gives the figure 60/), 'This section cites no evidence.']);
    answers.write = [OUTLINE({ sections: OUTLINE().sections.map((section, index) => ({ ...section, id: `s${index + 1}` })) })];
    const next = await blogs.changeOutline('mark', { id: piece.id, note: 'A calmer first title' });
    expect(next.blog!.sections[2].warnings).toEqual(blog!.sections[2].warnings);
    expect(next.warnings).toEqual([]);
  });

  it('comes out as Markdown and as formatted text, with its sources as links', async () => {
    const piece = await plan_();
    const news = 'NORVIK plans a *regulated* market for $4.9 billion of open interest, pending approval.[w1] Quillex paid once.[c3]';
    answers.write = [{ sections: [part('s2', news), part('s4', 'Harborpay funds cards around the clock, including weekends & holidays.[c1]\n\nThat is all < nothing.')] }];
    await blogs.writeSections('mark', { id: piece.id, sections: ['s2', 's4'] });
    const copy = (await owner('GET', `/api/prep/blog/${piece.id}/copy`)).json();
    // Quillex's filing has no page of its own, so it is not linked.
    expect(copy.markdown).toBe('# The market that never closes needs money that does not either\n\n## What NORVIK announced\n\nNORVIK plans a regulated market for $4.9 billion of open interest, [pending approval](https://news.example/norvik). Quillex paid once.\n\n## Who already moves money on a Sunday\n\nHarborpay funds cards around the clock, [including weekends & holidays](https://shows.example/weekend).\n\nThat is all \\< nothing.');
    expect(copy.html).toBe('<h2>What NORVIK announced</h2><p>NORVIK plans a regulated market for $4.9 billion of open interest, <a href="https://news.example/norvik">pending approval</a>. Quillex paid once.</p><h2>Who already moves money on a Sunday</h2><p>Harborpay funds cards around the clock, <a href="https://shows.example/weekend">including weekends &amp; holidays</a>.</p><p>That is all &lt; nothing.</p>');
    expect(copy.words).toBe(31);
    expect((await owner('GET', '/api/prep/blog/nothing/copy')).statusCode).toBe(404);
  });

  it('links the words before a citation, six at the most, and nothing across a comma', async () => {
    const { blogCopy } = blogs;
    const items = [{ id: 'c1', kind: 'claim', picked: true, claim: { url: 'https://shows.example/a_(b)' } }, { id: 'w1', kind: 'web', picked: true, fact: { url: 'https://news.example/n' } }, { id: 'c2', kind: 'claim', picked: true, claim: { url: 'javascript:alert(1)' } }] as any[];
    const line = (raw: string) => blogCopy({ pack: { items, counterpoints: [] }, blog: { title: 'T', argument: '', titles: [], checks: [], add: [], sections: [{ id: 's1', title: 'H', about: '', words: 100, ids: [], tones: [], warnings: [], body: text.readMarked(raw, new Set(['c1', 'c2', 'w1'])) }] } }).markdown.split('\n\n').at(-1);
    expect(line('One two three four five six seven eight nine.[w1]')).toBe('One two three [four five six seven eight nine](https://news.example/n).');
    expect(line('It holds $4.9 billion of open interest.[w1]')).toBe('It [holds $4.9 billion of open interest](https://news.example/n).');
    expect(line('Then, after a while, of course.[c1, w1]')).toBe('Then, after a while, [of course](https://news.example/n).');
    expect(line('Nobody says that it closes.[c1]')).toBe('[Nobody says that it closes](https://shows.example/a_%28b%29).');
    expect(line('Ada opened Perp[ABC] for them.[c2]')).toBe('Ada opened Perp[ABC] for them.');
    // A line of text stays one, also when it starts like a list or a quote.
    expect(line('1. That is the first thing.\n- And that is not a list.\n> Nor is this a quote, *or* that_one.')).toBe('1\\. That is the first thing.\n\\- And that is not a list.\n\\> Nor is this a quote, or that\\_one.');
  });

  it('follows a page of Mark\'s own that says nothing about blog posts', () => {
    const own = 'Voice: Plain.\n\nTalking points: Mine.\n\nHook versions: Mine.';
    expect(shared.pageText(own, 'blog')).toMatch(/^Voice: Plain\.\n\nBlog post: One story for one reader\./);
    expect(shared.pageText(`${own}\n\nBlog post: Mine.`, 'blog')).toBe('Voice: Plain.\n\nBlog post: Mine.');
    expect(shared.pageText(`${own}\n\nBlog post: Mine.`, 'x')).toBe('Voice: Plain.\n\nHook versions: Mine.');
    expect(shared.pageText(`${own}\n\nBlog post: Mine.`, 'points')).toBe('Voice: Plain.\n\nTalking points: Mine.');
  });

  it('keeps the length Mark picked, and only for a blog post', () => {
    expect(settings.prepSettings({ ...settingsFor, length: 'long' })).toMatchObject({ format: 'blog', length: 'long', openers: [] });
    expect(settings.prepSettings({ ...settingsFor, length: 'endless' }).length).toBe('medium');
    expect('length' in settings.prepSettings(choices)).toBe(false);
  });

  it('has room for more claims than a post, and gets more connections', async () => {
    const extra = Array.from({ length: 30 }, (_, index) => `2026-10-27-${String(index + 1).padStart(4, '0')}`);
    for (const id of extra) {
      database.run(`INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin) VALUES (?, ?, '2031-07-09T00:00:00Z', 'podcast', 'dashboard', ?, 'defi', 2, 'ingested')`, id, NEWS, `Note ${id} on perps`);
      database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, `NORVIK explains its perps announcement to desk number ${id}.`);
    }
    try {
      const size = (format: string) => evidence.buildPack(settings.prepSettings({ ...choices, format }), [], []).items.length;
      expect([size('x'), size('points'), size('blog')]).toEqual([evidence.PACK.posts, evidence.PACK.points, evidence.PACK.blog]);
      answers.topics = [{ topics: [4], words: ['perps'] }];
      answers.connections = [(request: Request) => ({ connections: claimLines(request).map((claim) => ({ id: claim.id, why: 'It says what the exchange wants to do.' })), coverage: 'It is good on the plan itself, from October 2026.', missing: null, harder: '' })];
      const found = async (format: string) => { research.forgetResearch(); return (await research.findConnections(settings.prepSettings({ ...choices, format }), [], () => undefined)).connections.length; };
      expect([await found('x'), await found('points'), await found('blog')]).toEqual([6, 8, 8]);
    } finally {
      for (const id of extra) { database.run('DELETE FROM event_insights WHERE event_id = ?', id); database.run('DELETE FROM events WHERE id = ?', id); }
    }
  });

  it('is what the job for a new piece writes when Mark picked a blog post', async () => {
    answers.write = [OUTLINE()];
    const done = await finished((await owner('POST', '/api/prep/jobs', { kind: 'write', settings: settingsFor, connections: forPoints, outside })).json().id);
    expect(writing.loadPiece((done.result as any).id)).toMatchObject({ format: 'blog', drafts: [], blog: { argument: ARGUMENT } });
  });
});

describe('the plan', () => {
  const today = new Date().toISOString().slice(0, 10);
  const on = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
  const clear = () => database.run("DELETE FROM generation_meta WHERE key LIKE 'prep.plan.%'");
  const view = async (from = on(0), to = on(6)) => (await owner('GET', `/api/prep/plan?from=${from}&to=${to}`)).json();
  const put = (body: Record<string, unknown>) => owner('PUT', '/api/prep/plan', body);
  const post = async (change: Record<string, unknown> = {}) => { answers.write = [POSTS()]; return writing.writePiece('mark', { settings: { ...choices, ...change }, connections: picked, outside }); };
  beforeEach(() => { clear(); database.run("UPDATE content_drafts SET updated_at = '2026-01-01T00:00:00Z'"); });

  it('puts each test draft on a day of its own, and moves it when it gets another', async () => {
    const piece = await post();
    const first = (await put({ piece: piece.id, hook: 'hard', day: on(1) })).json();
    expect(first).toMatchObject({ day: on(1), time: null, status: 'draft', piece: piece.id, hook: 'hard', aside: false });
    expect((await put({ piece: piece.id, hook: 'flip', day: on(2) })).json().id).not.toBe(first.id);
    expect((await put({ piece: piece.id, hook: 'hard', day: on(3) })).json()).toMatchObject({ id: first.id, day: on(3) });
    expect((await put({ id: first.id, status: 'ready' })).json()).toMatchObject({ day: on(3), status: 'ready' });
    const { cards, loose, drafts, missed } = await view();
    expect(cards.map((card: any) => [card.day, card.test, card.status, card.format])).toEqual([[on(2), 'B', 'draft', 'x'], [on(3), 'A', 'ready', 'x']]);
    expect(cards[1]).toMatchObject({ detail: expect.stringMatching(/^Spicy \+ Serious · 2\d\d characters$/), warnings: 0, news: null, writing: false, problem: null });
    expect(cards[1].text).toBe('I have a question: is it possible to fund a regulated market on a Sunday without pre-funding? On bank rails, no. On stablecoin rails, yes.');
    expect([loose, drafts, missed]).toEqual([[], [], null]);
    // What the piece itself shows of the plan.
    expect((await owner('GET', `/api/prep/plan?piece=${piece.id}`)).json().entries.map((entry: any) => [entry.hook, entry.day, entry.status])).toEqual([['flip', on(2), 'draft'], ['hard', on(3), 'ready']]);
    // Another week shows what was missed in this one.
    expect(await view(on(7), on(13))).toMatchObject({ cards: [], missed: { count: 2, day: on(3) } });
    expect((await owner('GET', `/api/prep/plan/open?from=${on(3)}`)).json()).toEqual({ open: 1 });
    await put({ id: first.id, status: 'posted' });
    expect((await owner('GET', `/api/prep/plan/open?from=${on(0)}`)).json()).toEqual({ open: 1 });
    expect((await view(on(7), on(13))).missed).toEqual({ count: 1, day: on(2) });
    // Without a day it waits below the week; taken out, it is a loose draft again only once both are gone.
    await put({ id: first.id, day: null });
    expect((await view()).loose.map((card: any) => card.id)).toEqual([first.id]);
    expect((await owner('DELETE', `/api/prep/plan/${first.id}`)).json()).toEqual({ removed: first.id });
    expect((await owner('DELETE', `/api/prep/plan/${first.id}`)).statusCode).toBe(404);
    expect(writing.loadPiece(piece.id).id).toBe(piece.id);
  });

  it('shows the rest when one entry cannot be read', async () => {
    const piece = await post();
    await put({ piece: piece.id, hook: 'hard', day: on(1) });
    const [entry] = plan.planEntries();
    organization.writeJson('prep.plan.lost', { ...entry, id: 'lost', piece: 'draft_that_is_gone' });
    database.run("INSERT INTO generation_meta (key, value) VALUES ('prep.plan.broken', '{')");
    expect((await view()).cards.map((card: any) => card.id)).toEqual([entry.id]);
  });

  it('refuses a day, a time or a status that does not exist', async () => {
    const piece = await post();
    for (const [body, code] of [[{ piece: piece.id, day: '2026-02-30' }, 'invalid_day'], [{ piece: piece.id, day: 'tomorrow' }, 'invalid_day'], [{ piece: piece.id, time: '25:00' }, 'invalid_time'], [{ piece: piece.id, status: 'gone' }, 'invalid_status'],
      [{ piece: piece.id, status: 'idea' }, 'invalid_status'], [{ piece: 'nothing', day: on(1) }, 'not_found'], [{ id: 'nothing', day: on(1) }, 'not_found'], [{ day: on(1) }, 'nothing_to_plan']] as Array<[any, string]>) {
      expect((await put(body)).json().error, JSON.stringify(body)).toBe(code);
    }
    expect((await owner('GET', '/api/prep/plan?from=yesterday')).statusCode).toBe(400);
    expect(plan.planEntries()).toEqual([]);
  });

  it('shows new drafts that have no day, until Mark puts them aside', async () => {
    const piece = await post();
    answers.write = [POINTS];
    const points = await writing.writePiece('mark', { settings: { ...choices, format: 'points', tones: [], audience_note: 'coffee with a partnerships lead' }, connections: forPoints, outside });
    const { drafts } = await view();
    expect(drafts.map((card: any) => [card.id, card.piece, card.format])).toEqual(expect.arrayContaining([[null, piece.id, 'x'], [null, points.id, 'points']]));
    expect(drafts.find((card: any) => card.piece === points.id)).toMatchObject({ text: 'Talking points: coffee with a partnerships lead', detail: '3 points · 2 answers · 3 questions', test: null });
    await put({ piece: piece.id, aside: true });
    const after = await view();
    expect([after.drafts.map((card: any) => card.piece), after.loose]).toEqual([[points.id], []]);
    // On a day again, it is back.
    await put({ piece: piece.id, day: on(0) });
    expect((await view()).cards.map((card: any) => card.piece)).toEqual([piece.id]);
    await put({ piece: points.id, day: on(0), time: '10:00' });
    expect((await view()).cards.map((card: any) => [card.format, card.time])).toEqual([['points', '10:00'], ['x', null]]);
    // What was not posted can still be; a meeting that is over cannot be caught up on.
    expect((await view(on(7), on(13))).missed).toEqual({ count: 1, day: on(0) });
    // The meeting moves to another day and still starts at ten.
    expect((await put({ piece: points.id, day: on(1) })).json()).toMatchObject({ day: on(1), time: '10:00' });
    // What is put aside is not still to go out, whatever day it had.
    expect((await owner('GET', `/api/prep/plan/open?from=${on(0)}`)).json()).toEqual({ open: 2 });
    await put({ piece: points.id, aside: true });
    expect((await owner('GET', `/api/prep/plan/open?from=${on(0)}`)).json()).toEqual({ open: 1 });
    // A brief of the old kind is not a draft for the plan.
    database.run("INSERT INTO content_drafts (id, template_type, focus, raw_output, created_at, updated_at, origin) VALUES ('draft_brief', 'speaking_prep', 'A brief', 'Old', ?, ?, 'ingested')", new Date().toISOString(), new Date().toISOString());
    database.run("INSERT INTO workflow_results (draft_id, revision, kind, response_json, input_json, created_at) VALUES ('draft_brief', 0, 'prep', ?, '{}', '2026-01-01')", JSON.stringify({ id: 'draft_brief', revision: 0, overview: 'Old', points: [], sources: [] }));
    expect((await view()).drafts).toEqual([]);
    // Older than a month, a draft is left to Saved work.
    clear();
    database.run("UPDATE content_drafts SET updated_at = '2026-01-01T00:00:00Z'");
    expect((await view()).drafts).toEqual([]);
  });

  it('keeps an idea with what was found for it, and writes it when asked', async () => {
    const idea = (await owner('POST', '/api/prep/plan/ideas', { settings: choices, connections: picked, outside, coverage: { text: 'Nothing on the announcement itself.', missing: null, names: [] }, day: on(2) })).json();
    expect(idea).toMatchObject({ status: 'idea', piece: null, day: on(2), idea: { settings: { question: QUESTION } } });
    expect((await view()).cards).toEqual([expect.objectContaining({ id: idea.id, status: 'idea', text: QUESTION, detail: 'X post idea · Spicy + Serious', piece: null })]);
    expect((await put({ id: idea.id, status: 'ready' })).json().error).toBe('invalid_status');
    fail.write = { status: 429, code: 'insufficient_quota' };
    const failed = await finished((await owner('POST', '/api/prep/jobs', { kind: 'idea', id: idea.id })).json().id);
    expect(failed.error.message).toBe('The AI provider reported that the account is out of credits.');
    expect((await view()).cards[0]).toMatchObject({ status: 'idea', writing: false, problem: 'The AI provider reported that the account is out of credits.' });
    fail = {};
    answers.write = [POSTS()];
    const done = await finished((await owner('POST', '/api/prep/jobs', { kind: 'idea', id: idea.id })).json().id);
    expect(sent('topics')).toEqual([]);
    expect(done.result).toEqual({ entry: idea.id, id: expect.stringMatching(/^draft_/) });
    expect((await view()).cards[0]).toMatchObject({ id: idea.id, day: on(2), status: 'draft', piece: done.result.id, hook: 'hard', problem: null });
    const again = await finished((await owner('POST', '/api/prep/jobs', { kind: 'idea', id: idea.id })).json().id);
    expect(again.error.code).toBe('nothing_to_write');
    expect((await owner('POST', '/api/prep/plan/ideas', { settings: { ...choices, question: '' } })).json().error).toBe('no_question');
  });

  it('writes the idea for a blog post as an outline', async () => {
    const idea = plan.keepIdea('mark', { settings: { ...choices, format: 'blog', tones: ['story'] }, connections: forPoints, outside });
    answers.write = [{ argument: 'Whoever funds a market on a Sunday decides who can use it.', titles: [{ id: 'flip', text: 'A market that never closes' }, { id: 'hard', text: 'Who pays on a Sunday night?' }, { id: 'number', text: '$60 billion that waits for Monday' }], sections: ['One', 'Two', 'Three', 'Four', 'Five'].map((title) => ({ title, about: 'What it costs to fund a venue.', words: 240, ids: ['c2'] })), add: [], checks: [] }];
    const { id } = await plan.draftIdea('mark', { id: idea.id }, () => undefined);
    expect(writing.loadPiece(id).blog!.sections).toHaveLength(5);
    expect((await view()).loose).toEqual([expect.objectContaining({ format: 'blog', status: 'draft', text: 'A market that never closes', detail: '5 sections · 0 written', unfinished: true })]);
  });

  it('says what came in about the same thing after a draft was written', async () => {
    const piece = await post();
    await put({ piece: piece.id, hook: 'hard', day: on(1) });
    const late = `sha256:${'e'.repeat(64)}`;
    const add = (id: string, words: string, captured: string) => {
      database.run("INSERT OR IGNORE INTO sources (source_id, identity_basis, source_type, source_channel, captured_at, title, origin, released_on) VALUES (?, 'test', 'podcast', 'dashboard', ?, 'A later show', 'ingested', '2026-12-20')", late, captured);
      database.run("INSERT INTO events (id, source_id, timestamp, source_type, source_channel, summary, primary_category, significance, origin) VALUES (?, ?, '2031-07-09T00:00:00Z', 'podcast', 'dashboard', ?, 'defi', 3, 'ingested')", id, late, words);
      database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, words);
    };
    database.run('UPDATE sources SET captured_at = ? WHERE source_id IN (?, ?, ?)', '2025-01-01T00:00:00Z', SHOW, FILING, NEWS);
    try {
      add('2026-12-20-0001', 'Harborpay hired a new office manager.', '2031-01-01T00:00:00Z');
      // One shared name is no reason to interrupt him.
      expect((await view()).cards[0].news).toBeNull();
      add('2026-12-20-0002', 'NORVIK got approval for its market with Perp[ABC], and Harborpay will fund it.', '2031-01-01T00:00:00Z');
      expect((await view()).cards[0].news).toEqual({ text: 'NORVIK got approval for its market with Perp[ABC], and Harborpay will fund it.', source_id: late, said: '2026-12-20' });
      await put({ piece: piece.id, hook: 'hard', status: 'posted' });
      expect((await view()).cards[0].news).toBeNull();
      await put({ piece: piece.id, hook: 'hard', status: 'draft' });
      database.run('UPDATE sources SET captured_at = ? WHERE source_id = ?', '2025-01-01T00:00:00Z', late);
      expect((await view()).cards[0].news).toBeNull();
    } finally {
      database.run("DELETE FROM event_insights WHERE event_id LIKE '2026-12-20-%'");
      database.run("DELETE FROM events WHERE id LIKE '2026-12-20-%'");
      database.run('DELETE FROM sources WHERE source_id = ?', late);
      database.run("UPDATE sources SET captured_at = '2031-07-09T00:00:00Z'");
    }
  });

  it('suggests topics by what was said lately and matters, and none that is in the plan', async () => {
    const suggested = () => plan.suggestTopics().map((topic) => topic.key);
    expect((await owner('GET', '/api/prep/suggest')).json()).toMatchObject({ topics: [{ key: 'norvik', title: 'A regulated exchange plans a perps market', category: 'defi', claims: 2, newest: '2026-10-26' }, { key: 'cards' }], batch: [{ format: 'x', tone: 'spicy' }, { format: 'linkedin' }, { format: 'x' }, { format: 'thread' }, { format: 'x' }] });
    // Topics with a single claim are no post yet.
    expect(suggested()).toEqual(['norvik', 'cards']);
    plan.keepIdea('mark', { settings: { ...choices, topic: 'norvik' } });
    expect(suggested()).toEqual(['cards']);
    const piece = await post({ topic: 'cards' });
    expect(suggested()).toEqual(['cards']);
    await put({ piece: piece.id, day: on(0) });
    expect(suggested()).toEqual([]);
  });

  it('takes no more than two topics from one section of the site', () => {
    const organization_ = organization.readJson<any>(organization.ORGANIZATION_KEY);
    const topic = (key: string, category: string) => ({ ...organization_.topics[0], key, category, title: `Topic ${key}` });
    organization.writeJson(organization.ORGANIZATION_KEY, { ...organization_, topics: [topic('a', 'defi'), topic('b', 'defi'), topic('c', 'defi'), topic('d', 'ai')] });
    try { expect(plan.suggestTopics().map((item) => item.key)).toEqual(['a', 'b', 'd']); expect(plan.suggestTopics(1)).toHaveLength(1); } finally { organization.writeJson(organization.ORGANIZATION_KEY, organization_); }
  });

  it('puts what was said lately first, and leaves out what nobody dated', () => {
    const organization_ = organization.readJson<any>(organization.ORGANIZATION_KEY);
    const topic = (key: string, category: string, events: string[]) => ({ ...organization_.topics[0], key, category, title: `Topic ${key}`, claims: events.map(ref) });
    const topics = [topic('a-may', 'defi', [FUNDS, REPAID]), topic('c-october', 'ai', [PLAN, OPEN]), topic('b-september', 'macro', [WEEKEND, KYC])];
    organization.writeJson(organization.ORGANIZATION_KEY, { ...organization_, topics });
    try {
      // Equal in weight and number: the newest first, and the one from May last.
      expect(plan.suggestTopics().map((item) => [item.key, item.newest])).toEqual([['c-october', '2026-10-26'], ['b-september', '2026-09-18'], ['a-may', '2026-05-01']]);
      database.run('UPDATE sources SET released_on = NULL WHERE source_id = ?', NEWS);
      expect(plan.suggestTopics().map((item) => item.key)).toEqual(['b-september', 'a-may']);
    } finally { database.run("UPDATE sources SET released_on = '2026-10-26' WHERE source_id = ?", NEWS); organization.writeJson(organization.ORGANIZATION_KEY, organization_); }
  });

  it('writes a batch in the background, a draft for each day, each in its own way', async () => {
    answers.topics = [{ topics: [1, 2], words: [] }];
    answers.connections = [(request: Request) => ({ connections: claimLines(request).slice(0, 3).map((claim) => ({ id: claim.id, why: 'Money that moves when banks do not.' })), coverage: 'One claim is close to the question, from September 2026.', missing: null, harder: 'on a Sunday, with no pre-funding' })];
    answers.write = [(request: Request) => {
      const hook = /built on the hook version (\w+)/.exec(request.input)![1];
      const opener = /OPENERS\n\w+: (.*)/.exec(request.input)![1];
      const tone = /such as <(\w+)>/.exec(request.instructions)![1];
      const words = `${opener === 'none' ? '' : `${opener}: `}<${tone}>money moves on a Sunday when banks do not.</${tone}> That is the point.[c1] Who pays?`;
      return { hooks: HOOKS.map((item) => ({ ...item, text: 'Money moves on a Sunday when banks do not.' })), drafts: [draft(hook, request.input.includes('Only one test draft') && /thread of 5 to 7/.test(request.instructions) ? [words, 'Two.', 'Three.', 'Four.', 'Five?'] : words)], careful: [], could_name: null };
    }];
    const rows = [{ day: on(1), question: 'Weekend money', topic: 'cards' }, { day: on(2), question: 'Funding in advance', topic: 'stranded' }, { day: on(3), format: 'linkedin', tone: 'wry', question: 'The repayment', topic: 'repaid' }, { day: on(4), question: 'The perps market', topic: 'norvik' }];
    const job = (await owner('POST', '/api/prep/jobs', { kind: 'batch', rows, audience: 'payments', audience_note: '' })).json();
    expect(job.stage).toBe('0 of 4 drafts written');
    // Every one of them is in the plan at once.
    expect((await view()).cards).toHaveLength(4);
    const done = await finished(job.id);
    expect(done).toMatchObject({ status: 'done', stage: '4 of 4 drafts written', result: { written: 4, failed: 0 } });
    const { cards } = await view();
    expect(cards.map((card: any) => [card.day, card.format, card.status, card.hook, card.detail.split(' · ')[0]])).toEqual([[on(1), 'x', 'draft', 'hard', 'Spicy'], [on(2), 'linkedin', 'draft', 'flip', 'Teacher'], [on(3), 'linkedin', 'draft', 'number', 'Wry'], [on(4), 'thread', 'draft', 'flip', 'Story']]);
    const pieces = cards.map((card: any) => writing.loadPiece(card.piece));
    expect(pieces.map((piece: any) => [piece.settings.goal, piece.drafts.length, piece.drafts[0].opener, piece.settings.topic])).toEqual([['conversation', 1, 'question', 'cards'], ['expertise', 1, 'nobody', 'stranded'], ['expertise', 1, 'bet', 'repaid'], ['expertise', 1, null, 'norvik']]);
    expect(pieces[0].settings).toMatchObject({ audience: 'payments', tones: ['spicy'], openers: ['question'] });
  });

  it('leaves a draft that failed as an idea on its day, and says why once when all of them do', async () => {
    answers.topics = [{ topics: [1], words: [] }];
    answers.connections = [(request: Request) => ({ connections: [{ id: claimLines(request)[0].id, why: 'Money that moves when banks do not.' }], coverage: '', missing: null, harder: '' })];
    let asked = 0;
    answers.write = [() => (asked++ ? 'not json' : { hooks: HOOKS, drafts: [draft('hard', HARD)] })];
    const rows = [{ day: on(1), question: 'Weekend money', topic: 'cards' }, { day: on(2), question: 'Funding in advance', topic: 'stranded' }];
    const result = await plan.writeBatch('mark', { rows }, () => undefined);
    expect(result).toEqual({ written: 1, failed: 1 });
    expect((await view()).cards.map((card: any) => [card.status, card.problem])).toEqual(expect.arrayContaining([['draft', null], ['idea', 'The AI did not return a usable text, so nothing was saved. Try again.']]));
    clear();
    research.forgetResearch();
    fail.topics = { status: 429, code: 'insufficient_quota' };
    await expect(plan.writeBatch('mark', { rows }, () => undefined)).rejects.toMatchObject({ code: 'batch_failed', message: 'The AI provider reported that the account is out of credits.' });
    expect((await view()).cards.map((card: any) => card.status)).toEqual(['idea', 'idea']);
    await expect(plan.writeBatch('mark', { rows: [] }, () => undefined)).rejects.toMatchObject({ code: 'no_rows' });
    await expect(plan.writeBatch('mark', { rows: [{ ...rows[0], day: 'soon' }] }, () => undefined)).rejects.toMatchObject({ code: 'invalid_day' });
  });

  it('writes seven drafts at the most, two at a time', async () => {
    let release = () => undefined as void;
    hold = new Promise((done) => { release = () => done(); });
    fail.topics = { status: 429, code: 'insufficient_quota' };
    const rows = Array.from({ length: 9 }, (_, index) => ({ day: on(index), question: `Question number ${index + 1}` }));
    const running = plan.writeBatch('mark', { rows }, () => undefined).catch(() => 'failed');
    await vi.waitFor(() => expect(sent('topics').length).toBeGreaterThan(1));
    await new Promise((done) => setTimeout(done, 30));
    expect(sent('topics')).toHaveLength(2);
    expect(plan.planEntries()).toHaveLength(7);
    release();
    expect(await running).toBe('failed');
    expect(sent('topics')).toHaveLength(7);
  });

  it('keeps the day Mark gives a draft while it is being written, and loses nothing when he takes it out', async () => {
    const idea = plan.keepIdea('mark', { settings: choices, connections: picked, outside, day: on(1) });
    let release = () => undefined as void;
    hold = new Promise((done) => { release = () => done(); });
    answers.write = [POSTS()];
    const running = plan.draftIdea('mark', { id: idea.id }, () => undefined);
    expect((await view()).cards[0].writing).toBe(true);
    await expect(plan.draftIdea('mark', { id: idea.id }, () => undefined)).rejects.toMatchObject({ code: 'busy' });
    await put({ id: idea.id, day: on(5) });
    release();
    await running;
    expect((await view()).cards).toEqual([expect.objectContaining({ day: on(5), status: 'draft', writing: false })]);
    const other = plan.keepIdea('mark', { settings: choices, connections: picked, outside });
    hold = new Promise((done) => { release = () => done(); });
    const second = plan.draftIdea('mark', { id: other.id }, () => undefined);
    plan.dropEntry('mark', other.id);
    release();
    const { id } = await second;
    expect(plan.planEntries()).toHaveLength(1);
    expect((await view()).drafts.map((card: any) => card.piece)).toEqual([id]);
  });

  it('shortens a text to whole sentences, or whole words', () => {
    expect(plan.opening('Short enough.')).toBe('Short enough.');
    expect(plan.opening('One sentence that is quite long already. Another one that does not fit.', 60)).toBe('One sentence that is quite long already.');
    expect(plan.opening('One sentence, which goes on and on without a full stop anywhere in it', 30)).toBe('One sentence, which goes on…');
  });
});

describe('the page', () => {
  it('gets its choices, topics to start from and the models in one answer', async () => {
    const setup = (await owner('GET', '/api/prep/setup')).json();
    expect(setup.formats.map((format: any) => format.id)).toEqual(['x', 'thread', 'linkedin', 'points', 'blog']);
    expect(setup).toMatchObject({ voice: 'Sophisticated but conversational; well read, never stiff or MBA-speak.', models: { write: 'gpt-6.2-astra', research: 'gpt-6.2-sol' }, web: true, presets: [], clash: { spicy: 'neutral' } });
    expect(setup.topics).toHaveLength(3);
    expect(setup.topics.every((topic: any) => topic.key && topic.title)).toBe(true);
    expect((await owner('GET', `/api/prep/names?q=${encodeURIComponent('harborpay')}`)).json()).toEqual({ names: [{ name: 'Harborpay', claims: 2, newest: '2026-09-18' }], text: 'Your research mentions Harborpay in 2 claims (newest Sep 18, 2026).' });
  });

  it('runs a job in the background, once for the same request, and says what it is doing', async () => {
    let release = () => undefined as void;
    hold = new Promise((done) => { release = () => done(); });
    answers.write = [POSTS()];
    const body = { kind: 'write', settings: choices, connections: picked, outside };
    const job = (await owner('POST', '/api/prep/jobs', body)).json();
    expect(job).toMatchObject({ kind: 'write', status: 'running', stage: 'Writing the hook versions and two test drafts' });
    expect((await owner('POST', '/api/prep/jobs', body)).json().id).toBe(job.id);
    expect((await owner('GET', `/api/prep/jobs/${job.id}`)).json().status).toBe('running');
    release();
    const done = await finished(job.id);
    expect(done).toMatchObject({ status: 'done', result: { id: expect.stringMatching(/^draft_/), revision: 0 } });
    expect(sent('write')).toHaveLength(1);
    expect((await owner('GET', '/api/prep/jobs/unknown')).json()).toMatchObject({ error: 'job_lost' });
    expect((await owner('POST', '/api/prep/jobs', { kind: 'constructor' })).json()).toMatchObject({ error: 'invalid_job' });
  });

  it('works on four things at once and no more', async () => {
    let release = () => undefined as void;
    hold = new Promise((done) => { release = () => done(); });
    answers.web = ['{"facts":[]}'];
    const start = (question: string) => owner('POST', '/api/prep/jobs', { kind: 'outside', question });
    const jobs = await Promise.all(['one one', 'two two', 'three three', 'four four'].map(start));
    expect(jobs.map((job) => job.json().status)).toEqual(['running', 'running', 'running', 'running']);
    expect((await start('five five')).statusCode).toBe(429);
    release();
    for (const job of jobs) expect(await finished(job.json().id)).toMatchObject({ status: 'done', result: { facts: [] } });
  });

  it('is closed to guests', async () => {
    for (const [method, url] of [['GET', '/api/prep/setup'], ['GET', '/api/prep/names?q=x'], ['POST', '/api/prep/jobs'], ['GET', '/api/prep/jobs/x'], ['PUT', '/api/prep/text'], ['POST', '/api/prep/presets'], ['DELETE', '/api/prep/presets/x'], ['PUT', '/api/prep/outline'], ['PUT', '/api/prep/section'],
      ['GET', '/api/prep/blog/x/copy'], ['GET', '/api/prep/plan'], ['GET', '/api/prep/plan/open'], ['PUT', '/api/prep/plan'], ['POST', '/api/prep/plan/ideas'], ['DELETE', '/api/prep/plan/x'], ['GET', '/api/prep/suggest']]) {
      expect([url, (await inject(guestCookie, method, url, method === 'GET' ? undefined : {})).statusCode]).toEqual([url, 403]);
    }
  });

  // Last, because it uses up what may be started in a minute.
  it('starts no more than twenty jobs a minute', async () => {
    const codes: string[] = [];
    for (let number = 0; number < 21; number++) codes.push((await owner('POST', '/api/prep/jobs', { kind: 'nothing' })).json().error);
    expect(codes[0]).toBe('invalid_job');
    expect(codes.at(-1)).toBe('rate_limited');
  });
});
