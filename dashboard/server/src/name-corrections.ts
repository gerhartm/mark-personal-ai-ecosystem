/**
 * Name spellings. A transcript sometimes spells a name the way it sounds
 * ("Michael Nado" for Michael Nadeau), and claims copy names exactly as the
 * source writes them. Mark keeps a list of wrong → right spellings. A preview
 * finds every place a wrong spelling appears in what the site wrote from its
 * sources (claims, explanations, headlines, timeline labels, named entities,
 * claim topic labels and topic titles, context lines and descriptions), and
 * applying corrects only the places he ticks.
 *
 * What a source said is never changed: quotes, raw source text, the sources
 * themselves and Mark's notes keep the transcript's spelling, and a corrected
 * claim carries a note saying so. Analysis pages are reported, not changed:
 * rewriting a page picks up the correction. The last apply can be undone;
 * undo puts back only values still as the apply left them.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, db, one, run } from './db.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import {
  activeOrganizationV2, claimRef, ORGANIZATION_KEY, readJson, TopicOrganizationError, writeJson, type OrganizationV2, type TopicV2,
} from './topic-organization.js';

/** The list Mark edits, in app_settings. */
export const NAMES_LIST_KEY = 'names.corrections';
/** The preview, the undo record and which events carry a corrected spelling, in generation_meta. */
export const NAMES_PROPOSAL_KEY = 'names.corrections.proposal';
export const NAMES_SNAPSHOT_KEY = 'names.corrections.previous';
export const NAMES_CORRECTED_KEY = 'names.corrected';

/**
 * The misspellings found in the research and in the newest cleaned
 * transcripts in December 2026, used until Mark saves his own list.
 */
export const DEFAULT_NAMES_TEXT = [
  'Nado → Nadeau',
  'Layer → Lighter',
  'Ligther → Lighter',
  'Metadau → MetaDAO',
  'Athena → Ethena',
  'Salana → Solana',
  'Polymarkets → Polymarket',
  'Calshi → Kalshi',
  'Michael Nadeau',
].join('\n');

const MAX_LINES = 300;
const MAX_NAME = 80;

export type Correction = { wrong: string; right: string };
export type NamesList = { text: string; entries: Correction[]; names: string[]; updated_at: string | null; updated_by: string | null };

const EVENT_FIELDS = ['summary', 'detailed_content', 'business_signal', 'underlying_principle'] as const;
type EventField = typeof EVENT_FIELDS[number];
const EDITORIAL_PATH = /^(headline|explanation|why_it_matters|reason|watch\.\d+\.text)$/;
const TOPIC_FIELDS = ['title', 'dek', 'description'] as const;
type TopicField = typeof TOPIC_FIELDS[number];

/** One stored copy of a text. Places group the copies of one event that hold the same text. */
type Location =
  | { t: 'insight'; event_id: string; position: number }
  | { t: 'event'; event_id: string; field: EventField }
  | { t: 'date'; event_id: string; position: number }
  | { t: 'editorial'; event_id: string; path: string }
  | { t: 'claim_topic'; event_id: string; topic_key: string }
  | { t: 'entity'; event_id: string; entity_type: string; value: string }
  | { t: 'topic'; key: string; field: TopicField };

type Place = {
  id: string;
  text: string;
  label: string;
  also: string[];
  locations: Location[];
  event_id?: string;
  claim_ref?: string;
  source_id?: string;
  source_title?: string;
  topic_key?: string;
  topic_title?: string;
};

type Item = { id: string; place: string; offset: number; wrong: string; right: string; lead: string; tail: string };

type Proposal = {
  id: string;
  created_at: string;
  created_by: string;
  corrections: Correction[];
  places: Place[];
  items: Item[];
  analysis: Array<{ key: string; title: string; wrong: string[] }>;
};

type Change = { loc: Location; before: string; after: string; merged?: boolean; index?: { origin: string; title: string } | null };
type Snapshot = {
  saved_at: string;
  saved_by: string;
  items: number;
  places: Array<{ id: string; event_id?: string; items: number; changes: Change[] }>;
  flagged: Array<{ event_id: string; wrong: string; right: string }>;
};

const now = () => new Date().toISOString();
const fail = (code: string, message: string, status = 400) => new TopicOrganizationError(code, message, status);
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A whole word or phrase, case-sensitive: "Nado" matches "Nado" and "Nado's", not "Nadot" or "nado". */
export const wordPattern = (wrong: string, flags = 'gu') => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(wrong)}(?![\\p{L}\\p{N}_])`, flags);
const tests = new Map<string, RegExp>();
const hasWord = (text: string, wrong: string) => {
  if (!tests.has(wrong)) tests.set(wrong, wordPattern(wrong, 'u'));
  return tests.get(wrong)!.test(text);
};

/* ------------------------------------------------------------------ *
 * The list
 * ------------------------------------------------------------------ */

/**
 * Reads the list Mark typed: one correction per line ("Nado → Nadeau"; "->"
 * and "=>" also work), or a name on its own to keep it in the names list
 * that goes to ElevenLabs and the cleanup script.
 */
export function parseNamesList(text: unknown): { text: string; entries: Correction[]; names: string[] } {
  if (typeof text !== 'string') throw fail('invalid_list', 'Send the list as text, one name per line.');
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (lines.length > MAX_LINES) throw fail('invalid_list', `Keep the list to ${MAX_LINES} lines.`);
  const entries: Correction[] = [];
  const kept: string[] = [];
  const normalized: string[] = [];
  lines.forEach((line, index) => {
    const where = `Line ${index + 1} ("${line.slice(0, 60)}")`;
    const parts = line.split(/\s*(?:→|->|=>)\s*/);
    if (parts.length > 2) throw fail('invalid_list', `${where} has more than one arrow. Write one correction per line, like "Nado → Nadeau".`);
    for (const part of parts) {
      if (!/\p{L}/u.test(part)) throw fail('invalid_list', `${where} needs a name on ${parts.length === 2 ? 'both sides of the arrow' : 'it'}.`);
      if (part.length > MAX_NAME) throw fail('invalid_list', `${where} is too long. Keep each name under ${MAX_NAME} characters.`);
    }
    if (parts.length === 1) {
      kept.push(parts[0]);
      normalized.push(parts[0]);
      return;
    }
    const [wrong, right] = parts;
    if (wrong === right) throw fail('invalid_list', `${where} has the same spelling on both sides of the arrow.`);
    if (hasWord(right, wrong)) throw fail('invalid_list', `${where}: the right spelling contains the wrong one, so every preview would correct it again.`);
    if (entries.some((entry) => entry.wrong === wrong)) throw fail('invalid_list', `${where} repeats "${wrong}". Give each wrong spelling once.`);
    entries.push({ wrong, right });
    normalized.push(`${wrong} → ${right}`);
  });
  for (const entry of entries) {
    const again = entries.find((other) => other !== entry && hasWord(entry.right, other.wrong));
    if (again) throw fail('invalid_list', `"${entry.wrong} → ${entry.right}" gives a spelling the list corrects again ("${again.wrong} → ${again.right}"). Correct straight to the right spelling.`);
    const both = kept.find((name) => name === entry.wrong);
    if (both) throw fail('invalid_list', `"${both}" is listed both as a name to keep and as a wrong spelling.`);
  }
  // The names list gives each name once; "Nadeau" goes when "Michael Nadeau" is listed.
  const unique = new Map<string, string>();
  for (const name of [...entries.map((entry) => entry.right), ...kept]) if (!unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  const names = [...unique.values()].filter((name) => ![...unique.values()].some((other) => other !== name && hasWord(other, name)));
  return {
    text: normalized.join('\n'),
    entries,
    names: names.sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
  };
}

export function namesList(): NamesList {
  const row = one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', NAMES_LIST_KEY);
  if (row?.value) {
    try {
      const saved = JSON.parse(row.value) as NamesList;
      if (typeof saved.text === 'string' && Array.isArray(saved.entries) && Array.isArray(saved.names)) return saved;
    } catch { /* fall back to the starting list */ }
  }
  return { ...parseNamesList(DEFAULT_NAMES_TEXT), updated_at: null, updated_by: null };
}

/** Saves the list. A preview made from the old list is discarded, so nothing stale can be applied. */
export function saveNamesList(text: unknown, actor: string) {
  const parsed = parseNamesList(text);
  db.transaction(() => {
    run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', NAMES_LIST_KEY,
      JSON.stringify({ ...parsed, updated_at: now(), updated_by: actor } satisfies NamesList));
    run('DELETE FROM generation_meta WHERE key = ?', NAMES_PROPOSAL_KEY);
    audit(actor, 'names.list', NAMES_LIST_KEY, { corrections: parsed.entries.length, names: parsed.names.length });
  })();
  return namesStatus();
}

/* ------------------------------------------------------------------ *
 * Reading and writing one stored copy
 * ------------------------------------------------------------------ */

type Context = ReturnType<typeof context>;

function context() {
  const organization = activeOrganizationV2();
  const copy: OrganizationV2 | null = organization ? { ...organization, topics: organization.topics.map((topic) => ({ ...topic })) } : null;
  const topics = new Map((copy?.topics ?? []).map((topic) => [topic.key, topic]));
  const editorial = new Map<string, any>();
  return {
    organization: copy,
    organizationChanged: false,
    topic: (key: string): TopicV2 | null => topics.get(key) ?? null,
    editorial(eventId: string): any {
      if (!editorial.has(eventId)) {
        const row = one<{ content_json: string }>('SELECT content_json FROM event_editorial WHERE event_id = ?', eventId);
        let content: any = null;
        try { content = row ? JSON.parse(row.content_json) : null; } catch { content = null; }
        editorial.set(eventId, content && typeof content === 'object' ? content : null);
      }
      return editorial.get(eventId);
    },
  };
}

const eventField = (field: string): EventField => {
  if (!(EVENT_FIELDS as readonly string[]).includes(field)) throw new Error(`unknown event field ${field}`);
  return field as EventField;
};

function stringAt(content: any, path: string): string | null {
  if (!content || !EDITORIAL_PATH.test(path)) return null;
  let value = content;
  for (const part of path.split('.')) {
    if (value == null || typeof value !== 'object') return null;
    value = value[part];
  }
  return typeof value === 'string' ? value : null;
}

function setStringAt(content: any, path: string, value: string) {
  const parts = path.split('.');
  let target = content;
  for (const part of parts.slice(0, -1)) target = target[part];
  target[parts.at(-1)!] = value;
}

function readAt(loc: Location, ctx: Context): string | null {
  switch (loc.t) {
    case 'insight':
      return one<{ text: string }>('SELECT text FROM event_insights WHERE event_id = ? AND position = ?', loc.event_id, loc.position)?.text ?? null;
    case 'event':
      return one<{ value: string | null }>(`SELECT ${eventField(loc.field)} AS value FROM events WHERE id = ?`, loc.event_id)?.value ?? null;
    case 'date':
      return one<{ label: string | null }>('SELECT label FROM event_dates WHERE event_id = ? AND position = ?', loc.event_id, loc.position)?.label ?? null;
    case 'editorial':
      return stringAt(ctx.editorial(loc.event_id), loc.path);
    case 'claim_topic':
      return one<{ title: string }>('SELECT title FROM event_topics WHERE event_id = ? AND topic_key = ?', loc.event_id, loc.topic_key)?.title ?? null;
    case 'entity':
      return one('SELECT 1 AS found FROM event_entities WHERE event_id = ? AND entity_type = ? AND value = ?', loc.event_id, loc.entity_type, loc.value) ? loc.value : null;
    case 'topic': {
      const topic = ctx.topic(loc.key);
      return topic && (TOPIC_FIELDS as readonly string[]).includes(loc.field) ? topic[loc.field] : null;
    }
  }
}

/** The search index keeps a copy of an event's summary, explanation, insights and entities. */
function reindex(eventId: string, field: string, from: string, to: string) {
  run("UPDATE search_index SET body = ? WHERE canonical_id = ? AND kind = 'event' AND field = ? AND body = ?", to, eventId, field, from);
}

/** Every indexed row of an event is titled with the start of its summary. */
function retitle(eventId: string, from: string, to: string) {
  const start = (text: string) => Array.from(text).slice(0, 120).join('');
  run("UPDATE search_index SET title = ? WHERE canonical_id = ? AND kind = 'event' AND title IN (?, ?)", start(to), eventId, start(from), from.slice(0, 120));
}

function entityIndexRow(eventId: string, value: string) {
  return one<{ rowid: number; origin: string; title: string }>(
    "SELECT rowid, origin, title FROM search_index WHERE canonical_id = ? AND kind = 'event' AND field = 'entity' AND body = ? LIMIT 1", eventId, value,
  );
}

const entityExists = (loc: { event_id: string; entity_type: string }, value: string) =>
  Boolean(one('SELECT 1 AS found FROM event_entities WHERE event_id = ? AND entity_type = ? AND value = ?', loc.event_id, loc.entity_type, value));

function writeAt(loc: Location, from: string, to: string, ctx: Context, actor: string): Change {
  switch (loc.t) {
    case 'insight':
      run('UPDATE event_insights SET text = ? WHERE event_id = ? AND position = ? AND text = ?', to, loc.event_id, loc.position, from);
      reindex(loc.event_id, 'insight', from, to);
      break;
    case 'event': {
      const field = eventField(loc.field);
      run(`UPDATE events SET ${field} = ? WHERE id = ? AND ${field} = ?`, to, loc.event_id, from);
      reindex(loc.event_id, field, from, to);
      if (field === 'summary') retitle(loc.event_id, from, to);
      break;
    }
    case 'date':
      run('UPDATE event_dates SET label = ? WHERE event_id = ? AND position = ? AND label = ?', to, loc.event_id, loc.position, from);
      break;
    case 'editorial': {
      const content = ctx.editorial(loc.event_id);
      setStringAt(content, loc.path, to);
      run('UPDATE event_editorial SET content_json = ?, headline = COALESCE(?, headline), updated_at = ?, updated_by = ? WHERE event_id = ?',
        JSON.stringify(content), typeof content.headline === 'string' ? content.headline : null, now(), actor, loc.event_id);
      break;
    }
    case 'claim_topic':
      run('UPDATE event_topics SET title = ? WHERE event_id = ? AND topic_key = ? AND title = ?', to, loc.event_id, loc.topic_key, from);
      break;
    case 'entity': {
      // An entity's spelling is its key. When the event already names the right spelling, the wrong one is folded into it.
      const indexed = entityIndexRow(loc.event_id, from);
      if (entityExists(loc, to)) {
        run('DELETE FROM event_entities WHERE event_id = ? AND entity_type = ? AND value = ?', loc.event_id, loc.entity_type, from);
        if (indexed) run('DELETE FROM search_index WHERE rowid = ?', indexed.rowid);
        return { loc, before: from, after: to, merged: true, index: indexed ? { origin: indexed.origin, title: indexed.title } : null };
      }
      run('UPDATE event_entities SET value = ? WHERE event_id = ? AND entity_type = ? AND value = ?', to, loc.event_id, loc.entity_type, from);
      if (indexed) run('UPDATE search_index SET body = ? WHERE rowid = ?', to, indexed.rowid);
      break;
    }
    case 'topic': {
      const topic = ctx.topic(loc.key);
      if (topic) {
        topic[loc.field] = to;
        ctx.organizationChanged = true;
      }
      break;
    }
  }
  return { loc, before: from, after: to };
}

/** Puts one copy back when it still reads as the apply left it. */
function revert(change: Change, ctx: Context, actor: string) {
  const { loc, before, after } = change;
  if (loc.t !== 'entity') {
    if (readAt(loc, ctx) !== after) return false;
    writeAt(loc, after, before, ctx, actor);
    return true;
  }
  if (change.merged) {
    if (entityExists(loc, before)) return false;
    run('INSERT INTO event_entities (event_id, entity_type, value) VALUES (?, ?, ?)', loc.event_id, loc.entity_type, before);
    if (change.index) {
      run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES (?, 'event', 'entity', ?, ?, ?)",
        loc.event_id, change.index.origin, change.index.title, before);
    }
    return true;
  }
  if (!entityExists(loc, after) || entityExists(loc, before)) return false;
  run('UPDATE event_entities SET value = ? WHERE event_id = ? AND entity_type = ? AND value = ?', before, loc.event_id, loc.entity_type, after);
  const indexed = entityIndexRow(loc.event_id, after);
  if (indexed) run('UPDATE search_index SET body = ? WHERE rowid = ?', before, indexed.rowid);
  return true;
}

/* ------------------------------------------------------------------ *
 * Finding the places
 * ------------------------------------------------------------------ */

/** How a place is named in the preview; the lowest rank names a place that holds several copies. */
function describe(loc: Location): [number, string] {
  switch (loc.t) {
    case 'insight': return [0, 'Claim'];
    case 'event': return ({ summary: [1, 'Event summary'], detailed_content: [3, 'Explanation'], business_signal: [6, 'Business signal'], underlying_principle: [7, 'Underlying principle'] } as const)[loc.field] as [number, string];
    case 'editorial':
      if (loc.path === 'headline') return [2, 'Headline'];
      if (loc.path === 'explanation') return [3, 'Explanation'];
      if (loc.path === 'why_it_matters') return [4, 'Why it matters'];
      if (loc.path === 'reason') return [8, 'Editorial note'];
      return [5, 'What to watch'];
    case 'date': return [9, 'Timeline label'];
    case 'claim_topic': return [10, 'Claim topic label'];
    case 'entity': return [11, 'Named entity'];
    case 'topic': return ({ title: [0, 'Topic title'], dek: [1, 'Context line'], description: [2, 'Topic description'] } as const)[loc.field] as [number, string];
  }
}

function placeFrom(id: string, text: string, locations: Location[], extra: Partial<Place>): Place {
  const named = locations.map(describe).sort((a, b) => a[0] - b[0]);
  const labels = [...new Set(named.map(([, label]) => label))];
  return { id, text, label: labels[0], also: labels.slice(1), locations, ...extra };
}

function collectPlaces(corrections: Correction[], organization: OrganizationV2 | null): Place[] {
  const mentions = (text: unknown): text is string => typeof text === 'string' && corrections.some((entry) => hasWord(text, entry.wrong));
  const topicOfRef = new Map<string, { key: string; title: string }>();
  for (const topic of organization?.topics ?? []) for (const ref of topic.claims) if (!topicOfRef.has(ref)) topicOfRef.set(ref, { key: topic.key, title: topic.title });

  // Every stored copy that mentions a wrong spelling, by event.
  const byEvent = new Map<string, Array<{ loc: Location; text: string }>>();
  const add = (eventId: string, loc: Location, text: unknown) => {
    if (!mentions(text)) return;
    if (!byEvent.has(eventId)) byEvent.set(eventId, []);
    byEvent.get(eventId)!.push({ loc, text });
  };
  const research = `JOIN events e ON e.id = x.event_id WHERE ${RESEARCH_EVENT}`;
  for (const row of all<any>(`SELECT e.id, e.summary, e.detailed_content, e.business_signal, e.underlying_principle FROM events e WHERE ${RESEARCH_EVENT}`)) {
    for (const field of EVENT_FIELDS) add(row.id, { t: 'event', event_id: row.id, field }, row[field]);
  }
  for (const row of all<any>(`SELECT x.event_id, x.position, x.text FROM event_insights x ${research}`)) {
    add(row.event_id, { t: 'insight', event_id: row.event_id, position: row.position }, row.text);
  }
  for (const row of all<any>(`SELECT x.event_id, x.position, x.label FROM event_dates x ${research}`)) {
    add(row.event_id, { t: 'date', event_id: row.event_id, position: row.position }, row.label);
  }
  for (const row of all<any>(`SELECT x.event_id, x.topic_key, x.title FROM event_topics x ${research}`)) {
    add(row.event_id, { t: 'claim_topic', event_id: row.event_id, topic_key: row.topic_key }, row.title);
  }
  for (const row of all<any>(`SELECT x.event_id, x.entity_type, x.value FROM event_entities x ${research}`)) {
    add(row.event_id, { t: 'entity', event_id: row.event_id, entity_type: row.entity_type, value: row.value }, row.value);
  }
  for (const row of all<any>(`SELECT x.event_id, x.content_json FROM event_editorial x ${research}`)) {
    if (!mentions(row.content_json)) continue;
    let content: any = null;
    try { content = JSON.parse(row.content_json); } catch { continue; }
    const paths = ['headline', 'explanation', 'why_it_matters', 'reason', ...(Array.isArray(content?.watch) ? content.watch.map((_: unknown, index: number) => `watch.${index}.text`) : [])];
    for (const path of paths) add(row.event_id, { t: 'editorial', event_id: row.event_id, path }, stringAt(content, path));
  }

  const places: Place[] = [];
  const events = [...byEvent.keys()];
  const about = new Map<string, any>();
  for (let start = 0; start < events.length; start += 400) {
    const batch = events.slice(start, start + 400);
    for (const row of all<any>(
      `SELECT e.id, e.source_id, COALESCE(NULLIF(s.title,''), NULLIF(s.source_label,''), NULLIF(s.source_channel,''), 'Stored source') AS source_title,
              (SELECT min(i.position) FROM event_insights i WHERE i.event_id = e.id) AS first_position
         FROM events e JOIN sources s ON s.source_id = e.source_id WHERE e.id IN (${batch.map(() => '?').join(',')})`, ...batch,
    )) about.set(row.id, row);
  }
  for (const [eventId, copies] of byEvent) {
    const event = about.get(eventId);
    const groups = new Map<string, Location[]>();
    for (const copy of copies) groups.set(copy.text, [...(groups.get(copy.text) ?? []), copy.loc]);
    let n = 0;
    for (const [text, locations] of groups) {
      const insight = locations.find((loc): loc is Extract<Location, { t: 'insight' }> => loc.t === 'insight');
      const ref = claimRef(eventId, insight?.position ?? event?.first_position ?? 0);
      const topic = topicOfRef.get(ref) ?? [...topicOfRef.entries()].find(([key]) => key.startsWith(`${eventId}:`))?.[1];
      places.push(placeFrom(`e:${eventId}:${n++}`, text, locations, {
        event_id: eventId, claim_ref: ref, source_id: event?.source_id, source_title: event?.source_title,
        topic_key: topic?.key, topic_title: topic?.title,
      }));
    }
  }
  for (const topic of organization?.topics ?? []) {
    const groups = new Map<string, Location[]>();
    for (const field of TOPIC_FIELDS) if (mentions(topic[field])) groups.set(topic[field], [...(groups.get(topic[field]) ?? []), { t: 'topic', key: topic.key, field }]);
    let n = 0;
    for (const [text, locations] of groups) places.push(placeFrom(`t:${topic.key}:${n++}`, text, locations, { topic_key: topic.key, topic_title: topic.title }));
  }
  return places;
}

function around(text: string, start: number, end: number, width = 80) {
  let from = Math.max(0, start - width);
  let to = Math.min(text.length, end + width);
  if (from > 0) { const space = text.indexOf(' ', from); if (space !== -1 && space < start) from = space + 1; }
  if (to < text.length) { const space = text.lastIndexOf(' ', to); if (space > end) to = space; }
  return { lead: `${from > 0 ? '…' : ''}${text.slice(from, start)}`, tail: `${text.slice(end, to)}${to < text.length ? '…' : ''}` };
}

/** Analysis pages that mention a wrong spelling outside their quotes. */
function analysisMentions(corrections: Correction[], organization: OrganizationV2 | null) {
  const titles = new Map((organization?.topics ?? []).map((topic) => [topic.key, topic.title]));
  const found: Proposal['analysis'] = [];
  for (const row of all<{ key: string; value: string }>("SELECT key, value FROM generation_meta WHERE key LIKE 'topics.analysis.%'")) {
    let page: any = null;
    try { page = JSON.parse(row.value); } catch { continue; }
    const strings: string[] = [];
    const walk = (value: unknown, key = '') => {
      if (['quotes', 'claims', 'generated_by', 'written_with', 'topic_key'].includes(key)) return;
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach((item) => walk(item));
      else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) walk(item, name);
    };
    walk(page);
    const text = strings.join('\n');
    const wrong = corrections.filter((entry) => hasWord(text, entry.wrong)).map((entry) => entry.wrong);
    if (!wrong.length) continue;
    const key = typeof page?.topic_key === 'string' ? page.topic_key : row.key.slice('topics.analysis.'.length);
    found.push({ key, title: titles.get(key) ?? String(page?.topic_title ?? key), wrong });
  }
  return found;
}

/** Finds every place a wrong spelling appears and keeps the preview until Mark applies or discards it. */
export function previewNameCorrections(actor: string) {
  const list = namesList();
  if (!list.entries.length) throw fail('no_corrections', 'Add at least one correction, like "Nado → Nadeau", and save the list first.');
  const organization = activeOrganizationV2();
  const places = collectPlaces(list.entries, organization);
  // Longer spellings first, so "Michael Nado" wins over "Nado" where both are listed.
  const corrections = [...list.entries].sort((a, b) => b.wrong.length - a.wrong.length);
  const items: Item[] = [];
  for (const place of places) {
    const taken: Array<[number, number]> = [];
    for (const entry of corrections) {
      for (const match of place.text.matchAll(wordPattern(entry.wrong))) {
        const start = match.index ?? 0;
        const end = start + entry.wrong.length;
        if (taken.some(([from, to]) => start < to && end > from)) continue;
        taken.push([start, end]);
        items.push({ id: `${place.id}@${start}`, place: place.id, offset: start, wrong: entry.wrong, right: entry.right, ...around(place.text, start, end) });
      }
    }
  }
  const order = new Map(list.entries.map((entry, index) => [entry.wrong, index]));
  const placeOf = new Map(places.map((place) => [place.id, place]));
  // Topics first, then each claim's places together, in the order the claim reads: claim, headline, explanation, then labels and entities.
  const sortKey = (item: Item) => {
    const place = placeOf.get(item.place)!;
    const rank = Math.min(...place.locations.map((loc) => describe(loc)[0]));
    return `${place.event_id ? 1 : 0}|${(place.source_title ?? place.topic_title ?? '').toLowerCase()}|${place.event_id ?? ''}|${String(rank).padStart(2, '0')}|${String(item.offset).padStart(8, '0')}`;
  };
  items.sort((a, b) => (order.get(a.wrong)! - order.get(b.wrong)!) || sortKey(a).localeCompare(sortKey(b)));
  const used = new Set(items.map((item) => item.place));
  const proposal: Proposal = {
    id: randomUUID(), created_at: now(), created_by: actor, corrections: list.entries,
    places: places.filter((place) => used.has(place.id)), items, analysis: analysisMentions(list.entries, organization),
  };
  writeJson(NAMES_PROPOSAL_KEY, proposal);
  return namesStatus();
}

/* ------------------------------------------------------------------ *
 * Status, apply, undo
 * ------------------------------------------------------------------ */

function viewProposal(proposal: Proposal) {
  const ctx = context();
  const ready = new Map(proposal.places.map((place) => [place.id, place.locations.every((loc) => readAt(loc, ctx) === place.text)]));
  const placeOf = new Map(proposal.places.map((place) => [place.id, place]));
  const groups = proposal.corrections
    .map((entry) => ({ wrong: entry.wrong, right: entry.right, count: proposal.items.filter((item) => item.wrong === entry.wrong).length }))
    .filter((group) => group.count);
  return {
    id: proposal.id,
    created_at: proposal.created_at,
    groups,
    claims: new Set(proposal.places.map((place) => place.event_id).filter(Boolean)).size,
    topics: new Set(proposal.places.filter((place) => !place.event_id).map((place) => place.topic_key)).size,
    items: proposal.items.map((item) => {
      const place = placeOf.get(item.place)!;
      return {
        id: item.id, wrong: item.wrong, right: item.right, lead: item.lead, tail: item.tail,
        label: place.label, also: place.also, ready: ready.get(place.id) ?? false,
        kind: place.event_id ? 'claim' : 'topic',
        source_id: place.source_id ?? null, source_title: place.source_title ?? null,
        topic_key: place.topic_key ?? null, topic_title: place.topic_title ?? null,
      };
    }),
    analysis: proposal.analysis,
  };
}

export function namesStatus() {
  const list = namesList();
  const proposal = readJson<Proposal>(NAMES_PROPOSAL_KEY);
  const snapshot = readJson<Snapshot>(NAMES_SNAPSHOT_KEY);
  return {
    list: { text: list.text, entries: list.entries, names: list.names, updated_at: list.updated_at, updated_by: list.updated_by },
    proposal: proposal?.items ? viewProposal(proposal) : null,
    last: snapshot ? { at: snapshot.saved_at, changes: snapshot.items } : null,
  };
}

/** Corrects the ticked places in one transaction. A place that changed since the preview is skipped whole. */
export function applyNameCorrections(actor: string, accept: string[]) {
  return db.transaction(() => {
    const proposal = readJson<Proposal>(NAMES_PROPOSAL_KEY);
    if (!proposal?.items) throw fail('no_proposal', 'There is no spelling preview to apply. Find wrong spellings first.', 409);
    const wanted = new Set(accept);
    const chosen = proposal.items.filter((item) => wanted.has(item.id));
    if (!chosen.length) throw fail('nothing_chosen', 'Tick at least one place to correct.');
    const ctx = context();
    const placeOf = new Map(proposal.places.map((place) => [place.id, place]));
    const byPlace = new Map<string, Item[]>();
    for (const item of chosen) byPlace.set(item.place, [...(byPlace.get(item.place) ?? []), item]);
    const corrected = readJson<Record<string, Correction[]>>(NAMES_CORRECTED_KEY) ?? {};
    const snapshot: Snapshot = { saved_at: now(), saved_by: actor, items: 0, places: [], flagged: [] };
    let skipped = 0;
    for (const [placeId, items] of byPlace) {
      const place = placeOf.get(placeId);
      if (!place || place.locations.some((loc) => readAt(loc, ctx) !== place.text)) { skipped += items.length; continue; }
      let text = place.text;
      let done = 0;
      for (const item of [...items].sort((a, b) => b.offset - a.offset)) {
        if (text.slice(item.offset, item.offset + item.wrong.length) !== item.wrong) { skipped++; continue; }
        text = `${text.slice(0, item.offset)}${item.right}${text.slice(item.offset + item.wrong.length)}`;
        done++;
        if (place.event_id) {
          const pairs = corrected[place.event_id] ?? [];
          if (!pairs.some((pair) => pair.wrong === item.wrong && pair.right === item.right)) {
            corrected[place.event_id] = [...pairs, { wrong: item.wrong, right: item.right }];
            snapshot.flagged.push({ event_id: place.event_id, wrong: item.wrong, right: item.right });
          }
        }
      }
      if (!done) continue;
      snapshot.places.push({ id: place.id, event_id: place.event_id, items: done, changes: place.locations.map((loc) => writeAt(loc, place.text, text, ctx, actor)) });
      snapshot.items += done;
    }
    if (!snapshot.items) throw fail('places_changed', 'Every ticked place has changed since the preview, so nothing was corrected. Find wrong spellings again.', 409);
    if (ctx.organizationChanged && ctx.organization) writeJson(ORGANIZATION_KEY, ctx.organization);
    writeJson(NAMES_CORRECTED_KEY, corrected);
    writeJson(NAMES_SNAPSHOT_KEY, snapshot);
    run('DELETE FROM generation_meta WHERE key = ?', NAMES_PROPOSAL_KEY);
    const pairs = [...new Set(chosen.map((item) => `${item.wrong} → ${item.right}`))];
    audit(actor, 'names.corrections', NAMES_SNAPSHOT_KEY, { applied: snapshot.items, skipped, places: snapshot.places.length, corrections: pairs });
    return { applied: snapshot.items, skipped };
  })();
}

/** Puts back the spellings of the last apply. A copy changed since keeps its newer wording. */
export function undoNameCorrections(actor: string) {
  return db.transaction(() => {
    const snapshot = readJson<Snapshot>(NAMES_SNAPSHOT_KEY);
    if (!snapshot?.places) throw fail('nothing_to_undo', 'There is no spelling correction to undo. It was already undone.', 409);
    const ctx = context();
    let restored = 0;
    let skipped = 0;
    // An event that keeps a corrected copy keeps its note.
    const keep = new Set<string>();
    for (const place of [...snapshot.places].reverse()) {
      let whole = true;
      for (const change of [...place.changes].reverse()) if (!revert(change, ctx, actor)) whole = false;
      if (whole) restored += place.items;
      else {
        skipped += place.items;
        if (place.event_id) keep.add(place.event_id);
      }
    }
    if (ctx.organizationChanged && ctx.organization) writeJson(ORGANIZATION_KEY, ctx.organization);
    const corrected = readJson<Record<string, Correction[]>>(NAMES_CORRECTED_KEY) ?? {};
    for (const flag of snapshot.flagged.filter((entry) => !keep.has(entry.event_id))) {
      const left = (corrected[flag.event_id] ?? []).filter((pair) => pair.wrong !== flag.wrong || pair.right !== flag.right);
      if (left.length) corrected[flag.event_id] = left;
      else delete corrected[flag.event_id];
    }
    writeJson(NAMES_CORRECTED_KEY, corrected);
    run('DELETE FROM generation_meta WHERE key = ?', NAMES_SNAPSHOT_KEY);
    audit(actor, 'names.corrections.undo', NAMES_SNAPSHOT_KEY, { restored, skipped });
    return { restored, skipped };
  })();
}

export function discardNameProposal(actor: string) {
  if (!readJson(NAMES_PROPOSAL_KEY)) throw fail('no_proposal', 'There is no spelling preview to discard.', 409);
  run('DELETE FROM generation_meta WHERE key = ?', NAMES_PROPOSAL_KEY);
  audit(actor, 'names.preview.discard', NAMES_PROPOSAL_KEY, {});
  return { discarded: true };
}

/* ------------------------------------------------------------------ *
 * Notes on corrected claims
 * ------------------------------------------------------------------ */

/** The corrected spellings of one event, for the note beside its quote. */
export function spellingFor(eventId: string): Correction[] {
  return (readJson<Record<string, Correction[]>>(NAMES_CORRECTED_KEY) ?? {})[eventId] ?? [];
}

/* ------------------------------------------------------------------ *
 * The list during claim extraction
 * ------------------------------------------------------------------ */

const MAX_PROMPT_ENTRIES = 150;

/**
 * The names list as an extraction instruction, so a new claim is written with
 * the right spelling from the start. The quote is attached by the server from
 * the source, so it keeps the transcript's spelling.
 */
export function namesInstruction(list: Pick<NamesList, 'entries' | 'names'> = namesList()) {
  const fixes = list.entries.slice(0, MAX_PROMPT_ENTRIES).map((entry) => `${entry.wrong} → ${entry.right}`);
  const names = list.names.slice(0, MAX_PROMPT_ENTRIES);
  if (!fixes.length && !names.length) return null;
  return [
    'Names: a transcript sometimes spells a name the way it sounds.',
    fixes.length ? `Known wrong spellings, each followed by the right one: ${fixes.join('; ')}.` : '',
    names.length ? `Names spelled the way they should be: ${names.join(', ')}.` : '',
    'In the claim, topic, entities, headline, explanation, why_it_matters and watch text, write a name with its right spelling when the block plainly means that name. Leave an ordinary word alone (for example "Layer" in "Layer 2" is not a name). Never change a copied quote: the server attaches the block as the source has it.',
  ].filter(Boolean).join(' ');
}

/**
 * The listed corrections a new claim made: its quote has only the wrong
 * spelling, and the claim's own text uses the right one instead.
 */
export function correctedPairs(quote: string, texts: string[], entries: Correction[]): Correction[] {
  return entries.filter((entry) => hasWord(quote, entry.wrong) && !hasWord(quote, entry.right)
    && texts.some((text) => hasWord(text, entry.right))
    && !texts.some((text) => hasWord(text, entry.wrong)));
}

/** Records the spellings new claims corrected, so each shows the same note as a claim the spelling tool corrected. */
export function noteCorrectedSpellings(found: Record<string, Correction[]>) {
  const events = Object.keys(found).filter((eventId) => found[eventId].length);
  if (!events.length) return;
  const corrected = readJson<Record<string, Correction[]>>(NAMES_CORRECTED_KEY) ?? {};
  for (const eventId of events) {
    const pairs = corrected[eventId] ?? [];
    for (const pair of found[eventId]) if (!pairs.some((item) => item.wrong === pair.wrong && item.right === pair.right)) pairs.push(pair);
    corrected[eventId] = pairs;
  }
  writeJson(NAMES_CORRECTED_KEY, corrected);
}

/** Adds a note to each claim of a topic page whose spelling was corrected; quotes keep the transcript's spelling. */
export function withSpellingNotes<T>(detail: T): T {
  const claims = (detail as any)?.claims;
  if (!Array.isArray(claims)) return detail;
  const corrected = readJson<Record<string, Correction[]>>(NAMES_CORRECTED_KEY) ?? {};
  if (!Object.keys(corrected).length) return detail;
  return { ...detail, claims: claims.map((claim: any) => (corrected[claim?.event_id]?.length ? { ...claim, spelling: corrected[claim.event_id] } : claim)) };
}
