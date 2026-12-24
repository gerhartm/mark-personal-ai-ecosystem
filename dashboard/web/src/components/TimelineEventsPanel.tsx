import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { Eyebrow } from './Desk';

type Listed = { id: string; title: string; date: string | null; precision: string | null; sources: number };
type EventsStatus = {
  status: 'idle' | 'queued' | 'running' | 'ready' | 'failed';
  mode?: 'list' | 'all' | 'auto';
  updated_at?: string;
  progress?: { done: number; total: number; reading: string[]; comparing: number };
  read?: number;
  found?: number;
  failures?: Array<{ source_id: string; title: string; reason: string }>;
  stopped?: boolean;
  stopped_by?: 'silence' | 'mark';
  stopping?: boolean;
  spent?: { calls: number; dollars: number | null };
  error?: string;
  live: { on: boolean; at: string | null };
  model: string | null;
  sources: { total: number; read: number; imported: number; waiting: number; changed: number; older: number; partly: number };
  events: { total: number; dated: number; several: number; known: number; unfiled: number };
  remaining: number;
  estimate: number;
  undated: Listed[];
  hidden: Listed[];
  check: Array<Listed & { known: string | null; others: string[] }>;
};

const dollars = (value: number) => (value < 0.01 ? 'less than a cent' : value < 1 ? `${Math.round(value * 100)} cents` : `$${value.toFixed(2)}`);

/**
 * Reads the sources for what happened, and puts the result on the Timeline.
 * Nothing found here shows there until Mark says so; the imported dates stay
 * stored, so he can always go back to them.
 */
export function TimelineEventsPanel({ dirty }: { dirty: boolean }) {
  const [refreshMs, setRefreshMs] = useState(30_000);
  const status = useQuery<EventsStatus>('/prompt-controls/timeline/events', [], refreshMs);
  const [sending, setSending] = useState(false);
  const [confirm, setConfirm] = useState<'read' | 'on' | 'off' | null>(null);
  const [error, setError] = useState('');
  const data = status.data;
  const busy = data?.status === 'queued' || data?.status === 'running';
  useEffect(() => setRefreshMs(busy ? 5_000 : 30_000), [busy]);

  const send = async (path: string, body: unknown) => {
    setSending(true);
    setError('');
    try {
      await api(`/prompt-controls/timeline/${path}`, { method: 'POST', body: JSON.stringify(body) });
      for (const prefix of ['/timeline', '/prompt-controls/timeline']) invalidate(prefix);
      setConfirm(null);
      status.refetch();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That did not work.');
    } finally {
      setSending(false);
    }
  };

  const putBack = async (id: string) => {
    setSending(true);
    setError('');
    try {
      await api(`/timeline/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ hidden: false }) });
      for (const prefix of ['/timeline', '/prompt-controls/timeline']) invalidate(prefix);
      status.refetch();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The event was not put back.');
    } finally {
      setSending(false);
    }
  };

  if (!data) return null;
  const { sources, events, live } = data;
  const first = sources.waiting + sources.changed;
  const again = sources.older;
  const toRead = first && again ? `${plural(first, 'source')}, and ${again} again` : first ? `${sources.read ? 'the other ' : ''}${plural(first, 'source')}` : `${plural(again, 'source')} again`;
  const link = 'cursor-pointer text-[var(--accent-text)] underline underline-offset-2 disabled:opacity-50';
  const small = 'font-mono text-[11px] leading-relaxed';
  const ask = (text: string, yes: () => void) => <div className="flex flex-wrap items-center gap-2 rounded-[5px] border border-[var(--line)] px-2.5 py-2">
    <span className={`${small} text-muted-foreground`}>{text}</span>
    <button type="button" className={`${small} text-[var(--accent-text)]`} disabled={sending} onClick={yes}>Confirm</button>
    <button type="button" className={`${small} text-dim`} onClick={() => setConfirm(null)}>Cancel</button>
  </div>;
  return <div className="mt-6 border-t border-[var(--line)] pt-4" data-testid="timeline-events-panel">
    <Eyebrow>Timeline events</Eyebrow>
    <p className="mb-3 max-w-[68ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
      Reads each source for what happened, such as launches, hacks, laws and deals, and works out when from its words and the day it came out. An event told by several sources is one entry with all of them.
      {' '}{live.on ? `The Timeline has shown these events since ${formatDate(live.at)}, and new sources are read as they come in.` : 'The Timeline still shows the dates of the original import.'}
    </p>
    <p className="mb-3 text-[13px] text-foreground" data-testid="timeline-events-counts">
      {sources.read || sources.imported
        ? <>{plural(events.dated, 'event')} with a date, from {sources.read} of {plural(sources.total - sources.imported, 'source')}{sources.imported ? ` and ${plural(sources.imported, 'imported item')}` : ''}. {events.several} {events.several === 1 ? 'is' : 'are'} told by more than one source.{again ? ` ${plural(again, 'source')} ${again === 1 ? 'was' : 'were'} read with earlier instructions.` : ''}</>
        : <>No sources have been read yet.</>}
    </p>

    <div className="flex flex-wrap items-center gap-2">
      {events.total ? <Link className="desk-button secondary no-underline" to={live.on ? '/timeline' : '/timeline?preview=1'}>{live.on ? 'Open the Timeline' : 'Preview'}</Link> : null}
      {confirm === 'read' ? ask(`Read ${toRead}? That should cost about ${dollars(data.estimate)} and take a while in the background.`, () => void send('read', { mode: 'all' }))
        : <button type="button" className="desk-button secondary" disabled={busy || sending || dirty || (!data.remaining && !events.unfiled)} onClick={() => setConfirm('read')}>{busy ? 'Reading' : data.remaining ? `Read ${toRead}` : events.unfiled ? 'Finish comparing' : 'Every source is read'}</button>}
      {events.dated ? confirm === 'on' ? ask('Show these events on the Timeline, for guests too, in place of the imported dates?', () => void send('live', { on: true }))
        : confirm === 'off' ? ask('Go back to the imported dates? The events are kept.', () => void send('live', { on: false }))
        : <button type="button" className={live.on ? 'desk-button secondary' : 'desk-button'} disabled={busy || sending} onClick={() => setConfirm(live.on ? 'off' : 'on')}>{live.on ? 'Go back to the imported dates' : 'Put them on the Timeline'}</button> : null}
    </div>

    {dirty ? <p className={`mt-2 ${small} text-dim`}>Save or discard the instruction changes first.</p> : null}
    {busy ? <p role="status" className={`mt-3 ${small} text-[var(--sage)]`} data-testid="timeline-events-progress">
      {data.status === 'queued' || !data.progress ? 'Starting shortly.' : <>Read {data.progress.done} of {data.progress.total}.{data.progress.reading.length ? ` Now reading: ${data.progress.reading.join('; ')}.` : ' Comparing what was found.'}</>}
      {' '}{data.stopping ? 'Stopping after the ones being read.' : <button type="button" className={link} disabled={sending} onClick={() => void send('stop', {})}>Stop after these</button>}
    </p> : null}
    {data.status === 'ready' && data.updated_at ? <div role="status" className={`mt-3 ${small} text-[var(--sage)]`} data-testid="timeline-events-result">
      <p>{data.mode === 'auto' ? 'New sources, ' : 'Last run, '}{formatDate(data.updated_at)}: read {plural(data.read ?? 0, 'source')} and found {plural(data.found ?? 0, 'event')}{data.spent?.dollars != null ? `, for ${dollars(data.spent.dollars)}` : ''}.{data.stopped ? data.stopped_by === 'mark' ? ' You stopped it before the rest.' : ' It ended after the AI gave no answer twice in a row; run it again to go on.' : ''}</p>
      {data.failures?.length ? <div className="mt-2 text-[var(--danger-text)]"><p>{plural(data.failures.length, 'source')} could not be read. The next run tries again:</p><ul className="mt-1 space-y-0.5">{data.failures.map((failure) => <li key={failure.source_id}>{failure.title}: {failure.reason}</li>)}</ul></div> : null}
    </div> : null}
    {data.error ? <p role="alert" className={`mt-3 ${small} text-[var(--danger-text)]`}>{data.error}</p> : null}
    {error ? <p role="alert" className={`mt-3 ${small} text-[var(--danger-text)]`}>{error}</p> : null}

    {data.check.length ? <details className="mt-4 rounded-[5px] border border-[var(--line)] px-3.5 py-2.5" data-testid="timeline-events-check">
      <summary className="cursor-pointer text-[12.5px] text-foreground">Dates that disagree ({data.check.length})</summary>
      <ul className="mt-2 space-y-1.5 text-[12.5px] text-muted-foreground">{data.check.map((event) => <li key={event.id}>{event.title}: {formatDate(event.date)}{event.others.length ? `, but another source gives ${[...new Set(event.others)].map((date) => formatDate(date)).join(' or ')}` : ''}{event.known ? `, and the AI knows it as ${formatDate(event.known)}` : ''}.</li>)}</ul>
    </details> : null}
    {data.undated.length ? <details className="mt-2 rounded-[5px] border border-[var(--line)] px-3.5 py-2.5" data-testid="timeline-events-undated">
      <summary className="cursor-pointer text-[12.5px] text-foreground">Happened, but no source says when ({events.total - events.dated})</summary>
      <p className="mt-2 text-[12.5px] text-muted-foreground">These are not on the Timeline.</p>
      <ul className="mt-1.5 space-y-1.5 text-[12.5px] text-muted-foreground">{data.undated.map((event) => <li key={event.id}>{event.title}</li>)}</ul>
    </details> : null}
    {data.hidden.length ? <details className="mt-2 rounded-[5px] border border-[var(--line)] px-3.5 py-2.5" data-testid="timeline-events-hidden">
      <summary className="cursor-pointer text-[12.5px] text-foreground">Taken off the Timeline by you ({data.hidden.length})</summary>
      <ul className="mt-2 space-y-1.5 text-[12.5px] text-muted-foreground">{data.hidden.map((event) => <li key={event.id}>{event.title} <button type="button" className={`${link} ${small}`} disabled={sending} onClick={() => void putBack(event.id)}>Put back</button></li>)}</ul>
    </details> : null}
  </div>;
}
