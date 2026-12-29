import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState, ErrorState, LoadingRows } from '../components/Desk';
import { ExactDialog } from '../components/ExactDialog';
import { api, invalidate, useQuery } from '../lib/api';
import { categoryColor, categoryLabel, compact, currentCategory, formatDate, plainTitle, plural, readableText, sourceKind } from '../lib/desk';
import { exploreHref } from '../lib/explore';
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
  /** What the sources call it, for an event found in the sources. */
  also?: string[];
};

type DossierSource = {
  source_id: string;
  headline: string;
  outlet: string;
  kind: string;
  when?: string;
  url?: string | null;
  event_id: string;
  /** The passage that shows the event, for one found in the sources. */
  passage?: string | null;
  /** What this source tells of it, once or more often. `ref` is there for Mark, who can take one out or name the event after it. */
  accounts?: Array<{ title: string; passage: string | null; ref?: string }>;
};

/** How the date of an event found in the sources is known. */
type DateBasis = {
  by: 'said' | 'news' | 'web' | 'known' | 'import' | 'mark';
  /** The page on the web that shows the date. */
  page?: { url: string; title: string };
  /** What the sources give is only an estimate from the day one came out. */
  estimated?: boolean;
  /** The words that say when, the source they are in and when that came out. */
  words?: string[];
  source_title?: string;
  released_on?: string | null;
  /** What the sources give, when the day itself is from elsewhere, and whether that day fits it. */
  said?: { date: string; precision: string } | null;
  said_fits?: boolean | null;
  others: Array<{ date: string; precision: string; source_title: string }>;
  known_differs?: string | null;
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
    precision?: string;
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
  /** True for an event found in the sources; imported ones have none of the fields below. */
  found?: boolean;
  dated?: DateBasis | null;
  /** When the web was searched for its day, and whether it can be; only for Mark. */
  searched_at?: string | null;
  can_search?: boolean;
};

const monthShort = (month: number) => new Intl.DateTimeFormat('en', {
  month: 'short',
  timeZone: 'UTC',
}).format(new Date(Date.UTC(2024, month - 1, 1)));

type Dated = Pick<Pin, 'precision' | 'date' | 'sort_key'>;
const yearOf = (pin: Dated) => pin.sort_key.slice(0, 4);
const monthOf = (pin: Dated) => Number(pin.sort_key.slice(5, 7));
const quarterOf = (pin: Dated) => `Q${Math.ceil(monthOf(pin) / 3)}`;
/** An event known only by its quarter or year belongs to no month. */
const hasMonth = (pin: Dated) => pin.precision === 'day' || pin.precision === 'about' || pin.precision === 'month';
/** As much of the date as is known, beside the event: "18", "~18" for about that day, "Apr", "Q2" or "2024". */
const dayLabel = (pin: Dated) => pin.precision === 'day' ? pin.sort_key.slice(8, 10) : pin.precision === 'about' ? `~${pin.sort_key.slice(8, 10)}` : pin.precision === 'month' ? monthShort(monthOf(pin)) : pin.precision === 'quarter' ? quarterOf(pin) : yearOf(pin);
/** The same in full: "Apr 18, 2024", "About Apr 18, 2024", "Apr 2024", "Q2 2024" or "2024". */
const fullDate = (pin: Dated) => pin.precision === 'quarter' ? `${quarterOf(pin)} ${yearOf(pin)}` : `${pin.precision === 'about' ? 'About ' : ''}${formatDate(pin.date)}`;
/** A date as the sources or a page give it, ready to be written out. */
const asDated = ({ date, precision }: { date: string; precision: string }): Dated => ({ date, precision, sort_key: date.includes('Q') ? `${date.slice(0, 4)}-${String(Number(date.slice(-1)) * 3 - 2).padStart(2, '0')}-01` : date });
const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
/** Where an event stands in its year: by day, then a month's events without a day, then those known only by quarter, then by year. */
const place = (pin: Dated) => pin.precision === 'day' || pin.precision === 'about' ? `0 ${pin.sort_key}` : pin.precision === 'month' ? `0 ${pin.sort_key.slice(0, 7)}-99` : `${pin.precision === 'quarter' ? 1 : 2} ${pin.sort_key}`;
const inOrder = (a: Pin, b: Pin) => place(a).localeCompare(place(b)) || Number(b.reference_count) - Number(a.reference_count) || b.significance - a.significance;

/** Known to the whole industry, or told by three sources or more. */
const isBig = (pin: Pin) => pin.significance >= 5 || Number(pin.reference_count) >= 3;
/** Events listed beside the months as the most mentioned. */
const TOP_LISTED = 50;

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
  // The events found in the sources, before Mark has put them on the Timeline.
  const [params] = useSearchParams();
  const preview = !guest && params.get('preview') === '1';
  const result = useQuery<{ pins: Pin[]; event_count: number; bounds: { min: string; max: string }; found?: boolean }>(preview ? '/timeline?preview=1' : '/timeline', [preview], guest ? GUEST_REFRESH_MS : 60_000);
  const [bigOnly, setBigOnly] = useState(false);
  const [search, setSearch] = useState('');
  const found = result.data?.found === true;
  const bigCount = useMemo(() => (result.data?.pins ?? []).filter(isBig).length, [result.data]);
  // Events that kept a label from the original taxonomy are shown under today's matching category.
  const pins = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (result.data?.pins ?? []).filter((pin) => (!(found && bigOnly) || isBig(pin)) && words.every((word) => `${pin.label} ${pin.summary} ${pin.also?.join(' ') ?? ''}`.toLowerCase().includes(word)))
      .map((pin) => ({ ...pin, primary_category: currentCategory(pin.primary_category) }));
  }, [result.data, found, bigOnly, search]);
  const years = useMemo(
    () => [...new Set(pins.map((pin) => Number(pin.sort_key.slice(0, 4))).filter(Boolean))]
      .sort((a, b) => a - b),
    [pins],
  );
  const defaultYear = years.at(-1) ?? new Date().getUTCFullYear();
  const [chosenYear, setChosenYear] = useState<number | null>(null);
  const [category, setCategory] = useState('All');
  const [activeMonth, setActiveMonth] = useState<number | null>(null);
  const [selected, setSelected] = useState<Pin | null>(null);
  const [highlightedKey, setHighlightedKey] = useState('');
  const activeYear = chosenYear && years.includes(chosenYear) ? chosenYear : defaultYear;

  const yearPins = useMemo(
    () => pins.filter((pin) => Number(pin.sort_key.slice(0, 4)) === activeYear),
    [pins, activeYear],
  );
  const categories = useMemo(
    () => [...new Set(yearPins.map((pin) => pin.primary_category))]
      .sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b))),
    [yearPins],
  );
  const visible = yearPins.filter((pin) => category === 'All' || pin.primary_category === category);
  const topVisible = visible
    .slice()
    .sort((a, b) => Number(b.reference_count) - Number(a.reference_count) || b.significance - a.significance)[0];
  const activeKey = visible.some((pin) => pinKey(pin) === highlightedKey)
    ? highlightedKey
    : topVisible ? pinKey(topVisible) : '';

  const months = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    return { month, rows: visible.filter((pin) => hasMonth(pin) && monthOf(pin) === month).sort(inOrder) };
  }).filter((group) => group.rows.length);
  const monthUnknown = visible.filter((pin) => !hasMonth(pin)).sort(inOrder);

  const chooseYear = (year: number) => {
    setChosenYear(year);
    setActiveMonth(null);
    const available = new Set(pins
      .filter((pin) => Number(pin.sort_key.slice(0, 4)) === year)
      .map((pin) => pin.primary_category));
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

  /** The next event in time in the same category, past other dates of the record being read. */
  const nextSignal = () => {
    if (!selected) return;
    const pool = yearPins.filter((pin) => pin.primary_category === selected.primary_category).sort(inOrder);
    const at = pool.findIndex((pin) => samePin(pin, selected));
    const next = [...pool.slice(at + 1), ...pool.slice(0, at)].find((pin) => pin.event_id !== selected.event_id);
    if (next) openEvent(next);
  };
  const hasNext = selected && yearPins.some((pin) => pin.primary_category === selected.primary_category && pin.event_id !== selected.event_id);

  const openEvent = (pin: Pin) => {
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
          <div><dd className="text-lg text-foreground" data-testid="timeline-count">{visible.length}</dd><dt className="text-[11px] tracking-widest uppercase text-dim">{visible.length === 1 ? 'Event' : 'Events'} in {activeYear}</dt></div>
        </dl>
      </div>

      {preview ? <PreviewBar /> : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="max-w-[78ch] text-[12.5px] leading-relaxed text-muted-foreground">What happened and when, by the dates the sources give.{found ? ' A ~ before the day means about that day.' : ''}</p>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <input type="search" aria-label="Search the Timeline" placeholder="Search every year" value={search} onChange={(event) => { setSearch(event.target.value); setCategory('All'); setActiveMonth(null); }} className="min-h-8 min-w-0 flex-1 rounded-full border border-[var(--line-strong)] bg-background px-3.5 text-xs text-foreground placeholder:text-dim focus:border-[var(--brass)] focus:outline-none sm:w-[190px] sm:flex-none" />
          {found && bigCount > 0 && (bigOnly || search || bigCount < pins.length) ? <button data-testid="timeline-big-only" type="button" aria-pressed={bigOnly} title="Known to the whole industry, or told by three sources or more" onClick={() => { setBigOnly(!bigOnly); setActiveMonth(null); }} className={chipClass(bigOnly)}>Big events only ({bigCount})</button> : null}
        </div>
      </div>
      <section aria-label="Select year">
        <YearSelector pins={pins} years={years} activeYear={activeYear} activeCategory={category} onYearSelect={chooseYear} onCategorySelect={(year, next) => { chooseYear(year); setCategory(category === next && year === activeYear ? 'All' : next); }} />
      </section>

      {yearPins.some(hasMonth) ? <section className="pt-4" aria-label="Year overview">
        <DensityStrip pins={yearPins.filter(hasMonth)} categories={categories} activeCategory={category} activeMonth={activeMonth} onJump={jumpToMonth} onCategorySelect={(next) => chooseCategory(category === next ? 'All' : next)} />
        <p className="mt-2 font-mono text-[11px] tracking-widest uppercase text-dim">{activeYear} · bars split by category · click a color band to filter that category</p>
      </section> : null}

      <nav aria-label="Category filters" className="no-scrollbar flex gap-2 overflow-x-auto py-4">
        <button data-testid="timeline-category" aria-pressed={category === 'All'} type="button" onClick={() => chooseCategory('All')} className={chipClass(category === 'All')}>All Signals</button>
        {categories.map((item) => <button data-testid="timeline-category" aria-pressed={category === item} type="button" key={item} onClick={() => chooseCategory(item)} className={chipClass(category === item)}><span className="size-1.5 rounded-full" style={{ background: categoryColor(item) }} />{categoryLabel(item)}</button>)}
      </nav>

      {visible.length === 0 ? search ? <EmptyState title="Nothing on the Timeline matches that">Try fewer or other words{bigOnly ? ', or turn off Big events only' : ''}.</EmptyState> : <EmptyState title="No dated events in this view">Choose another year or category.</EmptyState> : null}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_290px]">
        <div className="min-w-0 divide-y divide-border">
          {months.map((group) => <section key={group.month} id={`timeline-month-${group.month}`} className="scroll-mt-24 py-5">
            <GroupHeader title={monthShort(group.month)} pins={group.rows} />
            <EventList pins={group.rows} peak={peak} activeKey={activeKey} onOpen={openEvent} />
          </section>)}
          {monthUnknown.length ? <section data-testid="timeline-month-unknown" className="py-5">
            <GroupHeader title="Month not known" pins={monthUnknown} />
            <EventList pins={monthUnknown} peak={peak} activeKey={activeKey} onOpen={openEvent} />
          </section> : null}
        </div>

        <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-lg ring-1 ring-line">
            <div className="flex items-baseline justify-between border-b border-border px-3 py-2"><h2 className="font-mono text-[11.5px] uppercase tracking-widest text-dim">Top signals</h2><span className="font-mono text-[11.5px] text-dim">{Math.min(visible.length, TOP_LISTED)}</span></div>
            <ul className="max-h-[420px] overflow-y-auto lg:max-h-[560px]">
              {visible.slice().sort((a, b) => Number(b.reference_count) - Number(a.reference_count) || b.significance - a.significance).slice(0, TOP_LISTED).map((pin) => {
                const active = pinKey(pin) === activeKey;
                return <li key={`signal-${pinKey(pin)}`}><button type="button" onClick={() => openEvent(pin)} className={`flex w-full items-center gap-2.5 border-b border-border/60 px-3 py-2 text-left transition-colors ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}><span className="size-2 shrink-0 rounded-full" style={{ background: categoryColor(pin.primary_category) }} /><span className="min-w-0 flex-1"><span className={`block truncate text-xs ${active ? 'text-heading' : 'text-foreground'}`}>{pin.label || compact(pin.summary, 70)}</span><span className="font-mono text-[11px] uppercase tracking-widest text-dim">{hasMonth(pin) ? monthShort(monthOf(pin)) : dayLabel(pin)} · {categoryLabel(pin.primary_category)}</span></span><span className="shrink-0 font-mono text-[11.5px] text-muted-foreground">{formatMentions(Math.max(1, Number(pin.reference_count || 1)))}</span></button></li>;
              })}
            </ul>
          </div>
        </div>
      </div>

      {selected ? <TimelineDialog pin={selected} close={() => setSelected(null)} nextSignal={hasNext ? nextSignal : undefined} onChanged={result.refetch} /> : null}
    </div>
  );
}

/** Above the events found in the sources, while the Timeline still shows the imported ones. */
function PreviewBar() {
  const status = useQuery<{ live: { on: boolean }; sources: { read: number; total: number; imported: number } }>('/prompt-controls/timeline/events');
  return <div data-testid="timeline-preview" className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-[var(--brass)] px-4 py-3">
    <p className="text-[13px] text-foreground">{status.data?.live.on ? 'These events are on your Timeline now.' : <>Preview. These events are not on your Timeline yet{status.data ? <>. They come from {status.data.sources.read} of {plural(status.data.sources.total - status.data.sources.imported, 'source')}</> : null}.</>}</p>
    <p className="flex gap-4 font-mono text-[11.5px]"><Link className="text-[var(--accent-text)]" to="/control-center?page=timeline">Control center</Link><Link className="text-[var(--accent-text)]" to="/timeline">Leave preview</Link></p>
  </div>;
}

/** A month, or the year's events without one, with how many events it holds and how often sources mention them. */
function GroupHeader({ title, pins }: { title: string; pins: Pin[] }) {
  const mentions = pins.reduce((sum, pin) => sum + Math.max(1, Number(pin.reference_count || 1)), 0);
  return <header className="sticky top-0 z-10 -mx-1 flex items-baseline gap-3 bg-background/90 px-1 py-1.5 backdrop-blur-sm">
    <h2 className="font-mono text-xs uppercase tracking-[0.2em] text-heading">{title}</h2>
    <span className="h-px flex-1 bg-border" />
    <span className="shrink-0 font-mono text-[11.5px] font-medium text-muted-foreground">{plural(pins.length, 'event')} · {formatMentions(mentions)} {mentions === 1 ? 'mention' : 'mentions'}</span>
  </header>;
}

/** Events in the order they happened. */
function EventList({ pins, peak, activeKey, onOpen }: { pins: Pin[]; peak: number; activeKey: string; onOpen: (pin: Pin) => void }) {
  return <ul className="mt-1.5">
    {pins.map((pin) => {
      const references = Math.max(1, Number(pin.reference_count || 1));
      const width = Math.max(2, references / peak * 100);
      const active = pinKey(pin) === activeKey;
      return <li key={pinKey(pin)}><button data-testid="timeline-event" type="button" onClick={() => onOpen(pin)} aria-current={active} className={`group grid w-full grid-cols-[28px_minmax(0,1fr)] items-center gap-3 rounded-md py-1.5 pr-2 pl-2 text-left transition-colors md:grid-cols-[32px_minmax(0,1fr)_120px] ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}>
        <span title={fullDate(pin)} className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">{dayLabel(pin)}</span>
        <span className="flex min-w-0 items-center gap-2.5"><span className="h-3.5 w-[3px] shrink-0 rounded-full" style={{ background: categoryColor(pin.primary_category), boxShadow: active ? `0 0 8px color-mix(in srgb, ${categoryColor(pin.primary_category)} 16%, transparent)` : undefined }} /><span className={`truncate text-[13px] transition-colors ${active ? 'text-heading' : 'text-foreground group-hover:text-heading'}`}>{pin.label || compact(pin.summary, 100)}</span><span className="hidden shrink-0 font-mono text-[11px] font-medium uppercase tracking-widest lg:inline" style={{ color: categoryColor(pin.primary_category) }}>{categoryLabel(pin.primary_category)}</span></span>
        <span className="hidden items-center gap-2 md:flex"><span className="h-[3px] flex-1 overflow-hidden rounded-full bg-surface-800"><span className="block h-full rounded-full" style={{ width: `${width}%`, background: categoryColor(pin.primary_category) }} /></span><span className="w-10 shrink-0 text-right font-mono text-[11.5px] tabular-nums text-muted-foreground">{formatMentions(references)}</span></span>
      </button></li>;
    })}
  </ul>;
}

function YearSelector({ pins, years, activeYear, activeCategory, onYearSelect, onCategorySelect }: {
  pins: Pin[];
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
        return <button data-testid="timeline-year" key={item.year} role="tab" aria-selected={active} type="button" onClick={() => onYearSelect(item.year)} className={`group flex max-w-[180px] min-w-[54px] flex-1 flex-col items-center gap-1.5 rounded-md px-1.5 pt-2 pb-1.5 transition-colors ${active ? 'bg-surface-800' : 'hover:bg-surface-900/70'}`}>
          <span className="flex h-8 w-full items-end overflow-hidden rounded-[2px]">
            <span className="flex w-full flex-col-reverse transition-all duration-300" style={{ height: `${Math.max(6, height)}%` }}>
              {item.segments.map((segment) => <span data-testid="timeline-year-segment" key={segment.category} role="button" tabIndex={0} title={`${categoryLabel(segment.category)} · ${formatMentions(segment.value)} mentions`} aria-label={`${categoryLabel(segment.category)} in ${item.year}, ${formatMentions(segment.value)} mentions`} className="w-full cursor-pointer transition-opacity" style={{ height: `${segment.value / item.total * 100}%`, background: categoryColor(segment.category), opacity: activeCategory === 'All' || activeCategory === segment.category ? 1 : .18 }} onClick={(event) => { event.stopPropagation(); onCategorySelect(item.year, segment.category); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onCategorySelect(item.year, segment.category); } }} />)}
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
  pins: Pin[];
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
          <button data-testid="timeline-month" type="button" onClick={() => onJump(item.month)} aria-label={`Jump to ${monthShort(item.month)}: ${plural(item.rows.length, 'event')}`} className="flex h-16 w-full items-end overflow-hidden rounded-[3px] md:h-20">
            <span className="flex w-full flex-col-reverse overflow-hidden rounded-[2px] transition-all duration-300" style={{ height: `${Math.max(4, height)}%` }}>
              {item.segments.map((segment) => segment.value ? <span data-testid="timeline-month-segment" key={segment.category} role="button" tabIndex={0} title={`${categoryLabel(segment.category)} · ${formatMentions(segment.value)} mentions`} className="w-full cursor-pointer transition-opacity" style={{ height: `${segment.value / item.total * 100}%`, background: categoryColor(segment.category), opacity: activeCategory === 'All' || activeCategory === segment.category ? 1 : .18 }} onClick={(event) => { event.stopPropagation(); onJump(item.month); onCategorySelect(segment.category); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onCategorySelect(segment.category); } }} /> : null)}
            </span>
          </button>
          <span className={`text-center font-mono text-[10px] md:text-[11px] uppercase md:tracking-widest transition-colors ${active ? 'text-heading' : 'text-dim group-hover:text-muted-foreground'}`}>{monthShort(item.month)}</span>
        </div>;
      })}
    </div>
  );
}

/** Which words the date rests on, or where else it is from. */
function DateNote({ dated, precision, searchedAt }: { dated: DateBasis; precision: string; searchedAt?: string | null }) {
  const guest = useIsGuest();
  const words = (dated.words ?? []).map((piece) => `“${piece}”`).join(' and ');
  const source = dated.source_title ? plainTitle(dated.source_title) : 'a source';
  const said = dated.said ? fullDate(asDated(dated.said)).replace('About', 'about') : '';
  /** What the sources leave open, when the date itself is from elsewhere. */
  const open = !said || dated.estimated ? "The sources don't say when." : `The sources say ${said}.`;
  const unit = precision === 'month' ? 'month' : 'day';
  const elsewhere = dated.by === 'web' && dated.page ? <a className="text-[var(--accent-text)] underline-offset-2 hover:underline" href={dated.page.url} target="_blank" rel="noreferrer noopener">{dated.page.title} ↗</a> : <>the AI's general knowledge</>;
  const others = [...new Set(dated.others.map((other) => (other.precision === 'quarter' ? `${other.date.slice(5)} ${other.date.slice(0, 4)}` : formatDate(other.date))))];
  return <p data-testid="timeline-date-note" className="mt-3 max-w-[64ch] text-[12.5px] leading-relaxed text-muted-foreground">
    {dated.by === 'said' ? <>Date from {words}, in {source}{dated.released_on ? `, which came out ${formatDate(dated.released_on)}` : ''}.</> : null}
    {dated.by === 'news' ? <>No day is given. {source.charAt(0).toUpperCase() + source.slice(1)}{dated.released_on ? `, which came out ${formatDate(dated.released_on)},` : ''} treats it as news of the moment, so this is an estimate.</> : null}
    {dated.by === 'known' || dated.by === 'web' ? said && !dated.estimated && dated.said_fits === false
      ? <>The date is from {elsewhere}{dated.by === 'web' && dated.page ? `, on ${hostOf(dated.page.url)}` : ''}. It does not fit {words ? <>{words}, in {source}</> : <>the date in {source}, {said}</>}, but people often get dates wrong from memory.</>
      : <>{open} The {said && !dated.estimated ? unit : 'date'} is from {elsewhere}{dated.by === 'web' && dated.page ? `, on ${hostOf(dated.page.url)}` : ''}.</> : null}
    {dated.by === 'import' ? <>The date came with the original import, which kept no note of where it was from.</> : null}
    {dated.by === 'mark' && !guest ? <>You set this date.</> : null}
    {others.length ? <> {dated.others.length === 1 ? 'Another source puts it' : 'Other sources put it'} in {others.join(' or ')}.</> : null}
    {dated.known_differs && !guest ? <> The AI knows it as {formatDate(dated.known_differs)}, so it may be worth a check.</> : null}
    {searchedAt && dated.by !== 'web' && dated.by !== 'mark' ? <> A web search on {formatDate(searchedAt)} gave no certain day.</> : null}
  </p>;
}

type EventChange = { date?: string | null; hidden?: boolean; apart?: string; same_as?: string; lead?: string; web?: null };
/** Saves one of Mark's changes to an event; the window closes on success, since the event may read differently after it. */
function useEventChange(id: string, onChanged: () => void, close: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = async (body: EventChange) => {
    setBusy(true);
    setError('');
    try {
      await api(`/timeline/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      for (const prefix of ['/timeline', '/prompt-controls/timeline']) invalidate(prefix);
      onChanged();
      close();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The event was not changed.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, change };
}
const controlLink = 'cursor-pointer text-[var(--accent-text)] underline-offset-2 hover:underline disabled:opacity-50';

type Search = { looked?: Array<{ id: string; to: { date: string; precision: string } | null; page?: { url: string } }>; status: string; stopped_by?: string; unanswered?: { reason: string } };
/** Searches the web for the day of one event, and waits for the answer, which takes about a minute. */
function useDaySearch(id: string, found: () => void) {
  const [state, setState] = useState<'idle' | 'searching' | 'done'>('idle');
  const [note, setNote] = useState('');
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const search = async () => {
    setState('searching');
    setNote('');
    try {
      await api(`/timeline/${encodeURIComponent(id)}/lookup`, { method: 'POST', body: '{}' });
      let job: Search;
      do {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        if (!open.current) return;
        job = await api<Search>('/prompt-controls/timeline/events');
      } while (job.status === 'queued' || job.status === 'running');
      const result = job.looked?.find((event) => event.id === id);
      if (!open.current) return;
      setNote(result?.page ? 'Found it.' : result ? 'The search found no certain day.' : `The search gave no answer.${job.unanswered ? ` ${job.unanswered.reason}` : ''}`);
      if (result) {
        for (const prefix of ['/timeline', '/prompt-controls/timeline']) invalidate(prefix);
        found();
      }
    } catch (failure) {
      if (open.current) setNote(failure instanceof Error ? failure.message : 'The search did not start.');
    } finally {
      if (open.current) setState('done');
    }
  };
  return { searching: state === 'searching', note, search };
}

/** Mark's own changes to an event: its date, whether it belongs here, and whether another entry is the same event. */
function EventControls({ id, dated, canSearch, saving, onSearched }: { id: string; dated?: DateBasis | null; canSearch: boolean; saving: ReturnType<typeof useEventChange>; onSearched: () => void }) {
  const { busy, error, setError, change } = saving;
  const { searching, note, search } = useDaySearch(id, onSearched);
  const [open, setOpen] = useState<'date' | 'same' | null>(null);
  const [value, setValue] = useState('');
  const alike = useQuery<{ events: Array<{ id: string; title: string; date: string | null; sources: number }> }>(open === 'same' ? `/timeline/${encodeURIComponent(id)}/alike` : null);
  const cancel = <button type="button" className={controlLink} disabled={busy} onClick={() => { setOpen(null); setError(''); }}>Cancel</button>;
  return <div data-testid="timeline-event-controls" className="mt-6 border-t border-[var(--line)] pt-3 font-mono text-[11.5px]">
    {open === 'date' ? <form className="flex flex-wrap items-center gap-3" onSubmit={(event) => { event.preventDefault(); void change({ date: value.trim() }); }}>
      <label className="flex items-center gap-2 text-muted-foreground">When it happened <input autoFocus value={value} onChange={(event) => setValue(event.target.value)} maxLength={10} placeholder="2024-09-13" aria-describedby="timeline-date-help" className="w-[112px] rounded-[4px] border border-[var(--line-strong)] bg-background px-2 py-1 text-foreground" /></label>
      <button type="submit" className={controlLink} disabled={busy || !value.trim()}>{busy ? 'Saving' : 'Save date'}</button>
      {cancel}
      <span id="timeline-date-help" className="text-dim">2024-09, 2024-Q3 and 2024 work too.</span>
    </form> : open === 'same' ? <div data-testid="timeline-same-as">
      <p className="mb-2 text-muted-foreground">{alike.data && !alike.data.events.length ? 'No other entry looks like this one.' : 'Which entry is the same event? The two become one, with the sources of both.'}</p>
      {alike.loading && !alike.data ? <p role="status" className="text-dim">Looking for similar entries.</p> : null}
      {alike.error ? <p role="alert" className="text-[var(--danger-text)]">{alike.error.message}</p> : null}
      <ul className="mb-3 space-y-1.5">{alike.data?.events.map((event) => <li key={event.id}><button type="button" className={`${controlLink} text-left`} disabled={busy} onClick={() => void change({ same_as: event.id })}>{event.title}</button> <span className="text-dim">{event.date ? formatDate(event.date) : 'no date'} · {plural(event.sources, 'source')}</span></li>)}</ul>
      {cancel}
    </div> : <p className="flex flex-wrap gap-x-5 gap-y-2">
      <button type="button" className={controlLink} disabled={busy} onClick={() => setOpen('date')}>Change the date</button>
      {canSearch ? <button type="button" className={controlLink} disabled={busy || searching} onClick={() => void search()}>{searching ? 'Searching the web, about a minute' : 'Find the day on the web'}</button> : null}
      {dated?.by === 'web' ? <button type="button" title="Leaves out the date this page gave" className={controlLink} disabled={busy} onClick={() => void change({ web: null })}>That page is wrong</button> : null}
      {dated?.by === 'mark' ? <button type="button" className={controlLink} disabled={busy} onClick={() => void change({ date: null })}>Go back to the sources' date</button> : null}
      <button type="button" className={controlLink} disabled={busy} onClick={() => setOpen('same')}>Join with another entry</button>
      <button type="button" className={controlLink} disabled={busy} onClick={() => void change({ hidden: true })}>Take it off the Timeline</button>
    </p>}
    {note ? <p role="status" className="mt-2 text-muted-foreground">{note}</p> : null}
    {error ? <p role="alert" className="mt-2 text-[var(--danger-text)]">{error}</p> : null}
  </div>;
}

function TimelineDialog({ pin, close, nextSignal, onChanged }: {
  pin: Pin;
  close: () => void;
  nextSignal?: () => void;
  onChanged: () => void;
}) {
  const guest = useIsGuest();
  const dossier = useQuery<Dossier>(`/timeline/${encodeURIComponent(pin.event_id)}/dossier`, [pin.event_id]);
  const data = dossier.data;
  const saving = useEventChange(pin.event_id, onChanged, close);
  const descriptionId = `timeline-dialog-description-${pin.event_id}`;
  // The date can change while the window is open, when the web is searched for it.
  const when: Dated = data?.found && data.event.date && data.event.precision ? asDated({ date: data.event.date, precision: data.event.precision }) : pin;

  return (
    <ExactDialog open onOpenChange={(open) => { if (!open) close(); }} closeLabel="Close event details" accessibleTitle={pin.label || compact(pin.summary, 140)} labelledBy="timeline-dialog-title" describedBy={descriptionId}>
      <div data-testid="timeline-dossier" className="p-5 md:p-6">
        <div className="flex items-start justify-between gap-4 pr-8">
          <div className="min-w-0 space-y-1">
            <span className="font-mono text-[11.5px] uppercase tracking-widest" style={{ color: categoryColor(pin.primary_category) }}>{categoryLabel(pin.primary_category)}</span>
            <h2 id="timeline-dialog-title" className="text-lg font-medium leading-snug text-heading md:text-xl">{pin.label || compact(pin.summary, 140)}</h2>
            <span className="block font-mono text-[11.5px] text-muted-foreground">{fullDate(when)}</span>
          </div>
          <div className="shrink-0 text-right"><div className="font-mono text-xl text-heading">{formatMentions(Math.max(1, Number(pin.reference_count || 1)))}</div><div className="text-[11px] uppercase tracking-tighter text-muted-foreground md:text-[11.5px]">Mentions</div></div>
        </div>

        {dossier.loading && !data ? <div className="mt-4"><LoadingRows rows={4} /></div> : null}
        {dossier.error ? <div className="mt-4"><ErrorState error={dossier.error} retry={dossier.refetch} /></div> : null}

        {data ? <>
          <div id={descriptionId} className="mt-4 space-y-3 border-l-2 border-[var(--brass)] pl-4">
            {data.significance.map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 24)}`} className="max-w-[64ch] font-serif text-[15px] leading-relaxed text-pretty text-foreground">{readableText(paragraph, data.analysis_labeled ? Number.MAX_SAFE_INTEGER : 760)}</p>)}
          </div>

          {data.dated ? <DateNote dated={data.dated} precision={when.precision} searchedAt={data.searched_at} /> : null}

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
                const content = <><div className="flex items-baseline justify-between gap-3"><span className="text-[11.5px] leading-snug text-foreground">{readableText(source.headline, 180)}</span><span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--accent-text)]">{sourceKind(source.kind)}{url ? ' ↗' : ''}</span></div><span className="mt-1 block font-mono text-[11.5px] text-muted-foreground">{[readableText(source.outlet, 100), source.when ? `came out ${formatDate(source.when)}` : ''].filter(Boolean).join(' · ') || 'Release date not known'}</span></>;
                const className = "block rounded-[5px] border border-[var(--line)] px-3 py-2.5 transition-colors hover:border-[var(--brass)] hover:bg-surface-800/60";
                const accounts = source.accounts ?? [{ title: '', passage: source.passage ?? null }];
                const several = data.sources.length > 1 || accounts.length > 1;
                return <div key={source.source_id}>
                  {url ? <a data-testid="timeline-dossier-source" className={className} href={url} target="_blank" rel="noreferrer noopener">{content}</a> : <div data-testid="timeline-dossier-source" className={className}>{content}</div>}
                  {accounts.map((account, at) => <div key={account.ref ?? at} data-testid="timeline-account" className="mt-1.5 px-3">
                    {account.title && account.title !== data.event.title ? <p className="mb-1 text-[12.5px] leading-snug text-foreground">{account.title}</p> : null}
                    {account.passage ? <details><summary className="cursor-pointer font-mono text-[11.5px] text-muted-foreground">Read the passage</summary><blockquote className="mt-2 break-words border-l-2 border-[var(--line-strong)] pl-3 font-serif text-[14px] leading-relaxed text-foreground">{account.passage}</blockquote></details> : null}
                    <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11.5px]">
                      {at === accounts.length - 1 ? <Link to={`/sources/${encodeURIComponent(source.source_id)}`} className="text-[var(--accent-text)]">{guest ? 'About this source' : 'Read retained source'}</Link> : null}
                      {account.ref && several ? <button type="button" title="Gives this account an entry of its own" className={controlLink} disabled={saving.busy} onClick={() => void saving.change({ apart: account.ref })}>Not this event</button> : null}
                      {account.ref && account.title !== data.event.title ? <button type="button" className={controlLink} disabled={saving.busy} onClick={() => void saving.change({ lead: account.ref })}>Use this title</button> : null}
                    </p>
                  </div>)}
                </div>;
              })}
            </div>
          </div>

          {data.watch.length ? <div data-testid="timeline-dossier-watch" className="mt-6 border-t-2 border-[var(--line)] pt-4">
            <span className="mb-2 block font-mono text-[11px] tracking-[0.1em] uppercase text-dim">What to watch</span>
            <ul className="list-disc space-y-2 pl-4">{data.watch.map((item) => <li key={item} className="text-[13px] leading-relaxed text-foreground">{readableText(item, 420)}</li>)}</ul>
          </div> : null}

          <div data-testid="timeline-dossier-footer" className="mt-6 flex flex-wrap items-center gap-4">
            {nextSignal ? <button type="button" onClick={nextSignal} className="flex items-center gap-2 rounded-md bg-surface-800 py-2 pr-3 pl-2 text-xs font-medium text-foreground ring-1 ring-border transition-all hover:ring-line-strong active:scale-[0.98]"><span className="flex size-4 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in srgb, ${categoryColor(pin.primary_category)} 16%, transparent)` }}><span className="size-1.5 rounded-full" style={{ background: categoryColor(pin.primary_category) }} /></span>Next {categoryLabel(pin.primary_category)} Signal</button> : null}
            {data.found && !guest ? <Link to={exploreHref({ kind: 'event', id: pin.event_id, title: pin.label || compact(pin.summary, 140) })} data-testid="timeline-explore" className="rounded-md border border-[var(--brass)] px-3 py-2 text-xs font-medium text-foreground hover:bg-surface-800">Explore what led to this</Link> : null}
            {data.verified_at ? <span className="font-mono text-[11.5px] text-dim">Added to the site {formatDate(data.verified_at)}</span> : null}
          </div>
          {data.found && !guest ? <EventControls key={pin.event_id} id={pin.event_id} dated={data.dated} canSearch={data.can_search === true && when.precision !== 'day' && data.dated?.by !== 'mark'} saving={saving} onSearched={() => { dossier.refetch(); onChanged(); }} /> : null}
        </> : null}
      </div>
    </ExactDialog>
  );
}
