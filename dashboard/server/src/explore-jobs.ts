/**
 * What the Explore page can start: an answer, the sources of an answer sorted
 * over time, and questions to begin with (29 December 2026). A question is on
 * its trail before the AI has read it, so that nothing Mark typed is ever lost.
 */
import { effectiveRoute, routeLabel } from './ai-client.js';
import { answerStop, EXPLORE_TASK } from './explore-answer.js';
import { ideaList, thinkOfIdeas } from './explore-ideas.js';
import { ExploreError } from './explore-settings.js';
import { sortSources } from './explore-sources.js';
import { askAt, askedBefore, askedFor, loadTrail, moveTo, openStop, startTrail, stopIn, trailList, trailView, type Start, type Trail } from './explore-trail.js';
import { RateLimit } from './guest-access.js';
import { pageJobs, type PageJob } from './page-jobs.js';
import { problemOf } from './prep-piece.js';
import { RESEARCH_TASK } from './prep-research.js';

const KINDS = { answer: answerStop, river: sortSources, ideas: thinkOfIdeas };
export type ExploreJobKind = keyof typeof KINDS;
const jobs = pageJobs<ExploreJobKind>(KINDS, {
  name: 'Explore', refuse: (code, message, status) => new ExploreError(code, message, status),
  problem: (error) => (error instanceof ExploreError ? { code: error.code, message: error.message } : problemOf(error)),
});
export const exploreJob = jobs.look;
/** How often someone may ask an AI, in an object so that a test can set another limit. Looking at what is there never counts. */
export const asking = { limit: new RateLimit(20, 60_000) };
/** Asked before anything is written down for a question. */
function mayAsk(actor: string) {
  jobs.room();
  if (asking.limit.over(actor)) throw new ExploreError('rate_limited', 'That was a lot at once. Wait a minute, then go on.', 429);
}

/** web: whether the web can be searched at all, which needs OpenAI. model: what the next answer is written by, which decides what it costs. */
const canSearch = () => effectiveRoute(RESEARCH_TASK).via === 'openai';
export const showTrail = (trail: Trail) => ({ ...trailView(trail, (stop) => jobs.working('answer', `${trail.id}.${stop}`)), web: canSearch(), model: routeLabel(effectiveRoute(EXPLORE_TASK)) });
type Going = { trail: ReturnType<typeof showTrail>; stop: string; job: PageJob<ExploreJobKind> | null };
/** Has a stop answered. One that is being answered already is not asked twice. */
function answering(actor: string, trail: string, stop: string, how: { web?: unknown; stronger?: unknown }): Going {
  const job = jobs.start(actor, 'answer', { trail, stop, web: how.web === true, stronger: how.stronger === true }, `${trail}.${stop}`);
  return { trail: showTrail(loadTrail(trail)), stop, job };
}

const startOf = (value: any): Start | null => (['topic', 'source', 'event'].includes(value?.kind) && typeof value.id === 'string' && value.id.length < 200 ? { kind: value.kind, id: value.id } : null);
/** A new trail. body: { question, passage, start, web }. */
export function begin(actor: string, body: any): Going {
  askedFor(body?.question);
  mayAsk(actor);
  const { trail, stop } = startTrail(actor, { question: body.question, passage: body.passage, start: startOf(body.start) });
  return answering(actor, trail.id, stop.id, body);
}

/**
 * The next step on a trail: a question typed at a stop ({ from, question,
 * passage, web }), or one that is on it already ({ stop }). An answer that is
 * there is only shown, unless it is asked for again, with the web or from the
 * stronger model.
 */
export function goOn(actor: string, id: unknown, body: any): Going {
  const trail = loadTrail(id);
  if (body?.question === undefined) {
    const stop = stopIn(trail, body?.stop);
    if (stop.answered_at && !body.web && !body.again && !body.stronger) return { trail: showTrail(moveTo(trail.id, stop.id)), stop: stop.id, job: null };
    const running = jobs.working('answer', `${trail.id}.${stop.id}`);
    if (running) return { trail: showTrail(moveTo(trail.id, stop.id)), stop: stop.id, job: running };
    mayAsk(actor);
    openStop(trail.id, stop.id);
    moveTo(trail.id, stop.id);
    return answering(actor, trail.id, stop.id, body);
  }
  const there = askedBefore(trail, body.from, body);
  if (there) return goOn(actor, trail.id, { stop: there.id, web: body.web });
  mayAsk(actor);
  return answering(actor, trail.id, askAt(trail.id, body.from, body).stop.id, body);
}

/** Starts what is not an answer: { kind: 'river', trail, stop } or { kind: 'ideas' }. */
export function startExploreJob(actor: string, body: any) {
  mayAsk(actor);
  if (body?.kind === 'river') return jobs.start(actor, 'river', { trail: loadTrail(body.trail).id, stop: String(body.stop) }, `${body.trail}.${body.stop}`);
  if (body?.kind === 'ideas') return jobs.start(actor, 'ideas', {}, 'ideas');
  throw new ExploreError('invalid_job', 'Explore cannot do that.');
}

/** The start page. */
export const exploreStart = () => ({
  trails: trailList(), ...ideaList(), web: canSearch(), model: routeLabel(effectiveRoute(EXPLORE_TASK)),
});
