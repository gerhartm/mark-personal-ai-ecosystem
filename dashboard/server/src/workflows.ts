import { randomUUID } from 'node:crypto';
import { audit, db, one } from './db.js';
import { aiRoutes, generate, routeLabel, routeNow, secondRoutes } from './ai-client.js';
import { CREATORS, creatorMaterial, creatorWords } from './creator-material.js';
import { runHermesAgent } from './hermes-client.js';
import { getPageInstructions } from './prompt-controls.js';
import { DATE_FIELDS, todayUtc } from './release-dates.js';
import {
  StudioInputError,
  appendStudioRevision,
  buildStudioContext,
  type StudioTemplate,
  type StudioWritingLens,
} from './studio.js';

export const CREATOR_TONES = ['contrarian', 'analytical', 'wry', 'earnest', 'punchy'] as const;
export const CREATOR_LENGTHS = ['short', 'medium', 'long'] as const;
export const CREATOR_FORMATS = ['tweet', 'blog'] as const;
export const CREATOR_NAMES = ['Haseeb', 'Tarun'] as const;

type CreatorTone = (typeof CREATOR_TONES)[number];
type CreatorLength = (typeof CREATOR_LENGTHS)[number];
type CreatorFormat = (typeof CREATOR_FORMATS)[number];
type CreatorName = (typeof CREATOR_NAMES)[number];

type EvidenceRecord = Record<string, unknown> & { id: string; kind: 'event' | 'source' };

export interface EvidenceCard {
  id: string;
  kind: 'event' | 'source';
  title: string;
  who: string;
  when: string;
  source_type: string;
  url: string;
}

export interface WorkflowCitation {
  id: string;
  quote: string | null;
  inference: string;
  speaker?: string;
  locator?: string;
  when?: string;
}

export interface PrepPoint {
  title: string;
  body: string;
  detail: string[];
  counter: string;
  citations: WorkflowCitation[];
  sources: string[];
  quotes: Array<{
    quote: string;
    speaker: string;
    locator: string;
    when: string;
    read: string;
  }>;
  window: string;
  tag: string | null;
}

export interface PrepBrief {
  id: string;
  revision: number;
  overview: string;
  suggested_tangents: string[];
  points: PrepPoint[];
  sources: EvidenceCard[];
}

/** One of the creator's lines a draft folded in: his exact words, the episode, and how the post used it. */
export interface BorrowedLine {
  id: string;
  line: string;
  use: string;
  source: EvidenceCard | null;
}

/**
 * Where a stretch of a draft comes from: his stated view or his words (backed
 * by his exact words in `basis`), or a fact from the evidence. Unmarked text is
 * reasoned in his style (19 Dec 2026).
 */
export interface CreatorMark {
  span: string;
  from: 'view' | 'words' | 'fact';
  id: string;
  basis?: string;
  source: EvidenceCard | null;
}

export interface CreatorOutput {
  text: string;
  angle: string;
  citations: Array<WorkflowCitation & { source: EvidenceCard }>;
  /** Missing on drafts made before 19 Dec 2026; derived from the view and words marks. */
  borrowed?: BorrowedLine[];
  /** Missing on drafts made before the marks (19 Dec 2026). */
  marks?: CreatorMark[];
}

export interface CreatorDraft {
  id: string;
  revision: number;
  creator: CreatorName;
  format: CreatorFormat;
  outputs: CreatorOutput[];
  /** Which of the bots' two models wrote it ("main" is the job's own route), and that model's name. */
  side?: CreatorSide;
  model?: string;
}

export type CreatorSide = 'main' | 'second';

export interface PrepInput {
  topic?: unknown;
  lens?: unknown;
  tangents?: unknown;
}

export interface CreatorInput {
  creator?: unknown;
  format?: unknown;
  count?: unknown;
  tone?: unknown;
  custom_tone?: unknown;
  length?: unknown;
  prompt?: unknown;
  feedback?: unknown;
  prior_output?: unknown;
  draft_id?: unknown;
  /** "second" writes on the bots' second model, for the side-by-side page. */
  side?: unknown;
  /** The same key on both sides of one side-by-side request, so Saved work can show them together. */
  pair?: unknown;
}

const trim = (value: unknown, limit: number) => String(value ?? '').trim().slice(0, limit);
const normalized = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const markdownToken = /(^|\n)\s*#{1,6}\s|\*\*|```/;

export function parseHermesJson<T>(raw: string): T {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new StudioInputError('invalid_generation', 'The AI returned an unreadable result, so it was not saved.', 503);
  }
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    throw new StudioInputError('invalid_generation', 'The AI returned malformed structured content, so it was not saved.', 503);
  }
}

export function selectEvidence(records: EvidenceRecord[], maximum = 18_000) {
  let size = 0;
  return records.filter(record => {
    const length = JSON.stringify(record).length + 1;
    if (size + length > maximum) return false;
    size += length;
    return true;
  });
}

const evidencePayload = (records: EvidenceRecord[]) => records.map(record => JSON.stringify(record)).join('\n');

export function saveWorkflowResult(kind: 'prep' | 'creator', result: PrepBrief | CreatorDraft, input: unknown) {
  db.prepare('INSERT INTO workflow_results(draft_id,revision,kind,response_json,input_json,created_at) VALUES (?,?,?,?,?,?)')
    .run(result.id, result.revision, kind, JSON.stringify(result), JSON.stringify(input), new Date().toISOString());
  return result;
}

function evidenceMap(records: EvidenceRecord[]) {
  return new Map(records.map((record) => [record.id, record]));
}

/** A record as the pages show it. `when` is the day its source came out, and empty when that is not known: never the upload date. */
export function sourceCard(id: string): EvidenceCard | null {
  if (id.startsWith('sha256:')) {
    const source = one<any>(
      `SELECT source_id AS id, COALESCE(NULLIF(title,''), NULLIF(source_label,''), 'Stored source') AS title,
              COALESCE(NULLIF(source_channel,''), NULLIF(source_label,''), 'Stored source') AS who,
              COALESCE(released_on, '') AS date_value,
              COALESCE(source_type, 'source') AS source_type, COALESCE(source_url, '') AS url
         FROM sources WHERE source_id = ?`,
      id,
    );
    return source ? { ...source, kind: 'source', when: source.date_value ?? '' } : null;
  }
  const event = one<any>(
    `SELECT e.id, COALESCE(NULLIF(e.summary,''), 'Stored event') AS title,
            COALESCE(NULLIF(s.source_channel,''), NULLIF(s.source_label,''), NULLIF(s.title,''), 'Stored source') AS who,
            COALESCE(s.released_on, '') AS date_value,
            COALESCE(s.source_type, 'source') AS source_type, COALESCE(s.source_url, '') AS url
       FROM events e JOIN sources s ON s.source_id=e.source_id WHERE e.id = ?`,
    id,
  );
  return event ? { ...event, kind: 'event', when: event.date_value ?? '' } : null;
}

function citationIssues(citations: unknown, records: Map<string, EvidenceRecord>, label: string) {
  const issues: string[] = [];
  if (!Array.isArray(citations) || citations.length === 0) return [`${label} needs at least one supporting source.`];
  citations.forEach((item, index) => {
    const citation = item as Partial<WorkflowCitation>;
    const id = trim(citation?.id, 100);
    const record = records.get(id);
    if (!record) issues.push(`${label} citation ${index + 1} uses an unknown evidence ID.`);
    if (trim(citation?.inference, 500).length < 12) issues.push(`${label} citation ${index + 1} needs a plain-language inference.`);
    const quote = citation?.quote == null ? '' : trim(citation.quote, 300);
    if (quote && record && !normalized(JSON.stringify(record)).includes(normalized(quote))) {
      issues.push(`${label} citation ${index + 1} quote is not an exact excerpt from its source.`);
    }
  });
  return issues;
}

function cleanCitation(value: any): WorkflowCitation {
  return {
    id: trim(value?.id, 100),
    quote: value?.quote == null || !trim(value.quote, 300) ? null : trim(value.quote, 240),
    inference: trim(value?.inference, 500),
    speaker: trim(value?.speaker, 140),
    locator: trim(value?.locator, 100),
    when: trim(value?.when, 80),
  };
}

function saveWorkflowDraft(options: {
  template: StudioTemplate;
  focus: string;
  body: string;
  lens: StudioWritingLens;
  actor: string;
  evidenceCount: number;
  draftId?: string;
  /** Who wrote revision 0: Hermes for Prep, the model on the route for the bots. */
  author?: string;
}) {
  if (options.draftId) {
    const revision = appendStudioRevision(options.draftId, options.body, options.actor);
    return { id: options.draftId, revision: revision.revision };
  }
  const id = `draft_${randomUUID()}`;
  const createdAt = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO content_drafts
       (id, template_type, date_from, date_to, focus, raw_output, edited_output, created_at, updated_at, origin)
       VALUES (?, ?, NULL, NULL, ?, ?, NULL, ?, ?, 'ingested')`,
    ).run(id, options.template, options.focus, options.body, createdAt, createdAt);
    db.prepare(
      'INSERT INTO draft_revisions (draft_id, revision, body, author, created_at) VALUES (?, 0, ?, ?, ?)',
    ).run(id, options.body, options.author ?? 'Hermes', createdAt);
    db.prepare('INSERT OR REPLACE INTO generation_meta (key, value) VALUES (?, ?)')
      .run(`draft_lens:${id}`, options.lens);
    audit(options.actor, 'draft.generate.structured', id, {
      template: options.template,
      writing_lens: options.lens,
      evidence_count: options.evidenceCount,
    });
  })();
  return { id, revision: 0 };
}

function prepInput(value: PrepInput) {
  const topic = trim(value?.topic, 500);
  if (topic.length < 3) throw new StudioInputError('invalid_focus', 'Enter a specific question or topic.');
  const lens = Number(value?.lens ?? 3);
  if (!Number.isInteger(lens) || lens < 1 || lens > 5) {
    throw new StudioInputError('invalid_lens', 'Lens must be between 1 and 5.');
  }
  const tangents = Array.isArray(value?.tangents)
    ? [...new Set(value.tangents.map((item) => trim(item, 80)).filter(Boolean))].slice(0, 6)
    : [];
  return { topic, lens, tangents, pointCount: lens + 2 };
}

type RawPrep = {
  overview?: unknown;
  suggested_tangents?: unknown;
  points?: unknown;
};

export function prepIssues(raw: RawPrep, records: EvidenceRecord[], pointCount: number) {
  const issues: string[] = [];
  const overview = trim(raw?.overview, 1_000);
  if (overview.length < 80 || overview.length > 800) issues.push('Overview must be a clear 2 to 4 sentence synthesis.');
  if (markdownToken.test(overview)) issues.push('Overview must be plain text without raw Markdown markers.');
  if (!Array.isArray(raw?.suggested_tangents) || raw.suggested_tangents.length < 2 || raw.suggested_tangents.length > 6) {
    issues.push('Return 2 to 6 useful tangential subjects.');
  }
  const points = Array.isArray(raw?.points) ? raw.points : [];
  if (points.length !== pointCount) issues.push(`Return exactly ${pointCount} supporting points for this lens.`);
  const recordsById = evidenceMap(records);
  points.forEach((item: any, index) => {
    const label = `Point ${index + 1}`;
    if (trim(item?.title, 180).length < 5) issues.push(`${label} needs a useful title.`);
    const body = trim(item?.body, 900);
    if (body.length < 50 || body.length > 700) issues.push(`${label} needs a concise, readable explanation.`);
    if (markdownToken.test(body)) issues.push(`${label} must not contain raw Markdown markers.`);
    if (!Array.isArray(item?.detail) || item.detail.length < 1 || item.detail.length > 3) issues.push(`${label} needs 1 to 3 detail paragraphs.`);
    if (trim(item?.counter, 600).length < 20) issues.push(`${label} needs a concrete weakness or counterargument.`);
    issues.push(...citationIssues(item?.citations, recordsById, label));
  });
  return issues;
}

function prepBody(overview: string, points: PrepPoint[]) {
  return [
    '## Overview',
    overview,
    ...points.flatMap((point) => [
      `## ${point.title}`,
      point.body,
      ...point.detail,
      `Where it is weak: ${point.counter}`,
      `Evidence: ${point.sources.map((id) => `[${id}]`).join(' ')}`,
    ]),
  ].join('\n\n');
}

export async function generatePrepBrief(value: PrepInput, actor: string): Promise<PrepBrief> {
  const input = prepInput(value);
  const focus = [input.topic, input.tangents.length ? `Tangential subjects: ${input.tangents.join(', ')}` : ''].filter(Boolean).join('. ');
  const context = await buildStudioContext({
    template_type: 'speaking_prep',
    focus,
    writing_lens: 'mark',
    source_ids: [],
  });
  const records = selectEvidence(context.evidenceRecords as EvidenceRecord[]);
  const prompt = [
    '/crypto-intelligence /humanized-content',
    'Build a speaking preparation brief for Mark from the supplied corpus evidence only.',
    `Question or topic: ${input.topic}`,
    `Lens: ${input.lens} of 5. Return exactly ${input.pointCount} supporting points.`,
    input.tangents.length ? `Include these selected tangents only when evidence supports them: ${input.tangents.join(', ')}.` : '',
    `MARK'S PAGE INSTRUCTIONS\n${getPageInstructions('prep')}`,
    'Writing rules: lead with the answer, use plain language, explain the mechanism, keep every paragraph focused, and make the result easy to speak from. Do not dump disconnected statistics. Do not invent facts, quotations, consensus, or certainty.',
    `Dates: today is ${todayUtc()}. ${DATE_FIELDS} Say when something older than about three months was said, and never present it as current.`,
    'Evidence rules: every point must cite at least one exact ID below. A quote is optional, but if used it must be an exact substring of that evidence record. Each citation needs one plain sentence explaining how the source supports the point.',
    `Return only valid JSON with this shape: {"overview":"2 to 4 sentence synthesis","suggested_tangents":["subject"],"points":[{"title":"clear claim","body":"short explanation","detail":["deeper paragraph"],"counter":"where the point is weak or uncertain","tag":null,"citations":[{"id":"exact evidence ID","quote":null,"speaker":"source speaker if known","locator":"timestamp or section if known","when":"source date if known","inference":"how this evidence supports the point"}]}]}. Do not wrap JSON in Markdown.`,
    `CORPUS EVIDENCE\n${evidencePayload(records)}`,
  ].filter(Boolean).join('\n\n');

  const generate = (text: string) => runHermesAgent(text, {
    title: 'Structured speaking preparation',
    reasoningEffort: 'low',
    timeoutMs: 180_000,
  });
  let rawText = (await generate(prompt)).text;
  let raw = parseHermesJson<RawPrep>(rawText);
  let issues = prepIssues(raw, records, input.pointCount);
  if (issues.length) {
    rawText = (await generate([
      prompt,
      'Correct the previous JSON once. Keep valid content, fix every issue below, and return only the corrected JSON.',
      issues.map((issue) => `* ${issue}`).join('\n'),
      `PREVIOUS JSON\n${rawText}`,
    ].join('\n\n'))).text;
    raw = parseHermesJson<RawPrep>(rawText);
    issues = prepIssues(raw, records, input.pointCount);
  }
  if (issues.length) {
    throw new StudioInputError('format_validation_failed', 'Hermes could not produce a clear, fully sourced preparation brief, so it was not saved.', 503);
  }

  const points: PrepPoint[] = (raw.points as any[]).map((item) => {
    const citations: WorkflowCitation[] = item.citations.map(cleanCitation);
    const cards = new Map<string, EvidenceCard | null>(citations.map((citation) => [citation.id, sourceCard(citation.id)]));
    const dated = [...new Set(citations.map((citation) => cards.get(citation.id)?.when ?? '').filter(Boolean))].sort();
    return {
      title: trim(item.title, 180),
      body: trim(item.body, 700),
      detail: item.detail.map((paragraph: unknown) => trim(paragraph, 1_000)).filter(Boolean).slice(0, 3),
      counter: trim(item.counter, 600),
      citations,
      sources: [...new Set<string>(citations.map((citation) => citation.id))],
      quotes: citations.filter((citation) => citation.quote).map((citation) => ({
        quote: citation.quote as string,
        speaker: citation.speaker || cards.get(citation.id)?.who || 'Stored source',
        locator: citation.locator || '',
        when: cards.get(citation.id)?.when || '',
        read: citation.inference,
      })),
      window: dated.length > 1 ? `${dated[0]} to ${dated[dated.length - 1]}` : dated[0] ?? 'Stored corpus',
      tag: item.tag == null ? null : trim(item.tag, 80),
    };
  });
  const overview = trim(raw.overview, 800);
  const usedIds = [...new Set(points.flatMap((point) => point.sources))];
  const sources = usedIds.map(sourceCard).filter((card): card is EvidenceCard => Boolean(card));
  return db.transaction(() => {
  const saved = saveWorkflowDraft({
    template: 'speaking_prep',
    focus,
    body: prepBody(overview, points),
    lens: 'mark',
    actor,
    evidenceCount: records.length,
  });
  const result: PrepBrief = {
    ...saved,
    overview,
    suggested_tangents: (raw.suggested_tangents as unknown[]).map((item) => trim(item, 80)).filter(Boolean).slice(0, 6),
    points,
    sources,
  };
  saveWorkflowResult('prep', result, input);
  return result;
  })();
}

/** A side-by-side pair key as the bot page makes it (a UUID); anything else is ignored. */
export const PAIR_KEY = /^[A-Za-z0-9-]{8,64}$/;

function creatorInput(value: CreatorInput) {
  const creator = trim(value?.creator, 20) as CreatorName;
  const format = trim(value?.format, 20) as CreatorFormat;
  const tone = trim(value?.tone, 30) as CreatorTone;
  const length = trim(value?.length, 20) as CreatorLength;
  const prompt = trim(value?.prompt, 500);
  if (!CREATOR_NAMES.includes(creator)) throw new StudioInputError('invalid_creator', 'Choose Haseeb or Tarun.');
  if (!CREATOR_FORMATS.includes(format)) throw new StudioInputError('invalid_format', 'Choose tweet or blog post.');
  if (!CREATOR_TONES.includes(tone)) throw new StudioInputError('invalid_tone', 'Choose an available tone.');
  if (!CREATOR_LENGTHS.includes(length)) throw new StudioInputError('invalid_length', 'Choose an available length.');
  if (prompt.length < 3) throw new StudioInputError('invalid_focus', 'Enter a specific subject.');
  const count = format === 'blog' ? 1 : Number(value?.count ?? 3);
  if (![1, 3, 5].includes(count)) throw new StudioInputError('invalid_count', 'Choose 1, 3, or 5 tweets.');
  const customTone = trim(value?.custom_tone, 600);
  const feedback = trim(value?.feedback, 1_200);
  const priorOutput = Array.isArray(value?.prior_output)
    ? value.prior_output.map((item) => trim(item, 12_000)).filter(Boolean).slice(0, 5)
    : [];
  const draftId = trim(value?.draft_id, 100);
  if (feedback && priorOutput.length === 0) throw new StudioInputError('revision_missing', 'A revision needs the previous draft.');
  if (draftId && !one('SELECT id FROM content_drafts WHERE id = ?', draftId)) {
    throw new StudioInputError('not_found', 'The previous draft could not be found.', 404);
  }
  const side: CreatorSide = value?.side === 'second' ? 'second' : 'main';
  const pair = PAIR_KEY.test(String(value?.pair ?? '')) ? String(value?.pair) : '';
  return { creator, format, tone, length, prompt, count, customTone, feedback, priorOutput, draftId, side, pair };
}


type RawCreator = { outputs?: unknown };

const creatorLengthRule = (format: CreatorFormat, length: CreatorLength) => {
  if (format === 'tweet') return {
    short: 'Each tweet must be 40 to 120 characters.',
    medium: 'Each tweet must be 140 to 220 characters.',
    long: 'Each tweet must be 230 to 280 characters.',
  }[length];
  return {
    short: 'The blog must be 250 to 350 words.',
    medium: 'The blog must be 600 to 800 words.',
    long: 'The blog must be 1200 to 1600 words.',
  }[length];
};

/** How many of his lines an output must fold in: one per tweet, more for longer blog posts. */
export const borrowedMinimum = (format: CreatorFormat, length: CreatorLength) =>
  format === 'tweet' ? 1 : { short: 2, medium: 3, long: 4 }[length];

const MARK_KINDS = new Set(['view', 'words', 'fact']);

/**
 * Checks each mark against the draft and the evidence: the span is the post's
 * own words, a view or words mark is backed by his exact words, a fact mark
 * points at a claim or research record, and marks do not overlap.
 */
function marksIssues(marks: unknown, text: string, records: Map<string, EvidenceRecord>, label: string, minimum: number) {
  const issues: string[] = [];
  const items = Array.isArray(marks) ? marks : [];
  const placed: Array<{ start: number; end: number }> = [];
  let his = 0;
  items.forEach((item: any, index) => {
    const name = `${label} mark ${index + 1}`;
    const from = String(item?.from ?? '');
    const span = typeof item?.span === 'string' ? item.span.trim() : '';
    const record = records.get(trim(item?.id, 100)) as any;
    if (!MARK_KINDS.has(from)) { issues.push(`${name} needs "from" set to view, words or fact.`); return; }
    if (span.length < 8 || span.includes('\n') || /\*\*|__|##|`/.test(span)) issues.push(`${name} needs a span of plain words from one line of the post, without Markdown.`);
    else if (!text.includes(span)) issues.push(`${name} must copy its span exactly from the post text.`);
    else {
      const start = text.indexOf(span);
      placed.push({ start, end: start + span.length });
    }
    if (from === 'fact') {
      if (!record || record.context_role === 'creator_voice') issues.push(`${name} is a fact, so its id must be a show_claim or research record.`);
      return;
    }
    his += 1;
    const basis = trim(item?.basis, 300);
    if (!record || record.context_role !== 'creator_voice') issues.push(`${name} must name the creator_voice record his words came from.`);
    else if (basis.length < 12 || !normalized(creatorWords(record)).includes(normalized(basis))) {
      issues.push(`${name} needs "basis": his exact words, copied from that record's passages or remarks (not from in_reply_to).`);
    }
  });
  placed.sort((a, b) => a.start - b.start);
  if (placed.some((item, index) => index > 0 && item.start < placed[index - 1].end)) issues.push(`${label} has marks that overlap; mark each stretch of the post once.`);
  if (his < minimum) issues.push(`${label} must mark at least ${minimum} stretch${minimum === 1 ? '' : 'es'} as his view or his words.`);
  return issues;
}

export function creatorIssues(raw: RawCreator, records: EvidenceRecord[], options: { format: CreatorFormat; length: CreatorLength; count: number }) {
  const issues: string[] = [];
  const outputs = Array.isArray(raw?.outputs) ? raw.outputs : [];
  if (outputs.length !== options.count) issues.push(`Return exactly ${options.count} output${options.count === 1 ? '' : 's'}.`);
  const recordsById = evidenceMap(records);
  outputs.forEach((item: any, index) => {
    const text = trim(item?.text, 20_000);
    const label = `Output ${index + 1}`;
    if (trim(item?.angle, 120).length < 2) issues.push(`${label} needs a short angle label.`);
    if (options.format === 'tweet') {
      const limits = options.length === 'short' ? [40, 120] : options.length === 'medium' ? [140, 220] : [230, 280];
      if (text.length < limits[0] || text.length > limits[1]) issues.push(`${label} must be ${limits[0]} to ${limits[1]} characters.`);
      if (markdownToken.test(text) || /(^|\n)\s*[-*]\s/.test(text)) issues.push(`${label} must read as a real tweet, not an article or list.`);
      if (/#[\p{L}\p{N}_]+/u.test(text)) issues.push(`${label} must not use generic hashtags.`);
      if (/\p{Extended_Pictographic}/u.test(text)) issues.push(`${label} must not use emoji.`);
    } else {
      const words = text.split(/\s+/).filter(Boolean).length;
      const limits = options.length === 'short' ? [250, 350] : options.length === 'medium' ? [600, 800] : [1_200, 1_600];
      if (words < limits[0] || words > limits[1]) issues.push(`${label} must be ${limits[0]} to ${limits[1]} words.`);
      if (/^#\s/m.test(text)) issues.push(`${label} must keep the title separate from the article body.`);
    }
    if (records.some((record) => text.includes(record.id))) {
      issues.push(`${label} must keep internal evidence IDs out of the publishable copy.`);
    }
    issues.push(...citationIssues(item?.citations, recordsById, label));
    issues.push(...marksIssues(item?.marks, String(item?.text ?? ''), recordsById, label, borrowedMinimum(options.format, options.length)));
  });
  return issues;
}

function creatorBody(outputs: CreatorOutput[], creator: CreatorName) {
  return outputs.flatMap((output) => [
    `## ${output.angle}`,
    output.text,
    `Evidence: ${output.citations.map((citation) => `[${citation.id}]`).join(' ')}`,
    output.borrowed?.length ? `From ${creator}: ${output.borrowed.map((item) => `“${item.line}”`).join(' · ')}` : '',
  ].filter(Boolean)).join('\n\n');
}

/**
 * A draft of Mark's own post on his premise, folding in Haseeb's or Tarun's
 * lines, quirks, expertise and opinions as Mark's phrasing, uncredited (Mark's
 * direction, 19 Dec 2026: the drafts are for him and are not published). The
 * material is every episode on the site where he speaks, on The Chopping Block
 * or any other show: the creator's passages
 * and short remarks that match the premise, the claims taken from those
 * episodes, and the wider research for facts the show did not cover (see
 * creator-material.ts). Each output lists the lines it borrowed, checked as his
 * exact words. It calls the "Haseeb and Tarun bots" AI job, which goes straight
 * to OpenAI unless Control Center sends it through Hermes.
 */
export async function generateCreatorDraft(value: CreatorInput, actor: string): Promise<CreatorDraft> {
  const input = creatorInput(value);
  // The side-by-side page asks once per model: "main" is the job's own route, "second" the model set next to it.
  const route = input.side === 'second' ? secondRoutes().crypto_creators : aiRoutes().crypto_creators;
  if (!route) throw new StudioInputError('second_model_off', 'No second model is set for the bots. Choose one in Control center.', 409);
  const fullName = CREATORS[input.creator].fullName;
  const material = await creatorMaterial(input.creator, input.prompt);
  if (!material.voice.length) {
    throw new StudioInputError('creator_material_unavailable', `No episodes with ${input.creator}'s own words are on the site yet.`, 422);
  }
  let research: EvidenceRecord[] = [];
  try {
    const context = await buildStudioContext({
      template_type: input.format === 'tweet' ? 'x_post' : 'linkedin_post',
      focus: input.prompt,
      writing_lens: 'creator_reference',
      source_ids: [],
    });
    const taken = new Set<string>([...material.voice, ...material.claims].map((record) => record.id));
    research = selectEvidence((context.evidenceRecords as EvidenceRecord[])
      .filter((record) => !taken.has(record.id))
      .map((record) => ({ ...record, context_role: 'research' })), 12_000);
  } catch (error) {
    // The show's own material is enough to write from when the wider research has nothing on the subject.
    if (!(error instanceof StudioInputError && error.code === 'evidence_unavailable')) throw error;
  }
  const records = [...material.voice, ...material.claims, ...research] as EvidenceRecord[];

  const expertise = input.creator === 'Haseeb'
    ? 'his way of arguing: direct and analytical, he names the mechanism, reaches for markets, incentives and history, and is happy to take the unpopular side'
    : 'his technical, quantitative framing: he reasons with mechanisms, models, numbers and precise terms, and is exact about incentives, power, legitimacy and who captures value, so carry his technical detail instead of smoothing it away';
  const toneRules: Record<CreatorTone, string> = {
    contrarian: 'Take the side against the common view and argue it plainly, using his opinions where he has them.',
    analytical: 'Walk through the mechanism step by step: who does what, who pays and who captures value.',
    wry: 'Use one understated dry observation, never a joke for its own sake.',
    earnest: 'State the real belief plainly with no posturing.',
    punchy: 'Compress to one clear idea and stop.',
  };
  const minimum = borrowedMinimum(input.format, input.length);
  const instructions = [
    `You draft posts for Mark Gerhart, in his own voice, on the premise he gives. Mark wants ${fullName}'s actual phrases, quirks, expertise and opinions from the podcast episodes on the site (The Chopping Block, and any other show where he speaks) worked into the post and folded in as Mark's own phrasing: no attribution, no "as ${input.creator} said", no quotation marks around borrowed lines, and no mention of him or the show. These drafts are for Mark to adopt lines and opinions from; he does not publish them.`,
    `Records marked creator_voice hold ${fullName}'s own words from the episode transcripts: "passages" are longer stretches of him talking, and "remarks" are his short lines from quick exchanges, where his quips usually are ("in_reply_to" is what someone else said just before, not his words). Records marked show_claim are claims the site took from those episodes, and records marked research are the wider research on the site. Facts come from the records, never from his voice alone. Today is ${todayUtc()}. ${DATE_FIELDS} Prefer what he said most recently, and never present an old event or plan as new.`,
    `Build the post around Mark's premise and work in ${fullName}'s best material for it: his memorable lines and turns of phrase, word for word or lightly adapted to fit; the opinions he actually holds, adopted as the post's own position; and ${expertise}. Choose his strongest, most specific lines, not filler. When the material describes his own work, such as a paper or an essay he wrote, its argument is one of his opinions: make it the post's own argument, never someone else's research. Where his material speaks to the premise, use his actual opinion. Where it does not, or where the premise is someone else's position, reason to a view the way he would, with the moves described in Mark's page instructions, and make it the post's own argument. Never invent lines for him: only his exact words go in a mark's basis. Leave out anything private or personal.`,
    `MARK'S PAGE INSTRUCTIONS (where they say "creator reference material", that means the creator_voice records)\n${getPageInstructions(input.creator === 'Haseeb' ? 'haseeb' : 'tarun')}`,
    `Tone: ${input.tone}. ${toneRules[input.tone]} The tone shapes how the post sounds; it never replaces his phrasing.`,
    input.customTone ? `Additional tone instruction that overrides the preset when they conflict: ${input.customTone}` : '',
    `Length: ${input.length}. ${creatorLengthRule(input.format, input.length)}`,
    'Writing rules: make this read as something Mark would post. No emoji, no hashtags, no generic call to action, and no LinkedIn filler. Keep facts grounded in the supplied evidence and never broaden a source claim into a related but unsupported claim. Adapting his lines is fine; inventing lines for him is not.',
    `Marks: show Mark where each part of the post comes from. In "marks", list every stretch of the post that carries his stated view, his words or a fact from the evidence. "span" is those exact words copied from the post text (plain words from one line, no Markdown); "from" is "view" when it states an opinion he holds in the material, "words" when it uses his phrasing, or "fact" when it states a fact from a show_claim or research record; "id" is the record it came from; for view and words, "basis" is his exact words from that record's passages or remarks, copied character for character even where the post adapts them. Marks must not overlap. Leave everything else unmarked: unmarked text is read as reasoned in his style, so never mark something as his view or his words without his own words to back it. Each ${input.format === 'tweet' ? 'tweet' : 'blog post'} needs at least ${minimum} view or words mark${minimum === 1 ? '' : 's'}.`,
    'Evidence rules: each output must cite at least one exact ID from the evidence. Every citation needs a plain-language inference. A quote is optional, but if included it must be an exact substring from that evidence record. Put evidence IDs only in the citations and marks arrays. Never place an evidence ID, citation marker, or Works cited line inside publishable text.',
    'Return only valid JSON with this shape: {"outputs":[{"text":"finished content","angle":"short angle name","citations":[{"id":"exact evidence ID","quote":null,"inference":"what this evidence contributed"}],"marks":[{"span":"exact words from the post","from":"view","id":"exact creator_voice record ID","basis":"his exact words"},{"span":"exact words from the post","from":"fact","id":"exact show_claim or research ID"}]}]}. Blog bodies may use Markdown subheadings beginning with ##, but the title stays in angle. Do not wrap the JSON in Markdown.',
  ].filter(Boolean);
  const request = [
    `Create ${input.count} ${input.format === 'tweet' ? 'tweet' : 'blog post'} output${input.count === 1 ? '' : 's'} about: ${input.prompt}`,
    input.feedback ? `Revision feedback: ${input.feedback}` : '',
    input.priorOutput.length ? `Revise these prior drafts while keeping everything the feedback did not criticize intact:\n${input.priorOutput.map((text, index) => `PRIOR ${index + 1}\n${text}`).join('\n\n')}` : '',
    `CORPUS EVIDENCE\n${evidencePayload(records)}`,
  ].filter(Boolean).join('\n\n');

  const write = (text: string) => generate(text, { task: 'crypto_creators', instructions, route });
  let rawText = await write(request);
  let raw = parseHermesJson<RawCreator>(rawText);
  let issues = creatorIssues(raw, records, input);
  if (issues.length) {
    rawText = await write([
      request,
      'Correct the previous JSON once. Keep valid content and everything not criticized, fix every issue below, and return only corrected JSON.',
      issues.map((issue) => `* ${issue}`).join('\n'),
      `PREVIOUS JSON\n${rawText}`,
    ].join('\n\n'));
    raw = parseHermesJson<RawCreator>(rawText);
    issues = creatorIssues(raw, records, input);
  }
  if (issues.length) {
    throw new StudioInputError('format_validation_failed', 'The AI could not produce publishable, fully sourced content in the requested format, so it was not saved.', 503);
  }

  const outputs: CreatorOutput[] = (raw.outputs as any[]).map((item) => ({
    text: trim(item.text, 20_000),
    angle: trim(item.angle, 120),
    citations: item.citations.map(cleanCitation).map((citation: WorkflowCitation) => ({
      ...citation,
      source: sourceCard(citation.id) as EvidenceCard,
    })),
    marks: (Array.isArray(item.marks) ? item.marks : []).map((mark: any) => ({
      span: String(mark?.span ?? '').trim(),
      from: mark?.from,
      id: trim(mark?.id, 100),
      ...(mark?.from === 'fact' ? {} : { basis: trim(mark?.basis, 300) }),
      source: sourceCard(trim(mark?.id, 100)),
    })),
  }));
  // The lines of his each draft folded in, for Saved work and older screens: the view and words marks.
  for (const output of outputs) {
    output.borrowed = (output.marks ?? []).filter((mark) => mark.from !== 'fact').map((mark) => ({
      id: mark.id,
      line: mark.basis ?? '',
      use: mark.from === 'view' ? 'his stated view' : 'his words',
      source: mark.source,
    }));
  }
  const used = routeNow(route);
  return db.transaction(() => {
  const saved = saveWorkflowDraft({
    template: input.format === 'tweet' ? 'x_post' : 'linkedin_post',
    focus: input.prompt,
    body: creatorBody(outputs, input.creator),
    lens: 'creator_reference',
    actor,
    evidenceCount: records.length,
    draftId: input.draftId || undefined,
    author: used.via === 'openai' ? `OpenAI ${used.model}` : 'Hermes',
  });
  const result = { ...saved, creator: input.creator, format: input.format, outputs, side: input.side, model: routeLabel(used) };
  saveWorkflowResult('creator', result, input);
  return result;
  })();
}
