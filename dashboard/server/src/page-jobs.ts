/**
 * Work with an AI that a page starts and then asks about (split from
 * prep-jobs.ts on 29 December 2026, when Explore needed the same).
 *
 * An answer takes longer than a page can wait for one request, so the page
 * starts a job and asks how it is going. What a job makes is saved like
 * anything else, so leaving the page loses nothing; only a job that is still
 * running when the site restarts has to be started again.
 */
import { randomUUID } from 'node:crypto';

/** What a job is doing now, for the page. early: a part of the result it can show already. */
export type Stage = (text: string, early?: unknown) => void;
type Work = (actor: string, body: any, stage: Stage) => Promise<unknown>;

export type PageJob<Kind extends string = string> = {
  id: string;
  kind: Kind;
  status: 'running' | 'done' | 'failed';
  stage: string;
  /** How long it has been running, or took. */
  seconds: number;
  early?: unknown;
  result?: unknown;
  error?: { code: string; message: string };
};
type Kept<Kind extends string> = Omit<PageJob<Kind>, 'seconds'> & { started: number; finished: number | null; same: string };

const AT_ONCE = 4;
const KEEP_MS = 2 * 60 * 60_000;

export function pageJobs<Kind extends string>(kinds: Record<Kind, Work>, page: {
  /** What the page is called in a message. */
  name: string;
  refuse: (code: string, message: string, status?: number) => Error;
  /** What went wrong, in words for the page. */
  problem: (error: unknown) => { code: string; message: string };
}) {
  const jobs = new Map<string, Kept<Kind>>();
  const view = ({ started, finished, same: _same, ...job }: Kept<Kind>): PageJob<Kind> => ({ ...job, seconds: Math.round(((finished ?? Date.now()) - started) / 1000) });
  const running = () => [...jobs.values()].filter((job) => job.status === 'running');

  /** Refuses more than it can do at once. Asked before anything is written down for a job. */
  const room = () => { if (running().length >= AT_ONCE) throw page.refuse('busy', `${page.name} is already working on four things. Wait for one to finish.`, 429); };

  /** `about`: what the job works on, when two requests for the same thing can look different. */
  const start = (actor: string, kind: unknown, body: any, about?: string): PageJob<Kind> => {
    if (typeof kind !== 'string' || !Object.hasOwn(kinds, kind)) throw page.refuse('invalid_job', `${page.name} cannot do that.`);
    for (const [id, job] of jobs) if (job.finished !== null && job.finished < Date.now() - KEEP_MS) jobs.delete(id);
    // The page asks again when it is opened a second time; the same request is not paid for twice.
    const same = JSON.stringify([kind, about ?? body]);
    const already = running().find((job) => job.same === same);
    if (already) return view(already);
    room();
    const job: Kept<Kind> = { id: randomUUID(), kind: kind as Kind, status: 'running', stage: '', started: Date.now(), finished: null, same };
    jobs.set(job.id, job);
    void kinds[job.kind](actor, body, (stage, early) => { job.stage = stage; if (early !== undefined) job.early = early; })
      .then((result) => { job.status = 'done'; job.result = result; }, (error) => { job.status = 'failed'; job.error = page.problem(error); })
      .finally(() => { job.finished = Date.now(); });
    return view(job);
  };
  const look = (id: string): PageJob<Kind> => {
    const job = jobs.get(id);
    if (!job) throw page.refuse('job_lost', 'The site restarted while this was running, so it has to be started again.', 404);
    return view(job);
  };
  /** The job that works on something right now. */
  const working = (kind: Kind, about: string) => { const job = running().find((item) => item.same === JSON.stringify([kind, about])); return job ? view(job) : null; };
  return { start, look, working, room };
}
