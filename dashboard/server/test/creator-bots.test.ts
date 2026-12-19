import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Episode, Passage } from '../src/creator-material.js';

/**
 * The Haseeb and Tarun bots write from every Chopping Block episode on the
 * site and call OpenAI directly. The material tests use invented transcripts;
 * the draft test adds a Chopping Block episode of its own, about an invented
 * "Zorblax" venue that no real research mentions, and stands in for OpenAI.
 */

const transcript = [
  '[Haseeb]',
  'Welcome back to the Chopping Block. [laughs] Today we are talking about fee switches.',
  '',
  '[Haseeb]',
  'And yes, the guest showed up on time.',
  '',
  '[Tarun]',
  'The fee switch is really a question about who captures value once the venue stops subsidizing makers.',
  '',
  '[chuckles]',
  '',
  '[Speaker 3]',
  'Can I jump in here?',
].join('\n');

const openai = { calls: [] as Array<{ method: string; path: string; body: any }>, text: '' };
const hermes = vi.hoisted(() => ({ agentCalls: 0 }));
vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { hermes.agentCalls++; throw new Error('The bots should not call the Hermes agent.'); }),
}));

const folder = mkdtempSync(join(tmpdir(), 'creator-bots-'));
// Shaped like a real source id, which the citation cards rely on; no real source hashes to all c's.
const SOURCE = `sha256:${'c'.repeat(64)}`;
const PASSAGE = 'The Zorblax fee switch is a distribution story, not an execution story, because the venue that owns the user keeps the margin.';
let database: typeof import('../src/db.js');
let workflows: typeof import('../src/workflows.js');
let material: typeof import('../src/creator-material.js');

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  process.env.OPENAI_API_KEY = 'sk-test-0123456789abcdefghijklmnop';
  process.env.OPENAI_BASE_URL = 'https://openai.test/v1';
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('https://openai.test/v1', '');
    const call = { method: init.method ?? 'GET', path, body: init.body ? JSON.parse(String(init.body)) : null };
    openai.calls.push(call);
    const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (call.method === 'POST' && path === '/responses') return reply({ id: 'resp_1', status: 'queued' });
    if (call.method === 'GET' && path === '/responses/resp_1') {
      return reply({ id: 'resp_1', status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: openai.text }] }], usage: { input_tokens: 10, output_tokens: 10 } });
    }
    return reply({ id: 'resp_1', deleted: true });
  }));
  database = await import('../src/db.js');
  const ai = await import('../src/ai-client.js');
  ai.openAITiming.pollMs = 1;
  workflows = await import('../src/workflows.js');
  material = await import('../src/creator-material.js');
  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, source_channel, origin)
    VALUES (?, 'test', 'transcript', '2031-06-01T00:00:00Z', 'Zorblax Week', 'The Chopping Block', 'ingested')`, SOURCE);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'source', 'content', 'ingested', 'Zorblax Week', ?)",
    SOURCE, ['[Tom]', 'So what happened with Zorblax?', '', '[Haseeb]', `${PASSAGE} Everyone else is fighting over matching engines that nobody will remember in a year.`].join('\n'));
});
afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('Chopping Block material', () => {
  it('reads speaker turns, joins a speaker\'s consecutive turns and drops stage directions', () => {
    const turns = material.speakerTurns(transcript);
    expect(turns.map((turn) => turn.speaker)).toEqual(['Haseeb', 'Tarun', 'Speaker 3']);
    expect(turns[0].text).toBe('Welcome back to the Chopping Block. Today we are talking about fee switches. And yes, the guest showed up on time.');
    expect(turns[1].text).not.toContain('[chuckles]');
  });

  it('recognizes the creators by first or full name only', () => {
    expect(material.isCreator('Haseeb', 'Haseeb')).toBe(true);
    expect(material.isCreator('Haseeb Qureshi', 'Haseeb')).toBe(true);
    expect(material.isCreator('Tarun Chitra', 'Tarun')).toBe(true);
    expect(material.isCreator('Tom', 'Haseeb')).toBe(false);
    expect(material.isCreator('Haseeb', 'Tarun')).toBe(false);
  });

  it('cuts long turns into whole-sentence passages', () => {
    const text = Array.from({ length: 40 }, (_, n) => `Sentence number ${n} explains one more part of the argument about liquidity.`).join(' ');
    const passages = material.splitPassages(text);
    expect(passages.length).toBeGreaterThan(1);
    expect(passages.every((passage) => passage.length <= 1_200)).toBe(true);
    expect(passages.every((passage) => passage.endsWith('.'))).toBe(true);
    expect(passages.join(' ')).toBe(text);
  });

  it('keeps only the creator\'s passages and drops an episode stored twice', () => {
    const long = '[Haseeb]\n' + 'Perp venues compete on distribution, not on matching engines, and the fee switch shows who owns the user. '.repeat(3);
    const episodes: Episode[] = [
      { source_id: 'a', title: 'Episode A', captured_at: '2026-12-01', content: long },
      { source_id: 'b', title: 'Episode A.docx', captured_at: '2026-12-02', content: long },
      { source_id: 'c', title: 'Episode C', captured_at: '2026-12-03', content: '[Tarun]\n' + 'Governance is a legitimacy problem before it is a voting problem, and every token vote shows it. '.repeat(3) },
    ];
    expect(material.creatorPassages(episodes, 'Haseeb').map((passage) => passage.source_id)).toEqual(['a']);
    expect(material.creatorPassages(episodes, 'Tarun').map((passage) => passage.source_id)).toEqual(['c']);
  });

  it('chooses the best matches first, at most three per episode, then fills with recent episodes', () => {
    const passage = (source_id: string, captured_at: string, text: string): Passage => ({ source_id, title: source_id, captured_at, text });
    const filler = ' This is the rest of what he said on the show, at enough length to count as a substantial passage of his voice.'.repeat(4);
    const passages = [
      ...Array.from({ length: 5 }, (_, n) => passage('match', '2026-01-01', `Stablecoin yield ${n} is a distribution fight.${filler}`)),
      passage('other', '2026-01-02', `Bridges fail at their weakest verifier.${filler}`),
      passage('recent', '2026-12-01', `Restaking is leverage with extra steps.${filler}`),
    ];
    const chosen = material.choosePassages(passages, 'why stablecoin yield matters', 4_000);
    expect(chosen.filter((item) => item.source_id === 'match')).toHaveLength(3);
    expect(chosen.some((item) => item.source_id === 'recent')).toBe(true);
    expect(chosen.reduce((size, item) => size + item.text.length + 1, 0)).toBeLessThanOrEqual(4_000);
  });

  it('searches on the words that carry the request', () => {
    expect(material.searchTerms('Why should Haseeb tweet about the Zorblax fee switch?')).toEqual(['zorblax', 'fee', 'switch']);
  });
});

describe('Haseeb and Tarun drafts', () => {
  it('writes from the Chopping Block material through OpenAI, not the Hermes agent', async () => {
    const tweet = 'Zorblax turning on its fee switch is a distribution story. The venue that owns the user keeps the margin; the matching engine is the part nobody will remember.';
    openai.text = JSON.stringify({ outputs: [{
      text: tweet,
      angle: 'Distribution wins',
      citations: [{ id: SOURCE, quote: 'the venue that owns the user keeps the margin', inference: 'Haseeb made this argument about Zorblax on the show.' }],
    }] });
    const draft = await workflows.generateCreatorDraft({
      creator: 'Haseeb', format: 'tweet', count: 1, tone: 'contrarian', length: 'medium', prompt: 'the Zorblax fee switch',
    }, 'mark');

    expect(hermes.agentCalls).toBe(0);
    const request = openai.calls.find((call) => call.method === 'POST' && call.path === '/responses')!;
    expect(request.body).toMatchObject({ model: 'gpt-6.2-astra', reasoning: { effort: 'medium' } });
    expect(request.body.instructions).toContain('The Chopping Block');
    expect(request.body.input).toContain('creator_voice');
    expect(request.body.input).toContain(PASSAGE);
    expect(request.body.input).not.toContain('So what happened with Zorblax?');

    expect(draft.outputs).toHaveLength(1);
    expect(draft.outputs[0].text).toBe(tweet);
    expect(draft.outputs[0].citations[0].source).toMatchObject({ id: SOURCE, kind: 'source', title: 'Zorblax Week' });
    expect(database.one<{ author: string }>('SELECT author FROM draft_revisions WHERE draft_id = ? AND revision = 0', draft.id)!.author).toBe('OpenAI gpt-6.2-astra');
  });

  it('lists the job in Control Center with its own route', async () => {
    const ai = await import('../src/ai-client.js');
    expect(ai.aiConnection().jobs.map((job) => job.task)).toContain('crypto_creators');
    expect(ai.aiRoutes().crypto_creators).toEqual({ via: 'openai', model: 'gpt-6.2-astra', reasoning: 'medium' });
  });
});
