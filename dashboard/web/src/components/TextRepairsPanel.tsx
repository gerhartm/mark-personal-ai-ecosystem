import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';

type Repair = {
  id: string;
  kind: 'explanation' | 'quote';
  event_id: string;
  source_id: string;
  source_title: string;
  claim: string;
  before: string;
  after: string;
  ready: boolean;
  reason?: string;
};
type RepairsStatus = {
  repairs: Repair[];
  counts: { explanation: number; quote: number; blocked: number };
  last: { at: string; changes: number } | null;
};

const start = (text: string, length = 220) => (text.length > length ? `${text.slice(0, length).trimEnd()}…` : text);
const end = (text: string, length = 160) => (text.length > length ? `…${text.slice(-length).trimStart()}` : text);

/**
 * Stored text repairs: old explanation copies replaced with the claim's
 * reviewed explanation, and quotes that run into a source's details cut where
 * the details begin. The list is always current; the last repair can be undone.
 */
export function TextRepairsPanel() {
  const status = useQuery<RepairsStatus>('/prompt-controls/repairs');
  const [confirm, setConfirm] = useState<'apply' | 'undo' | null>(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const data = status.data;

  const post = async (path: string, body: object, done: (result: any) => string) => {
    setSending(true);
    setMessage(null);
    try {
      const result = await api<any>(path, { method: 'POST', body: JSON.stringify(body) });
      setMessage({ text: done(result) });
      setConfirm(null);
      for (const prefix of ['/topics', '/timeline', '/sources', '/events', '/prompt-controls/names']) invalidate(prefix);
      status.refetch();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'That did not work. Nothing was changed.', error: true });
    } finally {
      setSending(false);
    }
  };

  if (!data) return null;
  const ready = data.repairs.filter((repair) => repair.ready);
  const blocked = data.repairs.filter((repair) => !repair.ready);
  const found = [
    data.counts.explanation ? plural(data.counts.explanation, 'old explanation copy', 'old explanation copies') : '',
    data.counts.quote ? `${plural(data.counts.quote, 'quote')} that ${data.counts.quote === 1 ? 'runs' : 'run'} into a source's details` : '',
  ].filter(Boolean).join(' and ');

  return (
    <div className="mt-6 border-t border-[var(--line)] pt-4" data-testid="repairs-panel">
      <p className="mb-3 max-w-[68ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Stored text: finds text the site stored in an old or faulty shape and puts it right. An old explanation copy, the claim followed by "Source evidence:" and its raw quote as stored before 21 September 2026, is replaced with the claim's reviewed explanation, which topic pages and the timeline already show. A quote that runs past its transcript into the source's details (channel, upload time, description) is cut where the details begin; what is left is exactly as the source has it. The last repair can be undone.
      </p>
      <p className="font-mono text-[11px] leading-relaxed text-[var(--sage)]" data-testid="repairs-summary">
        {ready.length ? `Found ${found}.` : 'No stored text needs repair.'}
      </p>
      {blocked.length ? (
        <p className="mt-1 font-mono text-[11px] leading-relaxed text-dim">
          {plural(blocked.length, 'claim')} can't be repaired here: {[...new Set(blocked.map((repair) => repair.reason))].join(' ')}
        </p>
      ) : null}

      {data.repairs.length ? (
        <details className="mt-3" data-testid="repairs-list">
          <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Show {data.repairs.length === 1 ? 'it' : `all ${data.repairs.length}`}</summary>
          <ul className="mt-2 space-y-2">
            {data.repairs.map((repair) => (
              <li key={repair.id} className="rounded-[5px] border border-[var(--line)] px-3 py-2.5" data-testid="repair-item">
                <p className="font-mono text-[11px] text-dim">
                  {repair.kind === 'explanation' ? 'Old explanation copy' : 'Quote runs into source details'} · {repair.source_title} ·{' '}
                  <Link className="text-[var(--accent-text)] underline-offset-2 hover:underline" to={`/sources/${encodeURIComponent(repair.source_id)}`}>Open the source</Link>
                </p>
                <p className="mt-1 font-serif text-[14px] leading-relaxed text-foreground">{repair.claim}</p>
                {repair.kind === 'explanation' ? (
                  <div className="mt-1 font-serif text-[13px] leading-relaxed text-muted-foreground">
                    <p><span className="font-mono text-[11px] text-dim">Now: </span>{start(repair.before)}</p>
                    {repair.ready ? <p className="mt-0.5"><span className="font-mono text-[11px] text-dim">Becomes: </span>{start(repair.after)}</p> : null}
                  </div>
                ) : (
                  <div className="mt-1 font-serif text-[13px] leading-relaxed text-muted-foreground">
                    <p><span className="font-mono text-[11px] text-dim">Keeps: </span>{end(repair.after)}</p>
                    <p className="mt-0.5"><span className="font-mono text-[11px] text-dim">Cuts: </span><del className="text-[var(--danger-text)]">{start(repair.before.slice(repair.after.length).trim(), 160)}</del></p>
                  </div>
                )}
                {!repair.ready ? <p className="mt-1 font-mono text-[11px] text-[var(--danger-text)]">{repair.reason}</p> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {ready.length ? (
          confirm === 'apply' ? (
            <span className="flex flex-wrap items-center gap-2 rounded-[5px] border border-[var(--line)] px-2.5 py-2">
              <span className="font-mono text-[11px] text-muted-foreground">Repair {plural(ready.length, 'stored text')}? Topic pages and the timeline already show the explanations, and you can undo it.</span>
              <button type="button" className="font-mono text-[11px] text-[var(--accent-text)]" disabled={sending}
                onClick={() => post('/prompt-controls/repairs/apply', { accept: ready.map((repair) => repair.id) },
                  (result) => `Repaired ${plural(result.repaired, 'stored text')}.${result.skipped ? ` ${plural(result.skipped, 'repair')} no longer needed.` : ''}`)}>Confirm</button>
              <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className="desk-button secondary" disabled={sending} onClick={() => setConfirm('apply')}>Repair {plural(ready.length, 'stored text')}</button>
          )
        ) : null}
        {data.last ? (
          confirm === 'undo' ? (
            <span className="flex flex-wrap items-center gap-2 rounded-[5px] border border-[var(--line)] px-2.5 py-2">
              <span className="font-mono text-[11px] text-muted-foreground">Put back the text from before the last repair? A text changed since keeps its newer wording.</span>
              <button type="button" className="font-mono text-[11px] text-[var(--accent-text)]" disabled={sending}
                onClick={() => post('/prompt-controls/repairs/undo', {}, (result) => `Put back ${plural(result.restored, 'stored text')}.${result.skipped ? ` ${plural(result.skipped, 'text')} changed since and kept the newer wording.` : ''}`)}>Confirm</button>
              <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
            </span>
          ) : (
            <button type="button" className="font-mono text-[11px] text-[var(--accent-text)] underline-offset-2 hover:underline" onClick={() => setConfirm('undo')}>
              Undo the last repair ({plural(data.last.changes, 'stored text')}, {formatDate(data.last.at)})
            </button>
          )
        ) : null}
      </div>
      {message ? <p className={`mt-3 font-mono text-[11px] leading-relaxed ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}
    </div>
  );
}
