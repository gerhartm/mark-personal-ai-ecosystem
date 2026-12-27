import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eyebrow, ViewHead } from '../components/Desk';
import { ExactDialog } from '../components/ExactDialog';
import type { useQuery } from '../lib/api';
import { compact, formatDate, sourceKind } from '../lib/desk';
import { WorkflowHistory } from './SavedWork';

type Source = { id: string; title: string; who: string; when: string; source_type: string; url: string };
type Point = { title: string; body: string; detail: string[]; counter: string; sources: string[]; quotes: Array<{ quote: string; speaker: string; locator: string; when: string; read: string }>; window: string; tag: string | null };
type Brief = { id: string; overview: string; points: Point[]; sources: Source[] };

/** A brief from before the Prep page wrote posts and talking points (December 2026). It can be read, not changed. */
export function PrepBrief({ result, query, question }: { result: Brief; query: ReturnType<typeof useQuery<any>>; question: string }) {
  const [open, setOpen] = useState<Point | null>(null);
  return (
    <section data-testid="prep-brief">
      <ViewHead title="Prep">{question}</ViewHead>
      <WorkflowHistory id={result.id} query={query} />
      <p className="prep-note mb-5">This brief is from before Prep wrote posts and talking points. {question ? <Link className="prep-link" to={`/prep?topic=${encodeURIComponent(question)}`}>Start a new piece from its question</Link> : null}</p>
      <div className="grid items-start gap-[26px] lg:grid-cols-[1fr_292px]">
        <div>
          <Eyebrow>Overview</Eyebrow>
          <div className="mb-[22px] rounded-[7px] border-l-2 border-[var(--brass)] bg-[var(--panel)] px-4 py-3.5"><p className="font-serif text-[17px] leading-relaxed text-pretty text-foreground">{result.overview}</p></div>
          {result.points?.length ? <Eyebrow>Supporting points · {result.points.length}</Eyebrow> : null}
          {(result.points ?? []).map((point) => (
            <button key={point.title} type="button" onClick={() => setOpen(point)} className="mb-1.5 block w-full cursor-pointer rounded-r-[5px] border-l-2 border-[var(--line)] px-4 py-3.5 text-left transition-colors outline-none hover:border-l-[var(--brass)] hover:bg-[var(--panel)] focus-visible:border-l-[var(--brass)] focus-visible:bg-[var(--panel)]">
              {point.tag ? <span className="mb-1.5 inline-block rounded-[3px] bg-surface-800 px-[5px] py-[1.5px] font-mono text-[11px] text-[var(--date-text)]">{point.tag}</span> : null}
              <h2 className="mb-[7px] text-[14px] font-medium text-foreground">{point.title}</h2>
              <p className="mb-[9px] font-serif text-[15px] leading-relaxed text-pretty text-foreground">{point.body}</p>
              <span className="font-mono text-[11px] tracking-[0.08em] uppercase text-[var(--accent-text)]">Open · {point.quotes?.length ? `${point.quotes.length} quotes` : 'detail'}</span>
            </button>
          ))}
        </div>
        <aside>
          <Eyebrow>Sourced from</Eyebrow>
          {(result.sources ?? []).map((source) => (
            <div key={source.id} className="mb-[7px] rounded-[5px] border border-[var(--line)] px-3 py-2.5">
              <p className="mb-1.5 text-[12.5px] leading-snug text-muted-foreground">{compact(source.title, 100)}</p>
              <div className="font-mono text-[11px] text-dim">{source.who} · {sourceKind(source.source_type)}{source.when ? ` · ${formatDate(source.when)}` : ''}</div>
            </div>
          ))}
        </aside>
      </div>
      <PointDetail point={open} sources={result.sources ?? []} close={() => setOpen(null)} />
    </section>
  );
}

function PointDetail({ point, sources, close }: { point: Point | null; sources: Source[]; close: () => void }) {
  if (!point) return null;
  return (
    <ExactDialog open onOpenChange={(next) => { if (!next) close(); }} closeLabel="Close point details" accessibleTitle={point.title} labelledBy="prep-point-title">
      <div className="p-5 md:p-6">
        <h2 id="prep-point-title" className="pr-8 text-lg font-medium leading-snug text-heading md:text-xl">{point.title}</h2>
        <div className="mt-4 space-y-3">{point.detail.map((paragraph) => <p key={paragraph.slice(0, 40)} className="max-w-[64ch] font-serif text-[15.5px] leading-relaxed text-pretty text-foreground">{paragraph}</p>)}</div>
        {point.quotes?.length ? <div className="mt-6 border-t-2 border-[var(--line)] pt-4"><span className="mb-3 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Direct quotes · {point.quotes.length}</span><div className="space-y-3">{point.quotes.map((quote) => <figure key={quote.quote.slice(0, 40)} className="rounded-[5px] border-l-2 border-[var(--brass)] bg-surface-800/60 px-4 py-3"><blockquote className="font-serif text-[15px] leading-relaxed text-pretty text-foreground">“{quote.quote}”</blockquote><figcaption className="mt-2 font-mono text-[11.5px] text-muted-foreground">{quote.speaker}{quote.locator ? ` · ${quote.locator}` : ''} · {formatDate(quote.when)}</figcaption><p className="mt-1.5 text-[11.5px] leading-snug text-muted-foreground">{quote.read}</p></figure>)}</div></div> : null}
        {point.counter ? <div className="mt-5 rounded-[5px] border-2 border-dashed border-[var(--line)] px-4 py-3"><span className="mb-1 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Where it's weak</span><p className="text-[12.5px] leading-snug text-foreground">{point.counter}</p></div> : null}
        <div className="mt-5 border-t-2 border-[var(--line)] pt-4"><span className="mb-2 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Sourced from</span><div className="space-y-1.5">{point.sources.map((id) => {
          const source = sources.find((item) => item.id === id);
          if (!source) return null;
          const body = <><p className="mb-1 text-[11.5px] leading-snug text-foreground">{source.title}</p><p className="font-mono text-[11px] text-dim">{source.who} · {sourceKind(source.source_type)}{source.when ? ` · ${formatDate(source.when)}` : ''}</p></>;
          return source.url ? <a key={id} href={source.url} target="_blank" rel="noreferrer" className="block rounded-[5px] border border-[var(--line)] px-3 py-2 no-underline transition-colors hover:border-[var(--brass)]">{body}</a> : <div key={id} className="rounded-[5px] border border-[var(--line)] px-3 py-2">{body}</div>;
        })}</div></div>
      </div>
    </ExactDialog>
  );
}
