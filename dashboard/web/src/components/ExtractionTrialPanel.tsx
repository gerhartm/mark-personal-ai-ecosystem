import { useEffect, useMemo, useState } from 'react';
import { api, invalidate, useQuery } from '../lib/api';
import { formatDate, plural } from '../lib/desk';
import { Eyebrow } from './Desk';

type Usage = { input: number; output: number; reasoning: number };
type TrialClaim = {
  claim: string;
  quote: string;
  category: string;
  significance: number;
  entities: string[];
  dates: Array<{ value: string; precision: string }>;
  editorial?: { headline?: string; explanation?: string };
  part: number;
};
type TrialRun = {
  id: string;
  source_id: string;
  source_title: string;
  route: { via: string; model: string; reasoning: string };
  status: 'queued' | 'running' | 'ready' | 'failed';
  requested_at: string;
  finished_at?: string;
  seconds: number;
  parts: number;
  done: number;
  calls: number;
  usage: Usage;
  claims: TrialClaim[];
  failures: Array<{ part: number; error: string }>;
  error?: string;
};
type StoredClaim = { event_id: string; position: number; claim: string; headline: string | null; quote: string | null };
type TrialStatus = { key: boolean; models: string[]; reasoning: string[]; busy: boolean; runs: TrialRun[]; stored: Record<string, StoredClaim[]> };
type SourceRow = { source_id: string; title: string; insight_count: number };

const tokens = (value: number) => (value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1)}M` : value >= 1_000 ? `${Math.round(value / 1_000)}k` : String(value));
const minutes = (seconds: number) => (seconds >= 90 ? `${Math.round(seconds / 60)} min` : `${seconds} s`);
const excerpt = (text: string | null | undefined, length = 220) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length).trimEnd()}…` : value;
};
const selectClass = 'rounded-md border border-[var(--line-strong)] bg-[var(--panel)] px-2 py-1 font-mono text-[11.5px] text-foreground disabled:opacity-50';

/**
 * Try extraction: re-runs claim extraction on a source already on the site
 * with a chosen model, and shows its claims beside the ones stored now.
 * Nothing is saved to the research.
 */
export function ExtractionTrialPanel() {
  const [polling, setPolling] = useState(false);
  const status = useQuery<TrialStatus>('/prompt-controls/extraction/trial', [], polling ? 5_000 : 0);
  const sources = useQuery<{ sources: SourceRow[] }>('/sources');
  const [sourceId, setSourceId] = useState('');
  const [model, setModel] = useState('gpt-6.2-sol');
  const [reasoning, setReasoning] = useState('high');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const data = status.data;
  useEffect(() => setPolling(Boolean(data?.busy)), [data?.busy]);

  const choices = useMemo(() => (sources.data?.sources ?? [])
    .filter((source) => Number(source.insight_count) > 0)
    .sort((a, b) => a.title.localeCompare(b.title)), [sources.data]);

  if (!data) return null;

  const post = async (path: string, body: object, done: string) => {
    setSending(true);
    setMessage(null);
    try {
      await api(path, { method: 'POST', body: JSON.stringify(body) });
      setMessage({ text: done });
      invalidate('/prompt-controls/extraction/trial');
      status.refetch();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'That did not work.', error: true });
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="mt-6 rounded-[7px] border-2 border-[var(--line-strong)] bg-[var(--panel)] p-4" data-testid="extraction-trial">
      <Eyebrow>Try extraction</Eyebrow>
      <p className="mb-3 max-w-[72ch] font-serif text-[13.5px] leading-relaxed text-muted-foreground">
        Re-run claim extraction on a source that is already on the site, with the model you pick, and compare its claims with the ones stored now, which came through Hermes. It uses the same parts, passages, instructions and checks as new sources. Nothing is saved to the research. Trials go to OpenAI direct and use the site's key.
      </p>
      {!data.key ? <p className="mb-3 font-mono text-[11.5px] text-[var(--accent-text)]">OpenAI key: not set on the server, so trials can't run.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Source to try" className={`${selectClass} max-w-full sm:max-w-[420px]`} value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
          <option value="">Choose a source</option>
          {choices.map((source) => <option key={source.source_id} value={source.source_id}>{excerpt(source.title, 70)} ({plural(Number(source.insight_count), 'claim')})</option>)}
        </select>
        <select aria-label="Trial model" className={selectClass} value={model} onChange={(event) => setModel(event.target.value)}>
          {data.models.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
        <select aria-label="Trial reasoning" className={selectClass} value={reasoning} onChange={(event) => setReasoning(event.target.value)}>
          {data.reasoning.map((level) => <option key={level} value={level}>{level} reasoning</option>)}
        </select>
        <button type="button" className="desk-button secondary" disabled={!sourceId || !data.key || data.busy || sending}
          onClick={() => post('/prompt-controls/extraction/trial', { source_id: sourceId, model, reasoning }, 'Trial started. It reads the source part by part, so it takes a few minutes.')}>
          {data.busy ? 'A trial is running' : 'Try it'}
        </button>
      </div>
      {message ? <p className={`mt-2 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}

      {data.runs.length ? (
        <ul className="mt-4 space-y-3">
          {data.runs.map((trial) => {
            const stored = data.stored[trial.source_id] ?? [];
            return (
              <li key={trial.id} className="rounded-[5px] border border-[var(--line)] p-3" data-testid="trial-run">
                <p className="font-serif text-[15px] text-foreground">{trial.source_title}</p>
                <p className="font-mono text-[11px] text-dim">
                  {trial.route.model}, {trial.route.reasoning} reasoning · started {formatDate(trial.requested_at)}
                </p>
                {trial.status === 'queued' || trial.status === 'running' ? (
                  <p role="status" className="mt-1 font-mono text-[11px] text-[var(--sage)]">
                    {trial.status === 'queued' || !trial.parts ? 'Starting.' : `Reading part ${Math.min(trial.done + 1, trial.parts)} of ${trial.parts}. ${plural(trial.claims.length, 'claim')} so far.`}
                  </p>
                ) : null}
                {trial.status === 'failed' ? <p role="alert" className="mt-1 font-mono text-[11px] text-[var(--danger-text)]">{trial.error}</p> : null}
                {trial.status === 'ready' || trial.claims.length ? (
                  <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground" data-testid="trial-summary">
                    {plural(trial.claims.length, 'claim')} from {plural(trial.parts, 'part')} (stored now: {stored.length}) · {minutes(trial.seconds)} · {plural(trial.calls, 'call')}
                    {trial.usage.input ? ` · ${tokens(trial.usage.input)} tokens in, ${tokens(trial.usage.output)} out (${tokens(trial.usage.reasoning)} reasoning)` : ''}
                    {trial.failures.length ? ` · ${plural(trial.failures.length, 'part')} failed its checks: ${trial.failures.map((failure) => `part ${failure.part} (${failure.error})`).join(', ')}` : ''}
                  </p>
                ) : null}
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <details>
                    <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">This trial's claims ({trial.claims.length})</summary>
                    <ol className="mt-2 space-y-2">
                      {trial.claims.map((claim, index) => (
                        <li key={index} className="font-serif text-[13px] leading-relaxed">
                          {claim.editorial?.headline ? <span className="block font-medium text-foreground">{claim.editorial.headline}</span> : null}
                          <span className="block text-muted-foreground">{claim.claim}</span>
                          <span className="block font-mono text-[10.5px] text-dim">
                            Part {claim.part} · {claim.category} · significance {claim.significance}
                            {claim.dates?.length ? ` · ${claim.dates.map((date) => date.value).join(', ')}` : ''}
                            {claim.entities?.length ? ` · ${claim.entities.join(', ')}` : ''}
                          </span>
                          <span className="block text-[12px] text-dim">“{excerpt(claim.quote)}”</span>
                        </li>
                      ))}
                    </ol>
                  </details>
                  <details>
                    <summary className="cursor-pointer font-mono text-[11px] text-[var(--accent-text)]">Stored now ({stored.length})</summary>
                    <ol className="mt-2 space-y-2">
                      {stored.map((claim) => (
                        <li key={`${claim.event_id}:${claim.position}`} className="font-serif text-[13px] leading-relaxed">
                          {claim.headline ? <span className="block font-medium text-foreground">{claim.headline}</span> : null}
                          <span className="block text-muted-foreground">{claim.claim}</span>
                          {claim.quote ? <span className="block text-[12px] text-dim">“{excerpt(claim.quote)}”</span> : null}
                        </li>
                      ))}
                    </ol>
                  </details>
                </div>
                {trial.status === 'ready' || trial.status === 'failed' ? (
                  <button type="button" className="mt-2 font-mono text-[11px] text-dim underline-offset-2 hover:underline" disabled={sending}
                    onClick={() => post('/prompt-controls/extraction/trial/discard', { id: trial.id }, 'Trial removed.')}>Remove this trial</button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
