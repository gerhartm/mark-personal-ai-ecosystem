import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useQuery } from '../lib/api';
import { categoryColor, compact, formatDate, plural } from '../lib/desk';
import { Eyebrow } from './Desk';
import { useIsGuest } from '../lib/viewer';

type Point = { text: string; claims: string[] };
type Quote = { claim: string; text: string; speaker: string | null };
type Connection = { topic: string; relation: string; text: string; title: string; category: string };
export type Analysis = {
  topic_key: string;
  generated_at: string;
  written_with?: { via: 'openai' | 'hermes'; model: string | null; reasoning: string | null; chosen?: boolean };
  claims: string[];
  thesis: string;
  points: Point[];
  counterpoints: Point[];
  quotes: Quote[];
  meaning: string;
  why_it_matters: string;
  contested: string;
  watch: string[];
  connections: Connection[];
  new_claims: number;
  removed_claims: number;
  /** A source's release date changed since, or the page is from before the site had them. */
  dates_changed?: boolean;
  out_of_date: boolean;
};
export type CitedClaim = { text: string; source: string; date: string | null };
type AnalysisJob = {
  status: 'idle' | 'queued' | 'running' | 'ready' | 'failed';
  mode?: 'sample' | 'all' | 'list' | 'one';
  topic?: string;
  model?: string;
  progress?: { done: number; total: number; current: string };
  failures?: Array<{ key: string; title: string; reason: string }>;
  error?: string;
  updated_at?: string;
};

/** "gpt-6-astra" as Mark says it: Astra. */
export const modelName = (model?: string | null) => {
  const name = /(astra|sol|terra)$/i.exec(model ?? '')?.[1];
  return name ? name[0].toUpperCase() + name.slice(1).toLowerCase() : model || 'Hermes';
};

const LINK = 'cursor-pointer text-[var(--accent-text)] underline-offset-2 hover:underline disabled:cursor-wait disabled:text-dim';

/** Key points shown before "Show the other points". */
const POINTS_SHOWN = 4;

const RELATION_LABELS: Record<string, string> = {
  same_mechanism: 'Same mechanism',
  tension: 'In tension',
  cause: 'Leads to',
  effect: 'Follows from',
  context: 'Context',
};

/**
 * The topic's analysis page: the argument in outline, key quotes, what it
 * means, what is contested, what to watch, and connections to other topics.
 * Numbered marks after each point lead to the claims it rests on below.
 */
export function TopicAnalysisSection({ tag, analysis: current, kept, models, claimCount, claimsByRef, onCite, onWritten }: {
  tag: string;
  analysis: Analysis | null;
  /** The version another model wrote before this one, for Mark only. */
  kept: Analysis | null;
  /** The models this page can be written by, the usual one first. */
  models: string[];
  claimCount: number;
  claimsByRef: Map<string, CitedClaim>;
  onCite: (ref: string) => void;
  onWritten: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [watching, setWatching] = useState(false);
  const [pointsOpen, setPointsOpen] = useState(false);
  const [readingKept, setReadingKept] = useState(false);
  const analysis = readingKept && kept ? kept : current;
  // A new version, or another topic, opens on the version the page shows.
  useEffect(() => { setReadingKept(false); }, [tag, current?.generated_at]);
  // A guest reads the analysis; writing it, and its status, are Mark's.
  const guest = useIsGuest();
  const job = useQuery<AnalysisJob>(guest ? null : '/prompt-controls/analysis/status', [], watching ? 5_000 : 60_000);
  const busy = job.data?.status === 'queued' || job.data?.status === 'running';
  const writingThis = busy && job.data?.mode === 'one' && job.data.topic === tag;

  // When a rewrite of this topic finishes, say how it went and reload the page's data once.
  const [seenBusy, setSeenBusy] = useState(false);
  useEffect(() => {
    if (writingThis) { setSeenBusy(true); setWatching(true); return; }
    if (!seenBusy || busy) return;
    setSeenBusy(false);
    setWatching(false);
    const failure = job.data?.failures?.find((item) => item.key === tag);
    setMessage(failure ? { text: `The analysis was not written. ${failure.reason}`, error: true }
      : job.data?.status === 'failed' ? { text: job.data.error ?? 'The analysis was not written.', error: true }
        : { text: 'Analysis written.' });
    onWritten();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [writingThis, busy, job.data?.status, job.data?.updated_at]);

  const write = async (model?: string) => {
    setSending(true);
    setMessage(null);
    try {
      await api(`/topics/${encodeURIComponent(tag)}/analysis`, { method: 'POST', body: JSON.stringify(model ? { model } : {}) });
      setWatching(true);
      const other = current && model && current.written_with?.model !== model;
      setMessage({ text: `${model ? `${modelName(model)} is writing` : 'Writing'} the analysis. It usually takes a minute or two; this page updates when it is done.${other ? ` ${modelName(current.written_with?.model)}'s version is kept, so you can compare them.` : ''}` });
      job.refetch();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'The analysis could not be started.', error: true });
    } finally {
      setSending(false);
    }
  };

  const useKept = async () => {
    setSending(true);
    setMessage(null);
    try {
      await api(`/topics/${encodeURIComponent(tag)}/analysis/use-kept`, { method: 'POST', body: '{}' });
      setMessage({ text: `This page now shows ${modelName(kept?.written_with?.model)}'s version. ${modelName(current?.written_with?.model)}'s is kept.` });
      onWritten();
    } catch (failure) {
      setMessage({ text: failure instanceof Error ? failure.message : 'The other version could not be used.', error: true });
    } finally {
      setSending(false);
    }
  };

  // Each cited claim gets one number, in the order the analysis first cites it.
  const numbers = useMemo(() => {
    const order = new Map<string, number>();
    const add = (ref: string) => { if (claimsByRef.has(ref) && !order.has(ref)) order.set(ref, order.size + 1); };
    for (const point of [...(analysis?.points ?? []), ...(analysis?.counterpoints ?? [])]) point.claims.forEach(add);
    for (const quote of analysis?.quotes ?? []) add(quote.claim);
    return order;
  }, [analysis, claimsByRef]);

  const Cites = ({ refs }: { refs: string[] }) => (
    <span className="ml-1 inline-flex flex-wrap gap-0.5 align-baseline">
      {refs.filter((ref) => numbers.has(ref)).map((ref) => {
        const claim = claimsByRef.get(ref)!;
        return (
          <button key={ref} type="button" onClick={() => onCite(ref)} title={`${compact(claim.text, 140)} (${claim.source})`}
            aria-label={`Claim ${numbers.get(ref)}: ${compact(claim.text, 140)}`}
            className="cursor-pointer rounded-[3px] bg-surface-800 px-[5px] py-[1px] font-mono text-[10.5px] leading-none text-[var(--accent-text)] hover:bg-[var(--panel-2)]">
            {numbers.get(ref)}
          </button>
        );
      })}
    </span>
  );

  if (!analysis) {
    if (claimCount < 2 || guest) return null;
    return (
      <div className="mb-7 rounded-[6px] border border-dashed border-[var(--line-strong)] px-4 py-3.5" data-testid="topic-analysis-empty">
        <Eyebrow>Analysis</Eyebrow>
        <p className="mb-3 max-w-[66ch] font-serif text-[14px] leading-relaxed text-muted-foreground">No analysis yet. It sets out the argument, the key quotes, what it means, what is contested and how this topic connects to others, using only the claims below.</p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="desk-button secondary" disabled={sending || busy} onClick={() => void write(models[0])}>{writingThis ? 'Writing analysis' : models.length ? `Write with ${modelName(models[0])}` : 'Write analysis'}</button>
          {writingThis ? null : models.slice(1).map((model) => <button key={model} type="button" className="desk-button secondary" disabled={sending || busy} onClick={() => void write(model)}>Write with {modelName(model)}</button>)}
          <span className="font-mono text-[11px] text-dim">{busy && !writingThis ? 'Analysis pages are being written; try again when they finish.' : 'One AI call, a minute or two.'}</span>
        </div>
        {message ? <p role={message.error ? 'alert' : 'status'} className={`mt-3 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`}>{message.text}</p> : null}
      </div>
    );
  }

  const heading = 'mb-1.5 font-mono text-[11px] tracking-[0.1em] text-dim uppercase';
  const body = 'max-w-[72ch] font-serif text-[15px] leading-relaxed text-pretty text-foreground';
  const card = 'scroll-mt-24 rounded-md border bg-card px-4 py-3.5';
  const points = pointsOpen ? analysis.points : analysis.points.slice(0, POINTS_SHOWN);
  return (
    <section className="mb-8 rounded-[7px] border border-[var(--line-strong)] bg-[var(--panel)] px-4 py-4 md:px-5" data-testid="topic-analysis" aria-labelledby="analysis-heading">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b border-[var(--line)] pb-3">
        <h2 id="analysis-heading" className="font-mono text-[11.5px] tracking-[0.12em] text-[var(--accent-text)] uppercase">Analysis</h2>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-dim">
          <span>Written {formatDate(analysis.generated_at)} from {plural(analysis.claims.length, 'claim')}{analysis.written_with?.via === 'openai' && analysis.written_with.model ? ` by ${modelName(analysis.written_with.model)}` : analysis.written_with?.via === 'hermes' ? ' through Hermes' : ''}</span>
          {analysis.dates_changed && !guest ? <span className="text-[var(--accent-text)]" data-testid="analysis-dates-changed">· dates changed since</span> : null}
          {analysis.new_claims && !guest ? <span className={analysis.out_of_date ? 'text-[var(--accent-text)]' : ''} data-testid="analysis-new-claims">· {plural(analysis.new_claims, 'claim')} added since</span> : null}
          {guest || readingKept ? null : writingThis ? <span data-testid="analysis-rewriting">· {job.data?.model ? `${modelName(job.data.model)} is rewriting` : 'Rewriting'}</span>
            : (models.length ? models : ['']).map((model) => (
              <span key={model} className="whitespace-nowrap">· <button type="button" data-testid="analysis-rewrite" className={LINK} disabled={sending || busy} onClick={() => void write(model || undefined)}>
                {model ? `Rewrite with ${modelName(model)}` : 'Rewrite'}
              </button></span>
            ))}
        </p>
        {kept && current && !guest ? (
          <p className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-dim" data-testid="analysis-versions">
            {readingKept ? <>
              <span className="text-foreground">You're reading {modelName(kept.written_with?.model)}'s version. The page shows {modelName(current.written_with?.model)}'s.</span>
              <button type="button" className={LINK} disabled={sending || busy} onClick={() => void useKept()}>Use {modelName(kept.written_with?.model)}'s</button>
              <span className="whitespace-nowrap">· <button type="button" className={LINK} onClick={() => setReadingKept(false)}>Back to {modelName(current.written_with?.model)}'s</button></span>
            </> : <>
              <span>{modelName(kept.written_with?.model)} wrote a version of this page too.</span>
              <button type="button" className={LINK} onClick={() => setReadingKept(true)}>Read {modelName(kept.written_with?.model)}'s</button>
            </>}
          </p>
        ) : null}
      </div>

      <div id="analysis-argument" className={`${card} mb-5 border-[var(--line-strong)]`}>
        <p className={heading}>The argument</p>
        <p className="max-w-[70ch] font-serif text-[18px] leading-relaxed text-pretty text-foreground" data-testid="analysis-thesis">{analysis.thesis}</p>
      </div>

      {analysis.points.length ? (
        <div id="analysis-points" className="mb-5 scroll-mt-24">
          <p className={heading}>Key points{analysis.points.length > POINTS_SHOWN ? ` · ${points.length} of ${analysis.points.length}` : ''}</p>
          <ol className="max-w-[72ch] space-y-2 pl-0">
            {points.map((point, index) => (
              <li key={index} className="flex gap-2.5 font-serif text-[15px] leading-relaxed text-foreground">
                <span aria-hidden="true" className="mt-[3px] font-mono text-[11px] text-[var(--brass)]">{index + 1}.</span>
                <span>{point.text}<Cites refs={point.claims} /></span>
              </li>
            ))}
          </ol>
          {analysis.points.length > POINTS_SHOWN ? (
            <button type="button" aria-expanded={pointsOpen} onClick={() => setPointsOpen((open) => !open)} className="mt-2 cursor-pointer font-mono text-[11.5px] text-[var(--accent-text)] underline-offset-2 hover:underline">
              {pointsOpen ? 'Show fewer points' : `Show the other ${plural(analysis.points.length - POINTS_SHOWN, 'point')}`}
            </button>
          ) : null}
        </div>
      ) : null}

      {analysis.counterpoints.length ? (
        <div id="analysis-pushback" className="mb-5 scroll-mt-24">
          <p className={heading}>Pushback</p>
          <ul className="max-w-[72ch] space-y-2">
            {analysis.counterpoints.map((point, index) => (
              <li key={index} className="border-l-2 border-[var(--rose)] pl-3 font-serif text-[15px] leading-relaxed text-foreground">{point.text}<Cites refs={point.claims} /></li>
            ))}
          </ul>
        </div>
      ) : null}

      {analysis.quotes.length ? (
        <div id="analysis-quotes" className="mb-5 scroll-mt-24">
          <p className={heading}>Key quotes</p>
          <div className="space-y-3">
            {analysis.quotes.map((quote, index) => {
              const claim = claimsByRef.get(quote.claim);
              return (
                <figure key={index} className="max-w-[72ch] border-l-2 border-[var(--brass)] pl-3.5" data-testid="analysis-quote">
                  <blockquote className="font-serif text-[15.5px] leading-relaxed text-pretty text-foreground italic">“{quote.text}”</blockquote>
                  <figcaption className="mt-1 flex flex-wrap items-center gap-x-1.5 font-mono text-[11px] text-dim">
                    {quote.speaker ? <span className="text-muted-foreground">{quote.speaker}</span> : null}
                    {claim ? <span>{quote.speaker ? '· ' : ''}{compact(claim.source, 80)}{claim.date ? ` · said ${formatDate(claim.date)}` : ''}</span> : null}
                    <Cites refs={[quote.claim]} />
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      ) : null}

      <div id="analysis-meaning" className="mb-5 grid scroll-mt-24 grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
        <div><p className={heading}>What it means</p><p className={body}>{analysis.meaning}</p></div>
        <div><p className={heading}>Why it matters</p><p className={body}>{analysis.why_it_matters}</p></div>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-2">
        <div id="analysis-contested" className={`${card} border-dashed border-[var(--line-strong)]`}>
          <p className={heading}>Where it's contested</p>
          <p className="font-serif text-[14.5px] leading-relaxed text-pretty text-foreground">{analysis.contested}</p>
        </div>
        {analysis.watch.length ? (
          <div id="analysis-watch" className={`${card} border-[var(--line-strong)]`}>
            <p className={heading}>What to watch</p>
            <ul className="space-y-1.5">
              {analysis.watch.map((item, index) => <li key={index} className="flex gap-2 font-serif text-[14.5px] leading-relaxed text-foreground"><span aria-hidden="true" className="text-[var(--brass)]">→</span><span>{item}</span></li>)}
            </ul>
          </div>
        ) : null}
      </div>

      {analysis.connections.length ? (
        <div id="analysis-connections" className="mb-4 scroll-mt-24" data-testid="analysis-connections">
          <p className={heading}>Connected topics</p>
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {analysis.connections.map((connection) => (
              <li key={connection.topic} className="flex">
                <Link to={`/topics/${encodeURIComponent(connection.topic)}`} className="flex w-full flex-col gap-1 rounded-md border border-[var(--line-strong)] bg-card px-3.5 py-3 transition-colors hover:border-[var(--brass)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--brass)]">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10.5px] tracking-[0.04em] text-muted-foreground uppercase">
                    <span>{RELATION_LABELS[connection.relation] ?? connection.relation}</span>
                    <span aria-hidden="true" className="size-[7px] rounded-full" style={{ background: categoryColor(connection.category) }} />
                  </span>
                  <span className="text-[14.5px] leading-snug font-medium text-foreground">{connection.title}</span>
                  <span className="font-serif text-[14px] leading-relaxed text-muted-foreground">{connection.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="border-t border-[var(--line)] pt-3 font-mono text-[10.5px] leading-relaxed text-dim">
        This analysis is an AI interpretation of the claims below. Its facts, figures and quotes come only from them; the numbers lead to the claims each point rests on.
      </p>
      {message ? <p role={message.error ? 'alert' : 'status'} className={`mt-2 font-mono text-[11px] ${message.error ? 'text-[var(--danger-text)]' : 'text-[var(--sage)]'}`}>{message.text}</p> : null}
    </section>
  );
}
