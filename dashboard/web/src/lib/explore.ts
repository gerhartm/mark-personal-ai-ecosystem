/**
 * The shapes the Explore page works with, and the paths through a trail: what
 * led to a question, what is still open and where the nearest open one is. The
 * server keeps a trail as a tree of stops (explore-trail.ts there).
 */
import type { NavigateFunction } from 'react-router-dom';
import { formatDate, plainTitle } from './desk';
import type { Claim, Marked, PackItem } from './prep';

export type TrailStop = {
  id: string; from: string | null; question: string;
  /** What Mark typed, when that was tidied up, and the words he marked to ask about. */
  asked: string | null; passage: string | null;
  by: 'mark' | 'site'; visited: boolean; answered_at: string | null; take: string | null; line: string | null;
  /** How many claims would begin to answer it. */
  claims: number;
  /** The job that is answering it right now. */
  job: string | null;
};
/** web: whether the web can be searched at all. */
export type Trail = { id: string; name: string; created_at: string; updated_at: string; at: string; stops: TrailStop[]; web: boolean; model: string };
export type Going = { trail: Trail; stop: string; job: { id: string } | null };

export type Group = { name: string; mark: string; tone: 'up' | 'down' | 'out' | 'now' | null; rows: Array<{ name: string; who: string; cells: Array<Marked | null> }> };
export type StopAnswer = {
  trail: string; stop: string; answered_at: string; model: string; take: string; line: string; parts: Array<{ head: string; lines: Marked[] }>; table: { columns: string[]; groups: Group[] } | null;
  open: string | null; search: string | null; items: PackItem[]; gives: Record<string, string>;
  /** The day the web was searched, how much that brought, and that it did not work. */
  looked_up: string | null; found: number; no_web?: boolean;
  /** null while the lines are still being compared with their sources. */
  checked: boolean | null; doubts: Array<{ at: string; text: string }>; fixed: number;
  /** The sources were sorted over time. */
  river: boolean; counts: { claims: number; sources: number; since: string | null };
  topics: Array<{ key: string; title: string; claims: number }>; more_topics: number; names: Array<{ name: string; claims: number }>;
};
export type RiverClaim = Claim & { who: string | null };
export type River = {
  made_at: string; counts: { claims: number; sources: number }; rows: Array<{ name: string; note: string; claims: RiverClaim[] }>; changed: string | null;
  apart: Array<{ q: string; sides: Array<{ say: string; lines: Array<{ text: string; claim: RiverClaim }> }> }>; missing: string | null; search: string | null; events: Array<{ date: string; label: string }>;
};
export type TrailCard = { id: string; name: string; updated_at: string; question: string; at: string; last: string; visited: number; open: number };
type Amount = { claims: number; sources: number; newest: string | null };
export type Idea = Amount & { question: string };
export type ExploreStart = { trails: TrailCard[]; made_at: string | null; ideas: Idea[]; topics: Array<Amount & { key: string; title: string }>; web: boolean; model: string };

/** What things cost, measured on the live site on 29 and 30 December 2026; the page says it before a click that pays. `web` comes on top of an answer. */
export const COST = { web: 'up to 30 cents', river: 'about 6 cents', ideas: 'about 2 cents' };
/** The stronger model, which also answers a question again when the usual one was not good enough. */
export const STRONGER = 'gpt-6.2-astra';
/** An answer, and one with a search of the web, by the model that writes it. */
export const answerCost = (model: string) => (model === STRONGER ? 'about 17 cents' : 'about 8 cents');
export const lookupCost = (model: string) => (model === STRONGER ? 'up to 50 cents' : 'up to 40 cents');

/* ------------------------------------------------------------------ *
 * Paths
 * ------------------------------------------------------------------ */

export const childrenOf = (trail: Trail, id: string) => trail.stops.filter((stop) => stop.from === id);
export const stopOf = (trail: Trail, id: string | null) => trail.stops.find((stop) => stop.id === id) ?? null;
/** The stops that led to one, the first one first. */
export function pathTo(trail: Trail, id: string): TrailStop[] {
  const path: TrailStop[] = [];
  for (let stop = stopOf(trail, id); stop?.from && path.length < trail.stops.length;) { stop = stopOf(trail, stop.from); if (stop) path.unshift(stop); }
  return path;
}
/** Every stop with how deep it lies: a question, then everything that came from it, visited before open. */
export function inOrder(trail: Trail): Array<{ stop: TrailStop; depth: number }> {
  const below = (from: string | null, depth: number): Array<{ stop: TrailStop; depth: number }> => trail.stops.filter((stop) => stop.from === from)
    .sort((a, b) => Number(b.visited || Boolean(b.job)) - Number(a.visited || Boolean(a.job))).flatMap((stop) => [{ stop, depth }, ...below(stop.id, depth + 1)]);
  return below(null, 0);
}
export const tally = (trail: Trail) => ({ visited: trail.stops.filter((stop) => stop.visited).length, open: trail.stops.filter((stop) => !stop.visited).length });
export const isOpen = (stop: TrailStop) => !stop.visited && !stop.job;
/** Where to go on when nothing is open here: the closest stop on the way back with an open question, else the one he visited last. */
export function nearestOpen(trail: Trail, id: string): { stop: TrailStop; open: number } | null {
  const openAt = (stop: TrailStop) => childrenOf(trail, stop.id).filter(isOpen).length;
  const latest = trail.stops.filter((stop) => stop.visited && stop.id !== id).sort((a, b) => (b.answered_at ?? '').localeCompare(a.answered_at ?? ''));
  const stop = [...pathTo(trail, id).reverse(), ...latest].find((item) => openAt(item) > 0);
  return stop ? { stop, open: openAt(stop) } : null;
}

export const trailHref = (trail: string, stop?: string | null) => `/explore/${trail}${stop ? `?stop=${stop}` : ''}`;
export const mapHref = (trail: string) => `/explore/${trail}/map`;
export const riverHref = (trail: string, stop: string) => `/explore/${trail}/sources?stop=${stop}`;

/* ------------------------------------------------------------------ *
 * Starting from another page
 * ------------------------------------------------------------------ */

export type Start = { kind: 'topic' | 'source' | 'event'; id: string; title: string };
/** Opens Explore with a page of the site to start from. */
export const exploreHref = ({ kind, id, title }: Start) => `/explore?${new URLSearchParams({ from: kind, id, title })}`;
/** The same with words marked on it, which go along in the browser's history and not in the address. */
export const exploreFrom = (navigate: NavigateFunction, start: Start, passage: string) => navigate(exploreHref(start), { state: { passage } });
/** What one would ask first, starting there. */
export const firstQuestion = ({ kind, title }: Pick<Start, 'kind' | 'title'>) => (kind === 'topic' ? title : kind === 'source' ? `What does "${title}" add to what my other sources say?` : `What led to this, and what came of it: ${title}?`);

/* ------------------------------------------------------------------ *
 * Where an answer comes from
 * ------------------------------------------------------------------ */

export type NumberedSource = { n: number; id: string; title: string; said: string | null; gives: string | null; claims: Claim[] };
export type WebSource = { url: string; title: string; date: string | null };
/** The sources an answer cites, numbered in the order they come up, and the pages behind its outside facts. */
export function sourcesOf(answer: StopAnswer) {
  const texts = [...answer.parts.flatMap((part) => part.lines), ...(answer.table?.groups ?? []).flatMap((group) => group.rows.flatMap((row) => row.cells.flatMap((cell) => cell ?? [])))];
  const ids = [...new Set(texts.flatMap((text) => text.cites.flatMap((cite) => cite.ids)))];
  const items = ids.flatMap((id) => answer.items.find((item) => item.id === id) ?? []);
  const sources: NumberedSource[] = [];
  const pages: WebSource[] = [];
  const marks = new Map<string, string>();
  for (const item of items) {
    if (item.kind === 'web') {
      if (!pages.some((page) => page.url === item.fact.url)) pages.push({ url: item.fact.url, title: item.fact.title, date: item.fact.date });
      marks.set(item.id, 'web');
      continue;
    }
    let source = sources.find((known) => known.id === item.claim.source_id);
    if (!source) sources.push(source = { n: sources.length + 1, id: item.claim.source_id, title: plainTitle(item.claim.source), said: item.claim.said, gives: answer.gives[item.claim.source_id] ?? null, claims: [] });
    source.claims.push(item.claim);
    marks.set(item.id, String(source.n));
  }
  return { sources, pages, marks };
}

const day = 86_400_000;
/** "today", "yesterday", "3 days ago", then the date. */
export function whenOf(moment: string) {
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(new Date(moment))) / day);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 14 ? `${days} days ago` : formatDate(moment.slice(0, 10));
}

/** Sent when a trail was opened, renamed or deleted, so that the menu can follow. */
export const TRAIL_OPEN = 'desk-trail-open';
export const announceTrail = (trail: { id: string; name: string } | null) => window.dispatchEvent(new CustomEvent(TRAIL_OPEN, { detail: trail }));
