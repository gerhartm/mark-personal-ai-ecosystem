import { useEffect, useState } from 'react';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { Eyebrow } from './Desk';

type Row = { key: string; row: number; title: string; names: string | null; source_id: string | null };
type Item = {
  key: string;
  title: string;
  held: boolean;
  status: 'fetching' | 'queued' | 'imported' | 'ticked' | 'failed';
  sent_at: string;
  source_id?: string;
  ticked_at?: string;
  error?: string;
};
type Feed = {
  connected: boolean;
  service_account: string | null;
  sheet: { configured: boolean; tab?: string };
  batch: number;
  job: { status: 'running' | 'done'; keys: string[]; started_at: string } | null;
  items: Item[];
  error: string | null;
  overview: null | {
    rows: number; ready: number; held: number; on_site: number; sent: number; added: number; not_done: number; no_file: number; repeat: number; skipped: number;
    next: Row[]; ready_rows: Row[]; held_rows: Row[]; on_site_rows: Row[]; skipped_rows: Row[];
  };
};

const STATUS: Record<Item['status'], string> = {
  fetching: 'Fetching the transcript',
  queued: 'Importing',
  imported: 'Imported; marking YES in the sheet',
  ticked: 'On the site and marked YES',
  failed: 'Failed',
};
const PATH = '/feed';

/**
 * Transcript feed: sends finished episodes from the Podcast sheet to the site,
 * holds the ones whose names need checking, and marks each sent row YES.
 */
export function TranscriptFeedPanel() {
  const [polling, setPolling] = useState(false);
  const feed = useQuery<Feed>(PATH, [], polling ? 10_000 : 0);
  const [sheet, setSheet] = useState('');
  const [confirm, setConfirm] = useState<null | 'send' | 'tick'>(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const data = feed.data;
  const active = Boolean(data && (data.job?.status === 'running' || data.items.some((item) => item.status === 'fetching' || item.status === 'queued' || item.status === 'imported')));
  useEffect(() => setPolling(active), [active]);
  if (!data) return null;

  const call = async (path: string, init: RequestInit, done: (result: any) => string) => {
    setSending(true);
    setMessage(null);
    try {
      const result = await api(path, init);
      setMessage({ text: done(result) });
      setConfirm(null);
      invalidate(PATH);
      feed.refetch();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'That did not work.', error: true });
    } finally {
      setSending(false);
    }
  };
  const refresh = () => call(`${PATH}?refresh=1`, {}, () => 'Read the sheet again.');
  const skip = (row: Row, value: boolean) => call(`${PATH}/skip`, { method: 'POST', body: JSON.stringify({ key: row.key, skip: value }) },
    () => value ? `Skipped “${row.title}”. It stays off the site until you undo it.` : `“${row.title}” can be sent again.`);
  const skipButton = (row: Row) => (
    <button type="button" className="ml-2 font-mono text-[11px] text-dim underline underline-offset-2 hover:text-foreground disabled:opacity-50" disabled={sending}
      onClick={() => skip(row, true)} aria-label={`Skip ${row.title}`}>Skip</button>
  );
  const overview = data.overview;
  const nextCount = overview ? Math.min(data.batch, overview.ready) : 0;

  return (
    <section className="mt-6 rounded-[7px] border-2 border-[var(--line-strong)] bg-[var(--panel)] p-4" data-testid="transcript-feed">
      <Eyebrow>Transcript feed</Eyebrow>
      <p className="mb-3 max-w-[72ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Sends finished episodes from your Podcast sheet to the site, {data.batch} at a time, and marks each one YES in the Added to Satoshi column once it is a source. Episodes the site already has are skipped, and episodes whose Names column asks for a check wait until you send them yourself. Claims are pulled out with the model set for Claim extraction above.
      </p>

      {!data.connected ? (
        <p className="font-mono text-[11.5px] text-[var(--accent-text)]">Not connected: no Google service account key is installed on the server. The runbook's "Transcript feed" section has the steps.</p>
      ) : (
        <p className="mb-3 font-mono text-[11px] text-dim">
          Reads the sheet as <span className="text-foreground">{data.service_account}</span>. Share the sheet with it as an editor, and the folders holding the transcripts as a viewer.
        </p>
      )}

      {data.connected && !data.sheet.configured ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void call(`${PATH}/settings`, { method: 'PUT', body: JSON.stringify({ sheet }) }, () => 'Sheet saved.'); }}>
          <input aria-label="Podcast sheet link" className="min-w-[320px] flex-1 rounded-md border border-[var(--line-strong)] bg-[var(--panel)] px-2 py-1 font-mono text-[11.5px] text-foreground" placeholder="Paste the link to the Podcast sheet" value={sheet} onChange={(event) => setSheet(event.target.value)} />
          <button type="submit" className="desk-button secondary" disabled={!sheet.trim() || sending}>Save</button>
        </form>
      ) : null}

      {data.error ? <p role="alert" className="font-mono text-[11.5px] text-[var(--danger-text)]">{data.error}</p> : null}

      {overview ? (
        <div className="space-y-3">
          <p className="font-mono text-[11px] leading-relaxed text-muted-foreground" data-testid="feed-counts">
            {plural(overview.ready, 'episode')} ready to send · {overview.held} with names to check · {overview.on_site} already on the site · {overview.sent} sent · {overview.added} marked YES
            {overview.not_done ? ` · ${overview.not_done} not finished` : ''}{overview.no_file ? ` · ${overview.no_file} without a transcript link` : ''}{overview.repeat ? ` · ${plural(overview.repeat, 'repeated row')}` : ''}{overview.skipped ? ` · ${overview.skipped} skipped` : ''}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {confirm === 'send' ? (
              <>
                <span className="font-mono text-[11.5px] text-foreground">Send {plural(nextCount, 'episode')} to the site?</span>
                <button type="button" className="desk-button" disabled={sending} onClick={() => call(`${PATH}/send`, { method: 'POST', body: JSON.stringify({ count: nextCount }) }, (result) => `Sending ${plural(result.count, 'episode')}.`)}>Send</button>
                <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
              </>
            ) : (
              <button type="button" className="desk-button" disabled={!nextCount || sending || data.job?.status === 'running'} onClick={() => setConfirm('send')}>
                {data.job?.status === 'running' ? 'Sending' : `Send the next ${nextCount || data.batch}`}
              </button>
            )}
            <button type="button" className="desk-button secondary" disabled={sending} onClick={refresh}>Read the sheet again</button>
          </div>

          {overview.ready_rows.length ? (
            <details>
              <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Ready to send ({overview.ready_rows.length}; the first {nextCount} go next)</summary>
              <p className="mt-2 font-mono text-[10.5px] text-dim">Skip an episode to keep it off the site. Skipping changes nothing in the sheet and can be undone below.</p>
              <ol className="mt-2 space-y-1 font-serif text-[13px] text-muted-foreground" data-testid="feed-ready">
                {overview.ready_rows.map((row, index) => (
                  <li key={row.key}>
                    Row {row.row}: {row.title}
                    {index < nextCount ? <span className="ml-2 font-mono text-[10.5px] text-[var(--sage)]">next</span> : null}
                    {skipButton(row)}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}

          {overview.held_rows.length ? (
            <details open>
              <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Names to check ({overview.held_rows.length})</summary>
              <ul className="mt-2 space-y-2">
                {overview.held_rows.map((row) => (
                  <li key={row.key} className="font-serif text-[13px] leading-relaxed">
                    <span className="block text-foreground">Row {row.row}: {row.title}</span>
                    <span className="block font-mono text-[11px] text-dim">{row.names}</span>
                    <button type="button" className="mt-1 font-mono text-[11px] text-[var(--accent-text)] underline underline-offset-2 disabled:opacity-50" disabled={sending || data.job?.status === 'running'}
                      onClick={() => call(`${PATH}/send`, { method: 'POST', body: JSON.stringify({ keys: [row.key] }) }, () => `Sending “${row.title}”.`)}>
                      Send anyway
                    </button>
                    {skipButton(row)}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {overview.skipped_rows.length ? (
            <details>
              <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Skipped ({overview.skipped_rows.length})</summary>
              <ol className="mt-2 space-y-1 font-serif text-[13px] text-muted-foreground" data-testid="feed-skipped">
                {overview.skipped_rows.map((row) => (
                  <li key={row.key}>
                    Row {row.row}: {row.title}
                    <button type="button" className="ml-2 font-mono text-[11px] text-[var(--accent-text)] underline underline-offset-2 disabled:opacity-50" disabled={sending}
                      onClick={() => skip(row, false)} aria-label={`Undo skipping ${row.title}`}>Undo</button>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}

          {overview.on_site_rows.length ? (
            <details>
              <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Already on the site but not marked YES ({overview.on_site_rows.length})</summary>
              <ol className="mt-2 space-y-1 font-serif text-[13px] text-muted-foreground">
                {overview.on_site_rows.map((row) => <li key={row.key}>Row {row.row}: {row.title}</li>)}
              </ol>
              {confirm === 'tick' ? (
                <span className="mt-2 flex items-center gap-2">
                  <span className="font-mono text-[11.5px] text-foreground">Mark {plural(overview.on_site_rows.length, 'row')} YES in the sheet?</span>
                  <button type="button" className="desk-button" disabled={sending} onClick={() => call(`${PATH}/tick-on-site`, { method: 'POST', body: '{}' }, (result) => `Marked ${plural(result.ticked, 'row')} YES.`)}>Mark YES</button>
                  <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
                </span>
              ) : (
                <button type="button" className="desk-button secondary mt-2" disabled={sending} onClick={() => setConfirm('tick')}>Mark these YES in the sheet</button>
              )}
            </details>
          ) : null}
        </div>
      ) : null}

      {message ? <p className={`mt-2 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}

      {data.items.length ? (
        <details className="mt-3" open={active}>
          <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Sent from the sheet ({data.items.length} most recent)</summary>
          <ul className="mt-2 space-y-1.5" data-testid="feed-items">
            {data.items.map((item) => (
              <li key={`${item.key}:${item.sent_at}`} className="font-serif text-[13px] leading-relaxed">
                <span className="text-foreground">{item.title}</span>
                <span className={`block font-mono text-[10.5px] ${item.status === 'failed' ? 'text-[var(--danger-text)]' : 'text-dim'}`}>
                  {STATUS[item.status]}{item.error ? `: ${item.error}` : ''} · sent {formatDate(item.sent_at)}{item.held ? ' · names to check' : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
