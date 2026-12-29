/**
 * Drafts and planning (28 December 2026; board 5 of the design Mark approved on
 * 16 December 2026).
 *
 * What is meant for which day: posts to put out, talking points for a meeting,
 * a blog post in the making, and ideas nothing has been written for yet. The
 * plan only says when; the site never posts anything. Ideas are those Mark kept
 * and topics his sources say much about; the ones he picks are written in the
 * background, each for a day of its own.
 *
 * Each entry is a row of its own in generation_meta (prep.plan.<id>), so the
 * plan needed no change to the database. The text stays in the piece, which an
 * entry only points to: whatever is changed there shows here.
 */
import { randomUUID } from 'node:crypto';
import { all, audit, one, run } from './db.js';
import { PREP_FORMATS, PREP_TONES, PrepError, prepSettings, type PostFormat, type PrepFormat, type PrepGoal, type PrepSettings, type PrepTone } from './prep-settings.js';
import { closestClaim, wordSpread, type Connection, type OutsideFact } from './prep-evidence.js';
import type { Coverage } from './prep-research.js';
import { connectionsFrom, coverageFrom, draftName, labelOf, list, loadPiece, outsideFrom, problemOf, type PrepPiece, type Stage } from './prep-piece.js';
import { writeOutline } from './prep-blog.js';
import { postLength } from './prep-text.js';
import { writePiece } from './prep-write.js';
import { activeOrganizationV2, loadClaims, readJson, writeJson, type ClaimRow } from './topic-organization.js';

export const PLAN_STATUS = ['idea', 'draft', 'ready', 'posted'] as const;
export type PlanStatus = (typeof PLAN_STATUS)[number];
/** Something to write later: the question with its choices, and what was found for it when Mark had looked already. */
export type PlanIdea = {
  settings: PrepSettings;
  /** One draft for its day, instead of as many as usual. `tests` said so before 29 December 2026. */
  single?: boolean; tests?: string[];
  connections: Connection[]; coverage: Coverage | null; outside: OutsideFact[];
};
export type PlanEntry = {
  id: string;
  /** The day it is for, as 2026-12-31; null while it has none. */
  day: string | null;
  /** When a meeting starts, as 10:00. */
  time: string | null;
  status: PlanStatus;
  /** The piece it stands for, and which of its drafts. */
  piece: string | null;
  hook: string | null;
  idea: PlanIdea | null;
  /** Mark put it aside: it stays in Saved work and leaves the plan. */
  aside: boolean;
  /** Why the last attempt to write it failed. */
  problem: string | null;
  created_at: string;
  updated_at: string;
};
/** One entry as the page shows it. A draft that is not in the plan yet has no id. */
export type PlanCard = Pick<PlanEntry, 'day' | 'time' | 'status' | 'piece' | 'hook' | 'problem'> & {
  id: string | null;
  format: PrepFormat;
  /** "Post 2" when the piece has more than one draft. */
  name: string | null;
  /** How it starts, its title, or the question of an idea. */
  text: string;
  /** Tones and length, or how many points, questions and sections there are. */
  detail: string;
  /** A blog post some of whose sections are still to be written. */
  unfinished: boolean;
  warnings: number;
  saved: string | null;
  /** A claim about the same thing that came in after it was written. */
  news: { text: string; source_id: string; said: string | null } | null;
  writing: boolean;
  /** The tones an idea is to be written in. */
  tones?: PrepTone[];
};

const KEY = 'prep.plan.';
const LOOSE = { drafts: 40, days: 30 };
const now = () => new Date().toISOString();

/* ------------------------------------------------------------------ *
 * The entries
 * ------------------------------------------------------------------ */

export function planEntries(): PlanEntry[] {
  return all<{ value: string }>(`SELECT value FROM generation_meta WHERE key LIKE '${KEY}%'`).flatMap(({ value }) => {
    try { const entry = JSON.parse(value) as PlanEntry; return entry?.id ? [entry] : []; } catch { return []; }
  });
}
const keep = (entry: PlanEntry) => { const saved = { ...entry, updated_at: now() }; writeJson(`${KEY}${entry.id}`, saved); return saved; };
const drop = (id: string) => run('DELETE FROM generation_meta WHERE key = ?', `${KEY}${id}`);
function entryOf(id: unknown): PlanEntry {
  const entry = readJson<PlanEntry>(`${KEY}${String(id ?? '')}`);
  if (!entry) throw new PrepError('not_found', 'That is no longer in the plan.', 404);
  return entry;
}

/** A calendar day, or null for none; anything else is refused, not guessed. */
export function dayFrom(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const day = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new PrepError('invalid_day', 'That is not a day.');
  return day;
}
function timeFrom(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(value))) throw new PrepError('invalid_time', 'That is not a time.');
  return String(value);
}

/**
 * Puts a draft, talking points or a blog post on a day, or changes the day,
 * time or status of what is there. Each draft has one place in the plan, so
 * putting it on another day moves it.
 */
export function planPiece(actor: string, body: any): PlanEntry {
  let there = body?.id ? entryOf(body.id) : undefined;
  let [piece, hook] = [there?.piece ?? null, there?.hook ?? null];
  if (!there) {
    if (!body?.piece) throw new PrepError('nothing_to_plan', 'Choose what to put on a day.');
    const found = loadPiece(String(body.piece));
    piece = found.id;
    hook = found.drafts.length ? (found.drafts.find((draft) => draft.hook === body.hook) ?? found.drafts[0]).hook : null;
    there = planEntries().find((entry) => entry.piece === piece && entry.hook === hook);
  }
  if (body?.status !== undefined && (!PLAN_STATUS.includes(body.status) || (body.status === 'idea') !== !piece)) throw new PrepError('invalid_status', piece ? 'Choose draft, ready or posted.' : 'Write it first.');
  const entry = keep({
    id: there?.id ?? randomUUID(), piece, hook, idea: there?.idea ?? null, problem: there?.problem ?? null, created_at: there?.created_at ?? now(), updated_at: '',
    day: body?.day === undefined ? there?.day ?? null : dayFrom(body.day), time: body?.time === undefined ? there?.time ?? null : timeFrom(body.time),
    status: body?.status ?? there?.status ?? (piece ? 'draft' : 'idea'), aside: body?.aside === true,
  });
  audit(actor, 'prep.plan', entry.id, { day: entry.day, status: entry.status, ...(entry.aside ? { aside: true } : {}) });
  return entry;
}

/** Keeps a question with its choices, and the claims found for it, to write another day. */
export function keepIdea(actor: string, body: any): PlanEntry {
  const settings = prepSettings(body?.settings);
  const entry = keep({
    id: randomUUID(), day: dayFrom(body?.day), time: null, status: 'idea', piece: null, hook: null, aside: false, problem: null, created_at: now(), updated_at: '',
    idea: { settings, ...(body?.single === true ? { single: true } : {}), connections: connectionsFrom(body?.connections), coverage: coverageFrom(body?.coverage), outside: outsideFrom(body?.outside) },
  });
  audit(actor, 'prep.plan.idea', entry.id, { format: settings.format, day: entry.day });
  return entry;
}

/** Takes an entry out of the plan. A piece stays in Saved work; an idea is gone. */
export function dropEntry(actor: string, id: string) {
  const entry = entryOf(id);
  drop(entry.id);
  audit(actor, 'prep.plan.remove', entry.id, { piece: entry.piece });
  return { removed: entry.id };
}

/* ------------------------------------------------------------------ *
 * What the page shows
 * ------------------------------------------------------------------ */

/** The beginning of a text: whole sentences where they fit, whole words otherwise. */
export function opening(text: string, most = 170) {
  const plain = text.replace(/\s+/g, ' ').trim();
  if (plain.length <= most) return plain;
  const part = plain.slice(0, most);
  const stop = Math.max(part.lastIndexOf('. '), part.lastIndexOf('? '), part.lastIndexOf('! '));
  return stop > most * 0.4 ? part.slice(0, stop + 1) : `${part.slice(0, part.lastIndexOf(' ')).replace(/[,;:.]$/, '')}…`;
}
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? '' : 's'}`;
const tonesOf = (settings: PrepSettings) => settings.tones.map((tone) => labelOf(PREP_TONES, tone)).join(' + ');

function shown(piece: PrepPiece, hook: string | null): Pick<PlanCard, 'format' | 'name' | 'text' | 'detail' | 'unfinished' | 'warnings'> {
  const { format, settings, points, blog } = piece;
  if (points) {
    return { format, name: null, unfinished: false, warnings: piece.warnings.length, text: `Talking points: ${settings.audience_note || points.title}`, detail: [count(points.points.length, 'point'), count(points.pushback.length, 'answer'), count(points.ask.length, 'question')].join(' · ') };
  }
  if (blog) {
    const written = blog.sections.filter((section) => section.body).length;
    return { format, name: null, unfinished: written < blog.sections.length, warnings: piece.warnings.length + blog.sections.reduce((sum, section) => sum + section.warnings.length, 0), text: blog.title, detail: `${count(blog.sections.length, 'section')} · ${written} written` };
  }
  const draft = piece.drafts.find((item) => item.hook === hook) ?? piece.drafts[0];
  const text = draft?.posts[0]?.text ?? settings.question;
  const length = format === 'thread' ? count(draft?.posts.length ?? 0, 'post') : `${(format === 'linkedin' ? text.length : postLength(text)).toLocaleString('en-US')} characters`;
  return { format, name: draft && piece.drafts.length > 1 ? draftName(draft.hook, false, format) : null, unfinished: false, warnings: piece.warnings.length, text: opening(text), detail: [tonesOf(settings), length].filter(Boolean).join(' · ') };
}

/** Entries an AI is writing right now; empty after a restart, when they can be started again. */
const writing = new Set<string>();

/** Pieces of the last weeks that are not in the plan, the newest first. */
function looseDrafts(planned: Set<string>): PlanCard[] {
  const since = new Date(Date.now() - LOOSE.days * 86_400_000).toISOString();
  const rows = all<{ id: string }>(`SELECT d.id FROM content_drafts d JOIN workflow_results w ON w.draft_id = d.id
      AND w.revision = (SELECT max(revision) FROM workflow_results WHERE draft_id = d.id)
    WHERE w.kind = 'prep' AND json_extract(w.response_json, '$.version') = 2 AND d.updated_at >= ? ORDER BY d.updated_at DESC, d.id`, since);
  return rows.filter(({ id }) => !planned.has(id)).slice(0, LOOSE.drafts).map(({ id }) => {
    const piece = loadPiece(id);
    return { id: null, day: null, time: null, status: 'draft', piece: id, hook: piece.drafts[0]?.hook ?? null, problem: null, news: null, writing: false, saved: savedAt(id), ...shown(piece, null) };
  });
}
const savedAt = (id: string) => one<{ updated_at: string }>('SELECT updated_at FROM content_drafts WHERE id = ?', id)?.updated_at ?? null;

/** A meeting that is over is over: unlike a post, it cannot be caught up on. */
function isMeeting({ piece, idea }: PlanEntry) {
  if (!piece) return idea?.settings.format === 'points';
  try { return Boolean(loadPiece(piece).points); } catch { return true; }
}

/** The plan between two days, what has no day yet, and which posts were missed before. */
export function planView(query: { from?: unknown; to?: unknown; piece?: unknown }) {
  const [from, to] = [dayFrom(query.from) ?? '', dayFrom(query.to) ?? '9999-12-31'];
  const entries = planEntries().sort((a, b) => (a.day ?? '').localeCompare(b.day ?? '') || (a.time ?? '99').localeCompare(b.time ?? '99') || a.created_at.localeCompare(b.created_at));
  if (query.piece) return { entries: entries.filter((entry) => entry.piece === query.piece).map(({ id, day, time, status, hook, aside }) => ({ id, day, time, status, hook, aside })) };
  let claims: ClaimRow[] | null = null;
  let spread: Map<string, number> | null = null;
  const newsFor = (piece: PrepPiece, saved: string | null) => {
    claims ??= loadClaims();
    const known = new Set(piece.pack.items.map((item) => (item.kind === 'claim' ? item.claim.ref : '')));
    const later = saved ? claims.filter((claim) => (claim.captured_at ?? '') > saved && !known.has(claim.ref)) : [];
    if (!later.length) return null;
    spread ??= wordSpread(claims);
    const claim = closestClaim(piece.settings.question, later, spread, claims.length);
    return claim ? { text: claim.text, source_id: claim.source_id, said: claim.said_on } : null;
  };
  const cards = entries.filter((entry) => !entry.aside).flatMap((entry): PlanCard[] => {
    if (entry.day && (entry.day < from || entry.day > to)) return [];
    const base = { id: entry.id, day: entry.day, time: entry.time, status: entry.status, piece: entry.piece, hook: entry.hook, problem: entry.problem, writing: writing.has(entry.id) };
    if (!entry.piece) {
      if (!entry.idea) return [];
      const { settings } = entry.idea;
      return [{ ...base, format: settings.format, name: null, text: settings.question, detail: [`${labelOf(PREP_FORMATS, settings.format)} idea`, tonesOf(settings)].filter(Boolean).join(' · '), unfinished: false, warnings: 0, saved: null, news: null, tones: settings.tones }];
    }
    try {
      const piece = loadPiece(entry.piece);
      const saved = savedAt(entry.piece);
      return [{ ...base, ...shown(piece, entry.hook), saved, news: entry.status === 'posted' ? null : newsFor(piece, saved) }];
    } catch { return []; }
  });
  const missed = entries.filter((entry) => !entry.aside && entry.day && entry.day < from && entry.status !== 'posted' && !isMeeting(entry));
  return {
    cards: cards.filter((card) => card.day), loose: cards.filter((card) => !card.day), drafts: looseDrafts(new Set(entries.flatMap((entry) => entry.piece ?? []))),
    missed: missed.length ? { count: missed.length, day: missed.at(-1)!.day } : null,
  };
}

/** How much is still to go out from a day on, for the menu. */
export function openCount(from: unknown) {
  const day = dayFrom(from) ?? '';
  return { open: planEntries().filter((entry) => !entry.aside && entry.day && entry.day >= day && entry.status !== 'posted').length };
}

/* ------------------------------------------------------------------ *
 * Ideas from the sources, and writing several at once
 * ------------------------------------------------------------------ */

/** How the posts of a batch differ unless Mark says otherwise: another format and tone each time. */
export const BATCH: ReadonlyArray<{ format: PostFormat; tone: PrepTone }> = [
  { format: 'x', tone: 'spicy' }, { format: 'linkedin', tone: 'teacher' }, { format: 'x', tone: 'serious' }, { format: 'thread', tone: 'story' }, { format: 'x', tone: 'wry' },
];
/** An X post asks; where there is room to explain, it shows what he knows. */
const GOAL: Record<PostFormat, PrepGoal> = { x: 'conversation', linkedin: 'expertise', thread: 'expertise' };
const AT_A_TIME = 2;
/** How many ideas are offered in all, how many the page shows together, and how many of those come from one section of the site at the most. */
export const IDEAS = { most: 60, together: 5, alike: 2 };

const days = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
/**
 * Topics worth a post, the strongest first: what was said lately, what matters
 * most and what several sources touch on, and none that is in the plan already.
 * The page shows five and goes on down the list for those Mark does not take, so
 * each five in a row hold no more than two of one section of the site.
 */
export function suggestTopics(most = IDEAS.most) {
  const topics = activeOrganizationV2()?.topics ?? [];
  const claims = new Map(loadClaims().map((claim) => [claim.ref, claim]));
  const used = new Set(planEntries().flatMap((entry) => {
    if (entry.idea?.settings.topic) return [entry.idea.settings.topic];
    try { return entry.piece ? [loadPiece(entry.piece).settings.topic ?? ''] : []; } catch { return []; }
  }));
  const rows = topics.filter((topic) => !used.has(topic.key)).map((topic) => {
    const members = topic.claims.map((ref) => claims.get(ref)).filter((claim): claim is ClaimRow => Boolean(claim));
    const said = members.map((claim) => claim.said_on?.slice(0, 10) ?? '').filter((date) => date.length === 10).sort();
    return { topic, count: members.length, said, sources: new Set(members.map((claim) => claim.source_id)).size, weight: Math.max(0, ...members.map((claim) => claim.significance)) };
  }).filter((row) => row.count > 1 && row.said.length);
  const last = rows.map((row) => row.said.at(-1)!).sort().at(-1) ?? '';
  const score = ({ said, sources, weight }: (typeof rows)[number]) => weight * 8 + Math.min(said.filter((date) => days(date, last) <= 60).length, 8) * 3 + Math.min(sources, 4) * 2 - Math.min(days(said.at(-1)!, last), 200) * 0.3;
  const ranked = rows.sort((a, b) => score(b) - score(a) || b.count - a.count || a.topic.title.localeCompare(b.topic.title));
  const chosen: typeof ranked = [];
  while (ranked.length && chosen.length < most) {
    const beside = chosen.slice(chosen.length - (chosen.length % IDEAS.together));
    const at = ranked.findIndex(({ topic }) => beside.filter((row) => row.topic.category === topic.category).length < IDEAS.alike);
    // Where every topic left is from the same section, the strongest goes on.
    chosen.push(...ranked.splice(Math.max(at, 0), 1));
  }
  return chosen.map(({ topic, count: total, said }) => ({ key: topic.key, title: topic.title, category: topic.category, claims: total, newest: said.at(-1)! }));
}

/** Writes what an idea asks for and puts the piece in its place in the plan. */
async function writeEntry(actor: string, entry: PlanEntry, stage: Stage): Promise<PlanEntry> {
  if (!entry.idea) throw new PrepError('nothing_to_write', 'That is written already.', 409);
  if (writing.has(entry.id)) throw new PrepError('busy', 'That is being written already.', 409);
  writing.add(entry.id);
  try {
    const { settings, single, tests, connections, coverage, outside } = entry.idea;
    const body = { settings, connections, coverage, outside, ...(single || tests?.length ? { drafts: 1 } : {}) };
    const piece = settings.format === 'blog' ? await writeOutline(actor, body, stage) : await writePiece(actor, body, stage);
    // Mark may have moved it to another day in the meantime, or taken it out of the plan; the piece is in Saved work either way.
    const latest = readJson<PlanEntry>(`${KEY}${entry.id}`);
    return latest ? keep({ ...latest, piece: piece.id, hook: piece.drafts[0]?.hook ?? null, status: 'draft', idea: null, problem: null }) : { ...entry, piece: piece.id };
  } catch (error) {
    const latest = readJson<PlanEntry>(`${KEY}${entry.id}`);
    if (latest) keep({ ...latest, problem: problemOf(error).message });
    throw error;
  } finally { writing.delete(entry.id); }
}
export async function draftIdea(actor: string, body: any, stage: Stage) {
  const { id, piece } = await writeEntry(actor, entryOf(body?.id), stage);
  return { entry: id, id: piece! };
}

/** What one row of a batch is to be: an idea Mark kept, on the day and in the form he gives it now, or a topic or question of its own. Refuses what cannot be written; keeps nothing yet. */
function rowFrom(row: any, index: number, body: any): { kept: PlanEntry | null; settings: PrepSettings; day: string | null } {
  const kept = row?.idea ? entryOf(row.idea) : null;
  if (kept && !kept.idea) throw new PrepError('nothing_to_write', 'One of these is written already.', 409);
  const before = kept?.idea?.settings;
  const plan = BATCH[index % BATCH.length];
  const form = (Object.keys(GOAL) as PostFormat[]).find((id) => id === row?.format);
  const tone = PREP_TONES.find((item) => item.id === row?.tone)?.id;
  // An idea keeps both of its tones, or none, unless it gets another one here.
  const tones = before && (!tone || tone === before.tones[0]) ? before.tones : [tone ?? plan.tone];
  const settings = before
    ? { ...before, format: form ?? before.format, tones }
    : { question: row?.question, topic: row?.topic, format: form ?? plan.format, audience: body?.audience, audience_note: body?.audience_note, tones, goal: GOAL[form ?? plan.format] };
  return { kept, settings: prepSettings(settings), day: dayFrom(row?.day) };
}

/**
 * Writes a post for each row, two at a time. Every row is in the plan from the
 * start, as an idea on its day, so nothing is lost when one of them fails or
 * the site restarts: it can be written from there.
 */
export async function writeBatch(actor: string, body: any, stage: Stage) {
  const rows = list(body?.rows).slice(0, 7);
  if (!rows.length) throw new PrepError('no_rows', 'Pick at least one idea.');
  // Every row is looked at before the first is kept, so that a refusal leaves no half of it behind.
  const entries = rows.map((row, index) => rowFrom(row, index, body)).map(({ kept, settings, day }) => (kept
    ? keep({ ...kept, day, idea: { ...kept.idea!, single: true, settings } })
    : keepIdea(actor, { settings, single: true, day })));
  let [next, done, failed] = [0, 0, 0];
  const say = () => stage(`${done} of ${entries.length} ${entries.length === 1 ? 'post' : 'posts'} written`);
  say();
  const work = async () => {
    while (next < entries.length) {
      const entry = entries[next++];
      try { await writeEntry(actor, entry, () => undefined); done++; } catch { failed++; }
      say();
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_A_TIME, entries.length) }, work));
  // All of them failing has one cause, such as an account without credits; that is worth saying once.
  if (!done) throw new PrepError('batch_failed', readJson<PlanEntry>(`${KEY}${entries[0].id}`)?.problem ?? 'None of them could be written. Try again.', 503);
  return { written: done, failed };
}
