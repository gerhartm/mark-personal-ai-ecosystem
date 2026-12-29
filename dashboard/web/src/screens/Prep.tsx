import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, LoadingRows, ViewHead } from '../components/Desk';
import { api, invalidate, useQuery } from '../lib/api';
import { planChanged, type Job, type Outside, type Piece, type Research, type Settings, type Setup } from '../lib/prep';
import { PrepBlog } from './PrepBlog';
import { PrepBrief } from './PrepBrief';
import { PrepDrafts } from './PrepDrafts';
import { PrepPoints } from './PrepPoints';
import { PrepSetup } from './PrepSetup';
import './prep.css';

/** What the set-up page holds, kept in this browser so that leaving it, a refresh or going back from a draft loses nothing. */
export type Kept = {
  settings: Settings;
  /** What was found for a question, and which question that was. */
  found: { question: string; research: Research } | null;
  outside: Outside[];
};
const STORE = 'intel-desk:prep';
const START: Kept = {
  settings: { question: '', topic: null, format: 'x', audience: 'payments', audience_note: '', tones: ['spicy', 'serious'], goal: 'conversation', length: 'medium' },
  found: null, outside: [],
};
function readKept(): Kept {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    return saved?.settings ? { ...START, ...saved, settings: { ...START.settings, ...saved.settings } } : START;
  } catch { return START; }
}
/** The choices made last, for what is planned from another page. */
export const keptSettings = () => readKept().settings;
function useKept() {
  const [kept, setKept] = useState<Kept>(readKept);
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(kept)); } catch { /* the page still works for this visit */ } }, [kept]);
  return [kept, setKept] as const;
}

/** Follows a job until it is done. A few missed answers in a row are waited out; an unknown job is a lost one. */
export function useJob(id: string | null, finished: (job: Job) => void) {
  const [job, setJob] = useState<Job | null>(null);
  const done = useRef(finished);
  done.current = finished;
  useEffect(() => {
    setJob(null);
    if (!id) return;
    let live = true;
    let timer = 0;
    let missed = 0;
    const end = (last: Job) => { setJob(last); done.current(last); };
    const look = async () => {
      try {
        const next = await api<Job>(`/prep/jobs/${encodeURIComponent(id)}`);
        if (!live) return;
        missed = 0;
        if (next.status !== 'running') return end(next);
        setJob(next);
      } catch (error) {
        if (!live) return;
        const lost = (error as { status?: number }).status === 404;
        if (lost || ++missed > 5) return end({ id, kind: '', status: 'failed', stage: '', seconds: 0, error: { code: 'job_lost', message: lost ? (error as Error).message : 'The site could not be reached. Check your connection and try again.' } });
      }
      timer = window.setTimeout(look, 1_200);
    };
    void look();
    return () => { live = false; window.clearTimeout(timer); };
  }, [id]);
  return job;
}

export const startJob = (kind: string, body: Record<string, unknown>) => api<Job>('/prep/jobs', { method: 'POST', body: JSON.stringify({ kind, ...body }) });

/** What a finished piece can ask for: a change, one more post, a draft in another format, or a blog post's outline and sections. */
export type Act = (kind: 'change' | 'another' | 'convert' | 'outline' | 'sections', body: Record<string, unknown>) => void;

/**
 * Prep: from a question to its answer and posts built on it, to talking points
 * for a meeting, or to a blog post, all from the research. The address holds
 * what is open: a saved piece, its revision, and the job that is running, so a
 * refresh or the back button lands in the same place.
 */
export function Prep() {
  const [params, setParams] = useSearchParams();
  const setup = useQuery<Setup>('/prep/setup');
  const [kept, setKept] = useKept();
  const [failure, setFailure] = useState('');
  /** What was started last, so that a piece says what went wrong where it was asked for. */
  const [started, setStarted] = useState('');
  const savedId = params.get('saved');
  const jobId = params.get('job');
  const revision = params.get('revision');
  const saved = useQuery<any>(savedId ? `/workflows/${encodeURIComponent(savedId)}` : null);

  const job = useJob(jobId, (finished) => {
    if (finished.status === 'failed') {
      setFailure(finished.error?.message ?? 'That did not work. Try again.');
      setParams((current) => { const next = new URLSearchParams(current); next.delete('job'); return next; }, { replace: true });
      return;
    }
    const { id } = finished.result as { id: string };
    invalidate('/workflows');
    planChanged();
    if (id === savedId) saved.refetch();
    // Another piece that came out of the one that is open is a page to go back from, so the finished job leaves
    // the address of that one first; everything else replaces what was there.
    const from = savedId && id !== savedId;
    if (from) setParams({ saved: savedId }, { replace: true });
    setParams({ saved: id }, { replace: !from });
    if (id !== savedId) window.scrollTo({ top: 0 });
  });
  const start = useCallback(async (kind: string, body: Record<string, unknown>) => {
    setFailure('');
    setStarted(kind);
    try {
      const { id } = await startJob(kind, body);
      setParams((current) => { const next = new URLSearchParams(current); for (const name of ['topic', 'from']) next.delete(name); next.set('job', id); return next; }, { replace: true });
    } catch (error) { setFailure(error instanceof Error ? error.message : 'That did not work. Try again.'); }
  }, [setParams]);

  // A card of the plan leads to one draft of a piece; the page can only go there once the piece is on it.
  const shown = saved.data ? savedId : null;
  useEffect(() => { if (shown && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' }); }, [shown]);

  if (setup.error) return <ErrorState error={setup.error} retry={setup.refetch} />;
  if (!setup.data) return <LoadingRows rows={4} />;

  if (savedId) {
    if (saved.error) return <ErrorState error={saved.error} retry={saved.refetch} />;
    if (!saved.data) return <LoadingRows rows={4} />;
    const versions: any[] = saved.data.revisions ?? [];
    const chosen = (revision !== null && versions.find((item) => item.revision === Number(revision))) || versions[0];
    const result = chosen?.result;
    if (!result || chosen.kind !== 'prep') return <section><ViewHead title="Prep" /><p className="prep-note">This is not a Prep piece. <Link to="/saved">Open Saved work</Link></p></section>;
    if (result.version !== 2) return <PrepBrief result={result} query={saved} question={String(chosen.input?.topic ?? saved.data.draft?.focus ?? '')} />;
    const piece = result as Piece;
    /** Back to the set-up page with this piece's choices, claims and outside facts. */
    const settings = () => {
      setKept({
        // Only a blog post has a length, so what was picked for one stays.
        settings: { ...kept.settings, ...piece.settings }, outside: piece.outside,
        found: piece.connections.length ? { question: piece.settings.question, research: { coverage: piece.coverage ?? { text: '', missing: null, names: [] }, connections: piece.connections, model: '' } } : null,
      });
      setFailure('');
      setParams({});
      window.scrollTo({ top: 0 });
    };
    const again = () => { invalidate('/workflows'); planChanged(); saved.refetch(); };
    const props = {
      piece, setup: setup.data, query: saved, job, failure: started === 'write' ? '' : failure, nextFailure: started === 'write' ? failure : '', back: settings,
      act: ((kind, body) => void start(kind, { id: piece.id, revision: piece.revision, ...body })) as Act,
      /** A piece of its own: on a harder question, which gets its own claims, or in a format that holds more, on the same ones. */
      next: (change: Partial<Settings>) => void start('write', {
        settings: { ...piece.settings, ...change }, ...(change.question ? {} : { connections: piece.connections, coverage: piece.coverage, outside: piece.outside }),
      }),
      swap: async (hook: string, opening: number) => {
        await api('/prep/opening', { method: 'PUT', body: JSON.stringify({ id: piece.id, revision: piece.revision, hook, opening }) });
        again();
        setParams({ saved: piece.id }, { replace: true });
      },
      saveText: async (hook: string, post: number, text: string) => {
        await api('/prep/text', { method: 'PUT', body: JSON.stringify({ id: piece.id, revision: piece.revision, hook, post, text }) });
        again();
        setParams({ saved: piece.id }, { replace: true });
      },
    };
    if (piece.blog) {
      return <PrepBlog key={piece.id} {...props} latest={piece.revision === versions[0].revision}
        arrange={async (change) => { await api('/prep/outline', { method: 'PUT', body: JSON.stringify({ id: piece.id, ...change }) }); again(); }}
        saveSection={async (section, text) => { await api('/prep/section', { method: 'PUT', body: JSON.stringify({ id: piece.id, section, text }) }); again(); }} />;
    }
    return piece.format === 'points' ? <PrepPoints key={piece.id} {...props} /> : <PrepDrafts key={piece.id} {...props} />;
  }
  if (jobId) return <Writing question={kept.settings.question} job={job} takes={setup.data.formats.find((format) => format.id === kept.settings.format)?.takes ?? 'about a minute'} />;
  return <PrepSetup setup={setup.data} refreshSetup={setup.refetch} kept={kept} setKept={setKept} failure={failure} start={start} />;
}

/** While a new piece is being written. */
function Writing({ question, job, takes }: { question: string; job: Job | null; takes: string }) {
  return (
    <section className="prep" data-testid="prep-writing">
      <ViewHead title="Prep">{question}</ViewHead>
      <div className="prep-working" role="status">
        <span className="prep-pulse" aria-hidden="true" />
        <div>
          <p className="prep-working-stage">{job?.stage || 'Starting'}…</p>
          <p className="prep-mono">{job ? `${job.seconds} s · ` : ''}takes {takes}. You can leave this page: the result is kept in <Link to="/saved">Saved work</Link>.</p>
        </div>
      </div>
    </section>
  );
}
