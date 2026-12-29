import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Try extraction against a stand-in for OpenAI's Responses API. Hermes is a
 * mock that records the tasks it is asked for, so the test can tell which
 * route each extraction took. The source is the test's own, with its text in
 * the search index, where the dashboard reads a source's body.
 */
const hermes = vi.hoisted(() => ({ tasks: [] as string[] }));
vi.mock('../src/hermes-client.js', () => ({
  runHermesAgent: vi.fn(),
  generateWithHermes: vi.fn(async (_input: string, options: { task?: string }) => {
    hermes.tasks.push(String(options?.task));
    return '{"claims": []}';
  }),
}));

const KEY = 'sk-test-0123456789abcdefghijklmnop';
const SOURCE = 'trial-test-source';
const openai = { requests: [] as any[], bad: new Set<number>() };
const claimFor = (part: number) => ({
  claims: [{
    claim: `The guest argues that point number ${part} changes how lending markets price risk.`,
    evidence_block: 0, topic: 'Lending markets and how they price risk', category: 'defi', significance: 3,
    tags: ['lending'], entities: [], dates: [],
    editorial: {
      kind: 'research', headline: `Guest explains point ${part} about lending risk`,
      explanation: `The guest walks through point number ${part}, describing how lenders on chain adjust what they charge when collateral moves and why that matters for borrowers.`,
      why_it_matters: 'It shows how quickly borrowing costs can change when collateral values move.', watch: [],
    },
  }],
});

const folder = mkdtempSync(join(tmpdir(), 'extraction-trial-'));
let database: typeof import('../src/db.js');
let ai: typeof import('../src/ai-client.js');
let trials: typeof import('../src/extraction-trial.js');
let processor: typeof import('../src/source-processor.js');

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  process.env.OPENAI_API_KEY = KEY;
  process.env.OPENAI_BASE_URL = 'https://openai.test/v1';
  let created = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('https://openai.test/v1', '');
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if ((init.method ?? 'GET') === 'POST' && path === '/responses') {
      const body = JSON.parse(String(init.body));
      openai.requests.push(body);
      created++;
      // Each part ends with its own point ("point number N"); the start of a part repeats the end of the one before.
      const listed = String(body.input).split('SOURCE BLOCKS\n').at(-1)!.split(/\n\n(?:PREVIOUS EXTRACTION|Answer with the JSON)/)[0];
      const blocks = JSON.parse(listed) as Array<{ id: number; text: string }>;
      const block = blocks.filter((item) => /point number \d+/.test(item.text)).at(-1)!;
      const part = Number([...block.text.matchAll(/point number (\d+)/g)].at(-1)![1]);
      const text = openai.bad.has(part) ? 'not json at all' : JSON.stringify({ claims: claimFor(part).claims.map((claim) => ({ ...claim, evidence_block: block.id })) });
      return reply({ id: `resp_${created}`, status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
        usage: { input_tokens: 1000, output_tokens: 400, output_tokens_details: { reasoning_tokens: 300 } } });
    }
    return reply({ deleted: true });
  }));
  database = await import('../src/db.js');
  ai = await import('../src/ai-client.js');
  trials = await import('../src/extraction-trial.js');
  processor = await import('../src/source-processor.js');
  ai.openAITiming.pollMs = 1;

  // A source three parts long, each part saying which point it makes.
  const part = (n: number) => `${'Background talk about markets and lending. '.repeat(300)}\nHere the guest makes point number ${n} about lending risk and what lenders charge.\n`;
  const body = [1, 2, 3].map(part).join('\n');
  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin)
    VALUES (?, 'test', 'transcript', '2031-07-07T00:00:00Z', 'Lending risk episode', 'ingested')`, SOURCE);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'source', 'content', 'ingested', 'Lending risk episode', ?)", SOURCE, body);
  database.run("INSERT INTO events (id, source_id, summary, raw_text, origin) VALUES ('2031-07-07-0001', ?, 'A stored claim about lending risk from this episode.', 'stored quote', 'ingested')", SOURCE);
  database.run("INSERT INTO event_insights (event_id, position, text) VALUES ('2031-07-07-0001', 0, 'A stored claim about lending risk from this episode.')");
});

afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

beforeEach(() => {
  openai.requests = [];
  openai.bad.clear();
  hermes.tasks = [];
});

describe('claim extraction route', () => {
  it('stays on Hermes until a model is chosen', async () => {
    expect(ai.aiRoutes().crypto_claims).toEqual({ via: 'hermes', model: 'gpt-5.6-sol', reasoning: 'high' });
    expect(ai.aiConnection().jobs.map((job) => job.task)).toEqual(['crypto_claims', 'crypto_topics', 'crypto_analysis', 'crypto_timeline', 'crypto_dates', 'crypto_creators', 'crypto_ask', 'crypto_explore', 'crypto_prep', 'crypto_prep_research']);
    await processor.extractChunk('A short passage about lending markets that is long enough to quote.', 'Episode');
    expect(hermes.tasks).toEqual(['crypto_claims']);
    expect(openai.requests).toEqual([]);
  });

  it('goes to OpenAI direct with the chosen model once it is set', async () => {
    const calls = () => ai.aiConnection().jobs.find((job) => job.task === 'crypto_claims')!.week.calls;
    const before = calls();
    ai.saveAiRoutes('mark', { crypto_claims: { via: 'openai', model: 'gpt-6.1-terra', reasoning: 'medium' } });
    await processor.extractChunk('Here the guest makes point number 7 about lending risk and what lenders charge.', 'Episode');
    expect(hermes.tasks).toEqual([]);
    expect(openai.requests[0]).toMatchObject({ model: 'gpt-6.1-terra', reasoning: { effort: 'medium' } });
    expect(calls()).toBe(before + 1);
    ai.saveAiRoutes('mark', { crypto_claims: { via: 'hermes', model: 'gpt-5.6-sol', reasoning: 'high' } });
  });
});

describe('Try extraction', () => {
  it('refuses a trial it cannot run', () => {
    expect(() => trials.queueTrial('mark', { source_id: 'nope', model: 'gpt-6-astra', reasoning: 'high' })).toThrow(/Choose a source/);
    expect(() => trials.queueTrial('mark', { source_id: SOURCE, model: 'gpt-5-mini', reasoning: 'high' })).toThrow(/Choose one of these models: gpt-6.2-astra, gpt-6-astra, gpt-6.2-sol, gpt-5.6-sol, gpt-6.1-terra/);
    expect(() => trials.queueTrial('mark', { source_id: SOURCE, model: 'gpt-6-astra', reasoning: 'max' })).toThrow(/low, medium or high/);
  });

  it('runs every part on the chosen model and saves nothing to the research', async () => {
    const events = database.one<{ n: number }>('SELECT count(*) AS n FROM events')!.n;
    const usageBefore = ai.aiConnection().jobs.find((job) => job.task === 'crypto_claims')!.week.calls;
    openai.bad.add(2);
    const queued = trials.queueTrial('mark', { source_id: SOURCE, model: 'gpt-6.2-sol', reasoning: 'high' });
    expect(queued.status).toBe('queued');
    expect(() => trials.queueTrial('mark', { source_id: SOURCE, model: 'gpt-5.6-sol', reasoning: 'high' })).toThrow(/Wait for the trial/);
    expect(() => trials.discardTrial('mark', queued.id)).toThrow(/while it runs/);

    expect(await trials.processTrial()).toBe(true);
    const status = trials.trialStatus();
    const run = status.runs[0];
    expect(status.busy).toBe(false);
    expect(run).toMatchObject({ status: 'ready', parts: 3, done: 3, route: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'high' } });
    // Part 2 failed its checks twice and was noted; the other parts gave one claim each.
    expect(run.claims.map((claim) => claim.part)).toEqual([1, 3]);
    expect(run.claims[0].claim).toContain('point number 1');
    expect(run.claims[0].quote).toContain('point number 1');
    expect(run.failures).toEqual([{ part: 2, error: 'error' }]);
    expect(run.calls).toBe(4);
    expect(run.usage).toEqual({ input: 4000, output: 1600, reasoning: 1200 });
    expect(openai.requests.every((request) => request.model === 'gpt-6.2-sol' && request.reasoning.effort === 'high')).toBe(true);
    expect(hermes.tasks).toEqual([]);
    // The stored claims are listed beside it, and nothing was written to the research or the job's usage.
    expect(status.stored[SOURCE].map((claim) => claim.claim)).toEqual(['A stored claim about lending risk from this episode.']);
    expect(database.one<{ n: number }>('SELECT count(*) AS n FROM events')!.n).toBe(events);
    expect(ai.aiConnection().jobs.find((job) => job.task === 'crypto_claims')!.week.calls).toBe(usageBefore);
    expect(database.one<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'claims.trial'")!.n).toBe(1);

    trials.discardTrial('mark', run.id);
    expect(trials.trialStatus().runs).toEqual([]);
  });

  it('marks a trial cut off by a restart as failed', () => {
    const queued = trials.queueTrial('mark', { source_id: SOURCE, model: 'gpt-5.6-sol', reasoning: 'low' });
    database.run('UPDATE app_settings SET value = ? WHERE key = ?', JSON.stringify({ runs: [{ ...queued, status: 'running' }] }), trials.TRIAL_KEY);
    trials.startTrialWorker();
    expect(trials.trialStatus().runs[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/interrupted by a dashboard restart/) });
  });
});
