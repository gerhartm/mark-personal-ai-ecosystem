import { Link } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, ErrorState, LoadingRows } from '../components/Desk';
import { ExactDialog } from '../components/ExactDialog';
import { useQuery } from '../lib/api';
import { categoryColor, categoryLabel, compact, currentCategory, formatDate, plainTitle, plural, readableText, sourceKind } from '../lib/desk';
import { GUEST_REFRESH_MS, useIsGuest } from '../lib/viewer';
import './timeline.css';

type Pin = {
  event_id: string;
  position: number;
  date: string;
  precision: string;
  label: string;
  category: string;
  sort_key: string;
  span_end: string;
  primary_category: string;
  significance: number;
  summary: string;
  key_takeaway?: string;
  detailed_content?: string;
  source_id: string;
  source_title?: string;
  source_label?: string;
  source_url?: string;
  reference_count: number;
};

/** A source on the day it came out, with the claims drawn from it: when something was said, not when it happened. */
type Said = {
  source_id: string;
  title: string;
  source_type?: string | null;
  source_url?: string | null;
  released_on: string;
  precision: 'day' | 'month' | 'year';
  sort_key: string;
  claims: Array<{ event_id: string; label: string; primary_category: string; significance: number }>;
};
/** What the bars and category filters count: a dated event, or one claim of a source. */
/** What the bars count. A source known only by its year is in the year's bar but in no month's. */
type Counted = Pick<Pin, 'primary_category' | 'sort_key' | 'reference_count'> & { month_unknown?: boolean };
type View = 'both' | 'happened' | 'said';
const VIEWS: Array<{ id: View; label: string }> = [{ id: 'both', label: 'Everything' }, { id: 'happened', label: 'What happened' }, { id: 'said', label: 'What was said' }];

type DossierSource = {
  source_id: string;
  headline: string;
  outlet: string;
  kind: string;
  when?: string;
  url?: string | null;
  event_id: string;
};

type DossierReaction = {
  event_id: string;
  source_id: string;
  who: string;
  stance: string;
  line: string;
};

type Dossier = {
  event: {
    id: string;
    title: string;
    category: string;
    date?: string;
    /** When its source came out. */
    said_on?: string | null;
    reference_count: number;
    significance: number;
  };
  significance: string[];
  so_what?: string | null;
  reactions: DossierReaction[];
  sources: DossierSource[];
  watch: string[];
  analysis_labeled?: boolean;
  evidence_quote?: string | null;
  /** Names corrected from the transcript's spelling; the passage keeps the transcript's. */
  spelling?: Array<{ wrong: string; right: string }>;
  verified_at?: string | null;
};

const monthShort = (month: number) => new Intl.DateTimeFormat('en', {
  month: 'short',
  timeZone: 'UTC',
}).format(new Date(Date.UTC(2024, month - 1, 1)));

const formatMentions = (value: number) => {
  const count = Number(value || 0);
  if (count < 1_000) return String(count);
  const compacted = count / 1_000;
  return `${compacted >= 10 ? compacted.toFixed(1).replace(/\.0$/, '') : compacted.toFixed(1)}k`;
};

const samePin = (left: Pin, right: Pin) =>
  left.event_id === right.event_id && left.position === right.position;

const pinKey = (pin: Pin) => `${pin.event_id}-${pin.position}`;

const safeExternalUrl = (value?: string | null) => {
  const match = String(value ?? '').match(/https?:\/\/[^\s+]+/i);
  return match?.[0]?.replace(/[),.;]+$/, '') ?? null;
};

export function Timeline() {
  const guest = useIsGuest();
  const result = useQuery<{ pins: Pin[]; undated: Array<Pick<Pin, 'event_id' | 'summary' | 'source_id' | 'source_title' | 'label' | 'primary_category' | 'significance' | 'reference_count'>>; said?: Said[]; event_count: number; bounds: { min: string; max: string } }>('/timeline', [], guest ? GUEST_REFRESH_MS : 60_000);
  // Events that kept a label from the original taxonomy are shown under today's matching category.
  const pins = useMemo(() => (result.data?.pins ?? []).map((pin) => ({ ...pin, primary_category: currentCategory(pin.primary_category) })), [result.data]);
  const undated: Pin[] = (result.data?.undated ?? []).map(item => ({ ...item, primary_category: currentCategory(item.primary_category), position: -1, date: '', precision: 'unknown', sort_key: '', span_end: '', category: item.primary_category }));
  const said = useMemo(() => (result.data?.said ?? []).map((entry) => ({ ...entry, title: plainTitle(entry.title), claims: entry.claims.map((claim) => ({ ...claim, primary_category: currentCategory(claim.primary_category) })) })), [result.data]);
  const [view, setView] = useState<View>('both');
  // Everything the bars and filters count in this view.
  const counted = useMemo<Counted[]>(() => [
    ...(view === 'said' ? [] : pins),
    ...(view === 'happened' ? [] : said.flatMap((entry) => entry.claims.map((claim) => ({ primary_category: claim.primary_category, sort_key: entry.sort_key, reference_count: 1, month_unknown: entry.precision === 'year' })))),
  ], [pins, said, view]);
  const years = useMemo(
    () => [...new Set(counted.map((row) => Number(row.sort_key.slice(0, 4))).filter(Boolean))]
      .sort((a, b) => a - b),
    [counted],
  );
  const defaultYear = years.at(-1) ?? new Date().getUTCFullYear();
  const [chosenYear, setChosenYear] = useState<number | null>(null);
  const [category, setCategory] = useState('All');
  const [activeMonth, setActiveMonth] = useState<number | null>(null);
  const [selected, setSelected] = useState<Pin | null>(null);
  const [openSource, setOpenSource] = useState<Said | null>(null);
  // The source a claim was opened from, to go back to.
  const [cameFrom, setCameFrom] = useState<Said | null>(null);
  const [highlightedKey, setHighlightedKey] = useState('');
  const activeYear = chosenYear && years.includes(chosenYear) ? chosenYear : defaultYear;

  const inYear = (row: { sort_key: string }) => Number(row.sort_key.slice(0, 4)) === activeYear;
  const yearPins = useMemo(() => (view === 'said' ? [] : pins.filter(inYear)), [pins, activeYear, view]);
  const yearCounted = useMemo(() => counted.filter(inYear), [counted, activeYear]);
  const categories = useMemo(
    () => [...new Set(yearCounted.map((row) => row.primary_category))]
      .sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b))),
    [yearCounted],
  );
  // With a category chosen, a source shows only its claims in it.
  const visibleSaid = useMemo(() => (view === 'happened' ? [] : said.filter(inYear))
    .map((entry) => ({ entry, claims: category === 'All' ? entry.claims : entry.claims.filter((claim) => claim.primary_category === category) }))
    .filter((row) => row.claims.length)
    .sort((a, b) => a.entry.sort_key.localeCompare(b.entry.sort_key) || b.claims.length - a.claims.length), [said, activeYear, category, view]);
  const visible = yearPins.filter((pin) => category === 'All' || pin.primary_category === category);
  const topVisible = visible
    .slice()
    .sort((a, b) => Number(b.reference_count) - Number(a.reference_count) || b.significance - a.significance)[0];
  const activeKey = visible.some((pin) => pinKey(pin) === highlightedKey)
    ? highlightedKey
    : topVisible ? pinKey(topVisible) : '';

  const months = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const rows = visible
      .filter((pin) => Number(pin.sort_key.slice(5, 7)) === month)
      .sort((a, b) => Number(b.reference_count) - Number(a.reference_count) || b.significance - a.significance);
    const sources = visibleSaid.filter(({ entry }) => entry.precision !== 'year' && Number(entry.sort_key.slice(5, 7)) === month);
    return { month, rows, sources };
  }).filter((group) => group.rows.length || group.sources.length);
  // Sources known only by their year come after the months.
  const yearOnly = visibleSaid.filter(({ entry }) => entry.precision === 'year');

  const chooseYear = (year: number) => {
    setChosenYear(year);
    setActiveMonth(null);
    const available = new Set(counted
      .filter((row) => Number(row.sort_key.slice(0, 4)) === year)
      .map((row) => row.primary_category));
    if (category !== 'All' && !available.has(category)) setCategory('All');
  };

  const chooseCategory = (next: string) => {
    setCategory(next);
    setActiveMonth(null);
  };

  const jumpToMonth = (month: number) => {
    setActiveMonth(month);
    requestAnimationFrame(() => document
      .getElementById(`timeline-month-${month}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const chooseView = (next: View) => {
    setView(next);
    setCategory('All');
    setActiveMonth(null);
  };

  /** A claim opened from its source, as the claim window reads it. */
  const claimPin = (entry: Said, claim: Said['claims'][number]): Pin => ({
    ...claim, summary: claim.label, position: -1, date: '', precision: 'unknown', sort_key: '', span_end: '', category: claim.primary_category,
    source_id: entry.source_id, source_title: entry.title, reference_count: 1,
  });
  const openClaim = (entry: Said, claim: Said['claims'][number]) => {
    setCameFrom(entry);
    setSelected(claimPin(entry, claim));
    setOpenSource(null);
  };
  const nextFromSource = () => {
    if (!selected || !cameFrom) return;
    const at = cameFrom.claims.findIndex((claim) => claim.event_id === selected.event_id);
    openClaim(cameFrom, cameFrom.claims[(at + 1) % cameFrom.claims.length]);
  };

  const nextSignal = () => {
    if (!selected) return;
    const pool = (selected.precision === 'unknown' ? undated : yearPins)
      .filter((pin, index, rows) => pin.primary_category === selected.primary_category && rows.findIndex(row => row.event_id === pin.event_id) === index)
      .sort((a, b) => Number(b.reference_count) - Number(a.reference_count) || a.sort_key.localeCompare(b.sort_key));
    const current = pool.findIndex((pin) => pin.event_id === selected.event_id);
    const next = pool[(current + 1) % pool.length];
    if (next) {
      setSelected(next);
      setHighlightedKey(pinKey(next));
    }
  };
  const hasNext = selected && (selected.precision === 'unknown' ? undated : yearPins)
    .some(pin => pin.primary_category === selected.primary_category && pin.event_id !== selected.event_id);

  const openEvent = (pin: Pin) => {
    setCameFrom(null);
    setHighlightedKey(pinKey(pin));
    setSelected(pin);
  };

  if (result.loading && !result.data) return <LoadingRows rows={8} />;
  if (result.error) return <ErrorState error={result.error} retry={result.refetch} />;

  const chipClass = (active: boolean) => `flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition-all active:scale-95 ${active ? 'bg-surface-800 text-foreground ring-line-strong' : 'bg-surface-900/50 text-muted-foreground ring-line hover:text-foreground hover:ring-line-strong'}`;
  const peak = Math.max(...visible.map((pin) => Number(pin.reference_count || 1)), 1);

  return (
    <div className="pb-12 md:pb-16">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-4">
        <h1 className="text-[23px] font-medium tracking-tight text-foreground">Timeline</h1>
        <dl className="flex shrink-0 gap-6 font-mono">
          {view === 'said' ? null : <div><dd className="text-lg text-foreground">{new Set(visible.map(pin => pin.event_id)).size}</dd><dt className="text-[11px] tracking-widest uppercase text-dim">Events</dt></div>}
          {view === 'happened' ? null : <>
            <div><dd className="text-lg text-foreground" data-testid="timeline-source-count">{visibleSaid.length}</dd><dt className="text-[11px] tracking-widest uppercase text-dim">Sources</dt></div>
            <div><dd className="text-lg text-foreground">{visibleSaid.reduce((sum, row) => sum + row.claims.length, 0)}</dd><dt className="text-[11px] tracking-widest uppercase text-dim">Claims</dt></div>
          </>}
        </dl>
      </div>

      <div role="group" aria-label="What to show" className="mb-3 inline-flex rounded-lg border border-[var(--line-strong)] p-[3px]">
        {VIEWS.map((item) => <button key={item.id} type="button" data-testid={`timeline-view-${item.id}`} aria-pressed={view === item.id} onClick={() => chooseView(item.id)} className={`cursor-pointer rounded-[5px] px-3 py-1.5 text-[12.5px] transition-colors ${view === item.id ? 'bg-surface-800 text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{item.label}</button>)}
      </div>
      <p className="mb-4 max-w-[78ch] text-[12.5px] leading-relaxed text-muted-foreground">What happened goes by dates spelled out in the evidence. What was said goes by the day each episode or article came out.</p>
      {result.data?.undated?.length ? <details className="mb-5 rounded-lg border border-[var(--line)] p-4">
        <summary className="cursor-pointer text-[13px] font-medium">No date yet ({result.data.undated.length})</summary>
        <p className="mt-2 text-[12px] text-muted-foreground">These claims name no date, and it isn't known when their source came out.{guest ? '' : ' Add that on the source\'s page to put them on the Timeline.'}</p>
        <div className="mt-3 max-h-80 overflow-y-auto divide-y divide-[var(--line)]">{undated.map(item => <button data-testid="timeline-undated-event" type="button" key={item.event_id} onClick={() => openEvent(item)} className="block w-full py-3 text-left text-[13px] hover:text-[var(--accent-text)]">{item.label || item.summary}<span className="mt-1 block font-mono text-[11.5px] text-dim">{item.source_title}</span></button>)}</div>
      </details> : null}
      <section aria-label="Select year">
        <YearSelector pins={counted} years={years} activeYear={activeYear} activeCategory={category} onYearSelect={chooseYear} onCategorySelect={(year, next) => { chooseYear(year); setCategory(category === next && year === activeYear ? 'All' : next); }} />
      </section>

      {yearCounted.some((row) => !row.month_unknown) ? <section className="pt-4" aria-label="Year overview">
        <DensityStrip pins={yearCounted.filter((row) => !row.month_unknown)} categories={categories} activeCategory={category} activeMonth={activeMonth} onJump={jumpToMonth} onCategorySelect={(next) => chooseCategory(category === next ? 'All' : next)} />
        <p className="mt-2 font-mono text-[11px] tracking-widest uppercase text-dim">{activeYear} · bars split by category · click a color band to filter that category</p>
      </section> : null}

      <nav aria-label="Category filters" className="no-scrollbar flex gap-2 overflow-x-auto py-4">
        <button data-testid="timeline-category" aria-pressed={category === 'All'} type="button" onClick={() => chooseCategory('All')} className={chipClass(category === 'All')}>All Signals</button>
        {categories.map((item) => <button data-testid="timeline-category" aria-pressed={category === item} type="button" key={item} onClick={() => chooseCategory(item)} className={chipClass(category === item)}><span className="size-1.5 rounded-full" style={{ background: categoryColor(item) }} />{categoryLabel(item)}</button>)}
      </nav>

      {visible.length === 0 && visibleSaid.length === 0 ? <EmptyState title="No dated events in this view">Choose another year or category.</EmptyState> : null}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_290px]">
        <div className="min-w-0 divide-y divide-border">
          {months.map((group) => {
            const events = new Set(group.rows.map(pin => pin.event_id)).size;
            const claims = group.sources.reduce((sum, row) => sum + row.claims.length, 0);
            const summary = [events ? plural(events, 'event') : '', group.sources.length ? `${plural(group.sources.length, 'source')}, ${plural(claims, 'claim')}` : ''].filter(Boolean).join(' · ');
            return <section key={group.month} id={`timeline-month-${group.month}`} className="scroll-mt-24 py-5">
              <header className="sticky top-0 z-10 -mx-1 flex items-baseline gap-3 bg-background/90 px-1 py-1.5 backdrop-blur-sm">
                <h2 className="font-mono text-xs uppercase tracking-[0.2em] text-heading">{monthShort(group.month)}</h2>
                <span className="h-px flex-1 bg-border" />
                <span className="font-mono text-[11.5px] font-medium text-muted-foreground">{summary}</span>
              </header>
              {group.rows.length ? <>
              {group.sources.length ? <h3 className={SUBHEAD}>What happened</h3> : null}
              <ul className="mt-1.5">
                {group.rows.map((pin) => {
                  const references = Math.max(1, Number(pin.reference_count || 1));
                  const width = Math.max(2, references / peak * 100);
                  const active = pinKey(pin) === activeKey;
                  return <li key={pinKey(pin)}><button data-testid="timeline-event" type="button" onClick={() => openEvent(pin)} aria-current={active} className={`group grid w-full grid-cols-[28px_minmax(0,1fr)] items-center gap-3 rounded-md py-1.5 pr-2 pl-2 text-left transition-colors md:grid-cols-[32px_minmax(0,1fr)_120px] ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}>
                    <span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">{pin.precision === 'day' ? pin.sort_key.slice(8, 10) : pin.precision === 'month' ? 'mo' : pin.precision === 'quarter' ? 'qtr' : 'yr'}</span>
                    <span className="flex min-w-0 items-center gap-2.5"><span className="h-3.5 w-[3px] shrink-0 rounded-full" style={{ background: categoryColor(pin.primary_category), boxShadow: active ? `0 0 8px color-mix(in srgb, ${categoryColor(pin.primary_category)} 16%, transparent)` : undefined }} /><span className={`truncate text-[13px] transition-colors ${active ? 'text-heading' : 'text-foreground group-hover:text-heading'}`}>{pin.label || compact(pin.summary, 100)}</span><span className="hidden shrink-0 font-mono text-[11px] font-medium uppercase tracking-widest lg:inline" style={{ color: categoryColor(pin.primary_category) }}>{categoryLabel(pin.primary_category)}</span></span>
                    <span className="hidden items-center gap-2 md:flex"><span className="h-[3px] flex-1 overflow-hidden rounded-full bg-surface-800"><span className="block h-full rounded-full" style={{ width: `${width}%`, background: categoryColor(pin.primary_category) }} /></span><span className="w-10 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">{formatMentions(references)}</span></span>
                  </button></li>;
                })}
              </ul>
              </> : null}
              {group.sources.length ? <>
                {group.rows.length ? <h3 className={SUBHEAD}>What was said</h3> : null}
                <SaidList rows={group.sources} onOpen={setOpenSource} />
              </> : null}
            </section>;
          })}
          {yearOnly.length ? <section className="py-5">
            <header className="flex items-baseline gap-3 px-1 py-1.5"><h2 className="font-mono text-xs uppercase tracking-[0.2em] text-heading">{activeYear}, month not known</h2><span className="h-px flex-1 bg-border" /></header>
            <SaidList rows={yearOnly} onOpen={setOpenSource} />
          </section> : null}
        </div>

        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          {visible.length ? <div className="rounded-lg ring-1 ring-line">
            <div className="flex items-baseline justify-between border-b border-border px-3 py-2"><h2 className="font-mono text-[11.5px] uppercase tracking-widest text-dim">Top signals</h2><span className="font-mono text-[11.5px] text-dim">{visible.length}</span></div>
            <ul className="max-h-[420px] overflow-y-auto lg:max-h-[560px]">
              {visible.slice().sort((a, b) => Number(b.reference_count) - Number(a.reference_count) || b.significance - a.significance).map((pin) => {
                const active = pinKey(pin) === activeKey;
                return <li key={`signal-${pinKey(pin)}`}><button type="button" onClick={() => openEvent(pin)} className={`flex w-full items-center gap-2.5 border-b border-border/60 px-3 py-2 text-left transition-colors ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}><span className="size-2 shrink-0 rounded-full" style={{ background: categoryColor(pin.primary_category) }} /><span className="min-w-0 flex-1"><span className={`block truncate text-xs ${active ? 'text-heading' : 'text-foreground'}`}>{pin.label || compact(pin.summary, 70)}</span><span className="font-mono text-[11px] uppercase tracking-widest text-dim">{monthShort(Number(pin.sort_key.slice(5, 7)))} · {categoryLabel(pin.primary_category)}</span></span><span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">{formatMentions(Math.max(1, Number(pin.reference_count || 1)))}</span></button></li>;
              })}
            </ul>
          </div> : null}
          {visibleSaid.length ? <div className="rounded-lg ring-1 ring-line" data-testid="timeline-top-sources">
            <div className="flex items-baseline justify-between border-b border-border px-3 py-2"><h2 className="font-mono text-[11.5px] uppercase tracking-widest text-dim">Most claims</h2><span className="font-mono text-[11.5px] text-dim">{activeYear}</span></div>
            <ul>
              {visibleSaid.slice().sort((a, b) => b.claims.length - a.claims.length).slice(0, TOP_SOURCES).map(({ entry, claims }) => <li key={entry.source_id}><button type="button" onClick={() => setOpenSource(entry)} className="flex w-full items-center gap-2.5 border-b border-border/60 px-3 py-2 text-left transition-colors hover:bg-surface-900/70"><span className="min-w-0 flex-1"><span className="block truncate text-xs text-foreground">{entry.title}</span><span className="font-mono text-[11px] text-dim">{formatDate(entry.released_on)}</span></span><span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">{claims.length}</span></button></li>)}
            </ul>
          </div> : null}
        </div>
      </div>

      {selected ? <TimelineDialog pin={selected} close={() => { setSelected(null); setCameFrom(null); }}
        next={cameFrom ? cameFrom.claims.length > 1 ? { label: 'Next claim from this source', go: nextFromSource } : undefined : hasNext ? { label: `Next ${categoryLabel(selected.primary_category)} Signal`, go: nextSignal } : undefined}
        back={cameFrom ? () => { setOpenSource(cameFrom); setSelected(null); setCameFrom(null); } : undefined} /> : null}
      {openSource ? <SourceDialog entry={openSource} category={category} close={() => setOpenSource(null)} openClaim={(claim) => openClaim(openSource, claim)} /> : null}
    </div>
  );
}

const SUBHEAD = 'mt-3 px-2 font-mono text-[11px] tracking-[0.08em] text-dim';
/** Sources listed under "Most claims". */
const TOP_SOURCES = 12;

/** The categories of some claims as a small stacked bar, largest first. */
function CategoryBar({ claims, className }: { claims: Said['claims']; className: string }) {
  const counts = new Map<string, number>();
  for (const claim of claims) counts.set(claim.primary_category, (counts.get(claim.primary_category) ?? 0) + 1);
  return <span aria-hidden="true" className={`flex overflow-hidden rounded-full ${className}`}>
    {[...counts].sort((a, b) => b[1] - a[1]).map(([category, count]) => <span key={category} style={{ flexGrow: count, background: categoryColor(category) }} />)}
  </span>;
}

/** Episodes and articles in the order they came out; each opens to its claims. */
function SaidList({ rows, onOpen }: { rows: Array<{ entry: Said; claims: Said['claims'] }>; onOpen: (entry: Said) => void }) {
  return <ul className="mt-1.5">
    {rows.map(({ entry, claims }) => <li key={entry.source_id}><button data-testid="timeline-source" type="button" onClick={() => onOpen(entry)} className="group grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 rounded-md py-1.5 pr-2 pl-2 text-left transition-colors hover:bg-surface-900/70 md:grid-cols-[32px_minmax(0,1fr)_120px]">
      <span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">{entry.precision === 'day' ? entry.sort_key.slice(8, 10) : entry.precision === 'month' ? 'mo' : 'yr'}</span>
      <span className="flex min-w-0 items-center gap-2.5"><span aria-hidden="true" className="font-serif text-[15px] leading-none text-dim">“</span><span className="truncate text-[13px] text-foreground transition-colors group-hover:text-heading">{entry.title}</span><span className="hidden shrink-0 font-mono text-[11px] text-dim lg:inline">{sourceKind(entry.source_type)}</span></span>
      <span className="flex items-center gap-2"><CategoryBar claims={claims} className="hidden h-[3px] flex-1 md:flex" /><span className="shrink-0 text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">{plural(claims.length, 'claim')}</span></span>
    </button></li>)}
  </ul>;
}

/** One source and everything drawn from it. */
function SourceDialog({ entry, category, close, openClaim }: { entry: Said; category: string; close: () => void; openClaim: (claim: Said['claims'][number]) => void }) {
  const guest = useIsGuest();
  const url = safeExternalUrl(entry.source_url);
  // The chosen category's claims first, then the rest.
  const claims = category === 'All' ? entry.claims : [...entry.claims].sort((a, b) => Number(b.primary_category === category) - Number(a.primary_category === category));
  return <ExactDialog open onOpenChange={(open) => { if (!open) close(); }} closeLabel="Close source" accessibleTitle={entry.title} labelledBy="timeline-source-title" describedBy="timeline-source-claims">
    <div data-testid="timeline-source-dialog" className="p-5 md:p-6">
      <div className="space-y-1.5 pr-8">
        <span className="font-mono text-[11.5px] text-dim">{sourceKind(entry.source_type)} · came out {formatDate(entry.released_on)}</span>
        <h2 id="timeline-source-title" className="text-lg font-medium leading-snug text-heading md:text-xl">{entry.title}</h2>
        <p className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px]">
          {url ? <a href={url} target="_blank" rel="noreferrer noopener" className="text-[var(--accent-text)]">Open the original ↗</a> : null}
          <Link to={`/sources/${encodeURIComponent(entry.source_id)}`} className="text-[var(--accent-text)]">{guest ? 'About this source' : 'Read retained source'}</Link>
        </p>
      </div>
      <div id="timeline-source-claims" className="mt-5 border-t-2 border-[var(--line)] pt-3">
        <span className="mb-1 block font-mono text-[11.5px] text-dim">{plural(entry.claims.length, 'claim')} from this source</span>
        <ul className="divide-y divide-[var(--line)]">
          {claims.map((claim) => <li key={claim.event_id}><button data-testid="timeline-source-claim" type="button" onClick={() => openClaim(claim)} className="flex w-full items-start gap-3 py-2.5 text-left transition-colors hover:text-[var(--accent-text)]">
            <span aria-hidden="true" className="mt-[7px] size-[7px] shrink-0 rounded-full" style={{ background: categoryColor(claim.primary_category) }} />
            <span className="min-w-0"><span className="block font-serif text-[15px] leading-relaxed text-pretty">{claim.label}</span><span className="font-mono text-[11px] text-dim">{categoryLabel(claim.primary_category)}</span></span>
          </button></li>)}
        </ul>
      </div>
    </div>
  </ExactDialog>;
}

function YearSelector({ pins, years, activeYear, activeCategory, onYearSelect, onCategorySelect }: {
  pins: Counted[];
  years: number[];
  activeYear: number;
  activeCategory: string;
  onYearSelect: (year: number) => void;
  onCategorySelect: (year: number, category: string) => void;
}) {
  const totals = years.map((year) => {
    const rows = pins.filter((pin) => Number(pin.sort_key.slice(0, 4)) === year);
    const categories = [...new Set(rows.map((pin) => pin.primary_category))]
      .sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
    const segments = categories.map((category) => ({
      category,
      value: rows
        .filter((pin) => pin.primary_category === category)
        .reduce((sum, pin) => sum + Math.max(1, Number(pin.reference_count || 1)), 0),
    }));
    return {
      year,
      count: rows.length,
      total: segments.reduce((sum, segment) => sum + segment.value, 0),
      segments,
    };
  });
  const peak = Math.max(...totals.map((item) => item.total), 1);
  // On a phone the years are wider than the screen, so the strip moves to the year being shown.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = strip.current?.getBoundingClientRect();
    const year = strip.current?.querySelector('[aria-selected="true"]')?.getBoundingClientRect();
    if (!strip.current || !box || !year) return;
    if (year.right > box.right) strip.current.scrollLeft += year.right - box.right;
    else if (year.left < box.left) strip.current.scrollLeft -= box.left - year.left;
  }, [activeYear, years.length]);

  return (
    <div ref={strip} role="tablist" aria-label="Select year" className="no-scrollbar flex items-end gap-1 overflow-x-auto">
      {totals.map((item) => {
        const active = item.year === activeYear;
        const height = item.total / peak * 100;
        return <button data-testid="timeline-year" key={item.year} role="tab" aria-selected={active} type="button" onClick={() => onYearSelect(item.year)} className={`group flex min-w-[54px] flex-1 flex-col items-center gap-1.5 rounded-md px-1.5 pt-2 pb-1.5 transition-colors ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}>
          <span className="flex h-8 w-full items-end overflow-hidden rounded-[2px]">
            <span className="flex w-full flex-col-reverse transition-all duration-300" style={{ height: `${Math.max(6, height)}%` }}>
              {item.segments.map((segment) => <span data-testid="timeline-year-segment" key={segment.category} role="button" tabIndex={0} title={`${categoryLabel(segment.category)}: ${formatMentions(segment.value)}`} aria-label={`${categoryLabel(segment.category)} in ${item.year}: ${formatMentions(segment.value)}`} className="w-full cursor-pointer transition-opacity" style={{ height: `${segment.value / item.total * 100}%`, background: categoryColor(segment.category), opacity: activeCategory === 'All' || activeCategory === segment.category ? 1 : .18 }} onClick={(event) => { event.stopPropagation(); onCategorySelect(item.year, segment.category); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onCategorySelect(item.year, segment.category); } }} />)}
            </span>
          </span>
          <span className={`font-mono text-[11px] tabular-nums transition-colors ${active ? 'text-heading' : 'text-dim group-hover:text-muted-foreground'}`}>{item.year}</span>
          <span className="font-mono text-[11px] text-dim">{item.count}</span>
        </button>;
      })}
    </div>
  );
}

function DensityStrip({ pins, categories, activeCategory, activeMonth, onJump, onCategorySelect }: {
  pins: Counted[];
  categories: string[];
  activeCategory: string;
  activeMonth: number | null;
  onJump: (month: number) => void;
  onCategorySelect: (category: string) => void;
}) {
  const monthTotals = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    const rows = pins.filter((pin) => Number(pin.sort_key.slice(5, 7)) === month);
    const segments = categories.map((category) => ({
      category,
      value: rows
        .filter((pin) => pin.primary_category === category)
        .reduce((sum, pin) => sum + Math.max(1, Number(pin.reference_count || 1)), 0),
    }));
    return { month, rows, segments, total: segments.reduce((sum, segment) => sum + segment.value, 0) };
  });
  const peak = Math.max(...monthTotals.map((item) => item.total), 1);

  return (
    <div className="grid grid-cols-12 gap-0.5 md:gap-1.5" aria-label="Event density by month">
      {monthTotals.map((item) => {
        const active = activeMonth === item.month;
        const height = item.total / peak * 100;
        return <div key={item.month} className={`group flex min-w-0 flex-col justify-end gap-1.5 rounded-md px-0.5 md:px-1 pt-2 pb-1.5 transition-colors ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}>
          <button data-testid="timeline-month" type="button" onClick={() => onJump(item.month)} aria-label={`Jump to ${monthShort(item.month)}: ${plural(item.rows.length, 'entry', 'entries')}`} className="flex h-16 w-full items-end overflow-hidden rounded-[3px] md:h-20">
            <span className="flex w-full flex-col-reverse overflow-hidden rounded-[2px] transition-all duration-300" style={{ height: `${Math.max(4, height)}%` }}>
              {item.segments.map((segment) => segment.value ? <span data-testid="timeline-month-segment" key={segment.category} role="button" tabIndex={0} title={`${categoryLabel(segment.category)}: ${formatMentions(segment.value)}`} className="w-full cursor-pointer transition-opacity" style={{ height: `${segment.value / item.total * 100}%`, background: categoryColor(segment.category), opacity: activeCategory === 'All' || activeCategory === segment.category ? 1 : .18 }} onClick={(event) => { event.stopPropagation(); onJump(item.month); onCategorySelect(segment.category); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onCategorySelect(segment.category); } }} /> : null)}
            </span>
          </button>
          <span className={`text-center font-mono text-[10px] md:text-[11px] uppercase md:tracking-widest transition-colors ${active ? 'text-heading' : 'text-dim group-hover:text-muted-foreground'}`}>{monthShort(item.month)}</span>
        </div>;
      })}
    </div>
  );
}

function TimelineDialog({ pin, close, next, back }: {
  pin: Pin;
  close: () => void;
  next?: { label: string; go: () => void };
  /** Back to the source this claim was opened from. */
  back?: () => void;
}) {
  const guest = useIsGuest();
  const dossier = useQuery<Dossier>(`/timeline/${encodeURIComponent(pin.event_id)}/dossier`, [pin.event_id]);
  const data = dossier.data;
  const descriptionId = `timeline-dialog-description-${pin.event_id}`;

  return (
    <ExactDialog open onOpenChange={(open) => { if (!open) close(); }} closeLabel="Close event details" accessibleTitle={pin.label || compact(pin.summary, 140)} labelledBy="timeline-dialog-title" describedBy={descriptionId}>
      <div data-testid="timeline-dossier" className="p-5 md:p-6">
        {back ? <button type="button" data-testid="timeline-back-to-source" onClick={back} className="mb-3 cursor-pointer font-mono text-[11.5px] text-[var(--accent-text)] underline-offset-2 hover:underline">← All claims from this source</button> : null}
        <div className="flex items-start justify-between gap-4 pr-8">
          <div className="min-w-0 space-y-1">
            <span className="font-mono text-[11.5px] uppercase tracking-widest" style={{ color: categoryColor(pin.primary_category) }}>{categoryLabel(pin.primary_category)}</span>
            <h2 id="timeline-dialog-title" className="text-lg font-medium leading-snug text-heading md:text-xl">{pin.label || compact(pin.summary, 140)}</h2>
            <span className="block font-mono text-[11.5px] text-muted-foreground">{[pin.precision === 'unknown' ? '' : pin.precision === 'day' ? formatDate(pin.date) : `${pin.date} (${pin.precision})`, data?.event.said_on ? `said ${formatDate(data.event.said_on)}` : ''].filter(Boolean).join(' · ') || (data ? 'Date not known' : ' ')}</span>
          </div>
          <div className="shrink-0 text-right"><div className="font-mono text-xl text-heading">{formatMentions(Math.max(1, Number(pin.reference_count || 1)))}</div><div className="text-[11px] uppercase tracking-tighter text-muted-foreground md:text-[11.5px]">Mentions</div></div>
        </div>

        {dossier.loading && !data ? <div className="mt-4"><LoadingRows rows={4} /></div> : null}
        {dossier.error ? <div className="mt-4"><ErrorState error={dossier.error} retry={dossier.refetch} /></div> : null}

        {data ? <>
          <div id={descriptionId} className="mt-4 space-y-3 border-l-2 border-[var(--brass)] pl-4">
            {data.significance.map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 24)}`} className="max-w-[64ch] font-serif text-[15px] leading-relaxed text-pretty text-foreground">{readableText(paragraph, data.analysis_labeled ? Number.MAX_SAFE_INTEGER : 760)}</p>)}
          </div>

          {data.so_what ? <div className="mt-4 rounded-[5px] bg-surface-800/60 px-4 py-3 text-foreground"><span className="mb-2 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Why it matters{data.analysis_labeled ? ' · Analysis based on the source' : ''}</span><p className="font-serif text-[14px] leading-relaxed">{readableText(data.so_what, 520)}</p></div> : null}

          {data.reactions.length ? <div data-testid="timeline-dossier-reactions" className="mt-6 border-t-2 border-[var(--line)] pt-4">
            <span className="mb-3 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Related source claims · {data.reactions.length}</span>
            <div className="space-y-2.5">
              {data.reactions.map((reaction) => <div key={`${reaction.event_id}-${reaction.source_id}-${reaction.line.slice(0, 20)}`} className="rounded-[5px] border border-[var(--line)] px-3 py-2.5"><div className="mb-1 flex items-center gap-2"><span className="text-[11.5px] font-medium text-foreground">{readableText(reaction.who, 90)}</span><span className="rounded-[3px] bg-surface-800 px-[5px] py-[1.5px] font-mono text-[11px] text-muted-foreground">{categoryLabel(reaction.stance)}</span></div><p className="font-serif text-[14px] leading-relaxed text-pretty text-foreground">{readableText(reaction.line, 520)}</p></div>)}
            </div>
          </div> : null}

          {data.evidence_quote ? <details className="mt-5 rounded-[5px] border border-[var(--line)] px-4 py-3">
            <summary className="cursor-pointer font-mono text-[11.5px] text-muted-foreground">Read the supporting passage</summary>
            <blockquote className="mt-3 whitespace-pre-wrap break-words font-serif text-[14px] leading-relaxed text-foreground">{readableText(data.evidence_quote, Number.MAX_SAFE_INTEGER)}</blockquote>
          </details> : null}
          {data.spelling?.length ? <p className="mt-2 font-mono text-[11px] text-dim" data-testid="timeline-spelling">Spelling corrected: {data.spelling.map((pair) => `${pair.wrong} → ${pair.right}`).join(', ')}. The passage keeps the transcript's spelling.</p> : null}

          <div data-testid="timeline-dossier-sources" className="mt-6 border-t-2 border-[var(--line)] pt-4">
            <span className="mb-3 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">Sources · {data.sources.length}</span>
            <div className="space-y-1.5">
              {data.sources.map((source) => {
                const url = safeExternalUrl(source.url);
                const content = <><div className="flex items-baseline justify-between gap-3"><span className="text-[11.5px] leading-snug text-foreground">{readableText(source.headline, 180)}</span><span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--accent-text)]">{sourceKind(source.kind)}{url ? ' ↗' : ''}</span></div><span className="mt-1 block font-mono text-[11.5px] text-muted-foreground">{readableText(source.outlet, 100)}{source.when ? ` · came out ${formatDate(source.when)}` : ''}</span></>;
                const className = "block rounded-[5px] border border-[var(--line)] px-3 py-2.5 transition-colors hover:border-[var(--brass)] hover:bg-surface-800/60";
                return <div key={source.source_id}>{url ? <a data-testid="timeline-dossier-source" className={className} href={url} target="_blank" rel="noreferrer noopener">{content}</a> : <div data-testid="timeline-dossier-source" className={className}>{content}</div>}<Link to={`/sources/${encodeURIComponent(source.source_id)}`} className="mt-1.5 inline-block px-3 font-mono text-[11.5px] text-[var(--accent-text)]">{guest ? 'About this source' : 'Read retained source'}</Link></div>;
              })}
            </div>
          </div>

          {data.watch.length ? <div data-testid="timeline-dossier-watch" className="mt-6 border-t-2 border-[var(--line)] pt-4">
            <span className="mb-2 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">What to watch</span>
            <ul className="list-disc space-y-2 pl-4">{data.watch.map((item) => <li key={item} className="text-[13px] leading-relaxed text-foreground">{readableText(item, 420)}</li>)}</ul>
          </div> : null}

          <div data-testid="timeline-dossier-footer" className="mt-6 flex flex-wrap items-center gap-4">
            {next ? <button type="button" onClick={next.go} className="flex items-center gap-2 rounded-md bg-surface-800 py-2 pr-3 pl-2 text-xs font-medium text-foreground ring-1 ring-border transition-all hover:ring-line-strong active:scale-[0.98]"><span className="flex size-4 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in srgb, ${categoryColor(pin.primary_category)} 16%, transparent)` }}><span className="size-1.5 rounded-full" style={{ background: categoryColor(pin.primary_category) }} /></span>{next.label}</button> : null}
            <span className="font-mono text-[11.5px] text-dim">Added to the site {formatDate(data.verified_at)}</span>
          </div>
        </> : null}
      </div>
    </ExactDialog>
  );
}
