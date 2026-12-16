import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Stored text repairs on a copy of whatever database the checks run on. A
 * source of the test's own holds claims stored the way the source processor
 * stored them before 21 September 2026: an explanation copy made of the
 * claim, "Source evidence:" and the raw quote, and one quote that runs past
 * the transcript into the source's details.
 */
const folder = mkdtempSync(join(tmpdir(), 'text-repairs-'));
let database: typeof import('../src/db.js');
let repairs: typeof import('../src/text-repairs.js');
let processor: typeof import('../src/source-processor.js');
let store: typeof import('../src/editorial-store.js');
const SOURCE = 'repairs-test-source';
const [A, B, C, D] = ['2031-06-06-0001', '2031-06-06-0002', '2031-06-06-0003', '2031-06-06-0004'];
const QUOTE = "the annual 40:57 disinflation rate um to 30%. um right 41:00 now is 15% and um that would basically 41:03 pull Solana's 1.5% terminal floor to 41:06 2029. ## Source metadata - **Channel:** Galaxy - **Series:** Galaxy Grid - **Guest:** Toe from Theia";
const KEPT = "the annual 40:57 disinflation rate um to 30%. um right 41:00 now is 15% and um that would basically 41:03 pull Solana's 1.5% terminal floor to 41:06 2029.";
const CLAIM_A = 'The discussed Solana proposal would double annual disinflation and bring the terminal floor forward to 2029.';
const EXPLAIN_A = 'The guest describes a Solana proposal that would double the annual disinflation rate from 15% to 30%, which would bring the 1.5% terminal inflation floor forward to 2029.';
const CLAIM_B = 'The guest argues that liquid token funds price early-stage risk better than venture funds do.';
const QUOTE_B = 'I think liquid funds actually price the early risk better than most venture funds do today';
const EXPLAIN_B = 'The guest argues that liquid token funds, which trade daily, discipline their entry prices for early-stage risk better than venture funds that mark rarely.';
const editorial = (explanation: string, extra: object = {}) => ({
  kind: 'research' as const, headline: 'Guest explains a token market mechanism in detail', explanation,
  why_it_matters: 'It shows how the mechanism changes what investors are paid for holding the token.', watch: [], ...extra,
});

const one = <T = any>(sql: string, ...params: unknown[]) => database.one<T>(sql, ...params)!;
const ours = () => repairs.findRepairs().filter((repair) => repair.source_id === SOURCE);
const evidenceRow = (id: string) => one<{ rowid: number; title: string; body: string }>("SELECT rowid, title, body FROM search_index WHERE canonical_id = ? AND field = 'evidence'", id);

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  database = await import('../src/db.js');
  repairs = await import('../src/text-repairs.js');
  processor = await import('../src/source-processor.js');
  store = await import('../src/editorial-store.js');

  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin)
    VALUES (?, 'test', 'youtube_video', '2031-06-06T00:00:00Z', 'Fixture episode with a token fund guest', 'ingested')`, SOURCE);
  const event = (id: string, summary: string, quote: string, detailed: string) => {
    database.run("INSERT INTO events (id, source_id, summary, detailed_content, raw_text, origin) VALUES (?, ?, ?, ?, ?, 'ingested')", id, SOURCE, summary, detailed, quote);
    database.run('INSERT INTO event_evidence (event_id, source_id, fingerprint, quote) VALUES (?, ?, ?, ?)', id, SOURCE, `fingerprint-${id}`, quote);
    database.run('INSERT INTO event_insights (event_id, position, text) VALUES (?, 0, ?)', id, summary);
    database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'evidence', 'ingested', ?, ?)", id, summary.slice(0, 120), `${quote}\nsolana\nSolana`);
  };
  event(A, CLAIM_A, QUOTE, `${CLAIM_A}\n\nSource evidence: ${QUOTE}`);
  store.saveEditorial(A, editorial(EXPLAIN_A, {
    watch: [{ text: 'Whether validators adopt the faster disinflation schedule next year.', quote: "that would basically 41:03 pull Solana's 1.5% terminal floor to 41:06 2029. ## Source metadata - **Channel:** Galaxy" }],
    evidence_excerpt: QUOTE,
  }));
  event(B, CLAIM_B, QUOTE_B, `${CLAIM_B}\n\nSource evidence: ${QUOTE_B}`);
  store.saveEditorial(B, editorial(EXPLAIN_B, { evidence_excerpt: QUOTE_B }));
  // No reviewed explanation to use.
  event(C, 'A third claim kept in the old shape without any reviewed editorial at all.', QUOTE_B, 'A third claim kept in the old shape.\n\nSource evidence: something said');
  // A quote that is all details.
  event(D, 'A claim whose quote is only the details listing of the source.', '## Source metadata - **Channel:** Galaxy', 'A claim whose quote is only the details listing of the source.');
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('new extractions', () => {
  const transcript = Array.from({ length: 24 }, (_, index) => `${40 + Math.floor(index / 12)}:${String((index * 5) % 60).padStart(2, '0')} the guest explains point ${index} about the Solana disinflation proposal`).join('\n');
  const content = `## Complete timestamped transcript\n\n${transcript}\n41:06 2029.\n\n## Source metadata\n\n- **Channel:** Galaxy\n- **Upload timestamp:** 2026-08-11\n\n## Original description\n\nIn this episode the hosts are joined by a guest to discuss public and private token markets.\n\n## Published chapters\n\n00:00 Intro\n\n## Source links\n\n- one link`;

  it('offers passages that stop at a section heading and never the source details', () => {
    const blocks = processor.evidenceBlocks(content);
    expect(blocks.some((block) => block.includes('41:06 2029.'))).toBe(true);
    expect(blocks.every((block) => !/Source metadata|\*\*Channel|Upload timestamp|Published chapters|00:00 Intro|one link|##/.test(block))).toBe(true);
    // The description stays quotable, without its heading.
    expect(blocks.some((block) => block.includes('In this episode the hosts'))).toBe(true);
    expect(processor.evidenceBlocks('A plain passage without headings that is long enough to quote.')).toEqual(['A plain passage without headings that is long enough to quote.']);
  });

  it('refuses a quote that runs into the source details', () => {
    const body = `${KEPT}\n\n## Source metadata\n\n- **Channel:** Galaxy`;
    const row = { claim: 'The discussed Solana proposal would double annual disinflation to 30%.', topic: 'Solana disinflation proposal and its terminal floor' };
    expect(() => processor.validateExtraction({ claims: [{ ...row, quote: `${KEPT} ## Source metadata - **Channel:** Galaxy` }] }, body.replace(/\n+/g, ' ')))
      .toThrow(/runs into the source's details/);
    expect(processor.validateExtraction({ claims: [{ ...row, quote: KEPT }] }, body)[0].quote).toBe(KEPT);
  });
});

describe('repairing stored text', () => {
  it('finds old explanation copies and quotes that run into source details', () => {
    expect(repairs.cutDetails(QUOTE)).toBe(KEPT);
    expect(repairs.cutDetails('## Source metadata - **Channel:** Galaxy')).toBeNull();
    const found = ours();
    expect(found.map((repair) => [repair.id, repair.ready])).toEqual([
      [`explanation:${A}`, true], [`explanation:${B}`, true], [`explanation:${C}`, false], [`quote:${A}`, true], [`quote:${D}`, false],
    ]);
    expect(found[0]).toMatchObject({ before: `${CLAIM_A}\n\nSource evidence: ${QUOTE}`, after: EXPLAIN_A, claim: CLAIM_A });
    expect(found[2].reason).toMatch(/no reviewed explanation/);
    expect(found[3]).toMatchObject({ before: QUOTE, after: KEPT });
    expect(found[4].reason).toMatch(/mostly the source's details/);
  });

  it('replaces old copies with the reviewed explanation and cuts the quote, keeping what the source said', () => {
    const ready = ours().filter((repair) => repair.ready).map((repair) => repair.id);
    const result = repairs.applyRepairs('mark', [...ready, `explanation:${C}`]);
    expect(result).toEqual({ repaired: 3, skipped: 1 });

    expect(one('SELECT detailed_content FROM events WHERE id = ?', A).detailed_content).toBe(EXPLAIN_A);
    expect(one('SELECT detailed_content FROM events WHERE id = ?', B).detailed_content).toBe(EXPLAIN_B);
    expect(one('SELECT raw_text FROM events WHERE id = ?', A).raw_text).toBe(KEPT);
    expect(one('SELECT quote, fingerprint FROM event_evidence WHERE event_id = ?', A)).toEqual({ quote: KEPT, fingerprint: `fingerprint-${A}` });
    const content = JSON.parse(one('SELECT content_json FROM event_editorial WHERE event_id = ?', A).content_json);
    expect(content.evidence_excerpt).toBe(KEPT);
    expect(content.watch).toEqual([{ text: 'Whether validators adopt the faster disinflation schedule next year.', quote: "that would basically 41:03 pull Solana's 1.5% terminal floor to 41:06 2029." }]);
    expect(content.explanation).toBe(EXPLAIN_A);
    expect(evidenceRow(A).body).toBe(`${KEPT}\nsolana\nSolana`);
    expect(evidenceRow(B).body).toBe(`${QUOTE_B}\nsolana\nSolana`);
    // What cannot be repaired is left alone.
    expect(one('SELECT detailed_content FROM events WHERE id = ?', C).detailed_content).toMatch(/Source evidence:/);
    expect(one('SELECT raw_text FROM events WHERE id = ?', D).raw_text).toBe('## Source metadata - **Channel:** Galaxy');

    const status = repairs.repairsStatus();
    expect(status.repairs.filter((repair) => repair.source_id === SOURCE && repair.ready)).toEqual([]);
    expect(status.last).toMatchObject({ changes: 3 });
    expect(database.one<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'text.repairs'")!.n).toBe(1);
    expect(() => repairs.applyRepairs('mark', ready)).toThrow(/None of these still needs repair/);
    expect(() => repairs.applyRepairs('mark', [])).toThrow(/at least one/);
  });

  it('undo puts back the old text, keeping text changed since', () => {
    database.run('UPDATE events SET detailed_content = ? WHERE id = ?', 'Mark rewrote this explanation by hand after the repair.', B);
    expect(repairs.undoRepairs('mark')).toEqual({ restored: 2, skipped: 1 });
    expect(one('SELECT detailed_content FROM events WHERE id = ?', A).detailed_content).toBe(`${CLAIM_A}\n\nSource evidence: ${QUOTE}`);
    expect(one('SELECT detailed_content FROM events WHERE id = ?', B).detailed_content).toBe('Mark rewrote this explanation by hand after the repair.');
    expect(one('SELECT raw_text FROM events WHERE id = ?', A).raw_text).toBe(QUOTE);
    expect(one('SELECT quote FROM event_evidence WHERE event_id = ?', A).quote).toBe(QUOTE);
    expect(JSON.parse(one('SELECT content_json FROM event_editorial WHERE event_id = ?', A).content_json).evidence_excerpt).toBe(QUOTE);
    expect(evidenceRow(A).body).toBe(`${QUOTE}\nsolana\nSolana`);
    expect(repairs.repairsStatus().last).toBeNull();
    expect(() => repairs.undoRepairs('mark')).toThrow(/no repair to undo/);
  });
});
