import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Episode, Passage, Remark } from '../src/creator-material.js';

/**
 * The Haseeb and Tarun bots draft Mark's own posts, folding in the creator's
 * lines from every Chopping Block episode on the site, and call OpenAI
 * directly. The material tests use invented transcripts; the draft test adds a
 * Chopping Block episode of its own, about an invented "Zorblax" venue that no
 * real research mentions, and stands in for OpenAI.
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
const REMARK = 'Only if you think a fee switch is a business model rather than a tax.';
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
    SOURCE, ['[Tom]', 'So what happened with Zorblax?', '', '[Haseeb]', `${PASSAGE} Everyone else is fighting over matching engines that nobody will remember in a year.`,
      '', '[Tom]', 'Is that bullish for the token?', '', '[Haseeb]', REMARK].join('\n'));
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

  it('can count a creator by full name only, for a show that never names him', () => {
    expect(material.isCreator('Tarun', 'Tarun', false)).toBe(false);
    expect(material.isCreator('Tarun Chitra', 'Tarun', false)).toBe(true);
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

  it('keeps his short remarks from quick exchanges, with what was said just before', () => {
    const quick = ['[Tom]', 'Is the fee switch bullish for holders?', '', '[Haseeb]', 'Only if you think a fee switch is a business model rather than a tax.', '',
      '[Tarun]', 'It is a tax on the makers who were being subsidized all along, to be honest.', '', '[Haseeb]', 'Yeah, totally.', '',
      '[Tom]', 'Okay, moving on to the next story.', '', '[Haseeb]', 'And yes, the guest showed up on time.'].join('\n');
    const remarks = material.creatorRemarks([{ source_id: 'q', title: 'Quick', captured_at: '2026-12-01', content: quick }], 'Haseeb');
    expect(remarks.map((remark) => remark.text)).toEqual(['Only if you think a fee switch is a business model rather than a tax.']);
    expect(remarks[0].in_reply_to).toBe('Is the fee switch bullish for holders?');
    expect(material.creatorRemarks([{ source_id: 'q', title: 'Quick', captured_at: '2026-12-01', content: quick }], 'Tarun').map((remark) => remark.text))
      .toEqual(['It is a tax on the makers who were being subsidized all along, to be honest.']);
  });

  it('leaves out the show\'s script and the host\'s prompts', () => {
    expect(material.withoutScript('Glad you could join us. So we are early-stage investors in crypto, but I want to caveat that nothing we say here is investment advice. Visit choppingblock.xyz for more disclosures. Nadim, it has been a harrowing week for cryptography.'))
      .toBe('Nadim, it has been a harrowing week for cryptography.');
    expect(material.withoutScript('Not financial advice, but according to Haseeb you should buy every quantum coin you can find.'))
      .toBe('Not financial advice, but according to Haseeb you should buy every quantum coin you can find.');
    const show = ['[Haseeb]', 'Next, we\'ve got Tarun, the giga brain and Grand Poobah at Gauntlet.', '', '[Tarun]', 'Hello, everyone.', '',
      '[Haseeb]', 'Tarun, what\'s your take on the Aave fight that blew up this week?', '', '[Tarun]', 'It was brewing for years before anyone noticed it.', '',
      '[Haseeb]', 'A foundation that owns the brand is not the same thing as a DAO that owns it.', '',
      '[Tom]', 'Fair enough, on to the next story then.', '',
      '[Haseeb]', `Welcome to The Chopping Block. ${'Every token with two owners ends up as a fight about which owner the users actually trust with the money. '.repeat(2)}`].join('\n');
    const episode = [{ source_id: 's', title: 'Show', captured_at: '2026-12-01', content: show }];
    expect(material.creatorRemarks(episode, 'Haseeb')).toEqual([expect.objectContaining({ text: 'A foundation that owns the brand is not the same thing as a DAO that owns it.', in_reply_to: 'It was brewing for years before anyone noticed it.' })]);
    expect(material.creatorPassages(episode, 'Haseeb').map((passage) => passage.text)).toEqual(['Every token with two owners ends up as a fight about which owner the users actually trust with the money. Every token with two owners ends up as a fight about which owner the users actually trust with the money.']);
  });

  it('chooses remarks that match first, then those from the episodes that discussed the subject', () => {
    const remark = (source_id: string, text: string): Remark => ({ source_id, title: source_id, captured_at: '2026-01-01', text });
    const remarks = [
      remark('elsewhere', 'Stablecoins are just narrow banks with better marketing departments.'),
      remark('match', 'Restaking is leverage with extra steps and a nicer logo on top.'),
      remark('match', 'Nobody reads the slashing conditions until somebody gets slashed for real.'),
      remark('cold', 'The airline points market is the biggest unregulated currency on earth.'),
    ];
    const ranks = new Map([['match', 0]]);
    const chosen = material.chooseRemarks(remarks, 'restaking leverage', ranks);
    expect(chosen.map((item) => item.text)).toEqual([remarks[1].text, remarks[2].text]);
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
      marks: [{ span: 'The venue that owns the user keeps the margin', from: 'view', id: SOURCE, basis: 'the venue that owns the user keeps the margin' }],
    }] });
    const draft = await workflows.generateCreatorDraft({
      creator: 'Haseeb', format: 'tweet', count: 1, tone: 'contrarian', length: 'medium', prompt: 'the Zorblax fee switch',
    }, 'mark');

    expect(hermes.agentCalls).toBe(0);
    const request = openai.calls.find((call) => call.method === 'POST' && call.path === '/responses')!;
    expect(request.body).toMatchObject({ model: 'gpt-6.2-astra', reasoning: { effort: 'medium' } });
    expect(request.body.instructions).toContain('The Chopping Block');
    expect(request.body.instructions).toContain('You draft posts for Mark Gerhart, in his own voice');
    expect(request.body.instructions).toContain('no attribution');
    expect(request.body.instructions).toContain('reason to a view the way he would');
    expect(request.body.instructions).not.toContain('Do not give him a position he has not taken');
    expect(request.body.instructions).not.toContain('lazy consensus view');
    expect(request.body.input).toContain('creator_voice');
    expect(request.body.input).toContain(PASSAGE);
    expect(request.body.input).toContain(REMARK);
    expect(request.body.input).toContain('"in_reply_to":"Is that bullish for the token?"');
    expect(request.body.input).not.toContain('So what happened with Zorblax?');

    expect(draft.outputs).toHaveLength(1);
    expect(draft.outputs[0].text).toBe(tweet);
    expect(draft.outputs[0].citations[0].source).toMatchObject({ id: SOURCE, kind: 'source', title: 'Zorblax Week' });
    expect(draft.outputs[0].marks).toEqual([expect.objectContaining({ span: 'The venue that owns the user keeps the margin', from: 'view', basis: 'the venue that owns the user keeps the margin', source: expect.objectContaining({ title: 'Zorblax Week' }) })]);
    expect(draft.outputs[0].borrowed).toEqual([expect.objectContaining({ id: SOURCE, line: 'the venue that owns the user keeps the margin', use: 'his stated view' })]);
    expect(request.body.instructions).toContain('Marks: show Mark where each part of the post comes from');
    expect(database.one<{ author: string }>('SELECT author FROM draft_revisions WHERE draft_id = ? AND revision = 0', draft.id)!.author).toBe('OpenAI gpt-6.2-astra');
  });

  it('accepts marks only when their span is in the post and his view or words rest on his exact words', () => {
    const voice = { id: SOURCE, kind: 'source', context_role: 'creator_voice', title: 'Zorblax Week', captured_at: '', speaker: 'Haseeb Qureshi',
      passages: [PASSAGE], remarks: [{ text: REMARK, in_reply_to: 'Is that bullish for the token?' }] } as any;
    const claim = { id: 'event-claim-1', kind: 'event', context_role: 'show_claim', summary: 'Zorblax clears 40% of the volume.' } as any;
    const tweet = 'Zorblax turning on its fee switch is a distribution story. The venue that owns the user keeps the margin; it clears 40% of the volume.';
    const output = (marks: unknown[]) => ({ outputs: [{ text: tweet, angle: 'Distribution', citations: [{ id: SOURCE, quote: null, inference: 'His argument about Zorblax.' }], marks }] });
    const check = (marks: unknown[]) => workflows.creatorIssues(output(marks) as any, [voice, claim], { format: 'tweet', length: 'medium', count: 1 }).filter((issue) => /mark/.test(issue));
    const view = { span: 'The venue that owns the user keeps the margin', from: 'view', id: SOURCE, basis: 'the venue that owns the user keeps the margin' };
    const fact = { span: 'it clears 40% of the volume', from: 'fact', id: 'event-claim-1' };
    expect(check([view, fact])).toEqual([]);
    expect(check([fact])).toEqual(['Output 1 must mark at least 1 stretch as his view or his words.']);
    expect(check([{ ...view, span: 'The venue that owns every user keeps the margin' }])[0]).toMatch(/copy its span exactly/);
    expect(check([{ ...view, basis: 'Is that bullish for the token?' }])[0]).toMatch(/his exact words/);
    expect(check([{ ...view, from: 'words', id: 'event-claim-1' }])[0]).toMatch(/creator_voice record/);
    expect(check([view, { ...fact, id: SOURCE }])[0]).toMatch(/show_claim or research record/);
    expect(check([view, { span: 'owns the user keeps', from: 'words', id: SOURCE, basis: 'the venue that owns the user keeps the margin' }])).toContain('Output 1 has marks that overlap; mark each stretch of the post once.');
    expect(check([{ ...view, from: 'opinion' }])[0]).toMatch(/view, words or fact/);
    expect(workflows.borrowedMinimum('blog', 'short')).toBe(2);
    expect(workflows.borrowedMinimum('blog', 'long')).toBe(4);
  });

  it('reads any show where he is a labeled speaker, by full name, or by first name where the show names him', async () => {
    const add = (letter: string, title: string, channel: string, body: string) => {
      const id = `sha256:${letter.repeat(64)}`;
      database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, source_channel, origin)
        VALUES (?, 'test', 'transcript', '2031-07-01T00:00:00Z', ?, ?, 'ingested')`, id, title, channel);
      database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'source', 'content', 'ingested', ?, ?)", id, title, body);
      return id;
    };
    const words = 'Every ordering rule is an auction in disguise, and the question is only who gets to see the bids before they clear on chain. '.repeat(2);
    const fullLabel = add('1', 'MEV and auctions', 'Some Other Podcast', ['[Host]', 'Welcome to the show.', '', '[Tarun Chitra]', words].join('\n'));
    const namedShow = add('2', 'A conversation with Tarun Chitra', 'Uncommon Core', ['[Host]', 'Thanks for coming on.', '', '[Tarun]',
      'A liquidation queue is a priority rule, and every priority rule decides who pays when the collateral runs out before the bad debt does. '.repeat(2)].join('\n'));
    const otherTarun = add('3', 'Cooking with friends', 'Kitchen Talk', ['[Host]', 'Who is this?', '', '[Tarun]', 'I make a very good biryani and I will not be taking questions about it today.'].join('\n'));
    const noLabels = add('4', 'Notes on rollups', 'Research Notes', 'Tarun Chitra has argued that forced inclusion does not guarantee the same economic outcome.');
    const episodes = await material.creatorEpisodes('Tarun');
    const ids = episodes.map((episode) => episode.source_id);
    expect(ids).toEqual(expect.arrayContaining([SOURCE, fullLabel, namedShow]));
    expect(ids).not.toContain(otherTarun);
    expect(ids).not.toContain(noLabels);
    expect(material.creatorPassages(episodes.filter((episode) => episode.source_id === namedShow), 'Tarun')).toHaveLength(1);
    expect((await material.creatorMaterialSummary('Tarun')).episodes).toBe(2);
  });

  it('lists the job in Control Center with its own route', async () => {
    const ai = await import('../src/ai-client.js');
    expect(ai.aiConnection().jobs.map((job) => job.task)).toContain('crypto_creators');
    expect(ai.aiRoutes().crypto_creators).toEqual({ via: 'openai', model: 'gpt-6.2-astra', reasoning: 'medium' });
  });

  it('writes the second side on the second model, Sol by default, and keeps the pair key', async () => {
    const ai = await import('../src/ai-client.js');
    const bots = ai.aiConnection().jobs.find((job) => job.task === 'crypto_creators') as any;
    expect(bots.second).toEqual({ via: 'openai', model: 'gpt-5.6-sol', reasoning: 'medium' });
    expect(ai.aiConnection().jobs.filter((job) => 'second' in job).map((job) => job.task)).toEqual(['crypto_creators']);
    expect(ai.sideBySideModels('crypto_creators')).toEqual({ main: 'gpt-6.2-astra', second: 'gpt-5.6-sol' });

    const tweet = 'Zorblax turning on its fee switch is a distribution story. The venue that owns the user keeps the margin; the matching engine is the part nobody will remember.';
    openai.text = JSON.stringify({ outputs: [{
      text: tweet,
      angle: 'Distribution wins',
      citations: [{ id: SOURCE, quote: null, inference: 'Haseeb made this argument about Zorblax on the show.' }],
      marks: [{ span: 'The venue that owns the user keeps the margin', from: 'view', id: SOURCE, basis: 'the venue that owns the user keeps the margin' }],
    }] });
    const before = openai.calls.length;
    const draft = await workflows.generateCreatorDraft({
      creator: 'Haseeb', format: 'tweet', count: 1, tone: 'contrarian', length: 'medium', prompt: 'the Zorblax fee switch', side: 'second', pair: 'pair-0123456789',
    }, 'mark');
    const request = openai.calls.slice(before).find((call) => call.method === 'POST' && call.path === '/responses')!;
    expect(request.body).toMatchObject({ model: 'gpt-5.6-sol', reasoning: { effort: 'medium' } });
    expect(draft).toMatchObject({ side: 'second', model: 'gpt-5.6-sol' });
    expect(database.one<{ author: string }>('SELECT author FROM draft_revisions WHERE draft_id = ? AND revision = 0', draft.id)!.author).toBe('OpenAI gpt-5.6-sol');
    const saved = JSON.parse(database.one<{ input_json: string }>('SELECT input_json FROM workflow_results WHERE draft_id = ?', draft.id)!.input_json);
    expect(saved).toMatchObject({ side: 'second', pair: 'pair-0123456789' });

    const main = await workflows.generateCreatorDraft({
      creator: 'Haseeb', format: 'tweet', count: 1, tone: 'contrarian', length: 'medium', prompt: 'the Zorblax fee switch', pair: 'not a key!',
    }, 'mark');
    expect(main).toMatchObject({ side: 'main', model: 'gpt-6.2-astra' });
    expect(JSON.parse(database.one<{ input_json: string }>('SELECT input_json FROM workflow_results WHERE draft_id = ?', main.id)!.input_json).pair).toBe('');
  });

  it('turns the second model off or changes it from Control Center, checking everything before saving', async () => {
    const ai = await import('../src/ai-client.js');
    const jobs = ai.aiRoutes();
    expect(() => ai.saveAiConnection('mark', { jobs, second: { crypto_ask: { via: 'openai', model: 'gpt-5.6-sol', reasoning: 'low' } } })).toThrow(/no second model/);
    expect(() => ai.saveAiConnection('mark', { jobs, second: { crypto_creators: { via: 'hermes', model: 'gpt-5.6-sol', reasoning: 'low' } } })).toThrow(/OpenAI direct/);
    expect(() => ai.saveAiConnection('mark', { jobs: { ...jobs, crypto_ask: { ...jobs.crypto_ask, model: 'gpt-9' } }, second: { crypto_creators: null } })).toThrow(/Choose one of these models/);
    expect(ai.secondRoutes().crypto_creators).toEqual({ via: 'openai', model: 'gpt-5.6-sol', reasoning: 'medium' });

    ai.saveAiConnection('mark', { jobs, second: { crypto_creators: null } });
    expect(ai.secondRoutes().crypto_creators).toBeNull();
    expect(ai.sideBySideModels('crypto_creators')).toEqual({ main: 'gpt-6.2-astra', second: null });
    await expect(workflows.generateCreatorDraft({
      creator: 'Haseeb', format: 'tweet', count: 1, tone: 'contrarian', length: 'medium', prompt: 'the Zorblax fee switch', side: 'second',
    }, 'mark')).rejects.toMatchObject({ code: 'second_model_off', status: 409 });

    ai.saveAiConnection('mark', { jobs, second: { crypto_creators: { via: 'openai', model: 'gpt-6.1-terra', reasoning: 'high' } } });
    expect(ai.secondRoutes().crypto_creators).toEqual({ via: 'openai', model: 'gpt-6.1-terra', reasoning: 'high' });
    // A save without second models leaves them as they are.
    ai.saveAiConnection('mark', { jobs });
    expect(ai.secondRoutes().crypto_creators).toEqual({ via: 'openai', model: 'gpt-6.1-terra', reasoning: 'high' });
    ai.saveAiConnection('mark', { jobs, second: { crypto_creators: { via: 'openai', model: 'gpt-5.6-sol', reasoning: 'medium' } } });
  });

  it('counts the two halves of a side-by-side draft once against the draft limit', async () => {
    const { PairAllowance } = await import('../src/pair-allowance.js');
    const pairs = new PairAllowance(1_000);
    expect(pairs.isSecond('pair-a', 0)).toBe(false);
    pairs.counted('pair-a', 0);
    expect(pairs.isSecond('pair-a', 10)).toBe(true);
    expect(pairs.isSecond('pair-a', 20)).toBe(false);
    pairs.counted('pair-b', 0);
    expect(pairs.isSecond('pair-b', 1_000)).toBe(false);
    pairs.counted('', 0);
    expect(pairs.isSecond('', 1)).toBe(false);
  });
});
