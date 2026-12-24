import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * A deterministic stand-in for Hermes. It reads the claim IDs from each prompt
 * and answers in the documented JSON shapes, so the real validation, storage
 * and migration code runs against a copy of the stored corpus.
 */
const state = vi.hoisted(() => ({ calls: [] as string[], tasks: new Set<string>(), groupSent: [] as string[][], sortSent: [] as string[][],
  matchSent: [] as string[][], acrossSent: [] as any[][], inventStory: '',
  groupFails: null as null | ((claims: any[]) => string | null), sortFails: null as null | ((claims: any[]) => string | null), topicNumber: 0, failNextGroupCalls: 0, silentNextGroupCalls: 0, longDekNextGroups: 0, alsoUnsorted: false, outage: false, shift: false, garbageCategorize: false, categorizeRules: '', duringGroup: null as null | (() => void) }));
vi.mock('../src/hermes-client.js', () => {
  const section = (input: string, name: string) => {
    const start = input.indexOf(`${name}\n`);
    if (start < 0) return [] as any[];
    return input.slice(start + name.length + 1).split('\n\n')[0].split('\n')
      .filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  };
  // Codes keep titles unique; they are lower case so the name check does not read them as names.
  const letters = (value: number) => { let out = ''; for (let n = value; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out; return out; };
  const pick = (text: string) => /raised \$/i.test(text) ? 'venture'
    : /stablecoin/i.test(text) ? 'stablecoins'
      : (state.shift ? ['tokens_governance', 'macro', 'payments'] : ['defi', 'markets_trading', 'chains_infrastructure'])[text.length % 3];
  const roundFor = (text: string) => {
    if (/^Acme Labs raised/.test(text)) return { company: 'Acme Labs', amount_text: '$25 million', stage: 'seed', investors: ['Example Capital', 'Imaginary Partners'], valuation_text: '$120 million' };
    if (/^Beta Protocol raised/.test(text)) return { company: 'Gamma Corp', amount_text: '$10 million', stage: 'seed', investors: [], valuation_text: null };
    return null;
  };
  return {
    runHermesAgent: vi.fn(),
    generateWithHermes: vi.fn(async (input: string, options: any) => {
      state.tasks.add(String(options?.task));
      if (state.outage) throw new Error('429 insufficient_quota');
      const head = String(options?.instructions?.[0] ?? '');
      if (head.startsWith('Assign each research claim')) {
        state.calls.push('categorize');
        state.categorizeRules = options.instructions.join('\n');
        if (state.garbageCategorize) return 'Error: the provider could not complete this request.';
        const sorting = section(input, 'CLAIMS');
        state.sortSent.push(sorting.map((claim: any) => claim.id));
        const sortFailure = state.sortFails?.(sorting);
        if (sortFailure) throw new Error(sortFailure);
        return JSON.stringify({ claims: sorting.map((claim: any) => ({ id: claim.id, category: pick(claim.text), round: roundFor(claim.text) })) });
      }
      if (head.startsWith("Organize Mark's stored research claims")) {
        state.calls.push('group');
        state.duringGroup?.();
        if (state.silentNextGroupCalls > 0) { state.silentNextGroupCalls--; throw new Error('Hermes request timeout'); }
        const longDek = state.longDekNextGroups > 0;
        if (longDek) state.longDekNextGroups--;
        if (state.failNextGroupCalls > 0) { state.failNextGroupCalls--; return 'not json'; }
        const claims = section(input, 'CLAIMS');
        state.groupSent.push(claims.map((claim: any) => claim.id));
        const groupFailure = state.groupFails?.(claims);
        if (groupFailure) throw new Error(groupFailure);
        const existing = section(input, 'EXISTING TOPICS');
        const byCategory = new Map<string, string[]>();
        for (const claim of claims) byCategory.set(claim.category, [...(byCategory.get(claim.category) ?? []), claim.id]);
        const topics: any[] = [];
        const unsorted: string[] = [];
        for (const [category, ids] of byCategory) {
          const target = existing.find((topic: any) => topic.category === category);
          if (target && ids.length) topics.push({ key: target.key, claims: [ids.shift()] });
          while (ids.length >= 2) {
            const code = letters(++state.topicNumber);
            topics.push({
              key: `new-${code}`,
              title: `Synthetic topic ${code.toLowerCase()} shows lending shifting between venues`,
              dek: longDek ? `Context line for synthetic topic ${code.toLowerCase()}, ${'written at length for an automated test '.repeat(6)}`.trim() : `Context line for synthetic topic ${code.toLowerCase()}, written for an automated test.`,
              description: 'A synthetic description that is long enough to be kept by the validator.',
              claims: ids.splice(0, 2),
            });
          }
          unsorted.push(...ids);
        }
        if (state.alsoUnsorted) unsorted.push(...claims.map((claim: any) => claim.id));
        return JSON.stringify({ topics, unsorted });
      }
      // Matching: a claim naming "Zephyr" joins the topic whose title names it, in any category; otherwise
      // the first claim of each category joins the first topic of that category, as grouping used to.
      if (head.startsWith("Match Mark's research claims")) {
        state.calls.push('match');
        state.duringGroup?.();
        if (state.silentNextGroupCalls > 0) { state.silentNextGroupCalls--; throw new Error('Hermes request timeout'); }
        if (state.failNextGroupCalls > 0) { state.failNextGroupCalls--; return 'not json'; }
        const claims = section(input, 'CLAIMS');
        state.matchSent.push(claims.map((claim: any) => claim.id));
        const failure = state.groupFails?.(claims);
        if (failure) throw new Error(failure);
        const topics = section(input, 'TOPICS');
        const firstOf = new Set<string>();
        return JSON.stringify({ claims: claims.map((claim: any) => {
          const marked = /Zephyr/.test(claim.text) ? topics.find((topic: any) => /Zephyr/.test(topic.title)) : null;
          const same = !marked && !/Quorvex|Brightline|Halcyon/.test(claim.text) && !firstOf.has(claim.category) ? topics.find((topic: any) => topic.category === claim.category) : null;
          if (same) firstOf.add(claim.category);
          const story = state.inventStory && claim.text.includes(state.inventStory) ? `${claim.text.slice(0, 60)} and 987 more` : `Story: ${claim.text.slice(0, 90)}`;
          return { id: claim.id, topic: (marked ?? same)?.t ?? null, story };
        }) });
      }
      // Grouping across categories: claims naming "Quorvex" start one topic under chains_infrastructure, and
      // claims naming "Brightline" one under stablecoins, whatever their category; other claims pair up within
      // their category, as grouping used to.
      if (head.startsWith('Find the research claims below that tell the same story')) {
        state.calls.push('across');
        state.duringGroup?.();
        if (state.silentNextGroupCalls > 0) { state.silentNextGroupCalls--; throw new Error('Hermes request timeout'); }
        const claims = section(input, 'CLAIMS');
        state.acrossSent.push(claims);
        const failure = state.groupFails?.(claims);
        if (failure) throw new Error(failure);
        const topics: any[] = [];
        const unsorted: string[] = [];
        const marked: string[] = [];
        for (const [word, category] of [['Quorvex', 'chains_infrastructure'], ['Brightline', 'stablecoins']]) {
          const ids = claims.filter((claim: any) => claim.text.includes(word)).map((claim: any) => claim.id);
          if (!ids.length) continue;
          marked.push(...ids);
          const code = letters(++state.topicNumber);
          topics.push({ key: `new-${word}`, category, title: `Synthetic topic ${code.toLowerCase()} shows ${word} activity moving between venues`, dek: `Context line for synthetic topic ${code.toLowerCase()}, written for an automated test.`, claims: ids });
        }
        const byCategory = new Map<string, string[]>();
        for (const claim of claims) if (!marked.includes(claim.id)) byCategory.set(claim.category, [...(byCategory.get(claim.category) ?? []), claim.id]);
        for (const [category, ids] of byCategory) {
          while (ids.length >= 2) {
            const code = letters(++state.topicNumber);
            topics.push({
              key: `new-${code}`, category,
              title: `Synthetic topic ${code.toLowerCase()} shows lending shifting between venues`,
              dek: `Context line for synthetic topic ${code.toLowerCase()}, written for an automated test.`,
              description: 'A synthetic description that is long enough to be kept by the validator.',
              claims: ids.splice(0, 2),
            });
          }
          unsorted.push(...ids);
        }
        return JSON.stringify({ topics, unsorted });
      }
      if (head.startsWith('Write a title and a context line')) {
        state.calls.push('retitle');
        return JSON.stringify({ topics: section(input, 'TOPICS').map((topic: any) => ({
          key: topic.key,
          title: `Retitled topic ${letters(++state.topicNumber).toLowerCase()} shows lending shifting between venues`,
          dek: 'A shorter context line written for an automated retitle test.',
        })) });
      }
      return '{}';
    }),
  };
});

const folder = mkdtempSync(join(tmpdir(), 'crypto-topic-organization-'));
let database: typeof import('../src/db.js');
let organization: typeof import('../src/topic-organization.js');
let prompts: typeof import('../src/prompt-controls.js');
let processor: typeof import('../src/source-processor.js');
let tools: typeof import('../src/tools.js');
const ventureSource = `sha256:${'e'.repeat(64)}`;
const placementSource = `sha256:${'f'.repeat(64)}`;
const ventureQuote = 'Acme Labs raised $25 million in a seed round led by Example Capital with Imaginary Partners, at a $120 million valuation.';
const categoriesNow = () => new Map(database.all<any>('SELECT id, primary_category FROM events').map((row) => [row.id, row.primary_category]));

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  database = await import('../src/db.js');
  organization = await import('../src/topic-organization.js');
  prompts = await import('../src/prompt-controls.js');
  processor = await import('../src/source-processor.js');
  tools = await import('../src/tools.js');
  organization.timing.retryPauseMs = 0;
  database.run("DELETE FROM generation_meta WHERE key IN ('topics.organization.v2','topics.categories.previous','topics.categories.original','venture.rounds.v1')");
  database.run("INSERT INTO sources(source_id,identity_basis,title,source_type,source_channel,captured_at,origin) VALUES (?,?,'Venture fixture','article','test','2026-10-01T00:00:00Z','ingested')", ventureSource, `text:${ventureSource}`);
  processor.commitSourceClaims(ventureSource, [
    { claim: ventureQuote, quote: ventureQuote, topic: 'Acme Labs raises a seed round for testing', category: 'research', significance: 3, tags: ['venture'], entities: [], dates: [] },
    { claim: 'Beta Protocol raised $10 million from undisclosed investors, according to the fixture.', quote: 'Beta Protocol raised $10 million from undisclosed investors.', topic: 'Beta Protocol raises money in a fixture round', category: 'protocol_launch', significance: 3, tags: ['venture'], entities: [], dates: [] },
  ]);
});
afterAll(() => { database?.db.close(); rmSync(folder, { recursive: true, force: true }); });

describe('topic titles, context lines and funding rounds', () => {
  it('requires specific, complete titles and short context lines', () => {
    expect(organization.titleIssues('Lendex TVL fell 45% in a week as institutions sought walled-off pools').hard).toEqual([]);
    expect(organization.titleIssues('Lendex TVL fell 45% in a week as institutions sought walled-off pools').soft).toEqual([]);
    expect(organization.titleIssues('Institutional lending favors isolated risk and controlled exits').soft.join(' ')).toMatch(/specific name/);
    expect(organization.titleIssues('Collateral risk moves from lending protocols to').hard.join(' ')).toMatch(/incomplete/);
    expect(organization.titleIssues('Too short').hard.length).toBeGreaterThan(0);
    expect(organization.dekIssues('Short.').hard.length).toBeGreaterThan(0);
    expect(organization.dekIssues('Two fixture funds opened an isolated lending market. A second sentence follows.').soft.join(' ')).toMatch(/one sentence/);
  });
  it('only accepts numbers in headlines that appear in the claims, as digits or words', () => {
    expect(organization.ungroundedNumbers('Lendex TVL fell 45% to $14.4B', 'Lendex TVL: $26.4B to $14.4B (-45%) in one week')).toEqual([]);
    expect(organization.ungroundedNumbers('7 of the top 10 protocols bleed', 'seven of the ten largest fixture protocols')).toEqual([]);
    expect(organization.ungroundedNumbers('Fixture FX is 1,000x smaller', '$9B on-chain vs $9T off-chain, a 1000x gap')).toEqual([]);
    expect(organization.ungroundedNumbers('Fixture DEX lost $300M', 'Fixture DEX exploited for $285M')).toEqual(['300']);
    expect(organization.ungroundedNumbers('Funds hold 10% of supply, a16z finds in its Q4 review', '10% of fixture supply now in funds')).toEqual([]);
    expect(organization.ungroundedNumbers('Fixture DEX lost $285M in 2026', 'Fixture DEX exploited for $285M')).toEqual(['2026']);
    expect(organization.ungroundedNumbers('Fixture DEX lost $285B', 'Fixture DEX exploited for $285 million')).toEqual(['285']);
    expect(organization.ungroundedNumbers('Fixture DEX lost $285M', 'Fixture DEX exploited for $285 million')).toEqual([]);
    expect(organization.ungroundedNumbers('A $30mn raise at a 75bps spread', 'A raise at a tight spread')).toEqual(['30', '75']);
    expect(organization.ungroundedNumbers('Ten exchanges halted withdrawals', 'Three exchanges halted withdrawals')).toEqual(['ten']);
  });
  it('keeps only rounds whose names and amounts are written in the evidence', () => {
    expect(organization.parseUsd('$25 million')).toBe(25_000_000);
    expect(organization.parseUsd('$4.5M')).toBe(4_500_000);
    expect(organization.parseUsd('USD 1.2bn')).toBe(1_200_000_000);
    expect(organization.parseUsd('€25 million')).toBeNull();
    const valid = organization.validateRound({ company: 'Acme Labs', amount_text: '$25 million', stage: 'Seed', investors: ['Example Capital', 'Invented Fund'], valuation_text: '$120 million' }, ventureQuote);
    expect(valid).toMatchObject({ company: 'Acme Labs', amount_usd: 25_000_000, stage: 'seed', investors: ['Example Capital'], valuation_usd: 120_000_000 });
    expect(organization.validateRound({ company: 'Gamma Corp', amount_text: '$25 million' }, ventureQuote)).toBeNull();
    expect(organization.validateRound({ company: 'Acme Labs', amount_text: '$30 million' }, ventureQuote)).toBeNull();
    expect(organization.validateRound({ company: 'Acme Labs', amount_text: '$2' }, ventureQuote)).toBeNull();
    expect(organization.validateRound({ company: 'AI', amount_text: '$25 million' }, ventureQuote)).toBeNull();
    expect(organization.validateRound({ company: 'Acme Labs', amount_text: '$25' }, ventureQuote)).toMatchObject({ amount_text: '$25 million', amount_usd: 25_000_000 });
    expect(organization.validateRound({ company: 'Acme', amount_text: '$25 million' }, ventureQuote)).toBeNull();
    expect(organization.validateRound({ company: 'Labs', amount_text: '$25 million' }, ventureQuote)).toBeNull();
    expect(organization.validateRound({ company: 'Acme Labs', amount_text: '$25 million', investors: ['Capital', 'Example Capital'] }, ventureQuote)?.investors).toEqual(['Example Capital']);
  });
  it('rejects groupings that mix categories, repeat or invent claims, invent numbers or start a topic with one claim', () => {
    const claims = ['a:0', 'b:0', 'c:0'].map((ref) => ({ ref, event_id: ref.slice(0, 1), position: 0, text: 'Lendex lending moved $5M in a week', source_id: `s-${ref}`, source: 'S', primary_category: null, significance: 3, subject_date: null, captured_at: null, said_on: null, about_on: null }));
    const categoryOf = (ref: string) => (ref === 'c:0' ? 'macro' : 'defi') as any;
    const title = 'Lendex lending moved $5M in a week after the fixture depeg';
    const dek = 'A context sentence that is long enough to pass the validator.';
    const check = (topics: any[], unsorted: string[] = []) => organization.validateTopicBatch({ topics, unsorted }, claims, categoryOf, new Map(), new Set(), false).issues.join(' ');
    expect(check([{ key: 'new-1', title, dek, claims: ['a:0', 'b:0'] }], ['c:0'])).toBe('');
    expect(check([{ key: 'new-1', title, dek, claims: ['a:0', 'c:0'] }], ['b:0'])).toMatch(/mixes categories/);
    expect(check([{ key: 'new-1', title, dek, claims: ['a:0', 'zz:0'] }])).toMatch(/not supplied/);
    expect(check([{ key: 'new-1', title, dek, claims: ['a:0'] }])).toMatch(/at least two/);
    expect(check([{ key: 'new-1', title, dek, claims: ['a:0', 'a:0'] }])).toMatch(/more than once/);
    expect(check([{ key: 'new-1', title: 'Lendex lending moved $9M in a week after the fixture depeg', dek, claims: ['a:0', 'b:0'] }])).toMatch(/numbers that are not in its claims/);
    // On the final attempt a broken topic is dropped and the valid ones are kept.
    const final = organization.validateTopicBatch({ topics: [{ key: 'new-1', title, dek, claims: ['a:0', 'b:0'] }, { key: 'new-2', title: 'Macro moved $5M in a week for Lendex lending desks', dek, claims: ['c:0', 'a:0'] }] }, claims, categoryOf, new Map(), new Set(), true);
    expect(final.issues).toEqual([]);
    expect(final.outcome.topics.map((topic) => topic.claims)).toEqual([['a:0', 'b:0']]);
    expect(final.outcome.unsorted).toEqual(['c:0']);
  });
  it('starts a new topic only with three claims or with claims from two sources', () => {
    const make = (ref: string, source: string) => ({ ref, event_id: ref.slice(0, ref.indexOf(':')), position: 0, text: 'Lendex lending moved $5M in a week', source_id: source, source: source.toUpperCase(), primary_category: null, significance: 3, subject_date: null, captured_at: null, said_on: null, about_on: null });
    const claims = [make('a:0', 'one'), make('b:0', 'one'), make('c:0', 'one'), make('d:0', 'two')];
    const refs = claims.map((claim) => claim.ref);
    const title = 'Lendex lending moved $5M in a week after the fixture depeg';
    const dek = 'A context sentence that is long enough to pass the validator.';
    const check = (members: string[], final = false) => organization.validateTopicBatch(
      { topics: [{ key: 'new-1', title, dek, claims: members }], unsorted: refs.filter((ref) => !members.includes(ref)) },
      claims, () => 'defi' as any, new Map(), new Set(), final);
    expect(check(['a:0', 'b:0']).issues.join(' ')).toMatch(/only two claims from one source/);
    expect(check(['a:0', 'b:0']).needsRetry).toBe(true);
    expect(check(['a:0', 'd:0']).issues).toEqual([]);
    expect(check(['a:0', 'b:0', 'c:0']).issues).toEqual([]);
    const final = check(['a:0', 'b:0'], true);
    expect(final.outcome.topics).toEqual([]);
    expect(final.outcome.dropped!.map((topic) => [topic.claims, topic.reasons, topic.repairable])).toEqual([[['a:0', 'b:0'], ['same_source_pair'], false]]);
    // An existing topic can still gain one claim from one source.
    const existing = { key: 'lendex', category: 'defi' as const, title, dek, description: '', claims: ['z:0'], created_at: '', updated_at: '' };
    const joined = organization.validateTopicBatch({ topics: [{ key: 'lendex', claims: ['a:0'] }], unsorted: ['b:0', 'c:0', 'd:0'] },
      claims, () => 'defi' as any, new Map([[existing.key, existing]]), new Set([title.toLowerCase()]), true);
    expect(joined.outcome.topics.map((topic) => topic.claims)).toEqual([['a:0']]);
    expect(organization.strongTopic(['a:0', 'a:0', 'b:0'], () => 'one')).toBe(false);
    expect(organization.FIXED_TOPIC_RULES[0]).toMatch(/at least three claims, or claims from at least two different sources/);
  });
  it('finds names a title adds that the claims and their sources never give', () => {
    const support = 'Felipe argues insiders favor equity. A Crypto Native Financial System | Felipe Montealegre. Theia bought DAT shares in October.';
    expect(organization.ungroundedNames("Theia's Felipe Montealegre says insiders favor equity", support)).toEqual([]);
    expect(organization.ungroundedNames('Insiders favor equity, Michael Ippolito and Felipe argue', support)).toEqual(['Michael', 'Ippolito']);
    // A capital opening a sentence says nothing; a name-shaped first word is still checked. Plurals, months and figures pass.
    expect(organization.ungroundedNames('Insiders bought DATs in Oct. 2025: Theia leads', support)).toEqual([]);
    expect(organization.ungroundedNames('MetaDAO holders favor equity, Felipe argues', support)).toEqual(['MetaDAO']);
    expect(organization.ungroundedNames('Insiders favor Theia-backed equity over FSRA-licensed tokens', support)).toEqual(['FSRA-licensed']);
    expect(organization.FIXED_TOPIC_RULES.join(' ')).toMatch(/never a bare first name/);
    expect(organization.FIXED_TOPIC_RULES.join(' ')).toMatch(/appear in the claims or their source titles/);
    // People Mark knows by one name are the exception, and a title covers its whole topic.
    expect(organization.FIXED_TOPIC_RULES[3]).toMatch(/Haseeb, Tarun, Hasu and Vitalik are known by one name and may be named alone/);
    expect(organization.FIXED_TOPIC_RULES[4]).toMatch(/anyone other than Haseeb, Tarun, Hasu or Vitalik known only by a first name/);
    expect(organization.FIXED_TOPIC_RULES[3]).toMatch(/covers the topic as a whole/);
    // A name a reader may not know is explained in a few words, and the title may run to 16 words for it.
    expect(organization.FIXED_TOPIC_RULES[3]).toContain(organization.EXPLAIN_NAMES_RULE);
    expect(organization.FIXED_TOPIC_RULES[3]).toMatch(/may run to 16 words and 100 characters, even where the Topics instruction says 14/);
    expect(organization.FIXED_TOPIC_RULES[4]).toMatch(/When the title had no room to say what a name is, the context line says it/);
    // A person keeps their full name without a firm, and room never comes from dropping what the title is built on.
    expect(organization.EXPLAIN_NAMES_RULE).toMatch(/A person always keeps their full name; add their firm or role .* only when the claims or source titles give it, and never replace a named person with "a guest"/);
    expect(organization.EXPLAIN_NAMES_RULE).toMatch(/never by dropping the figure, name or fact the title is built on/);
  });

  it('lets a title run to 16 words to say what a name is, and no further', () => {
    const fifteen = organization.titleIssues('Oracle-based DEX Metric cuts LP arbitrage losses, but LPs still face impermanent loss, analysis says');
    expect(fifteen.hard).toEqual([]);
    expect(fifteen.soft.join(' ')).toMatch(/or 16 words and 100 characters when it needs a few words to say what a name is/);
    const tooLong = organization.titleIssues('Oracle-based DEX Metric cuts arbitrage losses for liquidity providers on three chains, but impermanent loss remains, analysis says');
    expect(tooLong.hard).toContain('must be at most 16 words and 100 characters');
  });

  it('asks whose view a title states when most of its claims report one', () => {
    const views = [
      'A speaker argues that ending staking rewards would push lenders to cut rates.',
      'Dana asserts that six of the eight largest lenders would lose deposits.',
      'A participant argued that liquid staking keeps borrowing demand on-chain.',
    ];
    expect(organization.claimSpeaker(views[0])).toBe('A speaker');
    expect(organization.claimSpeaker(views[1])).toBe('Dana');
    expect(organization.claimSpeaker('Arthur Hayes estimates that the fixture fund holds $9 billion.')).toBe('Arthur Hayes');
    expect(organization.claimSpeaker('The source asserts that the fixture cap is $60 billion.')).toBeNull();
    expect(organization.claimSpeaker('Lendex documentation asserts that exits are permissionless.')).toBeNull();
    expect(organization.claimSpeaker('Lendex cleared $40M in redemptions in 48 hours.')).toBeNull();
    expect(organization.claimSpeaker('Fixture launch plan: moved from incentives to paying users first.')).toBeNull();
    expect(organization.needsAttribution('Six of the eight largest lenders risk deposit flight without staking rewards', views)).toBe(true);
    expect(organization.needsAttribution('Six of the eight largest lenders would lose deposits, Dana warns', views)).toBe(false);
    expect(organization.needsAttribution('Dana: six of the eight largest lenders would lose deposits', views)).toBe(false);
    expect(organization.needsAttribution('Ending staking rewards would hurt lenders, guests argue', views)).toBe(false);
    expect(organization.needsAttribution("Dana's deposit math puts six of the eight lenders at risk", views)).toBe(false);
    // Facts, or one view among facts, need no attribution.
    const facts = ['Lendex cleared $40M in redemptions in 48 hours.', 'Three redemption waves cleared the Lendex backlog.', 'Dana argues the waves came from large wallets.'];
    expect(organization.needsAttribution('Lendex cleared $40M in 48 hours in three redemption waves', facts)).toBe(false);
  });
  it('sends an unattributed view back for a retry but keeps the topic on the final attempt', () => {
    const texts = ['A speaker argues that ending staking rewards would push Lendex to cut rates.', 'Dana asserts that six of the eight largest lenders would lose deposits.'];
    const claims = texts.map((text, index) => ({ ref: `v${index}:0`, event_id: `v${index}`, position: 0, text, source_id: `s${index}`, source: 'Fixture podcast', primary_category: null, significance: 3, subject_date: null, captured_at: null, said_on: null, about_on: null }));
    const categoryOf = () => 'defi' as any;
    const answer = (title: string) => ({ topics: [{ key: 'new-1', title, dek: 'Fixture guests argue that staking rewards keep lending deposits in place.', claims: ['v0:0', 'v1:0'] }], unsorted: [] });
    const stated = 'Ending staking rewards pushes Lendex to cut rates and drains lender deposits';
    const strict = organization.validateTopicBatch(answer(stated), claims, categoryOf, new Map(), new Set(), false);
    expect(strict.issues).toHaveLength(1);
    expect(strict.issues[0]).toMatch(/states a view as fact/);
    expect(strict.hard).toEqual([]);
    expect(organization.validateTopicBatch(answer(stated), claims, categoryOf, new Map(), new Set(), true).outcome.topics).toHaveLength(1);
    expect(organization.validateTopicBatch(answer('Ending staking rewards would push Lendex to cut rates, guests argue'), claims, categoryOf, new Map(), new Set(), false).issues).toEqual([]);
  });
  it('salvages the final answer and lists the dropped topics a new title could save', () => {
    const claims = ['a:0', 'b:0', 'c:0', 'd:0', 'e:0', 'f:0', 'g:0'].map((ref) => ({ ref, event_id: ref.slice(0, 1), position: 0, text: 'Lendex lending moved $5M in a week', source_id: `s-${ref}`, source: 'S', primary_category: null, significance: 3, subject_date: null, captured_at: null, said_on: null, about_on: null }));
    const categoryOf = (ref: string) => (ref === 'g:0' ? 'macro' : 'defi') as any;
    const dek = 'A context sentence that is long enough to pass the validator.';
    const answer = {
      topics: [
        { key: 'new-1', title: 'Lendex lending moved $5M in a week after the fixture depeg', dek, claims: ['a:0', 'b:0', 'zz:9'] },
        { key: 'new-2', title: 'Lendex desks moved $5M in a week as fixture rates shifted', dek, claims: ['b:0', 'c:0', 'd:0', 'g:0'] },
        { key: 'new-3', title: 'Lendex fixture desks moved $5M in a week again', dek: 'A context line that runs long. '.repeat(8).trim(), claims: ['e:0', 'f:0'] },
        { key: 'new-4', title: 'Macro desk moved $5M in a week on fixture news', dek, claims: ['g:0'] },
      ],
      unsorted: [],
    };
    const strict = organization.validateTopicBatch(answer, claims, categoryOf, new Map(), new Set(), false).issues.join(' ');
    expect(strict).toMatch(/not supplied/);
    expect(strict).toMatch(/mixes categories/);
    // The final answer keeps what it can: the wrong ID, the repeat and the other category's claim leave their topics.
    const final = organization.validateTopicBatch(answer, claims, categoryOf, new Map(), new Set(), true);
    expect(final.issues).toEqual([]);
    expect(final.outcome.topics.map((topic) => topic.claims)).toEqual([['a:0', 'b:0'], ['c:0', 'd:0']]);
    expect(final.outcome.dropped!.map((topic) => [topic.claims, topic.repairable, topic.reasons])).toEqual([[['e:0', 'f:0'], true, ['dek_format']], [['g:0'], false, ['single_claim']]]);
    expect(final.outcome.stats).toMatchObject({ claims: 7, placed: 4, unsorted: 0, dropped: 3, missing: 0, retitled: 0 });
  });
  it('keeps an existing topic\'s wording when the new wording proposed for it fails', () => {
    const claims = ['a:0', 'b:0'].map((ref) => ({ ref, event_id: ref.slice(0, 1), position: 0, text: 'Lendex lending moved $5M in a week', source_id: 's', source: 'S', primary_category: null, significance: 3, subject_date: null, captured_at: null, said_on: null, about_on: null }));
    const current = { key: 'lendex-desks', category: 'defi' as const, title: 'Lendex desks moved $5M in a week as fixture rates shifted', dek: 'The existing context line for this fixture topic.', description: '', claims: ['z:0', 'y:0'], created_at: '', updated_at: '' };
    const answer = { topics: [{ key: 'lendex-desks', title: 'Too short', dek: 'Short.', claims: ['a:0', 'b:0'] }], unsorted: [] };
    const final = organization.validateTopicBatch(answer, claims, () => 'defi' as any, new Map([[current.key, current]]), new Set([current.title.toLowerCase()]), true);
    expect(final.outcome.topics).toHaveLength(1);
    expect(final.outcome.topics[0]).toMatchObject({ key: 'lendex-desks', title: current.title, dek: current.dek, claims: ['a:0', 'b:0'], isNew: false });
    expect(final.outcome.dropped).toEqual([]);
  });
  it('asks for a whole new answer only for broken topics, views stated as fact or forgotten claims', () => {
    const claims = ['a:0', 'b:0', 'c:0'].map((ref) => ({ ref, event_id: ref.slice(0, 1), position: 0, text: 'Lendex lending moved $5M in a week', source_id: `s-${ref}`, source: 'S', primary_category: null, significance: 3, subject_date: null, captured_at: null, said_on: null, about_on: null }));
    const categoryOf = () => 'defi' as any;
    const title = 'Lendex lending moved $5M in a week after the fixture depeg';
    const dek = 'A context sentence that is long enough to pass the validator.';
    const longDek = 'A context sentence that runs long on purpose, so it clears the hard limit for context lines while still breaking the shorter style limit that asks for brevity in every line.';
    expect(longDek.length).toBeGreaterThan(160);
    const check = (topics: any[], unsorted: string[]) => organization.validateTopicBatch({ topics, unsorted }, claims, categoryOf, new Map(), new Set(), false);
    const styleOnly = check([{ key: 'new-1', title, dek: longDek, claims: ['a:0', 'b:0'] }], ['c:0']);
    expect(styleOnly.issues.join(' ')).toMatch(/at most 160/);
    expect(styleOnly.needsRetry).toBe(false);
    expect(check([{ key: 'new-1', title, dek, claims: ['a:0', 'b:0'] }], []).needsRetry).toBe(true);
    expect(check([{ key: 'new-1', title: 'Too short', dek, claims: ['a:0', 'b:0'] }], ['c:0']).needsRetry).toBe(true);
  });
  it('prefers a corrected answer that says whose view it is unless it files clearly fewer claims', () => {
    const topic = (claims: string[]) => ({ key: 'k', category: 'defi' as const, title: 't', dek: 'd', description: '', claims, isNew: true });
    const refs = Array.from({ length: 10 }, (_, index) => `r${index}:0`);
    const unattributed = { topics: [topic(refs)], unsorted: [], failed: false, flagged: 1 };
    const corrected = { topics: [topic(refs.slice(0, 9))], unsorted: refs.slice(9), failed: false, flagged: 0 };
    const thin = { topics: [topic(refs.slice(0, 3))], unsorted: refs.slice(3), failed: false, flagged: 0 };
    expect(organization.betterOutcome(unattributed, corrected)).toBe(corrected);
    expect(organization.betterOutcome(corrected, unattributed)).toBe(corrected);
    expect(organization.betterOutcome(unattributed, thin)).toBe(unattributed);
  });
  it('explains why Hermes gave no answer without passing on provider details', () => {
    expect(organization.classifyHermesFailure(new Error('Hermes request timeout'))).toBe('timeout');
    expect(organization.classifyHermesFailure(new Error('Hermes returned an empty response'))).toBe('empty');
    expect(organization.classifyHermesFailure(new Error('429 insufficient_quota'))).toBe('quota');
    expect(organization.classifyHermesFailure(new Error('Rate limit reached for requests'))).toBe('rate_limit');
    expect(organization.classifyHermesFailure(new Error('Hermes websocket failed'))).toBe('connection');
    expect(organization.classifyHermesFailure(new Error('Something unexpected happened'))).toBe('error');
    expect(new organization.HermesUnavailableError('timeout').message).toMatch(/longer than the time limit/);
    expect(new organization.HermesUnavailableError().message).toBe('The AI did not respond, so nothing was changed. Check the AI connection in Control Center and retry.');
    // Hermes's no-progress cut-off, the call it breaks beside it, and the fallback that rejects the reasoning setting.
    for (const message of [
      'one-shot generation failed: [Errno 32] Broken pipe',
      'one-shot generation failed: Codex auxiliary Responses stream stalled: no new output for 60.0s (86.4s elapsed)',
      'one-shot generation failed: Codex auxiliary Responses stream produced no output within 60.0s (no-progress timeout, 60.0s elapsed)',
      `one-shot generation failed: Error code: 400 - {'error': {'message': "Unknown parameter: 'reasoning'.", 'param': 'reasoning'}}`,
    ]) expect(organization.classifyHermesFailure(new Error(message))).toBe('timeout');
  });
  it('measures failure limits by share and prefers the answer that files more claims', () => {
    expect(organization.exceedsShare(1, 4, 0.25)).toBe(false);
    expect(organization.exceedsShare(2, 4, 0.25)).toBe(true);
    expect(organization.exceedsShare(90, 90, 0.25)).toBe(true);
    const topic = (claims: string[]) => ({ key: 'k', category: 'defi' as const, title: 't', dek: 'd', description: '', claims, isNew: true });
    const rich = { topics: [topic(['a:0', 'b:0']), topic(['c:0', 'd:0'])], unsorted: [], failed: false };
    const poor = { topics: [topic(['a:0', 'b:0'])], unsorted: ['c:0', 'd:0'], failed: false };
    expect(organization.betterOutcome(rich, poor)).toBe(rich);
    expect(organization.betterOutcome(poor, rich)).toBe(rich);
    expect(organization.betterOutcome(null, poor)).toBe(poor);
  });
  it('limits extracted categories to the fixed list and passes venture rounds on for checking', () => {
    const quote = 'Delta Labs raised $40 million in a Series A led by Example Ventures to expand stablecoin payouts.';
    const base = { claim: 'Delta Labs raised $40 million in a Series A led by Example Ventures.', quote, topic: 'Delta Labs raises a Series A for payouts', significance: 3, tags: [], entities: [], dates: [] };
    const [unknown] = processor.validateExtraction({ claims: [{ ...base, category: 'protocol_launch' }] }, quote);
    expect(unknown.category).toBe('unsorted');
    const [venture] = processor.validateExtraction({ claims: [{ ...base, category: 'venture', round: { company: 'Delta Labs', amount_text: '$40 million' } }] }, quote);
    expect(venture).toMatchObject({ category: 'venture', round: { company: 'Delta Labs' } });
  });
});

describe('rebuilding Topics from claims', () => {
  it('previews a sample without changing Topics', async () => {
    const preview = await prompts.previewTopics('topic-test');
    expect(preview.claim_count).toBeGreaterThan(0);
    expect(preview.topics.every((topic) => organization.isCategory(topic.category))).toBe(true);
    expect(organization.activeOrganizationV2()).toBeNull();
    expect(organization.latestPreview()?.generated_by).toBe('topic-test');
    // Claims from one source about one debate are asked to share a category.
    expect(state.categorizeRules).toMatch(/same source that belong to one story or debate share one category/);
  });

  it('retitles dropped topics instead of losing their claims', async () => {
    state.longDekNextGroups = 2; // both answers for the first grouping batch write over-long context lines
    state.alsoUnsorted = true; // and list every claim under unsorted too
    const before = state.calls.length;
    const preview = await prompts.previewTopics('topic-test').finally(() => { state.alsoUnsorted = false; });
    expect(state.calls.slice(before)).toContain('retitle');
    expect(preview.grouping!.retitled).toBeGreaterThan(0);
    const counts = preview.grouping!;
    expect(counts.placed + counts.unsorted + counts.dropped + counts.missing).toBe(preview.claim_count);
    expect(preview.topics.some((topic) => topic.title.startsWith('Retitled topic'))).toBe(true);
    expect(organization.activeOrganizationV2()).toBeNull();
    // Sorting, grouping and new wording all go to Hermes as the crypto_topics task.
    expect([...state.tasks]).toEqual([organization.TOPICS_TASK]);
    expect(organization.TOPICS_TASK).toBe('crypto_topics');
  });

  it('changes nothing when Hermes is unavailable', async () => {
    const before = categoriesNow();
    state.outage = true;
    const error = await prompts.rebuildTopics('topic-test').catch((caught) => caught);
    state.outage = false;
    expect(error).toBeInstanceOf(organization.HermesUnavailableError);
    expect(error.message).toMatch(/out of credits/);
    expect(organization.activeOrganizationV2()).toBeNull();
    expect(categoriesNow()).toEqual(before);
  });

  it('puts every claim in one topic or under its category and migrates event categories', async () => {
    const claims = organization.loadClaims();
    const before = categoriesNow();
    const result = await prompts.rebuildTopics('topic-test');
    const saved = organization.activeOrganizationV2()!;
    expect(saved.topics.length).toBe(result.topics.length);
    expect(result.uncategorized).toBe(0);
    // Every categorized claim is accounted for in the grouping counts.
    const totals = organization.totalStats(result.batches);
    expect(totals.claims).toBe(claims.length);
    expect(totals.placed + totals.unsorted + totals.dropped + totals.missing).toBe(claims.length);
    const seen = saved.topics.flatMap((topic) => topic.claims);
    expect(new Set(seen).size).toBe(seen.length);
    expect(Object.keys(saved.categories).length).toBe(claims.length);
    for (const topic of saved.topics) {
      expect(topic.claims.length).toBeGreaterThanOrEqual(1);
      expect(topic.claims.every((ref) => saved.categories[ref] === topic.category)).toBe(true);
    }
    const changed = database.all<any>('SELECT id, primary_category FROM events').filter((row) => before.get(row.id) !== row.primary_category);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.every((row) => organization.isCategory(row.primary_category))).toBe(true);
    const snapshot = JSON.parse(database.one<any>("SELECT value FROM generation_meta WHERE key='topics.categories.previous'")!.value);
    expect(Object.keys(snapshot.categories).length).toBe(changed.length);
    expect(snapshot.organization).toBeNull();
    const original = JSON.parse(database.one<any>("SELECT value FROM generation_meta WHERE key='topics.categories.original'")!.value);
    expect(Object.keys(original.categories).length).toBe(changed.length);
    const legacy = changed.find((row) => before.get(row.id) && !['research', 'unsorted'].includes(before.get(row.id)) && !organization.isCategory(before.get(row.id)));
    if (legacy) expect(database.one('SELECT 1 FROM event_tags WHERE event_id=? AND tag=?', legacy.id, before.get(legacy.id).replace(/_/g, ' '))).toBeTruthy();
  });

  it('serves categories, context lines and member claims only', () => {
    const payload = tools.topicsPayload();
    expect(payload.version).toBe(2);
    expect(payload.categories.map((category: any) => category.id)).toEqual(organization.CATEGORY_IDS);
    const first = payload.topics[0];
    expect(first).toMatchObject({ tag: expect.any(String), dek: expect.any(String), category: expect.any(String) });
    const detail = tools.listTopics(undefined, first.tag);
    expect(detail.topic_title).toBe(first.title);
    expect(detail.claims.length).toBe(first.claim_count);
    expect(detail.topics).toBeUndefined();
    expect(tools.listTopics(3).length).toBeLessThanOrEqual(3);
  });

  it('records verified funding rounds and drops invented ones', () => {
    const rounds = organization.listRounds();
    expect(rounds.find((round) => round.company === 'Acme Labs')).toMatchObject({ amount_usd: 25_000_000, investors: ['Example Capital', 'Imaginary Partners'] });
    expect(rounds.some((round) => round.company === 'Gamma Corp')).toBe(false);
  });

  it('saves nothing when Topics change while waiting claims are being grouped', async () => {
    expect(organization.waitingSummary().waiting).toBeGreaterThan(0);
    const original = database.one<any>("SELECT value FROM generation_meta WHERE key='topics.organization.v2'")!.value;
    try {
      state.duringGroup = () => {
        state.duringGroup = null;
        const changed = JSON.parse(original);
        changed.topics = changed.topics.slice(1);
        database.run("UPDATE generation_meta SET value=? WHERE key='topics.organization.v2'", JSON.stringify(changed));
      };
      await expect(prompts.groupWaitingTopics('topic-test')).rejects.toMatchObject({ code: 'topics_changed' });
      expect(organization.activeOrganizationV2()!.topics.length).toBe(JSON.parse(original).topics.length - 1);
    } finally {
      state.duringGroup = null;
      database.run("UPDATE generation_meta SET value=? WHERE key='topics.organization.v2'", original);
    }
  });

  it('gives waiting claims a second chance without changing existing topics', async () => {
    const before = organization.activeOrganizationV2()!;
    const { waiting, calls } = organization.waitingSummary();
    expect(calls).toBeGreaterThan(0);
    const result = await prompts.groupWaitingTopics('topic-test');
    const after = organization.activeOrganizationV2()!;
    expect(result.waiting_before).toBe(waiting);
    expect(result.placed).toBeGreaterThan(0);
    expect(result.joined).toBeGreaterThan(0);
    expect(organization.waitingSummary().waiting).toBe(waiting - result.placed);
    for (const topic of before.topics) expect(after.topics.find((item) => item.key === topic.key)!.claims).toEqual(expect.arrayContaining(topic.claims));
    expect(after.categories).toEqual(before.categories);
    expect(after.generated_at).toBe(before.generated_at);
    const seen = after.topics.flatMap((topic) => topic.claims);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('files claims that arrive after a rebuild, including their funding rounds', async () => {
    database.run("INSERT INTO sources(source_id,identity_basis,title,source_type,source_channel,captured_at,origin) VALUES (?,?,'Filing fixture','article','test','2026-10-20T00:00:00Z','ingested')", placementSource, `text:${placementSource}`);
    const quote = 'Delta Labs raised $40 million in a Series A led by Example Ventures to expand stablecoin payouts.';
    processor.commitSourceClaims(placementSource, [
      { claim: 'Delta Labs raised $40 million in a Series A led by Example Ventures.', quote, topic: 'Delta Labs raises a Series A for payouts', category: 'venture', significance: 3, tags: [], entities: [], dates: [], round: { company: 'Delta Labs', amount_text: '$40 million', stage: 'series a', investors: ['Example Ventures'] } },
      { claim: 'A lending fixture argues that isolated pools contain contagion between collateral types.', quote: 'Isolated pools contain contagion between collateral types, the lending fixture argues.', topic: 'Isolated pools contain contagion in lending', category: 'defi', significance: 3, tags: [], entities: [], dates: [] },
    ]);
    const refs = organization.loadClaims({ sourceId: placementSource }).map((claim) => claim.ref);
    expect(refs.every((ref) => !(ref in organization.activeOrganizationV2()!.categories))).toBe(true);
    const result = await organization.fileNewClaims();
    expect(result).toMatchObject({ claims: refs.length, uncategorized: 0 });
    const saved = organization.activeOrganizationV2()!;
    expect(refs.every((ref) => organization.isCategory(saved.categories[ref]))).toBe(true);
    expect(saved.topics.some((topic) => topic.claims.some((ref) => refs.includes(ref)))).toBe(true);
    expect(await organization.fileNewClaims()).toMatchObject({ claims: 0 });
    expect(organization.listRounds().find((round) => round.company === 'Delta Labs')).toMatchObject({ amount_usd: 40_000_000, stage: 'series a' });
  });

  it('never places a claim twice when a regrouping saves during a filing run', async () => {
    const source = `sha256:${'b'.repeat(64)}`;
    // Take one claim out of a DeFi topic so it is waiting, in the same category as the new claims.
    const live = organization.activeOrganizationV2()!;
    const donor = live.topics.find((topic) => topic.category === 'defi' && topic.claims.length >= 3)!;
    const waitingRef = donor.claims.pop()!;
    database.run("UPDATE generation_meta SET value=? WHERE key='topics.organization.v2'", JSON.stringify(live));
    // The new claims repeat its wording, so filing sends it along to pair with them.
    const waitingText = organization.loadClaims().find((claim) => claim.ref === waitingRef)!.text;
    database.run("INSERT INTO sources(source_id,identity_basis,title,source_type,source_channel,captured_at,origin) VALUES (?,?,'Overlap fixture','article','test','2026-10-22T00:00:00Z','ingested')", source, `text:${source}`);
    processor.commitSourceClaims(source, [
      { claim: `A lending fixture reports that isolated pools kept a desk solvent during a fixture run.`, quote: 'Isolated pools kept a desk solvent during a fixture run.', topic: 'Isolated pools kept a fixture desk solvent', category: 'defi', significance: 3, tags: [], entities: [], dates: [] },
      { claim: `A second fixture repeats it: ${waitingText}`, quote: waitingText, topic: 'A fixture repeats a waiting claim', category: 'defi', significance: 3, tags: [], entities: [], dates: [] },
    ]);
    state.matchSent = [];
    // While filing waits for its answer, a regrouping saves the same waiting claim into a topic.
    state.duringGroup = () => {
      state.duringGroup = null;
      const changed = organization.activeOrganizationV2()!;
      changed.topics.find((topic) => topic.key === donor.key)!.claims.push(waitingRef);
      database.run("UPDATE generation_meta SET value=? WHERE key='topics.organization.v2'", JSON.stringify(changed));
    };
    try {
      await organization.fileNewClaims({ sourceId: source });
    } finally { state.duringGroup = null; }
    expect(state.matchSent.flat()).toContain(waitingRef);
    const seen = organization.activeOrganizationV2()!.topics.flatMap((topic) => topic.claims);
    expect(seen.filter((ref) => ref === waitingRef)).toHaveLength(1);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('retries claims after an unusable answer and parks them only after three', async () => {
    const source = `sha256:${'a'.repeat(64)}`;
    database.run("INSERT INTO sources(source_id,identity_basis,title,source_type,source_channel,captured_at,origin) VALUES (?,?,'Unusable fixture','article','test','2026-10-21T00:00:00Z','ingested')", source, `text:${source}`);
    processor.commitSourceClaims(source, [{ claim: 'A fixture claim with an old-style label that needs a category from Hermes.', quote: 'A fixture claim with an old-style label that needs a category.', topic: 'Fixture claim needing a category from Hermes', category: 'research', significance: 2, tags: [], entities: [], dates: [] }]);
    const [ref] = organization.loadClaims({ sourceId: source }).map((claim) => claim.ref);
    state.garbageCategorize = true;
    for (let attempt = 0; attempt < 3; attempt++) await expect(organization.fileNewClaims({ sourceId: source })).rejects.toMatchObject({ code: 'unusable_answer' });
    expect(organization.activeOrganizationV2()!.uncategorized ?? []).not.toContain(ref);
    expect(await organization.fileNewClaims({ sourceId: source })).toMatchObject({ claims: 0 });
    state.garbageCategorize = false;
  });

  it('keeps a failed batch waiting when it is a small share, and saves nothing when it is not', async () => {
    const before = organization.activeOrganizationV2()!.generated_at;
    state.failNextGroupCalls = 2;
    try {
      const result = await prompts.rebuildTopics('topic-test');
      expect(result.failed_groups).toBe(1);
      expect(result.unsorted).toBeGreaterThan(0);
    } catch (error: any) {
      expect(error.code).toBe('grouping_incomplete');
      expect(organization.activeOrganizationV2()!.generated_at).toBe(before);
    } finally {
      state.failNextGroupCalls = 0;
    }
  });

  it('lets one silent grouping batch wait, and stops when Hermes stays silent', async () => {
    const saved = { ...organization.limits };
    organization.limits.groupClaims = 15;
    try {
      state.silentNextGroupCalls = 2; // both attempts for the first grouping batch
      const result = await prompts.rebuildTopics('topic-test');
      expect(result.failed_groups).toBe(1);
      const before = organization.activeOrganizationV2()!.generated_at;
      const categories = categoriesNow();
      state.silentNextGroupCalls = 4; // two batches in a row
      const error = await prompts.rebuildTopics('topic-test').catch((caught) => caught);
      expect(error).toBeInstanceOf(organization.HermesUnavailableError);
      expect(error.message).toMatch(/longer than the time limit/);
      expect(organization.activeOrganizationV2()!.generated_at).toBe(before);
      expect(categoriesNow()).toEqual(categories);
    } finally {
      state.silentNextGroupCalls = 0;
      Object.assign(organization.limits, saved);
    }
  });

  it('undoes only the last rebuild, restoring its categories and the earlier Topics', async () => {
    const earlier = organization.activeOrganizationV2()!;
    const before = categoriesNow();
    state.shift = true;
    await prompts.rebuildTopics('topic-test');
    state.shift = false;
    expect(categoriesNow()).not.toEqual(before);
    organization.undoTopicRebuild('topic-test');
    expect(categoriesNow()).toEqual(before);
    expect(organization.activeOrganizationV2()?.generated_at).toBe(earlier.generated_at);
    expect(() => organization.undoTopicRebuild('topic-test')).toThrow(/no rebuild/i);
  });
});

describe('when Hermes cuts long answers off', () => {
  let saved: typeof organization.limits;
  beforeAll(() => { saved = { ...organization.limits }; });
  const reset = () => {
    state.groupSent = []; state.sortSent = []; state.matchSent = []; state.acrossSent = []; state.groupFails = null; state.sortFails = null;
    Object.assign(organization.limits, saved);
  };
  const key = (refs: string[]) => refs.join(',');

  it('splits a batch that stalls instead of sending it again whole, and repeats one that hit a rate limit', async () => {
    reset();
    try {
      // Sorting: the 60-claim batch stalls, so it is sent as two halves.
      state.sortFails = (claims) => (claims.length > 30 ? 'one-shot generation failed: [Errno 32] Broken pipe' : null);
      // Grouping: batches over 20 claims stall; their halves answer.
      state.groupFails = (claims) => (claims.length > 20 ? 'one-shot generation failed: Codex auxiliary Responses stream stalled: no new output for 60.0s' : null);
      const preview = await prompts.previewTopics('topic-test');
      expect(preview.failed_groups).toBe(0);
      expect(state.sortSent.map((refs) => refs.length)).toEqual([60, 30, 30, 10]);
      const big = state.groupSent.filter((refs) => refs.length > 20);
      expect(big.length).toBeGreaterThan(0);
      // Each stalled batch went out once; its halves went out in its place.
      for (const refs of big) {
        expect(state.groupSent.filter((sent) => key(sent) === key(refs))).toHaveLength(1);
        const [first, second] = [refs.slice(0, Math.ceil(refs.length / 2)), refs.slice(Math.ceil(refs.length / 2))];
        expect(state.groupSent.some((sent) => key(sent) === key(first))).toBe(true);
        expect(state.groupSent.some((sent) => key(sent) === key(second))).toBe(true);
      }
      // A rate limit is not a reason to split: the same batch is sent again.
      reset();
      let limited = 1;
      state.groupFails = () => (limited-- > 0 ? 'Rate limit reached for requests' : null);
      await prompts.previewTopics('topic-test');
      expect(key(state.groupSent[0])).toBe(key(state.groupSent[1]));
    } finally {
      reset();
    }
  });

  it('keeps the claims a regrouping placed when Hermes keeps cutting one category off', async () => {
    reset();
    const original = database.one<any>("SELECT value FROM generation_meta WHERE key='topics.organization.v2'")?.value;
    try {
      const refs = organization.loadClaims().map((claim) => claim.ref);
      const half = Math.floor(refs.length / 2);
      // Every claim waits: the first half under defi, the rest under macro, which Hermes never answers.
      const categories = Object.fromEntries(refs.map((ref, index) => [ref, index < half ? 'defi' : 'macro']));
      database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY,
        JSON.stringify({ version: 2, generated_at: '2026-11-11T00:00:00.000Z', generated_by: 'test', prompt_revision: 1, categories, topics: [] }));
      state.groupFails = (claims) => (claims.some((claim) => claim.category === 'macro') ? 'one-shot generation failed: [Errno 32] Broken pipe' : null);
      const result = await prompts.groupWaitingTopics('topic-test');
      expect(result.placed).toBeGreaterThan(0);
      // Every macro claim keeps waiting, with any DeFi claims that shared a request Hermes cut off.
      expect(result.failed_claims).toBeGreaterThanOrEqual(refs.length - half);
      expect(result.failed_claims).toBeLessThan(refs.length);
      expect(result.failure).toMatch(/time limit/);
      expect(result.waiting_after).toBe(refs.length - result.placed);
      const after = organization.activeOrganizationV2()!;
      expect(after.topics.length).toBeGreaterThan(0);
      expect(after.topics.every((topic) => topic.category === 'defi')).toBe(true);
      const placed = new Set(after.topics.flatMap((topic) => topic.claims));
      expect(refs.slice(half).some((ref) => placed.has(ref))).toBe(false);
    } finally {
      reset();
      if (original) database.run("UPDATE generation_meta SET value=? WHERE key='topics.organization.v2'", original);
    }
  });
});

describe('tidying weak topics and reading marks', () => {
  const save = (value: unknown) => database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY, JSON.stringify(value));
  // Fixture topics existed before any mark in these tests; a rebuild's topics are created after them.
  const earlier = new Date(Date.now() - 86_400_000).toISOString();
  const later = () => new Date(Date.now() + 60_000).toISOString();
  const topic = (key: string, claims: string[], created_at = earlier) => ({
    key, category: 'defi' as const, title: `Fixture topic ${key} shows Lendex lending shifting between venues`,
    dek: 'A context line written for an automated test.', description: '', claims, created_at, updated_at: created_at,
  });
  let bySource: string[][] = [];
  let spare: string[] = [];
  const keysNow = () => organization.activeOrganizationV2()!.topics.map((item) => item.key).sort();
  const listed = () => organization.listTopicsV2(organization.activeOrganizationV2()!);
  const card = (key: string) => listed().topics.find((entry: any) => entry.tag === key);
  const live = () => { const refs = organization.liveClaimRefs(); return (item: { claims: string[] }) => item.claims.filter((ref) => refs.has(ref)); };
  const stored = () => JSON.parse(database.one<any>("SELECT value FROM app_settings WHERE key = 'topics.reading.v1'")?.value ?? '{"marks":{}}').marks;
  const org = () => organization.activeOrganizationV2()!;
  const gone = (n: number) => `2000-01-01-0000:${n}`;

  beforeAll(() => {
    const groups = new Map<string, string[]>();
    for (const claim of organization.loadClaims()) groups.set(claim.source_id, [...(groups.get(claim.source_id) ?? []), claim.ref]);
    bySource = [...groups.values()].filter((refs) => refs.length >= 4).slice(0, 2);
    expect(bySource).toHaveLength(2);
    spare = [...groups.values()].flat().filter((ref) => !bySource.flat().includes(ref));
    expect(spare.length).toBeGreaterThanOrEqual(8);
  });

  const organize = (topics: ReturnType<typeof topic>[], generated_at = '2026-10-28T00:00:00.000Z') => {
    const categories = Object.fromEntries([...bySource.flat(), ...spare].map((ref) => [ref, 'defi']));
    save({ version: 2, generated_at, generated_by: 'test', prompt_revision: 1, categories, topics });
  };
  const reset = () => {
    const [one, two] = bySource;
    organize([topic('weak-pair', [one[0], one[1]]), topic('cross-source', [one[2], two[0]]), topic('one-source-three', [two[1], two[2], two[3]])]);
    database.run('DELETE FROM generation_meta WHERE key = ?', organization.TIDY_SNAPSHOT_KEY);
    database.run("DELETE FROM app_settings WHERE key = 'topics.reading.v1'");
  };

  it('returns two-claim, one-source topics to the waiting list and can undo it', () => {
    reset();
    expect(organization.tidySummary()).toMatchObject({ weak_topics: 1, weak_claims: 2, can_undo: false });
    expect(organization.tidyTopics('topic-test')).toEqual({ tidied: 1, returned: 2, topics: 2 });
    expect(keysNow()).toEqual(['cross-source', 'one-source-three']);
    const waiting = new Set(listed().unsorted.map((claim: any) => claim.ref));
    expect(waiting.has(bySource[0][0]) && waiting.has(bySource[0][1])).toBe(true);
    expect(organization.tidySummary()).toMatchObject({ weak_topics: 0, can_undo: true });
    expect(organization.tidyTopics('topic-test')).toEqual({ tidied: 0, returned: 0, topics: 2 });
    expect(organization.undoTidy('topic-test')).toEqual({ restored: 1, skipped: 0 });
    expect(keysNow()).toEqual(['cross-source', 'one-source-three', 'weak-pair']);
    expect(organization.tidySummary().can_undo).toBe(false);
    expect(() => organization.undoTidy('topic-test')).toThrow(/no tidy to undo/i);
  });

  it('leaves a tidied claim where it has since joined, and refuses to undo after a rebuild', () => {
    reset();
    organization.tidyTopics('topic-test');
    const current = org();
    current.topics.find((item) => item.key === 'one-source-three')!.claims.push(bySource[0][0]);
    save(current);
    expect(organization.undoTidy('topic-test')).toEqual({ restored: 0, skipped: 1 });
    expect(keysNow()).toEqual(['cross-source', 'one-source-three']);
    reset();
    organization.tidyTopics('topic-test');
    save({ ...org(), generated_at: '2026-10-29T00:00:00.000Z' });
    expect(organization.tidySummary().can_undo).toBe(false);
    expect(() => organization.undoTidy('topic-test')).toThrow(/no tidy to undo/i);
  });

  it('counts only claims still in the research when undoing, and keeps the first tidy when tidying again', () => {
    const [one, two] = bySource;
    // A claim whose source is gone does not count toward the two a restored topic needs.
    reset();
    organize([topic('with-gone', [one[0], one[1], gone(1)]), topic('one-source-three', [two[1], two[2], two[3]])]);
    expect(organization.tidyTopics('topic-test')).toMatchObject({ tidied: 1, returned: 2 });
    const current = org();
    current.topics.find((item) => item.key === 'one-source-three')!.claims.push(one[0]);
    save(current);
    expect(organization.undoTidy('topic-test')).toEqual({ restored: 0, skipped: 1 });
    // A second tidy adds to the first, so one undo puts back both.
    reset();
    organization.tidyTopics('topic-test');
    const weakened = org();
    weakened.topics.find((item) => item.key === 'cross-source')!.claims = [one[2], one[3]];
    save(weakened);
    expect(organization.tidyTopics('topic-test')).toMatchObject({ tidied: 1 });
    expect(organization.tidySummary()).toMatchObject({ can_undo: true, last: { topics: 2 } });
    expect(organization.undoTidy('topic-test')).toEqual({ restored: 2, skipped: 0 });
    expect(keysNow()).toEqual(['cross-source', 'one-source-three', 'weak-pair']);
  });

  it('records read, rating and bookmark, and counts claims added since reading', async () => {
    reset();
    const reading = await import('../src/topic-reading.js');
    expect(reading.updateReading(org(), 'cross-source', { read: true }, live())).toMatchObject({ read: true, rating: null, bookmarked: false, new_claims: 0 });
    reading.updateReading(org(), 'cross-source', { rating: 4 }, live());
    reading.updateReading(org(), 'cross-source', { bookmarked: true }, live());
    expect(card('cross-source').reading).toMatchObject({ read: true, rating: 4, bookmarked: true, new_claims: 0 });
    expect(card('weak-pair').reading).toBeNull();
    // A claim filed into the topic after reading shows as new until it is read again.
    const current = org();
    current.topics.find((entry) => entry.key === 'cross-source')!.claims.push(spare[0]);
    save(current);
    expect(card('cross-source').reading.new_claims).toBe(1);
    expect(organization.listTopicsV2(org(), 'cross-source').reading).toMatchObject({ new_claims: 1, new_refs: [spare[0]] });
    reading.updateReading(org(), 'cross-source', { read: true }, live());
    expect(card('cross-source').reading.new_claims).toBe(0);
    // Clearing every mark leaves the topic unmarked; its record stays so no older mark shows in its place.
    reading.updateReading(org(), 'cross-source', { read: false }, live());
    reading.updateReading(org(), 'cross-source', { rating: null }, live());
    expect(reading.updateReading(org(), 'cross-source', { bookmarked: false }, live())).toEqual(reading.NO_MARK);
    expect(card('cross-source').reading).toBeNull();
    expect(stored()['cross-source']).toMatchObject({ read_at: null, rating: null, bookmarked_at: null });
    expect(() => reading.updateReading(org(), 'cross-source', { rating: 6 }, live())).toThrow(/1 to 5/);
    expect(() => reading.updateReading(org(), 'cross-source', { read: 'yes' }, live())).toThrow(/true or false/);
    expect(() => reading.updateReading(org(), 'cross-source', {}, live())).toThrow(/what to change/);
    for (const body of ['read', 7, null, ['read']]) {
      expect(() => reading.updateReading(org(), 'cross-source', body, live())).toThrow(reading.TopicReadingError);
    }
    expect(() => reading.updateReading(org(), 'missing-topic', { read: true }, live())).toThrow(/no longer exists/);
  });

  it('shows a mark on its successor after a rebuild without saving anything, so Undo brings it back', async () => {
    reset();
    const [, two] = bySource;
    const reading = await import('../src/topic-reading.js');
    reading.updateReading(org(), 'one-source-three', { bookmarked: true, rating: 5 }, live());
    reading.updateReading(org(), 'cross-source', { read: true }, live());
    const before = org();
    const marks = stored();
    // The rebuild puts the three claims into a larger topic, still mostly theirs, under a new key.
    const born = later();
    organize([
      topic('renamed-three', [two[1], two[2], two[3], spare[0], spare[1], spare[2], spare[3]], born),
      topic('unrelated', [spare[4], spare[5], spare[6]], born),
    ], '2026-10-29T00:00:00.000Z');
    expect(card('renamed-three').reading).toMatchObject({ bookmarked: true, rating: 5, read: false });
    expect(card('unrelated').reading).toBeNull();
    expect(stored()).toEqual(marks);
    // Undo last rebuild: the original topics show their own marks again.
    save(before);
    expect(card('one-source-three').reading).toMatchObject({ bookmarked: true, rating: 5 });
    expect(card('cross-source').reading).toMatchObject({ read: true });
  });

  it('gives a leftover mark only to the closest successor that did not exist beside it', async () => {
    const [one, two] = bySource;
    const reading = await import('../src/topic-reading.js');
    // Two marks merged into one topic: the closer match wins, even when the other was saved later.
    reset();
    organize([topic('b-small', [one[0], one[1]]), topic('a-big', [two[0], two[1], two[2], two[3]])]);
    reading.updateReading(org(), 'a-big', { bookmarked: true, rating: 5 }, live());
    reading.updateReading(org(), 'b-small', { rating: 1 }, live());
    organize([topic('merged', [two[0], two[1], two[2], two[3], one[0], one[1]], later())], '2026-10-29T00:00:00.000Z');
    expect(card('merged').reading).toMatchObject({ rating: 5, bookmarked: true });
    // A tidied topic's claims later join a topic that already existed: it does not take the mark,
    // even though they now make up half of it.
    reset();
    organize([topic('k-pair', [one[0], one[1]]), topic('e-existing', [two[0], spare[0]])]);
    reading.updateReading(org(), 'k-pair', { read: true, rating: 1 }, live());
    organization.tidyTopics('topic-test');
    const absorbed = org();
    absorbed.topics.find((item) => item.key === 'e-existing')!.claims.push(one[0], one[1]);
    save(absorbed);
    expect(card('e-existing').reading).toBeNull();
    // A new topic made mostly of other claims does not take it either; a new topic built on those claims does.
    organize([topic('n-big', [one[0], one[1], spare[2], spare[3], spare[4], spare[5], spare[6]], later())], '2026-10-29T00:00:00.000Z');
    expect(card('n-big').reading).toBeNull();
    organize([topic('n-small', [one[0], one[1], spare[2]], later())], '2026-10-29T00:00:00.000Z');
    expect(card('n-small').reading).toMatchObject({ read: true, rating: 1, new_claims: 1 });
  });

  it('keeps a topic unmarked once its marks are cleared, and shows a continued mark nowhere else', async () => {
    const [one] = bySource;
    const reading = await import('../src/topic-reading.js');
    reset();
    organize([topic('k-four', [one[0], one[1], one[2], one[3]])]);
    reading.updateReading(org(), 'k-four', { read: true, rating: 1 }, live());
    // A rebuild splits its claims evenly; the closer of the two new topics shows the mark.
    const born = later();
    organize([topic('t-next', [one[0], one[1], spare[0]], born), topic('t-other', [one[2], one[3], spare[1], spare[2]], born)], '2026-10-29T00:00:00.000Z');
    expect(card('t-next').reading).toMatchObject({ read: true, rating: 1 });
    expect(card('t-other').reading).toBeNull();
    // Changing the mark it shows saves it under t-next, starting from what was shown.
    expect(reading.updateReading(org(), 't-next', { bookmarked: true }, live())).toMatchObject({ read: true, rating: 1, bookmarked: true });
    expect(stored()['t-next']).toMatchObject({ from: 'k-four', rating: 1 });
    reading.updateReading(org(), 't-next', { bookmarked: false }, live());
    reading.updateReading(org(), 't-next', { rating: null }, live());
    expect(reading.updateReading(org(), 't-next', { read: false }, live())).toEqual(reading.NO_MARK);
    // Cleared stays cleared, and the k-four mark it continued does not move to t-other.
    expect(listed().topics.filter((entry: any) => entry.reading)).toEqual([]);
    // Nor does it come back after the next rebuild, even once a change elsewhere tidies up old records.
    organize([topic('k-again', [one[0], one[1], one[2], one[3]], later()), topic('elsewhere', [spare[3], spare[4]], later())], '2026-10-30T00:00:00.000Z');
    reading.updateReading(org(), 'elsewhere', { rating: 2 }, live());
    expect(card('k-again').reading).toBeNull();
  });
});

describe('placing claims across categories', () => {
  let original: string | undefined;
  let members: string[];
  const at = '2026-11-01T00:00:00.000Z';
  const save = (value: unknown) => database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY, JSON.stringify(value));
  let sourceNumber = 0;
  /** A new source with the given claims, which wait under the given categories unless left unfiled. */
  const addSource = (claims: Array<{ text: string; category: string }>, file = true) => {
    const id = `sha256:${(++sourceNumber).toString(16).padStart(4, '0')}${'c'.repeat(60)}`;
    database.run("INSERT INTO sources(source_id,identity_basis,title,source_type,source_channel,captured_at,origin) VALUES (?,?,?,'article','test','2026-11-01T00:00:00Z','ingested')", id, `text:${id}`, `Across fixture ${sourceNumber}`);
    processor.commitSourceClaims(id, claims.map((claim) => ({ claim: claim.text, quote: claim.text, topic: claim.text.slice(0, 60), category: claim.category, significance: 3, tags: [], entities: [], dates: [] })));
    const refs = organization.loadClaims({ sourceId: id }).map((claim) => claim.ref);
    if (file) {
      const live = organization.activeOrganizationV2()!;
      refs.forEach((ref, index) => { live.categories[ref] = claims[index].category as any; });
      save(live);
    }
    return { id, refs };
  };
  const topicOf = (ref: string) => organization.activeOrganizationV2()!.topics.find((topic) => topic.claims.includes(ref));

  beforeAll(() => {
    original = database.one<any>("SELECT value FROM generation_meta WHERE key='topics.organization.v2'")?.value;
    const refs = organization.loadClaims().map((claim) => claim.ref);
    members = refs.slice(0, 9);
    const topic = (key: string, category: string, title: string, claims: string[]) => ({ key, category, title, dek: `Context line for ${title.toLowerCase()}.`, description: '', claims, created_at: at, updated_at: at });
    save({
      version: 2, generated_at: at, generated_by: 'test', prompt_revision: 1,
      categories: Object.fromEntries(members.map((ref, index) => [ref, index < 3 ? 'chains_infrastructure' : index < 6 ? 'defi' : 'markets_trading'])),
      topics: [
        topic('zephyr-validators', 'chains_infrastructure', 'Zephyr validators move stake into isolated pools after an outage', members.slice(0, 3)),
        topic('lending-venues', 'defi', 'Lending venues compete on isolated risk design', members.slice(3, 6)),
        topic('perp-venues', 'markets_trading', 'Perp venues compete for flow with new fee tiers', members.slice(6, 9)),
      ],
    });
  });
  afterAll(() => { if (original) database.run("UPDATE generation_meta SET value=? WHERE key='topics.organization.v2'", original); });

  it('lets a waiting claim join a topic filed under another category, taking its category', async () => {
    const { refs: [ref] } = addSource([{ text: 'A DeFi desk says Zephyr validators moved their stake into isolated pools after the outage.', category: 'defi' }]);
    state.matchSent = [];
    const result = await prompts.groupWaitingTopics('topic-test');
    expect(topicOf(ref)?.key).toBe('zephyr-validators');
    expect(organization.activeOrganizationV2()!.categories[ref]).toBe('chains_infrastructure');
    expect(result).toMatchObject({ joined: 1, moved: 1, placed: 1 });
    // Every topic was listed, whatever its category.
    expect(state.matchSent.flat()).toContain(ref);
  });

  it('starts one topic from waiting claims filed under different categories, in the category chosen for it', async () => {
    const first = addSource([{ text: 'Quorvex validators doubled their stake after the fee change, a DeFi analyst reports.', category: 'defi' }]).refs[0];
    const second = addSource([{ text: 'Quorvex stake rose sharply once fees fell, a trading desk says, with 987 nodes online.', category: 'markets_trading' }]).refs[0];
    state.acrossSent = [];
    state.inventStory = 'doubled their stake';
    const progress: string[] = [];
    try {
      await organization.groupWaitingClaims('topic-test', prompts.getPromptControl('topics').instructions, (step) => progress.push(step.stage));
    } finally { state.inventStory = ''; }
    const topic = topicOf(first)!;
    expect(topic.category).toBe('chains_infrastructure');
    expect(topic.claims).toEqual(expect.arrayContaining([first, second]));
    const categories = organization.activeOrganizationV2()!.categories;
    expect([categories[first], categories[second]]).toEqual(['chains_infrastructure', 'chains_infrastructure']);
    // Both left-over claims went to Hermes in one request, as story lines; a story line that adds a figure is replaced by the claim's text.
    const sent = state.acrossSent.find((lines) => lines.some((line: any) => line.id === first))!;
    expect(sent.map((line: any) => line.id)).toEqual(expect.arrayContaining([first, second]));
    expect(sent.find((line: any) => line.id === first).story).not.toMatch(/987/);
    expect(sent.find((line: any) => line.id === second).story).toMatch(/^Story: /);
    expect(progress).toEqual(expect.arrayContaining(['matching', 'grouping', 'saving']));
    expect(progress.indexOf('matching')).toBeLessThan(progress.indexOf('grouping'));
  });

  it('still needs three claims or two sources for a new topic', async () => {
    const { refs } = addSource([
      { text: 'Quorvex governance moved to weekly votes, one podcast host says.', category: 'tokens_governance' },
      { text: 'Quorvex governance votes now close faster, the same host adds.', category: 'regulation_policy' },
    ]);
    await prompts.groupWaitingTopics('topic-test');
    expect(refs.map(topicOf)).toEqual([undefined, undefined]);
    expect(organization.waitingSummary().waiting).toBeGreaterThanOrEqual(2);
  });

  it('files a new claim into a topic filed under another category', async () => {
    const { id, refs: [ref] } = addSource([{ text: 'A macro note says Zephyr validators kept moving stake into isolated pools this week.', category: 'macro' }], false);
    const result = await organization.fileNewClaims({ sourceId: id });
    expect(result).toMatchObject({ claims: 1, placed: 1, moved: 1 });
    expect(topicOf(ref)?.key).toBe('zephyr-validators');
    expect(organization.activeOrganizationV2()!.categories[ref]).toBe('chains_infrastructure');
  });

  it('never adds a matched claim to a topic when a regrouping placed it while filing waited', async () => {
    const waiting = addSource([{ text: 'Zephyr validators kept their stake in isolated pools through the upgrade, a staking guest says.', category: 'tokens_governance' }]).refs[0];
    const { id } = addSource([{ text: 'Zephyr validators kept stake in isolated pools during the upgrade, a node operator says.', category: 'chains_infrastructure' }], false);
    // While filing waits for its answer, a regrouping saves the waiting claim into another topic.
    state.duringGroup = () => {
      state.duringGroup = null;
      const changed = organization.activeOrganizationV2()!;
      changed.topics.find((topic) => topic.key === 'perp-venues')!.claims.push(waiting);
      save(changed);
    };
    state.matchSent = [];
    try {
      await organization.fileNewClaims({ sourceId: id });
    } finally { state.duringGroup = null; }
    expect(state.matchSent.flat()).toContain(waiting);
    const seen = organization.activeOrganizationV2()!.topics.flatMap((topic) => topic.claims);
    expect(seen.filter((ref) => ref === waiting)).toHaveLength(1);
    expect(topicOf(waiting)?.key).toBe('perp-venues');
  });

  it('sends related waiting claims from other categories along with new claims, so they can start a topic', async () => {
    const waiting = addSource([{ text: 'Brightline Labs bridges settle stablecoin transfers between chains in seconds, a payments founder says.', category: 'payments' }]).refs[0];
    const { id, refs: [fresh] } = addSource([{ text: 'Brightline Labs bridges now settle most stablecoin transfers between chains, an infrastructure report finds.', category: 'chains_infrastructure' }], false);
    // Unrelated waiting claims in the new claim's category do not crowd it out.
    for (let index = 0; index < 6; index++) addSource([{ text: `An unrelated chains note number ${index} about validator hardware upgrades in data centers.`, category: 'chains_infrastructure' }]);
    state.matchSent = [];
    await organization.fileNewClaims({ sourceId: id });
    expect(state.matchSent.flat()).toContain(waiting);
    const topic = topicOf(fresh)!;
    expect(topic.claims).toEqual(expect.arrayContaining([fresh, waiting]));
    expect(organization.activeOrganizationV2()!.categories[waiting]).toBe(topic.category);
  });

  it('keeps claims that share words next to each other, so a split request keeps related claims together', () => {
    const claim = (ref: string, text: string) => ({ ref, text } as any);
    const claims = [
      claim('a:0', 'Halcyon rollup sequencers share fees with stakers'),
      claim('b:0', 'Brightline bridges settle stablecoin transfers quickly'),
      claim('c:0', 'Halcyon rollup fee sharing draws stakers and traders'),
      claim('d:0', 'Brightline stablecoin bridges settle transfers in seconds'),
      claim('e:0', 'Unrelated macro note on oil drilling'),
    ];
    const order = organization.similarityOrder(claims, new Map()).map((item) => item.ref);
    expect(Math.abs(order.indexOf('a:0') - order.indexOf('c:0'))).toBe(1);
    expect(Math.abs(order.indexOf('b:0') - order.indexOf('d:0'))).toBe(1);
    expect(order.at(-1)).toBe('e:0');
    // Waiting claims that share words with a new claim come before merely recent ones.
    const picked = organization.relatedWaiting([claims[0]], [claims[1], claims[2], claims[4]].map((item, index) => ({ ...item, captured_at: `2026-11-0${3 - index}` })), () => 'defi', 2);
    expect(picked.map((item) => item.ref)).toEqual(['c:0', 'b:0']);
  });

  it('estimates the calls a regrouping takes and splits a request Hermes cuts off', async () => {
    const before = organization.waitingSummary();
    expect(before.calls).toBe(Math.ceil(before.waiting / organization.limits.matchClaims) + 1);
    const saved = { ...organization.limits };
    // Many waiting claims, and Hermes cuts off any cross-category request of more than 15 claims.
    for (let index = 0; index < 4; index++) {
      addSource([
        { text: `Halcyon rollup sequencers ${index} shared fees with stakers, a DeFi guest says.`, category: 'defi' },
        { text: `Halcyon rollup fee sharing ${index} drew traders, a markets guest says.`, category: 'markets_trading' },
        { text: `Halcyon rollup governance ${index} approved the fee switch, a governance guest says.`, category: 'tokens_governance' },
        { text: `Halcyon rollup security ${index} survived an audit, a security guest says.`, category: 'security_exploits' },
        { text: `Halcyon rollup payments ${index} settled faster, a payments guest says.`, category: 'payments' },
      ]);
    }
    state.acrossSent = [];
    state.groupFails = (claims) => (claims[0]?.story !== undefined && claims.length > 15 ? 'one-shot generation failed: Codex auxiliary Responses stream stalled: no new output for 60.0s' : null);
    try {
      const result = await prompts.groupWaitingTopics('topic-test');
      expect(result.failed_claims).toBe(0);
      expect(result.placed).toBeGreaterThan(0);
      const sizes = state.acrossSent.map((lines) => lines.length);
      expect(sizes[0]).toBeGreaterThan(15);
      expect(sizes.slice(1).every((size) => size <= 15)).toBe(true);
      // Each request after the split still reads claims from several categories together.
      expect(state.acrossSent.slice(1).some((lines) => new Set(lines.map((line: any) => line.category)).size > 1)).toBe(true);
    } finally {
      state.groupFails = null;
      Object.assign(organization.limits, saved);
    }
  });
});
