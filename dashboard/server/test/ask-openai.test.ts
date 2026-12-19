import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Ask goes straight to OpenAI on its own AI job. A stand-in for OpenAI's
 * Responses API runs in place of fetch; Hermes is a mock that fails the test if
 * its agent is called.
 */
const hermes = vi.hoisted(() => ({ agentCalls: 0 }));
vi.mock('../src/hermes-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/hermes-client.js')>()),
  runHermesAgent: vi.fn(async () => { hermes.agentCalls++; throw new Error('Ask should not call the Hermes agent.'); }),
}));

const openai = { calls: [] as Array<{ method: string; path: string; body: any }>, text: '' };
const folder = mkdtempSync(join(tmpdir(), 'ask-openai-'));
let database: typeof import('../src/db.js');
let ask: typeof import('../src/ask-context.js');
let ai: typeof import('../src/ai-client.js');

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
  ai = await import('../src/ai-client.js');
  ai.openAITiming.pollMs = 1;
  ask = await import('../src/ask-context.js');
});
afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('Ask on OpenAI direct', () => {
  it('reads the answer out of the JSON, or keeps plain text as it came', () => {
    expect(ask.readAnswer('{"answer":"Spark dropped rsETH first [2026-01-01-0001]."}')).toBe('Spark dropped rsETH first [2026-01-01-0001].');
    expect(ask.readAnswer('```json\n{"answer":"Fenced."}\n```')).toBe('Fenced.');
    expect(ask.readAnswer('  A plain answer.  ')).toBe('A plain answer.');
    expect(ask.readAnswer('{"other":"no answer field"}')).toBe('{"other":"no answer field"}');
  });

  it('answers a topic question through its own job without the Hermes agent', async () => {
    expect(ask.askConnected()).toBe(true);
    expect(ai.aiRoutes().crypto_ask).toEqual({ via: 'openai', model: 'gpt-6.2-astra', reasoning: 'low' });
    const events = database.all<{ id: string }>('SELECT id FROM events ORDER BY id LIMIT 3')
      .map((row) => ({ id: row.id, title: `Source for ${row.id}`, snippet: 'A claim from this event.' }));
    const context = await ask.buildTopicAskContext({
      question: 'Who disagrees, and why?', highlight: '', surrounding: '', history: [],
      topic: { title: 'A topic', dek: '', events },
    });
    openai.text = '{"answer":"Two guests disagree about the timing."}';
    expect(await ask.answerQuestion(context)).toBe('Two guests disagree about the timing.');
    expect(hermes.agentCalls).toBe(0);
    const request = openai.calls.find((call) => call.method === 'POST' && call.path === '/responses')!;
    expect(request.body).toMatchObject({ model: 'gpt-6.2-astra', reasoning: { effort: 'low' }, text: { format: { type: 'json_object' } } });
    expect(request.body.instructions).toMatch(/Return JSON only/);
    expect(request.body.input).toContain('TOPIC EVIDENCE');
    expect(ai.aiConnection().jobs.find((job) => job.task === 'crypto_ask')?.last).toMatchObject({ ok: true, via: 'openai', model: 'gpt-6.2-astra' });
  });
});
