/**
 * Prep's work with an AI, run in the background (26 December 2026). A draft
 * takes a minute and sometimes two; how such a job runs is in page-jobs.ts.
 */
import { changeOutline, writeOutline, writeSections } from './prep-blog.js';
import { pageJobs, type PageJob, type Stage } from './page-jobs.js';
import { problemOf } from './prep-piece.js';
import { draftIdea, writeBatch } from './prep-plan.js';
import { findConnections, findOutside } from './prep-research.js';
import { PrepError, prepSettings } from './prep-settings.js';
import { anotherPost, changePiece, convertDraft, writePiece } from './prep-write.js';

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
  write: async (actor: string, body: any, stage: Stage) => saved(await (body?.settings?.format === 'blog' ? writeOutline : writePiece)(actor, body, stage)),
  change: async (actor: string, body: any, stage: Stage) => saved(await changePiece(actor, body, stage)),
  another: async (actor: string, body: any, stage: Stage) => saved(await anotherPost(actor, body, stage)),
  convert: async (actor: string, body: any, stage: Stage) => saved(await convertDraft(actor, body, stage)),
  outline: async (actor: string, body: any, stage: Stage) => saved(await changeOutline(actor, body, stage)),
  sections: async (actor: string, body: any, stage: Stage) => saved(await writeSections(actor, body, stage)),
  idea: async (actor: string, body: any, stage: Stage) => draftIdea(actor, body, stage),
  batch: async (actor: string, body: any, stage: Stage) => writeBatch(actor, body, stage),
};
export type PrepJobKind = keyof typeof KINDS;

export type PrepJob = PageJob<PrepJobKind>;

const jobs = pageJobs<PrepJobKind>(KINDS, { name: 'Prep', refuse: (code, message, status) => new PrepError(code, message, status), problem: problemOf });
export const startPrepJob = (actor: string, kind: unknown, body: any): PrepJob => jobs.start(actor, kind, body);
export const prepJob = jobs.look;
