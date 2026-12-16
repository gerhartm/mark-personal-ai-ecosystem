import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Name spellings on a copy of whatever database the checks run on. A source
 * of the test's own holds two claims stored the way the source processor
 * stores them, with a transcript's "Rolf Branigen" for a fictional guest,
 * Rolf Brannigan, in the claim, its quote, its explanation, its entities and
 * its claim topic label; a migrated claim and its search rows name him too,
 * and a topic is titled with the wrong spelling. The names are invented so
 * that no real research in the database can match them.
 */
const folder = mkdtempSync(join(tmpdir(), 'name-corrections-'));
let database: typeof import('../src/db.js');
let organization: typeof import('../src/topic-organization.js');
let names: typeof import('../src/name-corrections.js');
let processor: typeof import('../src/source-processor.js');
let fee = '';
let deploy = '';
const SOURCE = 'names-test-source';
const MIGRATED = 'names-test-migrated';
const LIST = 'Branigen → Brannigan\nLaier → Lighter\nHaseeb Qureshi';
const QUOTE = 'Rolf Branigen from the Perp Report: Hyperliquid is the fastest growing exchange in crypto.';

const one = <T = any>(sql: string, ...params: unknown[]) => database.one<T>(sql, ...params)!;
const items = () => names.namesStatus().proposal!.items;
const tick = (test: (item: ReturnType<typeof items>[number]) => boolean) => items().filter(test).map((item) => item.id);
const topicOf = (key: string) => organization.activeOrganizationV2()!.topics.find((topic) => topic.key === key)!;
const search = (term: string) => database.all<{ canonical_id: string }>("SELECT DISTINCT canonical_id FROM search_index WHERE kind = 'event' AND search_index MATCH ?", term).map((row) => row.canonical_id);

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  database = await import('../src/db.js');
  organization = await import('../src/topic-organization.js');
  names = await import('../src/name-corrections.js');
  processor = await import('../src/source-processor.js');

  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin)
    VALUES (?, 'test', 'transcript', '2031-05-05T00:00:00Z', 'Perp venues episode | Rolf Branigen', 'ingested')`, SOURCE);
  processor.commitSourceClaims(SOURCE, [
    {
      claim: "Rolf Branigen argues Hyperliquid's fee switch makes it the fastest growing exchange.",
      quote: QUOTE, category: 'defi', significance: 4, topic: 'Rolf Branigen on Hyperliquid growth', tags: ['hyperliquid'],
      entities: ['Rolf Branigen', 'Hyperliquid'], dates: [{ value: '2031-03-01', precision: 'day', quote: 'March 1' }],
      editorial: {
        kind: 'research', headline: "Branigen's case for Hyperliquid",
        explanation: "Rolf Branigen says the fee switch pays holders, unlike branigen and Branigenson's venues.",
        why_it_matters: 'If Branigen is right, fees decide which perp venue wins.',
        watch: [{ text: 'Whether Branigen revisits the fee numbers', quote: 'Rolf Branigen said fees matter' }],
        evidence_excerpt: QUOTE,
      },
    },
    {
      claim: 'Traders should deploy on Laier rather than on X Laier, a guest says.',
      quote: 'you should deploy on Laier, not on X Laier', category: 'defi', significance: 3, topic: 'Where perp traders deploy', tags: [],
      entities: ['Branigen', 'Brannigan'], dates: [],
    },
  ]);
  const ingested = database.all<{ id: string; summary: string }>('SELECT id, summary FROM events WHERE source_id = ? ORDER BY id', SOURCE);
  fee = ingested.find((row) => row.summary.includes('fee switch'))!.id;
  deploy = ingested.find((row) => row.summary.includes('deploy'))!.id;

  // A migrated claim keeps copies of its insights and entities in the search index.
  const insight = 'Felipe Montealegre and Rolf Branigen argue that Lendex moved $5M in a week.';
  database.run("INSERT INTO events (id, source_id, summary, origin) VALUES (?, ?, 'Lendex flows', 'migrated')", MIGRATED, SOURCE);
  database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', MIGRATED, insight);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'insight', 'migrated', '', ?)", MIGRATED, insight);
  database.run("INSERT INTO event_entities (event_id, entity_type, value) VALUES (?, 'person', 'Rolf Branigen')", MIGRATED);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'entity', 'migrated', '', 'Rolf Branigen')", MIGRATED);

  const now = new Date().toISOString();
  const topics = [
    { key: 'branigen-hyperliquid', category: 'defi', title: 'Rolf Branigen says Hyperliquid is the fastest growing exchange', dek: "Branigen's case rests on the fee switch.",
      description: '', claims: [organization.claimRef(fee, 0), organization.claimRef(MIGRATED, 0)], created_at: now, updated_at: now },
    { key: 'perp-venues', category: 'defi', title: 'Where perp traders deploy', dek: 'Guests compare venues.', description: '', claims: [organization.claimRef(deploy, 0)], created_at: now, updated_at: now },
  ];
  database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY, JSON.stringify({
    version: 2, generated_at: now, generated_by: 'test', prompt_revision: 1, topics,
    categories: Object.fromEntries(topics.flatMap((topic) => topic.claims.map((ref) => [ref, 'defi']))),
  }));
  // One analysis page repeats the wrong spelling in its own words; the other only quotes it.
  const page = (key: string, thesis: string) => JSON.stringify({ version: 1, topic_key: key, topic_title: key, claims: [], thesis, points: [], counterpoints: [],
    quotes: [{ text: 'Rolf Branigen said fees matter' }], meaning: '', why_it_matters: '', contested: '', watch: [], connections: [] });
  database.run('INSERT INTO generation_meta (key, value) VALUES (?, ?)', 'topics.analysis.branigen-hyperliquid', page('branigen-hyperliquid', 'Branigen argues fees decide the race.'));
  database.run('INSERT INTO generation_meta (key, value) VALUES (?, ?)', 'topics.analysis.perp-venues', page('perp-venues', 'Venues compete on depth.'));
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('the list of spellings', () => {
  it('reads one correction or name per line', () => {
    const list = names.parseNamesList('Nado → Nadeau\nLayer -> Lighter\n  Metadau=>MetaDAO \nHaseeb Qureshi\n\n');
    expect(list.entries).toEqual([{ wrong: 'Nado', right: 'Nadeau' }, { wrong: 'Layer', right: 'Lighter' }, { wrong: 'Metadau', right: 'MetaDAO' }]);
    expect(list.names).toEqual(['Haseeb Qureshi', 'Lighter', 'MetaDAO', 'Nadeau']);
    expect(list.text).toBe('Nado → Nadeau\nLayer → Lighter\nMetadau → MetaDAO\nHaseeb Qureshi');
  });

  it('refuses a list that would correct a name wrongly or again', () => {
    const refused = (text: string) => { try { names.parseNamesList(text); return ''; } catch (error) { return (error as Error).message; } };
    expect(refused('Nado → Nado')).toMatch(/same spelling on both sides/);
    expect(refused('Ethena → Ethena Labs')).toMatch(/contains the wrong one/);
    expect(refused('Nado → Nadeau\nNado → Nadeu')).toMatch(/repeats "Nado"/);
    expect(refused('Salana → Solano\nSolano → Solana')).toMatch(/corrects again/);
    expect(refused('Layer\nLayer → Lighter')).toMatch(/both as a name to keep and as a wrong spelling/);
    expect(refused('→ Nadeau')).toMatch(/both sides of the arrow/);
    expect(refused('Nado → Nadeau → Nadeu')).toMatch(/more than one arrow/);
    expect(refused(42 as unknown as string)).toMatch(/as text/);
  });

  it('starts from the misspellings found in the research and discards a preview when the list is saved', () => {
    expect(names.namesList().entries.map((entry) => entry.wrong)).toEqual(['Nado', 'Layer', 'Ligther', 'Metadau', 'Athena', 'Salana', 'Polymarkets', 'Calshi']);
    // "Nadeau" is left out of the names list because "Michael Nadeau" is in it.
    expect(names.namesList().names).toEqual(['Ethena', 'Kalshi', 'Lighter', 'MetaDAO', 'Michael Nadeau', 'Polymarket', 'Solana']);
    expect(names.namesList().updated_at).toBeNull();
    names.previewNameCorrections('mark');
    expect(names.namesStatus().proposal).not.toBeNull();
    const saved = names.saveNamesList(LIST, 'mark');
    expect(saved.proposal).toBeNull();
    expect(saved.list.updated_by).toBe('mark');
    expect(saved.list.names).toEqual(['Brannigan', 'Haseeb Qureshi', 'Lighter']);
  });
});

describe('finding and correcting wrong spellings', () => {
  it('finds whole words in what the site wrote, never in quotes or source text', () => {
    const status = names.previewNameCorrections('mark');
    const found = status.proposal!;
    expect(found.groups).toEqual([{ wrong: 'Branigen', right: 'Brannigan', count: expect.any(Number) }, { wrong: 'Laier', right: 'Lighter', count: 2 }]);
    const claim = found.items.find((item) => item.label === 'Claim' && item.tail.startsWith(' argues Hyperliquid'))!;
    // The claim, its event summary and its timeline label hold the same text, so they are one place.
    expect(claim.also).toEqual(['Event summary', 'Timeline label']);
    expect(claim).toMatchObject({ kind: 'claim', ready: true, source_id: SOURCE, topic_key: 'branigen-hyperliquid' });
    const labels = found.items.map((item) => item.label);
    for (const label of ['Headline', 'Explanation', 'Why it matters', 'What to watch', 'Claim topic label', 'Named entity', 'Topic title', 'Context line']) expect(labels).toContain(label);
    // The headline's possessive is found; "branigen" and "Branigenson" are not.
    expect(found.items.find((item) => item.label === 'Headline')!.tail).toBe("'s case for Hyperliquid");
    expect(found.items.filter((item) => item.label === 'Explanation')).toHaveLength(1);
    // Quotes, the raw source text and the evidence excerpt keep the transcript's spelling and are never offered.
    expect(found.items.some((item) => `${item.lead}${item.wrong}${item.tail}`.includes('from the Perp Report'))).toBe(false);
    expect(found.items.some((item) => item.tail.includes('said fees matter'))).toBe(false);
    // Each "Laier" in a text is its own tick, so "X Laier" can stay.
    const layers = found.items.filter((item) => item.wrong === 'Laier');
    expect(layers.map((item) => item.lead.trim())).toEqual(['Traders should deploy on', 'Traders should deploy on Laier rather than on X']);
    expect(found.analysis).toEqual([{ key: 'branigen-hyperliquid', title: 'Rolf Branigen says Hyperliquid is the fastest growing exchange', wrong: ['Branigen'] }]);
    expect(found.claims).toBe(3);
    expect(found.topics).toBe(1);
  });

  it('corrects only the ticked places and leaves every quote as transcribed', () => {
    const generated = organization.activeOrganizationV2()!.generated_at;
    const chosen = tick((item) => item.wrong === 'Branigen' && item.label !== 'Named entity' || (item.wrong === 'Laier' && item.lead.trim() === 'Traders should deploy on'));
    const branigenEntities = tick((item) => item.wrong === 'Branigen' && item.label === 'Named entity');
    const result = names.applyNameCorrections('mark', [...chosen, ...branigenEntities, 'not-an-item']);
    expect(result.skipped).toBe(0);
    expect(result.applied).toBe(chosen.length + branigenEntities.length);

    const claim = "Rolf Brannigan argues Hyperliquid's fee switch makes it the fastest growing exchange.";
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', fee).text).toBe(claim);
    expect(one('SELECT summary, raw_text FROM events WHERE id = ?', fee)).toEqual({ summary: claim, raw_text: QUOTE });
    expect(one('SELECT label FROM event_dates WHERE event_id = ?', fee).label).toBe(claim);
    expect(one('SELECT quote FROM event_evidence WHERE event_id = ?', fee).quote).toBe(QUOTE);
    const editorial = one<{ headline: string; content_json: string }>('SELECT headline, content_json FROM event_editorial WHERE event_id = ?', fee);
    const content = JSON.parse(editorial.content_json);
    expect(editorial.headline).toBe("Brannigan's case for Hyperliquid");
    expect(content).toMatchObject({
      headline: "Brannigan's case for Hyperliquid",
      explanation: "Rolf Brannigan says the fee switch pays holders, unlike branigen and Branigenson's venues.",
      why_it_matters: 'If Brannigan is right, fees decide which perp venue wins.',
      watch: [{ text: 'Whether Brannigan revisits the fee numbers', quote: 'Rolf Branigen said fees matter' }],
      evidence_excerpt: QUOTE,
    });
    expect(one('SELECT detailed_content FROM events WHERE id = ?', fee).detailed_content).toBe(content.explanation);
    expect(one('SELECT title FROM event_topics WHERE event_id = ?', fee).title).toBe('Rolf Brannigan on Hyperliquid growth');
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', fee).map((row: any) => row.value)).toEqual(['Hyperliquid', 'Rolf Brannigan']);
    // "Branigen" was folded into the "Brannigan" the event already named.
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', deploy).map((row: any) => row.value)).toEqual(['Brannigan']);
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', deploy).text).toBe('Traders should deploy on Lighter rather than on X Laier, a guest says.');
    expect(one('SELECT text FROM event_insights WHERE event_id = ? AND position = 0', MIGRATED).text).toBe('Felipe Montealegre and Rolf Brannigan argue that Lendex moved $5M in a week.');

    // Search finds the right spelling; the indexed quote still holds the transcript's.
    expect(search('Brannigan')).toEqual(expect.arrayContaining([fee, MIGRATED]));
    const evidence = one<{ title: string; body: string }>("SELECT title, body FROM search_index WHERE canonical_id = ? AND field = 'evidence'", fee);
    expect(evidence.title).toBe(claim);
    expect(evidence.body).toContain(QUOTE);
    expect(one("SELECT title, body FROM search_index WHERE canonical_id = ? AND field = 'summary'", fee)).toEqual({ title: claim, body: claim });
    expect(one("SELECT body FROM search_index WHERE canonical_id = ? AND field = 'entity' AND body LIKE 'Rolf%'", MIGRATED).body).toBe('Rolf Brannigan');

    const topic = topicOf('branigen-hyperliquid');
    expect(topic.title).toBe('Rolf Brannigan says Hyperliquid is the fastest growing exchange');
    expect(topic.dek).toBe("Brannigan's case rests on the fee switch.");
    expect(organization.activeOrganizationV2()!.generated_at).toBe(generated);

    // The claims carry a note beside their quotes; others do not.
    expect(names.spellingFor(fee)).toEqual([{ wrong: 'Branigen', right: 'Brannigan' }]);
    expect(names.spellingFor(deploy)).toEqual([{ wrong: 'Branigen', right: 'Brannigan' }, { wrong: 'Laier', right: 'Lighter' }]);
    const detail = names.withSpellingNotes({ claims: [{ event_id: fee, position: 0 }, { event_id: 'unrelated-event', position: 0 }] });
    expect(detail.claims[0]).toMatchObject({ spelling: [{ wrong: 'Branigen', right: 'Brannigan' }] });
    expect(detail.claims[1]).toEqual({ event_id: 'unrelated-event', position: 0 });

    const status = names.namesStatus();
    expect(status.proposal).toBeNull();
    expect(status.last).toMatchObject({ changes: result.applied });
    expect(database.one<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'names.corrections'")!.n).toBe(1);
  });

  it('skips a place that changed since the preview', () => {
    // Only "X Laier" is left to offer.
    const found = names.previewNameCorrections('mark').proposal!;
    expect(found.items.map((item) => `${item.wrong} ${item.label}`)).toEqual(['Laier Claim']);
    const id = found.items[0].id;
    database.run('UPDATE event_insights SET text = ? WHERE event_id = ?', 'Traders should deploy on Lighter rather than on X Laier, Mark says.', deploy);
    expect(names.namesStatus().proposal!.items[0].ready).toBe(false);
    expect(() => names.applyNameCorrections('mark', [id])).toThrow(/changed since the preview/);
    expect(() => names.applyNameCorrections('mark', [])).toThrow(/Tick at least one/);
    database.run('UPDATE event_insights SET text = ? WHERE event_id = ?', 'Traders should deploy on Lighter rather than on X Laier, a guest says.', deploy);
    names.discardNameProposal('mark');
    expect(() => names.discardNameProposal('mark')).toThrow(/no spelling preview/);
  });

  it('undo puts back the transcript spellings, keeping wording changed since', () => {
    // A later edit to the topic title keeps its newer wording.
    const changed = organization.activeOrganizationV2()!;
    changed.topics.find((topic) => topic.key === 'branigen-hyperliquid')!.title = 'Rolf Brannigan makes the case for Hyperliquid fees';
    database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY, JSON.stringify(changed));
    // So does a claim edited since, and its event keeps the note.
    database.run('UPDATE event_insights SET text = ? WHERE event_id = ?', 'Traders should deploy on Lighter, Mark says.', deploy);

    const result = names.undoNameCorrections('mark');
    expect(result.skipped).toBe(2);
    expect(result.restored).toBeGreaterThan(10);
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', fee).text).toBe("Rolf Branigen argues Hyperliquid's fee switch makes it the fastest growing exchange.");
    expect(one('SELECT label FROM event_dates WHERE event_id = ?', fee).label).toMatch(/^Rolf Branigen argues/);
    expect(JSON.parse(one('SELECT content_json FROM event_editorial WHERE event_id = ?', fee).content_json).headline).toBe("Branigen's case for Hyperliquid");
    expect(one('SELECT headline FROM event_editorial WHERE event_id = ?', fee).headline).toBe("Branigen's case for Hyperliquid");
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', deploy).map((row: any) => row.value)).toEqual(['Branigen', 'Brannigan']);
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', fee).map((row: any) => row.value)).toEqual(['Hyperliquid', 'Rolf Branigen']);
    expect(one("SELECT body FROM search_index WHERE canonical_id = ? AND field = 'entity' AND body LIKE 'Rolf%'", MIGRATED).body).toBe('Rolf Branigen');
    expect(one("SELECT title FROM search_index WHERE canonical_id = ? AND field = 'evidence'", fee).title).toMatch(/^Rolf Branigen argues/);
    expect(search('Brannigan')).not.toContain(fee);
    expect(topicOf('branigen-hyperliquid')).toMatchObject({ title: 'Rolf Brannigan makes the case for Hyperliquid fees', dek: "Branigen's case rests on the fee switch." });
    expect(names.spellingFor(fee)).toEqual([]);
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', deploy).text).toBe('Traders should deploy on Lighter, Mark says.');
    expect(one('SELECT summary FROM events WHERE id = ?', deploy).summary).toBe('Traders should deploy on Laier rather than on X Laier, a guest says.');
    expect(names.spellingFor(deploy)).toEqual([{ wrong: 'Branigen', right: 'Brannigan' }, { wrong: 'Laier', right: 'Lighter' }]);
    expect(names.withSpellingNotes({ claims: [{ event_id: fee }] })).toEqual({ claims: [{ event_id: fee }] });
    expect(names.namesStatus().last).toBeNull();
    expect(() => names.undoNameCorrections('mark')).toThrow(/nothing|no spelling correction/i);
  });
});

describe('the list during claim extraction', () => {
  it('tells extraction the spellings, and notes a name a new claim spelled right', () => {
    const instruction = names.namesInstruction({ entries: [{ wrong: 'Branigen', right: 'Brannigan' }], names: ['Haseeb Qureshi'] })!;
    expect(instruction).toContain('Known wrong spellings, each followed by the right one: Branigen → Brannigan.');
    expect(instruction).toContain('Names spelled the way they should be: Haseeb Qureshi.');
    expect(names.namesInstruction({ entries: [], names: [] })).toBeNull();
    const entries = [{ wrong: 'Branigen', right: 'Brannigan' }, { wrong: 'Layer', right: 'Lighter' }];
    expect(names.correctedPairs(QUOTE, ['Rolf Brannigan argues the fee switch matters.'], entries)).toEqual([{ wrong: 'Branigen', right: 'Brannigan' }]);
    // An ordinary word is no correction: "Layer 2" in the quote and the claim gets no note.
    expect(names.correctedPairs('Layer 2 fees fell after the upgrade.', ['Layer 2 fees fell after the upgrade.'], entries)).toEqual([]);
    // Nor does a claim that keeps the wrong spelling, or a quote that already has the right one.
    expect(names.correctedPairs(QUOTE, ['Rolf Branigen argues the fee switch matters.'], entries)).toEqual([]);
    expect(names.correctedPairs(`${QUOTE} Brannigan agreed.`, ['Rolf Brannigan argues the fee switch matters.'], entries)).toEqual([]);
  });

  it('keeps an entity spelled right when the source has the listed wrong spelling', () => {
    const raw = { claims: [{
      claim: 'Rolf Brannigan argues Hyperliquid is the fastest growing exchange in crypto.', quote: QUOTE,
      topic: 'Rolf Brannigan on Hyperliquid growth', category: 'defi', significance: 3, tags: [], dates: [],
      entities: ['Rolf Brannigan', 'Hyperliquid', 'Binance'],
    }] };
    expect(processor.validateExtraction(raw, QUOTE)[0].entities).toEqual(['Hyperliquid']);
    expect(processor.validateExtraction(raw, QUOTE, false, [{ wrong: 'Branigen', right: 'Brannigan' }])[0].entities).toEqual(['Rolf Brannigan', 'Hyperliquid']);
  });
});
