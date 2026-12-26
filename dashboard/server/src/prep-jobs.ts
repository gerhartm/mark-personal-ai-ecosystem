/**
 * Prep's work with an AI, run in the background (26 December 2026).
 *
 * A draft takes a minute and sometimes two, longer than a page can wait for one
 * answer, so the page starts a job and asks how it is going. A finished piece is
 * saved like any other, so leaving the page loses nothing; only a job that is
 * still running when the site restarts has to be started again.
 */
import { randomUUID } from 'node:crypto';
import { classifyHermesFailure, failureText } from './ai-client.js';
import { findConnections, findOutside } from './prep-research.js';
import { PrepError, prepSettings } from './prep-settings.js';
import { changePiece, convertDraft, draftHook, writePiece } from './prep-write.js';
import { StudioInputError } from './studio.js';

type Stage = (text: string) => void;
const text = (value: unknown, limit: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
/** A piece is read from Saved work by its id, so a job only says which one it wrote. */
const saved = ({ id, revision }: { id: string; revision: number }) => ({ id, revision });

const KINDS = {
  connections: async (_actor: string, body: any, stage: Stage) => findConnections(prepSettings(body?.settings), (Array.isArray(body?.exclude) ? body.exclude : []).map(String).slice(0, 60), stage),
  outside: async (_actor: string, body: any, stage: Stage) => {
    const question = text(body?.question, 500);
    if (question.length < 3) throw new PrepError('no_question', 'Write a question or a topic first.');
    stage('Searching the web');
    return { facts: await findOutside(question, text(body?.missing, 160)) };
  },
  write: async (actor: string, body: any, stage: Stage) => saved(await writePiece(actor, body, stage)),
  change: async (actor: string, body: any, stage: Stage) => saved(await changePiece(actor, body, stage)),
  hook: async (actor: string, body: any, stage: Stage) => saved(await draftHook(actor, body, stage)),
  convert: async (actor: string, body: any, stage: Stage) => saved(await convertDraft(actor, body, stage)),
};
export type PrepJobKind = keyof typeof KINDS;

export type PrepJob = {
  id: string;
  kind: PrepJobKind;
  status: 'running' | 'done' | 'failed';
  stage: string;
  /** How long it has been running, or took. */
  seconds: number;
  result?: unknown;
  error?: { code: string; message: string };
};
type Kept = Omit<PrepJob, 'seconds'> & { started: number; finished: number | null; request: string };

const AT_ONCE = 4;
const KEEP_MS = 2 * 60 * 60_000;
const jobs = new Map<string, Kept>();
const view = ({ started, finished, request: _request, ...job }: Kept): PrepJob => ({ ...job, seconds: Math.round(((finished ?? Date.now()) - started) / 1000) });

/** What went wrong, in words for the page; a provider's own message is never shown. */
function problem(error: unknown) {
  if (error instanceof PrepError || error instanceof StudioInputError) return { code: error.code, message: error.message };
  if (error instanceof TypeError || error instanceof RangeError || error instanceof ReferenceError) {
    console.error('[prep]', error.stack ?? error.message);
    return { code: 'failed', message: 'Something went wrong on the site, so nothing was saved. Try again.' };
  }
  return { code: 'ai_unavailable', message: failureText(classifyHermesFailure(error)) };
}

export function startPrepJob(actor: string, kind: unknown, body: any): PrepJob {
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) throw new PrepError('invalid_job', 'Prep cannot do that.');
  for (const [id, job] of jobs) if (job.finished !== null && job.finished < Date.now() - KEEP_MS) jobs.delete(id);
  const running = [...jobs.values()].filter((job) => job.status === 'running');
  // The page asks again when it is opened a second time; the same request is not paid for twice.
  const request = JSON.stringify([kind, body]);
  const same = running.find((job) => job.request === request);
  if (same) return view(same);
  if (running.length >= AT_ONCE) throw new PrepError('busy', 'Prep is already working on four things. Wait for one to finish.', 429);
  const job: Kept = { id: randomUUID(), kind: kind as PrepJobKind, status: 'running', stage: '', started: Date.now(), finished: null, request };
  jobs.set(job.id, job);
  void KINDS[job.kind](actor, body, (stage) => { job.stage = stage; })
    .then((result) => { job.status = 'done'; job.result = result; }, (error) => { job.status = 'failed'; job.error = problem(error); })
    .finally(() => { job.finished = Date.now(); });
  return view(job);
}

export function prepJob(id: string): PrepJob {
  const job = jobs.get(id);
  if (!job) throw new PrepError('job_lost', 'The site restarted while this was running, so it has to be started again.', 404);
  return view(job);
}
