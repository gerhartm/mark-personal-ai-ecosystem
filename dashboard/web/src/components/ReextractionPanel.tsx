import { useEffect, useState } from 'react';
import { api, invalidate, useQuery } from '../lib/api';
import { categoryLabel, formatDate, plural } from '../lib/desk';
import { Eyebrow } from './Desk';

type Route = { via: 'openai' | 'hermes'; model: string; reasoning: string };
type SourceStatus = 'queued' | 'reading' | 'ready' | 'failed' | 'empty' | 'switched' | 'kept' | 'changed' | 'undone';
type SourceRow = { source_id: string; title: string; status: SourceStatus; old_claims: number; new_claims: number; parts: number; done: number; error?: string };
type Run = {
  id: string;
  status: 'running' | 'paused' | 'ready' | 'switched' | 'undone' | 'discarded';
  route: Route;
  started_at: string;
  finished_at?: string;
  message?: string;
  calls: number;
  switched?: { at: string; by: string; sources: number; replaced: number; added: number };
  undone?: { at: string; by: string; sources: number };
};
type Status = {
  key: boolean;
  route: Route;
  since: string | null;
  scope: null | { sources: number; claims: number; parts: number; cost: number | null; minutes: number | null; trials: number };
  run: Run | null;
  progress: null | { sources: number; finished: number; failed: number; parts: number; done: number; new_claims: number; old_claims: number; cost: number | null; projected_cost: number | null; minutes_left: number | null };
  sources: SourceRow[];
  preview: null | { sources: number; old_claims: number; new_claims: number; old_unnamed: number; new_unnamed: number; categories: Array<{ category: string; before: number; after: number }> };
  topics: { filing_held: boolean; rebuilt_since_switch: boolean };
};
type Claim = { claim: string; headline: string | null; quote: string | null; category: string | null; part?: number };
type Compare = { title: string; old: Claim[]; new: Claim[]; failures: Array<{ part: number; error: string }> };

const PATH = '/prompt-controls/extraction/reextract';
const STATUS: Record<SourceStatus, string> = {
  queued: 'Waiting', reading: 'Reading', ready: 'Ready', failed: 'Failed', empty: 'No claims found',
  switched: 'Switched', kept: 'Kept as it was', changed: 'Changed since it was read', undone: 'Switched back',
};
const money = (value: number | null | undefined) => (value == null ? null : `$${value < 10 ? value.toFixed(2) : Math.round(value).toLocaleString('en')}`);
const duration = (minutes: number | null | undefined) => {
  if (minutes == null) return null;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round(minutes % 60);
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
};
const when = (value?: string | null) => (value ? `${formatDate(value)}, ${value.slice(11, 16)} UTC` : '');
const excerpt = (text: string | null | undefined, length = 220) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length).trimEnd()}…` : value;
};
const link = 'font-mono text-[11px] text-[var(--accent-text)] underline underline-offset-2 disabled:opacity-50';

function ClaimList({ claims }: { claims: Claim[] }) {
  return (
    <ol className="mt-2 space-y-2">
      {claims.map((claim, index) => (
        <li key={index} className="font-serif text-[13px] leading-relaxed">
          {claim.headline ? <span className="block font-medium text-foreground">{claim.headline}</span> : null}
          <span className="block text-muted-foreground">{claim.claim}</span>
          <span className="block font-mono text-[10.5px] text-dim">{claim.part ? `Part ${claim.part} · ` : ''}{categoryLabel(claim.category)}</span>
          {claim.quote ? <span className="block text-[12px] text-dim">“{excerpt(claim.quote)}”</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** One source's claims now and after the switch, loaded when opened. */
function CompareClaims({ sourceId }: { sourceId: string }) {
  const compare = useQuery<Compare>(`${PATH}/source/${encodeURIComponent(sourceId)}`, [sourceId]);
  if (compare.error) return <p role="alert" className="mt-2 font-mono text-[11px] text-[var(--danger-text)]">{compare.error.message}</p>;
  if (!compare.data) return <p className="mt-2 font-mono text-[11px] text-dim">Loading the claims.</p>;
  const data = compare.data;
  return (
    <div className="mt-2 grid gap-3 lg:grid-cols-2" data-testid="reextract-compare">
      <div>
        <p className="font-mono text-[11px] text-dim">Claims now ({data.old.length})</p>
        <ClaimList claims={data.old} />
      </div>
      <div>
        <p className="font-mono text-[11px] text-dim">New claims ({data.new.length})</p>
        <ClaimList claims={data.new} />
        {data.failures.length ? <p className="mt-2 font-mono text-[10.5px] text-[var(--danger-text)]">{data.failures.map((failure) => `${failure.part ? `Part ${failure.part}` : 'Reading the text'}: ${failure.error}`).join(' · ')}</p> : null}
      </div>
    </div>
  );
}

/**
 * Re-extract claims: reads sources again with the model set for Claim
 * extraction now, shows the claims before and after, and replaces them only
 * when Mark switches. The switch can be undone.
 */
export function ReextractionPanel() {
  const [polling, setPolling] = useState(false);
  const status = useQuery<Status>(PATH, [], polling ? 10_000 : 0);
  const [confirm, setConfirm] = useState<null | 'start' | 'switch' | 'undo' | 'discard'>(null);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const data = status.data;
  const running = data?.run?.status === 'running';
  useEffect(() => setPolling(running), [running]);
  if (!data) return null;

  const call = async (path: string, body: object, done: (result: any) => string) => {
    setSending(true);
    setMessage(null);
    try {
      const result = await api(`${PATH}${path}`, { method: 'POST', body: JSON.stringify(body) });
      setMessage({ text: done(result) });
      setConfirm(null);
      invalidate(PATH);
      status.refetch();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'That did not work.', error: true });
    } finally {
      setSending(false);
    }
  };

  const run = data.run;
  const active = Boolean(run && ['running', 'paused', 'ready'].includes(run.status));
  const progress = data.progress;
  const preview = data.preview;
  const ready = data.sources.filter((source) => source.status === 'ready');
  const switching = ready.filter((source) => !keep.has(source.source_id));
  const route = active && run ? run.route : data.route;
  const routeText = `${route.model}, ${route.reasoning} reasoning${route.via === 'hermes' ? ', through Hermes' : ''}`;
  const toggle = (sourceId: string) => setKeep((current) => {
    const next = new Set(current);
    if (next.has(sourceId)) next.delete(sourceId);
    else next.add(sourceId);
    return next;
  });

  return (
    <section className="mt-6 rounded-[7px] border-2 border-[var(--line-strong)] bg-[var(--panel)] p-4" data-testid="reextraction">
      <Eyebrow>Re-extract claims</Eyebrow>
      <p className="mb-3 max-w-[72ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Reads sources again with the model set for Claim extraction now and replaces their claims, so every claim comes from the same model and instructions. The new claims wait to one side: nothing on the site changes until you switch. Replaced claims stay in the database out of sight, so links to them still open, and the switch can be undone. The archive from the old dashboard is never touched.
      </p>

      {run?.status === 'switched' && run.switched ? (
        <div className="mb-3 space-y-2 rounded-[5px] border border-[var(--line)] p-3" data-testid="reextract-switched">
          <p className="font-serif text-[13.5px] leading-relaxed text-foreground">
            Switched {when(run.switched.at)}: {plural(run.switched.sources, 'source')}, {plural(run.switched.replaced, 'claim')} replaced by {run.switched.added}.
          </p>
          {data.topics.filing_held ? (
            <p className="font-serif text-[13px] leading-relaxed text-muted-foreground">
              Next, rebuild Topics (Topics, in the page list above) so they are built from the new claims. Until then, new claims are not filed into the current topics.{' '}
              <button type="button" className={link} disabled={sending} onClick={() => call('/filing', {}, () => 'New claims are filed into the current topics again.')}>File them into the current topics instead</button>
            </p>
          ) : null}
          {data.topics.rebuilt_since_switch ? <p className="font-mono text-[11px] text-[var(--accent-text)]">Topics were rebuilt from the new claims. Undoing takes those claims out of them, so Topics would need another rebuild.</p> : null}
          {confirm === 'undo' ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11.5px] text-foreground">Put back the claims of {plural(run.switched.sources, 'source')} as they were before the switch?</span>
              <button type="button" className="desk-button" disabled={sending} onClick={() => call('/undo', {}, (result) => `Undone: the claims of ${plural(result.sources, 'source')} are back.`)}>Undo the switch</button>
              <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
            </div>
          ) : (
            <button type="button" className="desk-button secondary" disabled={sending} onClick={() => setConfirm('undo')}>Undo the switch</button>
          )}
        </div>
      ) : null}

      {run?.status === 'undone' && run.undone ? (
        <p className="mb-3 font-serif text-[13px] leading-relaxed text-muted-foreground">
          The switch was undone {when(run.undone.at)}: the claims of {plural(run.undone.sources, 'source')} are back as they were.
          {data.topics.filing_held ? ' Topics were rebuilt from the new claims, so rebuild them again; until then, claims are not filed into them.' : ''}
        </p>
      ) : null}

      {!active ? (
        <div className="space-y-2" data-testid="reextract-scope">
          <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
            Claim extraction: {routeText}{data.since ? `, since ${when(data.since)}` : ''}.
          </p>
          {data.scope && data.scope.sources ? (
            <>
              <p className="font-serif text-[13.5px] leading-relaxed text-foreground">
                {plural(data.scope.sources, 'source was', 'sources were')} read before that: {plural(data.scope.claims, 'claim')} from about {plural(data.scope.parts, 'part')}.
                {data.scope.cost != null ? ` At the rate of your Try extraction runs on ${data.route.model}, about ${money(data.scope.cost)} and ${duration(data.scope.minutes)}.` : ''}
                {' '}It runs in the background while new sources keep being processed.
              </p>
              {route.via === 'openai' && !data.key ? <p className="font-mono text-[11.5px] text-[var(--accent-text)]">OpenAI key: not set on the server, so a run can't start.</p> : null}
              {confirm === 'start' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11.5px] text-foreground">
                    Start reading {plural(data.scope.sources, 'source')} again? Nothing on the site changes until you switch.{run?.status === 'switched' ? ' This ends the undo for the last switch.' : ''}
                  </span>
                  <button type="button" className="desk-button" disabled={sending} onClick={() => call('', {}, () => 'Started. Progress shows here; you can leave this page.')}>Start</button>
                  <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
                </div>
              ) : (
                <button type="button" className="desk-button" disabled={sending || (route.via === 'openai' && !data.key)} onClick={() => setConfirm('start')}>
                  Re-extract {plural(data.scope.sources, 'source')}
                </button>
              )}
            </>
          ) : (
            <p className="font-serif text-[13.5px] text-muted-foreground">Every source on the site was read with this model. There is nothing to re-extract.</p>
          )}
        </div>
      ) : null}

      {active && run && progress ? (
        <div className="space-y-3" data-testid="reextract-run">
          <p className="font-mono text-[11px] text-dim">Reading with {routeText} · started {when(run.started_at)}</p>
          {run.status === 'paused' && run.message ? <p role="alert" className="font-mono text-[11.5px] text-[var(--danger-text)]">{run.message}</p> : null}
          <p className="font-mono text-[11px] leading-relaxed text-muted-foreground" role="status" data-testid="reextract-progress">
            {run.status === 'ready'
              ? `Finished: ${plural(ready.length, 'source')} ready${progress.failed ? `, ${progress.failed} failed` : ''}`
              : `${run.status === 'paused' ? 'Paused at' : 'Read'} ${progress.finished} of ${plural(progress.sources, 'source')} (${progress.done} of ${plural(progress.parts, 'part')})`}
            {` · ${plural(progress.new_claims, 'new claim')}`}
            {progress.cost != null ? (run.status === 'ready' ? ` · ${money(progress.cost)} spent` : ` · ${money(progress.cost)} so far${progress.projected_cost != null ? `, about ${money(progress.projected_cost)} in all` : ''}`) : ''}
            {run.status !== 'ready' && progress.minutes_left ? ` · about ${duration(progress.minutes_left)} left` : ''}
          </p>

          {preview ? (
            <div className="rounded-[5px] border border-[var(--line)] p-3" data-testid="reextract-preview">
              <p className="font-serif text-[13.5px] leading-relaxed text-foreground">
                Claims: {preview.old_claims} now, {preview.new_claims} after the switch, from {plural(preview.sources, 'source')}.
                Claims that open with an unnamed speaker ("A speaker", "The guest"): {preview.old_unnamed} now, {preview.new_unnamed} after.
              </p>
              <table className="mt-2 font-mono text-[11px] text-muted-foreground">
                <thead><tr><th className="pr-4 text-left font-normal text-dim">Category</th><th className="pr-4 text-right font-normal text-dim">Now</th><th className="text-right font-normal text-dim">After</th></tr></thead>
                <tbody>
                  {preview.categories.map((row) => (
                    <tr key={row.category}><td className="pr-4">{categoryLabel(row.category)}</td><td className="pr-4 text-right">{row.before}</td><td className="text-right">{row.after}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 font-serif text-[12.5px] leading-relaxed text-dim">
                Untick a source below to keep its current claims. Sources that failed keep theirs. After the switch, rebuild Topics so they are built from the new claims; until then, new claims are not filed into the current topics.
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            {run.status === 'ready' ? (
              confirm === 'switch' ? (
                <>
                  <span className="font-mono text-[11.5px] text-foreground">
                    Switch {plural(switching.length, 'source')} to their new claims?{keep.size ? ` ${plural(ready.length - switching.length, 'source')} kept as ${ready.length - switching.length === 1 ? 'it is' : 'they are'}.` : ''} You can undo it.
                  </span>
                  <button type="button" className="desk-button" disabled={sending || !switching.length}
                    onClick={() => call('/switch', { keep: [...keep] }, (result) => `Switched ${plural(result.sources, 'source')}: ${plural(result.replaced, 'claim')} replaced by ${result.added}. Rebuild Topics next.`)}>
                    Switch
                  </button>
                  <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
                </>
              ) : (
                <button type="button" className="desk-button" disabled={sending || !switching.length} onClick={() => setConfirm('switch')}>Switch to the new claims</button>
              )
            ) : null}
            {run.status === 'running' ? <button type="button" className="desk-button secondary" disabled={sending} onClick={() => call('/pause', {}, () => 'Paused. The part being read now is kept.')}>Pause</button> : null}
            {run.status === 'paused' ? <button type="button" className="desk-button" disabled={sending} onClick={() => call('/resume', {}, () => 'Going on.')}>Resume</button> : null}
            {progress.failed ? <button type="button" className="desk-button secondary" disabled={sending} onClick={() => call('/retry', {}, () => 'The failed sources are read again from the part that failed.')}>Read the failed sources again</button> : null}
            {confirm === 'discard' ? (
              <>
                <span className="font-mono text-[11.5px] text-foreground">Throw away the new claims? Nothing on the site changes.</span>
                <button type="button" className="desk-button secondary" disabled={sending} onClick={() => call('/discard', {}, () => 'Discarded. The site keeps its claims.')}>Discard</button>
                <button type="button" className="font-mono text-[11px] text-dim" onClick={() => setConfirm(null)}>Cancel</button>
              </>
            ) : (
              <button type="button" className="font-mono text-[11px] text-dim underline underline-offset-2" disabled={sending} onClick={() => setConfirm('discard')}>Discard this run</button>
            )}
          </div>
        </div>
      ) : null}

      {message ? <p className={`mt-2 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}

      {data.sources.length ? (
        <details className="mt-3" open={run?.status === 'ready'}>
          <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Sources in this run ({data.sources.length})</summary>
          <ul className="mt-2 space-y-2" data-testid="reextract-sources">
            {data.sources.map((source) => (
              <li key={source.source_id} className="rounded-[5px] border border-[var(--line)] px-3 py-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="font-serif text-[13.5px] text-foreground">{source.title}</span>
                  {run?.status === 'ready' && source.status === 'ready' ? (
                    <label className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                      <input type="checkbox" checked={!keep.has(source.source_id)} onChange={() => toggle(source.source_id)} />
                      Switch
                    </label>
                  ) : null}
                </div>
                <p className={`font-mono text-[10.5px] ${source.status === 'failed' || source.status === 'changed' ? 'text-[var(--danger-text)]' : 'text-dim'}`}>
                  {STATUS[source.status]}
                  {source.status === 'reading' ? ` (part ${Math.min(source.done + 1, source.parts)} of ${source.parts})` : ''}
                  {` · ${plural(source.old_claims, 'claim')} now`}
                  {source.new_claims || ['ready', 'switched', 'empty', 'undone'].includes(source.status) ? `, ${source.new_claims} new` : ''}
                  {source.error ? ` · ${source.error}` : ''}
                </p>
                {source.status !== 'queued' ? (
                  <button type="button" className={`${link} mt-1`} onClick={() => setOpen(open === source.source_id ? null : source.source_id)}>
                    {open === source.source_id ? 'Hide the claims' : 'Compare the claims'}
                  </button>
                ) : null}
                {open === source.source_id ? <CompareClaims sourceId={source.source_id} /> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
