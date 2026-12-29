/**
 * Explore's trails (29 December 2026, asked for by Mark): he asks a question,
 * reads the answer, goes on from there to the next one, and can always find his
 * way back.
 *
 * A trail is a tree of stops. Each stop is one question: visited once it has an
 * answer, open while it is only a way he could still go. A trail is one small
 * row in generation_meta (explore.trail.<id>), so that the start page can list
 * them all, and each answer is a row of its own (explore.stop.<trail>.<stop>).
 */
import { randomBytes } from 'node:crypto';
import { all, audit, db, run } from './db.js';
import { EXPLORE, ExploreError, type GroupTone } from './explore-settings.js';
import type { OutsideFact, PackItem } from './prep-evidence.js';
import type { Marked } from './prep-text.js';
import { readJson, writeJson } from './topic-organization.js';

/** Where a trail set out from, when Mark pressed Explore on a page of the site. */
export type Start = { kind: 'topic' | 'source' | 'event'; id: string };
export type Stop = {
  id: string;
  /** The stop it was opened or typed at; null for the first. */
  from: string | null;
  /** The question, so that it can be read on its own. */
  question: string;
  /** What Mark typed, when that was tidied up. */
  asked?: string;
  /** The words he highlighted to ask about. */
  passage?: string;
  /** Typed by Mark, or proposed under an answer. */
  by: 'mark' | 'site';
  /** The claims that would begin to answer it, as far as they were known when it was proposed. */
  begins: string[];
  added_at: string;
  answered_at: string | null;
  /** The answer in a sentence or two, and as one step of the story the trail tells. */
  take: string | null;
  line: string | null;
  /** He opened it, so it stays although it has no answer yet. */
  opened?: boolean;
  /** Put out of sight, with everything that came from it. */
  aside?: boolean;
};
export type Trail = {
  version: 1;
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  /** The stop he looked at last. */
  at: string;
  start: Start | null;
  /** How many stops it ever had: an id is never given twice. */
  count: number;
  stops: Stop[];
};

/* ------------------------------------------------------------------ *
 * What an answer consists of
 * ------------------------------------------------------------------ */

export type AnswerPart = { head: string; lines: Marked[] };
export type AnswerTable = {
  columns: string[];
  groups: Array<{ name: string; mark: string; tone: GroupTone | null; rows: Array<{ name: string; who: string; cells: Array<Marked | null> }> }>;
};
/** All the claims that bear on a question, sorted into what they are about. */
export type River = {
  made_at: string;
  rows: Array<{ name: string; note: string; claims: string[] }>;
  changed: string | null;
  apart: Array<{ q: string; sides: Array<{ say: string; lines: Array<{ text: string; claim: string }> }> }>;
  missing: string | null;
  search: string | null;
  events: Array<{ date: string; label: string }>;
};
export type StopAnswer = {
  version: 1;
  trail: string;
  stop: string;
  /** Which time the question was answered: what is worked out from an answer belongs to that one only. */
  run: string;
  answered_at: string;
  model: string;
  take: string;
  line: string;
  parts: AnswerPart[];
  table: AnswerTable | null;
  /** What he asked that the evidence does not say, and how one would search for it. */
  open: string | null;
  search: string | null;
  /** The evidence the answer cites, with the ids it cites it by. */
  items: PackItem[];
  /** Every claim that says something on the question, cited or not. */
  bears: string[];
  /** What each source brings to the answer, by the source's id. */
  gives: Record<string, string>;
  names: string[];
  /** The day the web was searched for it, and what that brought, used or not: a follow-up may need it. */
  looked_up: string | null;
  facts: OutsideFact[];
  /** The web was to be searched and that did not work. */
  no_web?: boolean;
  /** Whether a second model has compared it with its sources; null while that is still going on. */
  checked: boolean | null;
  /** What is still in the answer although it did not hold up, with the place it stands, and how many lines were put right. */
  doubts: Array<{ at: string; text: string }>;
  fixed: number;
  river?: River | null;
};

/* ------------------------------------------------------------------ *
 * Keeping them
 * ------------------------------------------------------------------ */

const TRAIL = 'explore.trail.';
const STOP = 'explore.stop.';
const ID = /^[a-z0-9_]{1,24}$/;
const now = () => new Date().toISOString();
const flat = (text: string) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const line = (value: unknown, limit: number) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, limit);

export function loadTrail(id: unknown): Trail {
  const trail = typeof id === 'string' && ID.test(id) ? readJson<Trail>(`${TRAIL}${id}`) : null;
  if (!trail) throw new ExploreError('not_found', 'That trail is not there any more.', 404);
  return trail;
}
const keep = (trail: Trail) => { writeJson(`${TRAIL}${trail.id}`, { ...trail, updated_at: now() }); return trail; };
export function stopIn(trail: Trail, id: unknown): Stop {
  const stop = trail.stops.find((item) => item.id === id);
  if (!stop) throw new ExploreError('not_found', 'That question is not on this trail any more.', 404);
  return stop;
}
/** Changes one stop of a trail as it is now: an answer takes a while, and he may have gone on in the meantime. */
export function changeStop(id: string, stop: string, change: Partial<Stop>) {
  const trail = loadTrail(id);
  Object.assign(stopIn(trail, stop), change);
  return keep(trail);
}

export const loadAnswer = (trail: string, stop: string) => readJson<StopAnswer>(`${STOP}${trail}.${stop}`);
export const saveAnswer = (answer: StopAnswer) => { writeJson(`${STOP}${answer.trail}.${answer.stop}`, answer); return answer; };

/** The stops a stop came from, the first one first. */
export function pathTo(trail: Trail, id: string): Stop[] {
  const path: Stop[] = [];
  for (let stop = stopIn(trail, id); stop.from && path.length < trail.stops.length;) { stop = stopIn(trail, stop.from); path.unshift(stop); }
  return path;
}
/** Those in sight: neither put aside nor behind one that is. */
export const inSight = (trail: Trail) => trail.stops.filter((stop) => ![stop, ...pathTo(trail, stop.id)].some((item) => item.aside));

/** A question as Mark typed it, or why it cannot be asked. */
export function askedFor(value: unknown) {
  const question = line(value, EXPLORE.question);
  if (question.length < 3) throw new ExploreError('no_question', 'Write a question first.');
  return question;
}
const passageOf = (value: unknown) => line(value, EXPLORE.passage) || undefined;
const nextId = (trail: Trail) => `s${trail.count += 1}`;
const stopFor = (id: string, from: string | null, question: string, passage: string | undefined): Stop => ({
  id, from, question, ...(passage ? { passage } : {}), by: 'mark', begins: [], opened: true, added_at: now(), answered_at: null, take: null, line: null,
});

/** What a trail is called until its subject is known. */
export const UNNAMED = 'New trail';
/** A new trail with its first question. */
export function startTrail(actor: string, input: { question: unknown; passage?: unknown; start?: Start | null }) {
  const stop = stopFor('s1', null, askedFor(input.question), passageOf(input.passage));
  const trail: Trail = { version: 1, id: `t${randomBytes(5).toString('hex')}`, name: UNNAMED, created_at: now(), updated_at: now(), at: stop.id, start: input.start ?? null, count: 1, stops: [stop] };
  audit(actor, 'explore.start', trail.id, {});
  return { trail: keep(trail), stop };
}

/** The stop where the same question was asked at the same place before, however he wrote it. */
export function askedBefore(trail: Trail, from: unknown, input: { question: unknown; passage?: unknown }) {
  const at = stopIn(trail, from);
  const question = askedFor(input.question);
  const passage = passageOf(input.passage) ?? '';
  return trail.stops.find((stop) => stop.from === at.id && !stop.aside && (stop.passage ?? '') === passage && [stop.question, stop.asked ?? ''].some((text) => flat(text) === flat(question)));
}
/** A question Mark typed at a stop. */
export function askAt(id: unknown, from: unknown, input: { question: unknown; passage?: unknown }) {
  const trail = loadTrail(id);
  const at = stopIn(trail, from);
  if (trail.stops.length >= EXPLORE.stops) throw new ExploreError('trail_full', 'This trail is very long. Start a new one from here.', 409);
  const stop = stopFor(nextId(trail), at.id, askedFor(input.question), passageOf(input.passage));
  return { trail: keep({ ...trail, at: stop.id, stops: [...trail.stops, stop] }), stop };
}

/** The ways on that an answer proposes, in place of those an earlier answer did that he never opened. Those that are on the trail already, in any place, are left out. */
export function propose(id: string, from: string, questions: Array<{ question: string; begins: string[] }>) {
  const trail = loadTrail(id);
  stopIn(trail, from);
  trail.stops = trail.stops.filter((stop) => stop.from !== from || stop.opened || stop.aside);
  const known = new Set(trail.stops.flatMap((stop) => [flat(stop.question), flat(stop.asked ?? '')]));
  for (const { question, begins } of questions) {
    if (known.has(flat(question)) || trail.stops.length >= EXPLORE.stops) continue;
    known.add(flat(question));
    trail.stops.push({ ...stopFor(nextId(trail), from, question, undefined), by: 'site', begins, opened: false });
  }
  return keep(trail);
}

/** The name its first question gives a trail, or the first words of that question; one it has already stays. */
export function nameTrail(id: string, name: string | null, question: string) {
  const trail = loadTrail(id);
  const words = question.replace(/[?!.]+$/, '');
  return trail.name !== UNNAMED ? trail : keep({ ...trail, name: name ?? (words.length > 40 ? `${words.slice(0, 40).replace(/\s+\S*$/, '')} …` : words) });
}
/** Someone went through a door: from now on it stays on the trail, whatever a later answer proposes. */
export const openStop = (id: string, stop: string) => changeStop(id, stop, { opened: true });

export const moveTo = (id: string, stop: unknown) => { const trail = loadTrail(id); return keep({ ...trail, at: stopIn(trail, stop).id }); };

/** What Mark changes on a trail himself: its name, where he is, and what he does not want to see on it. */
export function changeTrail(actor: string, id: unknown, body: any) {
  let trail = loadTrail(id);
  if (body?.name !== undefined) {
    const name = line(body.name, EXPLORE.name);
    if (name.length < 2) throw new ExploreError('no_name', 'Give the trail a name.');
    trail = keep({ ...trail, name });
    audit(actor, 'explore.rename', trail.id, {});
  }
  if (body?.at !== undefined) trail = moveTo(trail.id, body.at);
  if (body?.aside !== undefined) {
    const stop = stopIn(trail, body.aside);
    if (!stop.from) throw new ExploreError('first_stop', 'This is where the trail starts. Delete the whole trail instead.', 409);
    stop.aside = body.on !== false;
    // He is not left standing at a place that is out of sight.
    if (stop.aside && [trail.at, ...pathTo(trail, trail.at).map((item) => item.id)].includes(stop.id)) trail.at = stop.from;
    trail = keep(trail);
  }
  return trail;
}

export function removeTrail(actor: string, id: unknown) {
  const trail = loadTrail(id);
  db.transaction(() => {
    run('DELETE FROM generation_meta WHERE key = ?', `${TRAIL}${trail.id}`);
    for (const stop of trail.stops) run('DELETE FROM generation_meta WHERE key = ?', `${STOP}${trail.id}.${stop.id}`);
  })();
  audit(actor, 'explore.delete', trail.id, { stops: trail.stops.length });
  return { deleted: trail.id };
}

/* ------------------------------------------------------------------ *
 * As the pages show them
 * ------------------------------------------------------------------ */

/** `working`: whether a stop is being answered right now. */
export function trailView(trail: Trail, working: (stop: string) => { id: string } | null = () => null) {
  return {
    id: trail.id, name: trail.name, created_at: trail.created_at, updated_at: trail.updated_at, at: trail.at,
    stops: inSight(trail).map((stop) => ({
      id: stop.id, from: stop.from, question: stop.question, asked: stop.asked ?? null, passage: stop.passage ?? null, by: stop.by,
      visited: stop.answered_at !== null, answered_at: stop.answered_at, take: stop.take, line: stop.line, claims: stop.begins.length, job: working(stop.id)?.id ?? null,
    })),
  };
}
export const allTrails = (): Trail[] => all<{ value: string }>(`SELECT value FROM generation_meta WHERE key LIKE '${TRAIL}%'`).flatMap(({ value }) => {
  try { return [JSON.parse(value) as Trail]; } catch { return []; }
});
/** Every trail for the start page, the one he was on last first. */
export const trailList = () => allTrails().sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((trail) => {
  const stops = inSight(trail);
  return {
    id: trail.id, name: trail.name, updated_at: trail.updated_at, question: trail.stops[0].question, at: trail.at,
    last: stopIn(trail, trail.at).question, visited: stops.filter((stop) => stop.answered_at).length, open: stops.filter((stop) => !stop.answered_at).length,
  };
});
