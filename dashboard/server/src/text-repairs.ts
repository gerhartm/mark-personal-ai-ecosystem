/**
 * Stored text repairs: text the site stored in an old or faulty shape, found
 * and put right, with a preview and undo.
 *
 * Old explanation copies. Until 21 September 2026 the source processor stored
 * a claim's explanation as the claim, "Source evidence:" and the raw quote.
 * Those claims were later given reviewed explanations, which the site shows,
 * but the old copy stayed in the event, where Studio still reads it. A repair
 * replaces it with the reviewed explanation.
 *
 * Quotes that run into a source's details. A quote that continues past a
 * transcript into the source's details (channel, upload time, description,
 * links) is cut where the details begin, in the claim's quote, its stored
 * passage and the search index. What is left is exactly as the source has it.
 *
 * Both are found afresh each time, so the preview is always current. Undo puts
 * back each value still as the last repair left it.
 */
import { all, audit, db, one, run } from './db.js';
import { prose, SOURCE_DETAILS_START } from './editorial.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import { readJson, TopicOrganizationError, writeJson } from './topic-organization.js';

export const REPAIRS_SNAPSHOT_KEY = 'text.repairs.previous';

const OLD_COPY = /\bSource evidence:\s/;
const MIN_QUOTE = 25;

type Cell =
  | { table: 'events'; id: string; column: 'detailed_content' | 'raw_text' }
  | { table: 'event_evidence'; id: string; column: 'quote' }
  | { table: 'event_editorial'; id: string; column: 'content_json' }
  | { table: 'search_index'; id: number; column: 'body' };
type Change = Cell & { before: string; after: string };

export type Repair = {
  id: string;
  kind: 'explanation' | 'quote';
  event_id: string;
  source_id: string;
  source_title: string;
  claim: string;
  before: string;
  after: string;
  ready: boolean;
  reason?: string;
};

type Snapshot = { saved_at: string; saved_by: string; repairs: Array<{ id: string; changes: Change[] }> };

const now = () => new Date().toISOString();
const KEY = { events: 'id', event_evidence: 'event_id', event_editorial: 'event_id', search_index: 'rowid' } as const;
const COLUMNS: Record<Cell['table'], readonly string[]> = {
  events: ['detailed_content', 'raw_text'], event_evidence: ['quote'], event_editorial: ['content_json'], search_index: ['body'],
};

function target(cell: Cell) {
  if (!COLUMNS[cell.table]?.includes(cell.column)) throw new Error(`unknown column ${cell.table}.${cell.column}`);
  return { table: cell.table, key: KEY[cell.table], column: cell.column };
}

function read(cell: Cell): string | null {
  const { table, key, column } = target(cell);
  return one<{ value: string | null }>(`SELECT ${column} AS value FROM ${table} WHERE ${key} = ?`, cell.id)?.value ?? null;
}

function write(cell: Cell, from: string, to: string, actor: string) {
  const { table, key, column } = target(cell);
  const extra = table === 'event_editorial' ? ', updated_at = ?, updated_by = ?' : '';
  run(`UPDATE ${table} SET ${column} = ?${extra} WHERE ${key} = ? AND ${column} = ?`, to, ...(extra ? [now(), actor] : []), cell.id, from);
}

/** The text before the first details heading, or null when nothing of the quote would be left. */
export function cutDetails(text: string) {
  const match = SOURCE_DETAILS_START.exec(text);
  if (!match) return text;
  const kept = text.slice(0, match.index).trimEnd();
  return prose(kept).length >= MIN_QUOTE ? kept : null;
}

const parse = (json: string | null) => {
  try { const value = json ? JSON.parse(json) : null; return value && typeof value === 'object' ? value : null; } catch { return null; }
};

/** The editorial with its passage and watch quotes cut before the details; a watch point left without a quote is dropped. */
function cutEditorial(content: any) {
  const next = { ...content };
  if (typeof next.evidence_excerpt === 'string') next.evidence_excerpt = cutDetails(next.evidence_excerpt) ?? next.evidence_excerpt;
  if (Array.isArray(next.watch)) {
    next.watch = next.watch
      .map((item: any) => (typeof item?.quote === 'string' && SOURCE_DETAILS_START.test(item.quote) ? { ...item, quote: cutDetails(item.quote) } : item))
      .filter((item: any) => item?.quote !== null);
  }
  return next;
}

type Row = {
  id: string; source_id: string; source_title: string; summary: string | null; detailed_content: string | null;
  raw_text: string | null; quote: string | null; content_json: string | null;
};

function rows(where: string) {
  return all<Row>(
    `SELECT e.id, e.source_id, COALESCE(NULLIF(s.title,''), NULLIF(s.source_label,''), 'Stored source') AS source_title,
            e.summary, e.detailed_content, e.raw_text, ev.quote, ed.content_json
       FROM events e JOIN sources s ON s.source_id = e.source_id
       LEFT JOIN event_evidence ev ON ev.event_id = e.id
       LEFT JOIN event_editorial ed ON ed.event_id = e.id
      WHERE ${RESEARCH_EVENT} AND (${where})
      ORDER BY s.title, e.id`,
  );
}

/** Every repair the stored text needs now. */
export function findRepairs(): Repair[] {
  const repairs: Repair[] = [];
  for (const row of rows("e.detailed_content LIKE '%Source evidence:%'")) {
    if (!OLD_COPY.test(row.detailed_content ?? '')) continue;
    const editorial = parse(row.content_json);
    const explanation = editorial?.kind === 'research' ? prose(editorial.explanation) : '';
    repairs.push({
      id: `explanation:${row.id}`, kind: 'explanation', event_id: row.id, source_id: row.source_id, source_title: row.source_title,
      claim: row.summary ?? '', before: row.detailed_content ?? '', after: explanation,
      ready: Boolean(explanation) && explanation !== row.detailed_content,
      ...(explanation ? {} : { reason: 'This claim has no reviewed explanation to use.' }),
    });
  }
  const like = ['Source metadata', 'Original description', 'Published chapters', 'Source links', 'Evidence status']
    .map((heading) => `e.raw_text LIKE '%${heading}%' OR ev.quote LIKE '%${heading}%' OR ed.content_json LIKE '%${heading}%'`).join(' OR ');
  for (const row of rows(like)) {
    const editorial = parse(row.content_json);
    const quote = row.quote ?? row.raw_text ?? '';
    const runs = [row.raw_text, row.quote, editorial?.evidence_excerpt, ...(Array.isArray(editorial?.watch) ? editorial.watch.map((item: any) => item?.quote) : [])]
      .some((text) => typeof text === 'string' && SOURCE_DETAILS_START.test(text));
    if (!runs) continue;
    const kept = SOURCE_DETAILS_START.test(quote) ? cutDetails(quote) : quote;
    repairs.push({
      id: `quote:${row.id}`, kind: 'quote', event_id: row.id, source_id: row.source_id, source_title: row.source_title,
      claim: row.summary ?? '', before: quote, after: kept ?? '',
      ready: kept !== null,
      ...(kept === null ? { reason: 'The quote is mostly the source\'s details, so cutting them would leave too little.' } : {}),
    });
  }
  return repairs;
}

/** The stored copies one repair changes, each with its current and repaired value. */
function changesFor(repair: Repair): Change[] {
  const changes: Change[] = [];
  const event = one<Row>('SELECT e.id, e.detailed_content, e.raw_text, ev.quote, ed.content_json FROM events e LEFT JOIN event_evidence ev ON ev.event_id = e.id LEFT JOIN event_editorial ed ON ed.event_id = e.id WHERE e.id = ?', repair.event_id);
  if (!event) return changes;
  const index = (field: string, body: string) => all<{ rowid: number; body: string }>(
    "SELECT rowid, body FROM search_index WHERE canonical_id = ? AND kind = 'event' AND field = ? AND body = ?", repair.event_id, field, body,
  );
  if (repair.kind === 'explanation') {
    const before = event.detailed_content ?? '';
    changes.push({ table: 'events', id: event.id, column: 'detailed_content', before, after: repair.after });
    for (const row of index('detailed_content', before)) changes.push({ table: 'search_index', id: row.rowid, column: 'body', before, after: repair.after });
    return changes;
  }
  if (event.raw_text && SOURCE_DETAILS_START.test(event.raw_text)) {
    const after = cutDetails(event.raw_text);
    if (after !== null) {
      changes.push({ table: 'events', id: event.id, column: 'raw_text', before: event.raw_text, after });
      for (const row of index('raw_text', event.raw_text)) changes.push({ table: 'search_index', id: row.rowid, column: 'body', before: event.raw_text, after });
    }
  }
  if (event.quote && SOURCE_DETAILS_START.test(event.quote)) {
    const after = cutDetails(event.quote);
    if (after !== null) {
      changes.push({ table: 'event_evidence', id: event.id, column: 'quote', before: event.quote, after });
      // The indexed evidence starts with the quote, then the claim's tags and entities.
      for (const row of all<{ rowid: number; body: string }>(
        "SELECT rowid, body FROM search_index WHERE canonical_id = ? AND kind = 'event' AND field = 'evidence'", event.id,
      )) if (row.body.includes(event.quote)) changes.push({ table: 'search_index', id: row.rowid, column: 'body', before: row.body, after: row.body.replace(event.quote, after) });
    }
  }
  const editorial = parse(event.content_json);
  if (editorial && event.content_json) {
    const next = JSON.stringify(cutEditorial(editorial));
    if (next !== JSON.stringify(editorial)) changes.push({ table: 'event_editorial', id: event.id, column: 'content_json', before: event.content_json, after: next });
  }
  return changes;
}

export function repairsStatus() {
  const repairs = findRepairs();
  const snapshot = readJson<Snapshot>(REPAIRS_SNAPSHOT_KEY);
  return {
    repairs,
    counts: {
      explanation: repairs.filter((repair) => repair.kind === 'explanation' && repair.ready).length,
      quote: repairs.filter((repair) => repair.kind === 'quote' && repair.ready).length,
      blocked: repairs.filter((repair) => !repair.ready).length,
    },
    last: snapshot ? { at: snapshot.saved_at, changes: snapshot.repairs.length } : null,
  };
}

/** Makes the listed repairs that are still needed, in one transaction. */
export function applyRepairs(actor: string, accept: string[]) {
  return db.transaction(() => {
    const wanted = new Set(accept);
    if (!wanted.size) throw new TopicOrganizationError('nothing_chosen', 'Choose at least one repair.', 400);
    const found = findRepairs();
    const chosen = found.filter((repair) => wanted.has(repair.id) && repair.ready);
    const skipped = wanted.size - chosen.length;
    if (!chosen.length) throw new TopicOrganizationError('nothing_to_repair', 'None of these still needs repair. Reload to see what is left.', 409);
    const snapshot: Snapshot = { saved_at: now(), saved_by: actor, repairs: [] };
    for (const repair of chosen) {
      const changes = changesFor(repair).filter((change) => change.before !== change.after);
      for (const change of changes) write(change, change.before, change.after, actor);
      if (changes.length) snapshot.repairs.push({ id: repair.id, changes });
    }
    writeJson(REPAIRS_SNAPSHOT_KEY, snapshot);
    const kinds = { explanation: chosen.filter((repair) => repair.kind === 'explanation').length, quote: chosen.filter((repair) => repair.kind === 'quote').length };
    audit(actor, 'text.repairs', REPAIRS_SNAPSHOT_KEY, { repaired: snapshot.repairs.length, skipped, ...kinds });
    return { repaired: snapshot.repairs.length, skipped };
  })();
}

/** Puts back the last repair. A value changed since keeps its newer text. */
export function undoRepairs(actor: string) {
  return db.transaction(() => {
    const snapshot = readJson<Snapshot>(REPAIRS_SNAPSHOT_KEY);
    if (!snapshot?.repairs) throw new TopicOrganizationError('nothing_to_undo', 'There is no repair to undo. It was already undone.', 409);
    let restored = 0;
    let skipped = 0;
    for (const repair of [...snapshot.repairs].reverse()) {
      let whole = true;
      for (const change of [...repair.changes].reverse()) {
        if (read(change) === change.after) write(change, change.after, change.before, actor);
        else whole = false;
      }
      if (whole) restored++;
      else skipped++;
    }
    run('DELETE FROM generation_meta WHERE key = ?', REPAIRS_SNAPSHOT_KEY);
    audit(actor, 'text.repairs.undo', REPAIRS_SNAPSHOT_KEY, { restored, skipped });
    return { restored, skipped };
  })();
}
