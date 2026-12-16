import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Name spellings on a copy of the fixture database. Two claims are stored the
 * way the source processor stores them, with a transcript's "Michael Nado"
 * for Michael Nadeau in the claim, its quote, its explanation, its entities
 * and its claim topic label; a migrated claim and its search rows name him
 * too, and a topic is titled with the wrong spelling.
 */
const folder = mkdtempSync(join(tmpdir(), 'name-corrections-'));
let database: typeof import('../src/db.js');
let organization: typeof import('../src/topic-organization.js');
let names: typeof import('../src/name-corrections.js');
let processor: typeof import('../src/source-processor.js');
let fee = '';
let deploy = '';
const MIGRATED = 'src-000-e0';
const QUOTE = 'Michael Nado from the DeFi Report: Hyperliquid is the fastest growing exchange in crypto.';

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

  processor.commitSourceClaims('src-000', [
    {
      claim: "Michael Nado argues Hyperliquid's fee switch makes it the fastest growing exchange.",
      quote: QUOTE, category: 'defi', significance: 4, topic: 'Michael Nado on Hyperliquid growth', tags: ['hyperliquid'],
      entities: ['Michael Nado', 'Hyperliquid'], dates: [{ value: '2026-03-01', precision: 'day', quote: 'March 1' }],
      editorial: {
        kind: 'research', headline: "Nado's case for Hyperliquid",
        explanation: "Michael Nado says the fee switch pays holders, unlike nado and Nadosky's venues.",
        why_it_matters: 'If Nado is right, fees decide which perp venue wins.',
        watch: [{ text: 'Whether Nado revisits the fee numbers', quote: 'Michael Nado said fees matter' }],
        evidence_excerpt: QUOTE,
      },
    },
    {
      claim: 'Traders should deploy on Layer rather than on X Layer, a guest says.',
      quote: 'you should deploy on Layer, not on X Layer', category: 'defi', significance: 3, topic: 'Where perp traders deploy', tags: [],
      entities: ['Nado', 'Nadeau'], dates: [],
    },
  ]);
  const ingested = database.all<{ id: string; summary: string }>("SELECT id, summary FROM events WHERE origin = 'ingested' ORDER BY id");
  fee = ingested.find((row) => row.summary.includes('fee switch'))!.id;
  deploy = ingested.find((row) => row.summary.includes('deploy'))!.id;

  // A migrated claim keeps copies of its insights and entities in the search index.
  const before = one<{ text: string }>('SELECT text FROM event_insights WHERE event_id = ? AND position = 0', MIGRATED).text;
  const after = 'Felipe Montealegre and Michael Nado argue that Lendex moved $5M in a week.';
  database.run('UPDATE event_insights SET text = ? WHERE event_id = ? AND position = 0', after, MIGRATED);
  database.run("UPDATE search_index SET body = ? WHERE canonical_id = ? AND kind = 'event' AND field = 'insight' AND body = ?", after, MIGRATED, before);
  database.run("INSERT INTO event_entities (event_id, entity_type, value) VALUES (?, 'person', 'Michael Nado')", MIGRATED);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'entity', 'migrated', '', 'Michael Nado')", MIGRATED);

  const now = new Date().toISOString();
  const topics = [
    { key: 'nado-hyperliquid', category: 'defi', title: 'Michael Nado says Hyperliquid is the fastest growing exchange', dek: "Nado's case rests on the fee switch.",
      description: '', claims: [organization.claimRef(fee, 0), organization.claimRef(MIGRATED, 0)], created_at: now, updated_at: now },
    { key: 'perp-venues', category: 'defi', title: 'Where perp traders deploy', dek: 'Guests compare venues.', description: '', claims: [organization.claimRef(deploy, 0)], created_at: now, updated_at: now },
  ];
  database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY, JSON.stringify({
    version: 2, generated_at: now, generated_by: 'test', prompt_revision: 1, topics,
    categories: Object.fromEntries(topics.flatMap((topic) => topic.claims.map((ref) => [ref, 'defi']))),
  }));
  // One analysis page repeats the wrong spelling in its own words; the other only quotes it.
  const page = (key: string, thesis: string) => JSON.stringify({ version: 1, topic_key: key, topic_title: key, claims: [], thesis, points: [], counterpoints: [],
    quotes: [{ text: 'Michael Nado said fees matter' }], meaning: '', why_it_matters: '', contested: '', watch: [], connections: [] });
  database.run('INSERT INTO generation_meta (key, value) VALUES (?, ?)', 'topics.analysis.nado-hyperliquid', page('nado-hyperliquid', 'Nado argues fees decide the race.'));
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
    const saved = names.saveNamesList('Nado → Nadeau\nLayer → Lighter\nHaseeb Qureshi', 'mark');
    expect(saved.proposal).toBeNull();
    expect(saved.list.updated_by).toBe('mark');
    expect(saved.list.names).toEqual(['Haseeb Qureshi', 'Lighter', 'Nadeau']);
  });
});

describe('finding and correcting wrong spellings', () => {
  it('finds whole words in what the site wrote, never in quotes or source text', () => {
    const status = names.previewNameCorrections('mark');
    const found = status.proposal!;
    expect(found.groups).toEqual([{ wrong: 'Nado', right: 'Nadeau', count: expect.any(Number) }, { wrong: 'Layer', right: 'Lighter', count: 2 }]);
    const claim = found.items.find((item) => item.label === 'Claim' && item.tail.startsWith(' argues Hyperliquid'))!;
    // The claim, its event summary and its timeline label hold the same text, so they are one place.
    expect(claim.also).toEqual(['Event summary', 'Timeline label']);
    expect(claim).toMatchObject({ kind: 'claim', ready: true, source_id: 'src-000', topic_key: 'nado-hyperliquid' });
    const labels = found.items.map((item) => item.label);
    for (const label of ['Headline', 'Explanation', 'Why it matters', 'What to watch', 'Claim topic label', 'Named entity', 'Topic title', 'Context line']) expect(labels).toContain(label);
    // The headline's possessive is found; "nado" and "Nadosky" are not.
    expect(found.items.find((item) => item.label === 'Headline')!.tail).toBe("'s case for Hyperliquid");
    expect(found.items.filter((item) => item.label === 'Explanation')).toHaveLength(1);
    // Quotes, the raw source text and the evidence excerpt keep the transcript's spelling and are never offered.
    expect(found.items.some((item) => `${item.lead}${item.wrong}${item.tail}`.includes('from the DeFi Report'))).toBe(false);
    expect(found.items.some((item) => item.tail.includes('said fees matter'))).toBe(false);
    // Each "Layer" in a text is its own tick, so "X Layer" can stay.
    const layers = found.items.filter((item) => item.wrong === 'Layer');
    expect(layers.map((item) => item.lead.trim())).toEqual(['Traders should deploy on', 'Traders should deploy on Layer rather than on X']);
    expect(found.analysis).toEqual([{ key: 'nado-hyperliquid', title: 'Michael Nado says Hyperliquid is the fastest growing exchange', wrong: ['Nado'] }]);
    expect(found.claims).toBe(3);
    expect(found.topics).toBe(1);
  });

  it('corrects only the ticked places and leaves every quote as transcribed', () => {
    const generated = organization.activeOrganizationV2()!.generated_at;
    const chosen = tick((item) => item.wrong === 'Nado' && item.label !== 'Named entity' || (item.wrong === 'Layer' && item.lead.trim() === 'Traders should deploy on'));
    const nadoEntities = tick((item) => item.wrong === 'Nado' && item.label === 'Named entity');
    const result = names.applyNameCorrections('mark', [...chosen, ...nadoEntities, 'not-an-item']);
    expect(result.skipped).toBe(0);
    expect(result.applied).toBe(chosen.length + nadoEntities.length);

    const claim = "Michael Nadeau argues Hyperliquid's fee switch makes it the fastest growing exchange.";
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', fee).text).toBe(claim);
    expect(one('SELECT summary, raw_text FROM events WHERE id = ?', fee)).toEqual({ summary: claim, raw_text: QUOTE });
    expect(one('SELECT label FROM event_dates WHERE event_id = ?', fee).label).toBe(claim);
    expect(one('SELECT quote FROM event_evidence WHERE event_id = ?', fee).quote).toBe(QUOTE);
    const editorial = one<{ headline: string; content_json: string }>('SELECT headline, content_json FROM event_editorial WHERE event_id = ?', fee);
    const content = JSON.parse(editorial.content_json);
    expect(editorial.headline).toBe("Nadeau's case for Hyperliquid");
    expect(content).toMatchObject({
      headline: "Nadeau's case for Hyperliquid",
      explanation: "Michael Nadeau says the fee switch pays holders, unlike nado and Nadosky's venues.",
      why_it_matters: 'If Nadeau is right, fees decide which perp venue wins.',
      watch: [{ text: 'Whether Nadeau revisits the fee numbers', quote: 'Michael Nado said fees matter' }],
      evidence_excerpt: QUOTE,
    });
    expect(one('SELECT detailed_content FROM events WHERE id = ?', fee).detailed_content).toBe(content.explanation);
    expect(one('SELECT title FROM event_topics WHERE event_id = ?', fee).title).toBe('Michael Nadeau on Hyperliquid growth');
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', fee).map((row: any) => row.value)).toEqual(['Hyperliquid', 'Michael Nadeau']);
    // "Nado" was folded into the "Nadeau" the event already named.
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', deploy).map((row: any) => row.value)).toEqual(['Nadeau']);
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', deploy).text).toBe('Traders should deploy on Lighter rather than on X Layer, a guest says.');
    expect(one('SELECT text FROM event_insights WHERE event_id = ? AND position = 0', MIGRATED).text).toBe('Felipe Montealegre and Michael Nadeau argue that Lendex moved $5M in a week.');

    // Search finds the right spelling; the indexed quote still holds the transcript's.
    expect(search('Nadeau')).toEqual(expect.arrayContaining([fee, MIGRATED]));
    const evidence = one<{ title: string; body: string }>("SELECT title, body FROM search_index WHERE canonical_id = ? AND field = 'evidence'", fee);
    expect(evidence.title).toBe(claim);
    expect(evidence.body).toContain(QUOTE);
    expect(one("SELECT title, body FROM search_index WHERE canonical_id = ? AND field = 'summary'", fee)).toEqual({ title: claim, body: claim });
    expect(one("SELECT body FROM search_index WHERE canonical_id = ? AND field = 'entity' AND body LIKE 'Michael%'", MIGRATED).body).toBe('Michael Nadeau');

    const topic = topicOf('nado-hyperliquid');
    expect(topic.title).toBe('Michael Nadeau says Hyperliquid is the fastest growing exchange');
    expect(topic.dek).toBe("Nadeau's case rests on the fee switch.");
    expect(organization.activeOrganizationV2()!.generated_at).toBe(generated);

    // The claims carry a note beside their quotes; others do not.
    expect(names.spellingFor(fee)).toEqual([{ wrong: 'Nado', right: 'Nadeau' }]);
    expect(names.spellingFor(deploy)).toEqual([{ wrong: 'Nado', right: 'Nadeau' }, { wrong: 'Layer', right: 'Lighter' }]);
    const detail = names.withSpellingNotes({ claims: [{ event_id: fee, position: 0 }, { event_id: 'src-001-e0', position: 0 }] });
    expect(detail.claims[0]).toMatchObject({ spelling: [{ wrong: 'Nado', right: 'Nadeau' }] });
    expect(detail.claims[1]).toEqual({ event_id: 'src-001-e0', position: 0 });

    const status = names.namesStatus();
    expect(status.proposal).toBeNull();
    expect(status.last).toMatchObject({ changes: result.applied });
    expect(database.one<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'names.corrections'")!.n).toBe(1);
  });

  it('skips a place that changed since the preview', () => {
    // Only "X Layer" is left to offer.
    const found = names.previewNameCorrections('mark').proposal!;
    expect(found.items.map((item) => `${item.wrong} ${item.label}`)).toEqual(['Layer Claim']);
    const id = found.items[0].id;
    database.run('UPDATE event_insights SET text = ? WHERE event_id = ?', 'Traders should deploy on Lighter rather than on X Layer, Mark says.', deploy);
    expect(names.namesStatus().proposal!.items[0].ready).toBe(false);
    expect(() => names.applyNameCorrections('mark', [id])).toThrow(/changed since the preview/);
    expect(() => names.applyNameCorrections('mark', [])).toThrow(/Tick at least one/);
    database.run('UPDATE event_insights SET text = ? WHERE event_id = ?', 'Traders should deploy on Lighter rather than on X Layer, a guest says.', deploy);
    names.discardNameProposal('mark');
    expect(() => names.discardNameProposal('mark')).toThrow(/no spelling preview/);
  });

  it('undo puts back the transcript spellings, keeping wording changed since', () => {
    // A later edit to the topic title keeps its newer wording.
    const changed = organization.activeOrganizationV2()!;
    changed.topics.find((topic) => topic.key === 'nado-hyperliquid')!.title = 'Michael Nadeau makes the case for Hyperliquid fees';
    database.run('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)', organization.ORGANIZATION_KEY, JSON.stringify(changed));
    // So does a claim edited since, and its event keeps the note.
    database.run('UPDATE event_insights SET text = ? WHERE event_id = ?', 'Traders should deploy on Lighter, Mark says.', deploy);

    const result = names.undoNameCorrections('mark');
    expect(result.skipped).toBe(2);
    expect(result.restored).toBeGreaterThan(10);
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', fee).text).toBe("Michael Nado argues Hyperliquid's fee switch makes it the fastest growing exchange.");
    expect(one('SELECT label FROM event_dates WHERE event_id = ?', fee).label).toMatch(/^Michael Nado argues/);
    expect(JSON.parse(one('SELECT content_json FROM event_editorial WHERE event_id = ?', fee).content_json).headline).toBe("Nado's case for Hyperliquid");
    expect(one('SELECT headline FROM event_editorial WHERE event_id = ?', fee).headline).toBe("Nado's case for Hyperliquid");
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', deploy).map((row: any) => row.value)).toEqual(['Nadeau', 'Nado']);
    expect(database.all('SELECT value FROM event_entities WHERE event_id = ? ORDER BY value', fee).map((row: any) => row.value)).toEqual(['Hyperliquid', 'Michael Nado']);
    expect(one("SELECT body FROM search_index WHERE canonical_id = ? AND field = 'entity' AND body LIKE 'Michael%'", MIGRATED).body).toBe('Michael Nado');
    expect(one("SELECT title FROM search_index WHERE canonical_id = ? AND field = 'evidence'", fee).title).toMatch(/^Michael Nado argues/);
    expect(search('Nadeau')).not.toContain(fee);
    expect(topicOf('nado-hyperliquid')).toMatchObject({ title: 'Michael Nadeau makes the case for Hyperliquid fees', dek: "Nado's case rests on the fee switch." });
    expect(names.spellingFor(fee)).toEqual([]);
    expect(one('SELECT text FROM event_insights WHERE event_id = ?', deploy).text).toBe('Traders should deploy on Lighter, Mark says.');
    expect(one('SELECT summary FROM events WHERE id = ?', deploy).summary).toBe('Traders should deploy on Layer rather than on X Layer, a guest says.');
    expect(names.spellingFor(deploy)).toEqual([{ wrong: 'Nado', right: 'Nadeau' }, { wrong: 'Layer', right: 'Lighter' }]);
    expect(names.withSpellingNotes({ claims: [{ event_id: fee }] })).toEqual({ claims: [{ event_id: fee }] });
    expect(names.namesStatus().last).toBeNull();
    expect(() => names.undoNameCorrections('mark')).toThrow(/nothing|no spelling correction/i);
  });
});
