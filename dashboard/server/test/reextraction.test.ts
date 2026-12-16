import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Re-extract claims against a stand-in for OpenAI's Responses API. The
 * sources are the test's own, with their text in the search index, where the
 * dashboard reads a source's body. Source A reads cleanly; every answer for
 * source B is broken, so it fails; source C was read after claim extraction
 * moved to its current model, so no run reads it.
 */
vi.mock('../src/hermes-client.js', () => ({
  runHermesAgent: vi.fn(),
  generateWithHermes: vi.fn(async () => '{"claims": []}'),
}));

const KEY = 'sk-test-0123456789abcdefghijklmnop';
const A = 'reextract-source-a';
const B = 'reextract-source-b';
const C = 'reextract-source-c';
const openai = { requests: [] as any[], refuse: false };

const folder = mkdtempSync(join(tmpdir(), 'reextraction-'));
let database: typeof import('../src/db.js');
let ai: typeof import('../src/ai-client.js');
let processor: typeof import('../src/source-processor.js');
let reextraction: typeof import('../src/reextraction.js');
let tools: typeof import('../src/tools.js');
let names: typeof import('../src/name-corrections.js');

const part = (n: number) => `${'Background talk about markets and lending. '.repeat(300)}\nHere Michael Nado makes point number ${n} about lending risk and what lenders charge.\n`;
const bodyA = [1, 2].map(part).join('\n');
const bodyB = `${'Talk about stablecoin reserves and how issuers hold them. '.repeat(40)}\nThe issuer explains its reserve policy in detail.\n`;
/** The passage the new claim for a part quotes: the last block of the part that makes a point. */
const passageOf = (text: string) => processor.evidenceBlocks(text).filter((block) => /point number \d+/.test(block)).at(-1)!;
const research = (sourceId: string) => database.all<{ id: string; summary: string }>(
  `SELECT e.id, e.summary FROM events e WHERE e.source_id = ? AND NOT EXISTS (SELECT 1 FROM event_editorial x WHERE x.event_id = e.id AND x.kind <> 'research') ORDER BY e.id`, sourceId);
const kindOf = (id: string) => database.one<{ kind: string }>('SELECT kind FROM event_editorial WHERE event_id = ?', id)?.kind ?? null;
const fingerprintOf = (id: string) => database.one<{ fingerprint: string }>('SELECT fingerprint FROM event_evidence WHERE event_id = ?', id)!.fingerprint;

async function readAll() {
  for (let step = 0; step < 40; step++) {
    await reextraction.processReextraction();
    const status = reextraction.reextractStatus();
    if (status.run?.status !== 'running') return status;
  }
  throw new Error('the run did not finish');
}

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  process.env.OPENAI_API_KEY = KEY;
  process.env.OPENAI_BASE_URL = 'https://openai.test/v1';
  let created = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('https://openai.test/v1', '');
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if ((init.method ?? 'GET') === 'POST' && path === '/responses') {
      if (openai.refuse) return reply({ error: { code: 'invalid_api_key', message: 'Incorrect API key provided.' } }, 401);
      const body = JSON.parse(String(init.body));
      openai.requests.push(body);
      created++;
      const usage = { input_tokens: 1000, output_tokens: 400, output_tokens_details: { reasoning_tokens: 300 } };
      const answer = (text: string) => reply({ id: `resp_${created}`, status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage });
      if (String(body.input).startsWith('Source title: Reserve policy')) return answer('not json at all');
      const listed = String(body.input).split('SOURCE BLOCKS\n').at(-1)!.split(/\n\n(?:PREVIOUS EXTRACTION|Answer with the JSON)/)[0];
      const blocks = JSON.parse(listed) as Array<{ id: number; text: string }>;
      const block = blocks.filter((item) => /point number \d+/.test(item.text)).at(-1)!;
      const point = Number([...block.text.matchAll(/point number (\d+)/g)].at(-1)![1]);
      return answer(JSON.stringify({ claims: [{
        claim: `Michael Nadeau argues that point number ${point} changes how lending markets price risk.`,
        evidence_block: block.id, topic: 'Lending markets and how they price risk', category: 'defi', significance: 3,
        tags: ['lending'], entities: ['Michael Nadeau'], dates: [],
        editorial: {
          kind: 'research', headline: `Michael Nadeau on point ${point} about lending risk`,
          explanation: `Michael Nadeau walks through point number ${point}, describing how lenders on chain adjust what they charge when collateral moves and why that matters for borrowers.`,
          why_it_matters: 'It shows how quickly borrowing costs can change when collateral values move.', watch: [],
        },
      }] }));
    }
    return reply({ deleted: true });
  }));
  database = await import('../src/db.js');
  ai = await import('../src/ai-client.js');
  processor = await import('../src/source-processor.js');
  reextraction = await import('../src/reextraction.js');
  tools = await import('../src/tools.js');
  names = await import('../src/name-corrections.js');
  ai.openAITiming.pollMs = 1;
  reextraction.reextractTiming.retryMs = 0;
  reextraction.reextractTiming.rateLimitMs = 0;

  // Claim extraction moved to gpt-6.2-astra now; A and B were read before, C after.
  ai.saveAiRoutes('mark', { crypto_claims: { via: 'openai', model: 'gpt-6.2-astra', reasoning: 'high' } });
  const source = (id: string, title: string, body: string, updated: string, captured: string) => {
    database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin) VALUES (?, 'test', 'transcript', ?, ?, 'ingested')`, id, captured, title);
    database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'source', 'content', 'ingested', ?, ?)", id, title, body);
    database.run(`INSERT INTO source_processing (source_id, status, stage, not_before, updated_at, chunks_total, chunks_done, event_count)
      VALUES (?, 'ready', 'complete', ?, ?, 1, 1, 0)`, id, updated, updated);
  };
  source(A, 'Lending risk episode', bodyA, '2026-01-01T00:00:00Z', '2031-07-07T00:00:00Z');
  source(B, 'Reserve policy episode', bodyB, '2026-01-01T00:00:00Z', '2031-07-08T00:00:00Z');
  source(C, 'A later episode', bodyB, '2999-01-01T00:00:00Z', '2031-07-09T00:00:00Z');

  // A's stored claims: the first quotes the passage the new claim for part 1 quotes; the second is worded like the new claim for part 2.
  const stored = (id: string, summary: string, quote: string) => {
    database.run(`INSERT INTO events (id, source_id, timestamp, summary, raw_text, detailed_content, primary_category, significance, origin)
      VALUES (?, ?, '2031-07-07T00:00:00Z', ?, ?, ?, 'markets_trading', 2, 'ingested')`, id, A, summary, quote, summary);
    database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, summary);
    database.run('INSERT INTO event_evidence (event_id, source_id, fingerprint, quote) VALUES (?, ?, ?, ?)', id, A, processor.evidenceFingerprint(A, quote), quote);
    database.run(`INSERT INTO event_editorial (event_id, kind, headline, content_json, updated_at, updated_by)
      VALUES (?, 'research', 'A stored headline about lending', '{"kind":"research","headline":"A stored headline about lending"}', '2031-01-01T00:00:00Z', 'source processor')`, id);
    database.run('INSERT INTO event_tags (event_id, tag) VALUES (?, ?)', id, 'stored-tag');
    database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'evidence', 'ingested', ?, ?)", id, summary, quote);
  };
  const parts = processor.splitSource(bodyA);
  stored('2031-07-07-0001', 'A speaker says point number 1 changes how lending markets price risk.', passageOf(parts[0]));
  stored('2031-07-07-0002', 'Michael Nadeau argues that point number 2 changes how lending markets price risk.', 'A stored passage about lending risk that the new claims do not quote.');
  database.run("UPDATE source_processing SET event_count = 2 WHERE source_id = ?", A);
  // Topics exist, built from the claims stored now.
  database.run("INSERT OR REPLACE INTO generation_meta (key, value) VALUES ('topics.organization.v2', ?)",
    JSON.stringify({ version: 2, generated_at: 'G1', generated_by: 'mark', prompt_revision: 1, topics: [], categories: {} }));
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
  openai.refuse = false;
});

describe('which sources a run reads', () => {
  it('reads ingested sources extracted before claim extraction moved to its current model', () => {
    expect(reextraction.claimsRouteSince()).toBe(database.one<{ created_at: string }>("SELECT created_at FROM audit_log WHERE action = 'ai.routes' ORDER BY id DESC")!.created_at);
    expect(reextraction.reextractScope().sources.map((source) => source.source_id)).toEqual([A, B]);
    const status = reextraction.reextractStatus();
    expect(status.run).toBeNull();
    expect(status.scope).toMatchObject({ sources: 2, claims: 2 });
  });

  it('refuses steps that need a run', () => {
    expect(() => reextraction.switchReextraction('mark', {})).toThrow(/no finished re-extraction/);
    expect(() => reextraction.undoReextraction('mark')).toThrow(/no switch to undo/);
    expect(() => reextraction.discardReextraction('mark')).toThrow(/no re-extraction to discard/);
  });
});

describe('a run, the switch and undo', () => {
  const events = () => database.one<{ n: number }>('SELECT count(*) AS n FROM events')!.n;
  let before = 0;

  it('reads every part with the names list and keeps the new claims out of the research', async () => {
    before = events();
    reextraction.startReextraction('mark');
    expect(() => reextraction.startReextraction('mark')).toThrow(/already under way/);
    const status = await readAll();
    expect(status.run).toMatchObject({ status: 'ready', route: { via: 'openai', model: 'gpt-6.2-astra', reasoning: 'high' } });
    const [a, b] = status.sources;
    expect(a).toMatchObject({ source_id: A, status: 'ready', parts: 2, done: 2, old_claims: 2, new_claims: 2 });
    expect(b).toMatchObject({ source_id: B, status: 'failed' });
    expect(b.error).toMatch(/Part 1 of 1 failed 3 times: its claims failed the evidence checks\. This source keeps its current claims\./);
    // The extraction was told the names list, and every call went to the run's model.
    expect(openai.requests[0].instructions).toContain('Known wrong spellings, each followed by the right one: Nado → Nadeau');
    expect(openai.requests.every((request) => request.model === 'gpt-6.2-astra' && request.reasoning.effort === 'high')).toBe(true);
    expect(status.progress).toMatchObject({ sources: 2, finished: 2, failed: 1, new_claims: 2, old_claims: 2 });
    expect(status.run!.calls).toBe(8);
    expect(status.progress!.cost).toBeCloseTo((8 * 1000 * 8 + 8 * 400 * 40) / 1_000_000, 6);
    // Before and after, for the source that finished: the stored claim crediting "A speaker" goes.
    expect(status.preview).toMatchObject({ sources: 1, old_claims: 2, new_claims: 2, old_unnamed: 1, new_unnamed: 0 });
    expect(status.preview!.categories).toEqual([{ category: 'defi', before: 0, after: 2 }, { category: 'markets_trading', before: 2, after: 0 }]);
    // Nothing changed in the research yet.
    expect(events()).toBe(before);
    expect(research(A).map((row) => row.id)).toEqual(['2031-07-07-0001', '2031-07-07-0002']);
    const compare = reextraction.reextractSource(A);
    expect(compare.old.map((claim) => claim.claim)).toEqual(['A speaker says point number 1 changes how lending markets price risk.',
      'Michael Nadeau argues that point number 2 changes how lending markets price risk.']);
    expect(compare.new.map((claim) => claim.part)).toEqual([1, 2]);
  });

  it('switches: new claims join the research, old ones leave it but still open', () => {
    const result = reextraction.switchReextraction('mark', {});
    expect(result).toEqual({ sources: 1, replaced: 2, added: 2 });
    const now = research(A);
    expect(now.map((row) => row.summary)).toEqual([
      'Michael Nadeau argues that point number 1 changes how lending markets price risk.',
      'Michael Nadeau argues that point number 2 changes how lending markets price risk.',
    ]);
    expect(now.every((row) => row.id > '2031-07-07-0002')).toBe(true);
    expect(events()).toBe(before + 2);
    // The old claims keep their rows and passages, as replaced; their passage moved aside so the new claim could quote it.
    expect(kindOf('2031-07-07-0001')).toBe('replaced');
    expect(kindOf('2031-07-07-0002')).toBe('replaced');
    expect(fingerprintOf('2031-07-07-0001')).toMatch(/^reextract_[\w-]+:replaced:[0-9a-f]{64}$/);
    expect(fingerprintOf(now[0].id)).toBe(processor.evidenceFingerprint(A, passageOf(processor.splitSource(bodyA)[0])));
    expect(tools.getEvent('2031-07-07-0001')).toMatchObject({ summary: 'A speaker says point number 1 changes how lending markets price risk.', replaced: expect.any(String) });
    expect(tools.getEvent(now[0].id)).toMatchObject({ replaced: null });
    // Research lists, search, facets and the source page show only the new claims.
    expect(tools.findEvents({ q: 'lending' }).events.filter((event: any) => event.source_id === A).map((event: any) => event.id).sort()).toEqual(now.map((row) => row.id));
    expect(tools.facetOptions().tags.find((tag: any) => tag.value === 'stored-tag')).toBeUndefined();
    expect(tools.getSource(A)!.events.map((event: any) => event.id).sort()).toEqual(now.map((row) => row.id));
    expect(tools.brief().counts).toMatchObject({ replaced_claims: 2 });
    expect(database.one('SELECT event_count FROM source_processing WHERE source_id = ?', A)).toEqual({ event_count: 2 });
    // The new claims name Michael Nadeau where the transcript says Nado: the entity is kept and the spelling note is added.
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ?', now[0].id)).toEqual([{ value: 'Michael Nadeau' }]);
    expect(names.spellingFor(now[0].id)).toEqual([{ wrong: 'Nado', right: 'Nadeau' }]);
    // Filing into the current Topics waits for a rebuild.
    const status = reextraction.reextractStatus();
    expect(status.run).toMatchObject({ status: 'switched', switched: { sources: 1, replaced: 2, added: 2, organization: 'G1' } });
    expect(status.sources.map((source) => source.status)).toEqual(['switched', 'failed']);
    expect(status.topics).toEqual({ filing_held: true, rebuilt_since_switch: false });
    expect(reextraction.reextractScope().sources.map((source) => source.source_id)).toEqual([B]);
  });

  it('undoes the switch: the old claims come back as they were', () => {
    const added = research(A).map((row) => row.id);
    // Topics are rebuilt from the new claims before the undo.
    database.run("UPDATE generation_meta SET value = json_set(value, '$.generated_at', 'G2') WHERE key = 'topics.organization.v2'");
    expect(reextraction.reextractStatus().topics).toEqual({ filing_held: false, rebuilt_since_switch: true });
    expect(reextraction.undoReextraction('mark')).toEqual({ sources: 1 });
    expect(research(A).map((row) => row.id)).toEqual(['2031-07-07-0001', '2031-07-07-0002']);
    expect(database.one('SELECT kind, updated_at, updated_by FROM event_editorial WHERE event_id = ?', '2031-07-07-0001'))
      .toEqual({ kind: 'research', updated_at: '2031-01-01T00:00:00Z', updated_by: 'source processor' });
    expect(fingerprintOf('2031-07-07-0001')).toBe(processor.evidenceFingerprint(A, passageOf(processor.splitSource(bodyA)[0])));
    expect(added.map(kindOf)).toEqual(['replaced', 'replaced']);
    expect(fingerprintOf(added[0])).toMatch(/:undone:/);
    expect(database.one('SELECT event_count, updated_at FROM source_processing WHERE source_id = ?', A)).toEqual({ event_count: 2, updated_at: '2026-01-01T00:00:00Z' });
    // The rebuilt topics lost the new claims; the old ones wait for the next rebuild instead of being filed into them.
    const status = reextraction.reextractStatus();
    expect(status.run).toMatchObject({ status: 'undone', undone: { sources: 1 } });
    expect(status.topics.filing_held).toBe(true);
    reextraction.resumeFiling('mark');
    expect(reextraction.reextractStatus().topics.filing_held).toBe(false);
    expect(() => reextraction.undoReextraction('mark')).toThrow(/no switch to undo/);
  });

  it('keeps a source whose claims changed after it was read', async () => {
    reextraction.startReextraction('mark');
    expect(reextraction.reextractStatus().sources.map((source) => source.source_id)).toEqual([A, B]);
    await readAll();
    database.run(`INSERT INTO events (id, source_id, summary, origin) VALUES ('2031-07-07-0099', ?, 'A claim added after the source was read.', 'ingested')`, A);
    expect(() => reextraction.switchReextraction('mark', {})).toThrow(/No source was switched/);
    expect(research(A).map((row) => row.id)).toEqual(['2031-07-07-0001', '2031-07-07-0002', '2031-07-07-0099']);
    expect(reextraction.reextractStatus().run!.status).toBe('ready');
    expect(() => reextraction.switchReextraction('mark', { keep: [A] })).toThrow(/No source was switched/);
    reextraction.discardReextraction('mark');
    // The discarded run's claims and the undone run's record are gone.
    expect(database.one<{ n: number }>("SELECT count(*) AS n FROM app_settings WHERE key LIKE 'claims.reextract.%'")!.n).toBe(0);
  });

  it('pauses when the key is refused and goes on when resumed', async () => {
    reextraction.startReextraction('mark');
    openai.refuse = true;
    await reextraction.processReextraction();
    const paused = reextraction.reextractStatus();
    expect(paused.run).toMatchObject({ status: 'paused', message: 'Paused: The AI provider refused the API key. Resume once that is fixed.' });
    expect(paused.sources[0]).toMatchObject({ status: 'queued', done: 0 });
    expect(await reextraction.processReextraction()).toBe(false);
    openai.refuse = false;
    reextraction.resumeReextraction('mark');
    expect((await readAll()).sources[0]).toMatchObject({ status: 'ready', done: 2 });
    reextraction.discardReextraction('mark');
    expect(reextraction.reextractStatus().run!.status).toBe('discarded');
  });
});
