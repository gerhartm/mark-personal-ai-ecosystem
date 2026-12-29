import { useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Work with an AI that a page starts and then asks about (page-jobs.ts on the server). early: a part of the result it can show already. */
export type Job = { id: string; kind: string; status: 'running' | 'done' | 'failed'; stage: string; seconds: number; early?: any; result?: any; error?: { code: string; message: string } };

/** Follows a job until it is done. A few missed answers in a row are waited out; an unknown job is a lost one. `at`: which page's jobs. */
export function useJob(id: string | null, finished: (job: Job) => void, at = '/prep/jobs') {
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
        const next = await api<Job>(`${at}/${encodeURIComponent(id)}`);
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
  }, [id, at]);
  return job;
}
