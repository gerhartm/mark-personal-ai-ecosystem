import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EmptyState, ErrorState, Eyebrow, LoadingRows, Provenance } from '../components/Desk';
import { api, invalidate, useQuery } from '../lib/api';
import { IconBookmark, IconCheck, IconStar } from '../components/icons';
import { TopicAnalysisSection, type CitedClaim } from '../components/TopicAnalysis';
import { TopicAsk } from '../components/TopicAsk';
import { categoryColor, categoryLabel, compact, formatDate, plainTitle, plural, sourceKind, titleCase } from '../lib/desk';
import { exploreHref } from '../lib/explore';
import { DEFAULT_SORT, prepHref, sorters, topicHref, type TopicsV2 } from '../lib/topics';
import { KeepTopic } from './PrepDay';
import { GUEST_REFRESH_MS, useIsGuest } from '../lib/viewer';
import './topics.css';

type Claim = {
  event_id: string;
  evidence_quote?: string;
  /** Names corrected from the transcript's spelling; the quote keeps the transcript's. */
  spelling?: Array<{ wrong: string; right: string }>;
  position: number;
  text: string;
  primary_category: string;
  significance: number;
  /** A date the claim itself names, and when its source came out. */
  subject_date: string | null;
  about_on: string | null;
  released_on: string | null;
  source_id: string;
  source_title?: string;
  source_label?: string;
  source_channel?: string;
  source_type?: string;
  source_url?: string;
};

type RelatedTag = { tag: string; event_count: number };
type Reading = { read: boolean; read_at: string | null; rating: number | null; bookmarked: boolean; new_claims: number; new_refs: string[] };
const NO_READING: Reading = { read: false, read_at: null, rating: null, bookmarked: false, new_claims: 0, new_refs: [] };
const RATING_WORDS = ['', 'Not for me', 'Somewhat interesting', 'Interesting', 'Very interesting', 'Must read'];
/** Topics with this many claims or fewer open with every source's claims showing. */
const OPEN_ALL_UP_TO = 12;
type FilterItem = { label: string; n: number };

const claimSpeaker = (claim: Claim) => claim.source_channel || claim.source_label || compact(claim.source_title, 56) || 'Stored source';
const sourceFilterLabel = (claim: Claim) => {
  const label = sourceKind(claim.source_type);
  return label === 'Transcript' ? 'Transcripts' : label;
};

/** Said within the last so many days, going by when its source came out; a month or a year counts from its first day. */
const saidWithin = (claim: Pick<Claim, 'released_on' | 'subject_date'>, days: number) => {
  const date = claim.released_on ?? claim.subject_date;
  if (!date) return false;
  const age = Date.now() - new Date(`${date}-01-01`.slice(0, 10)).getTime();
  return age >= 0 && age <= days * 86_400_000;
};
/** When a claim was said, and the date it is about when it names one. */
const claimDate = (claim: Pick<Claim, 'released_on' | 'about_on'>) =>
  [claim.released_on ? `said ${formatDate(claim.released_on)}` : '', claim.about_on ? `about ${formatDate(claim.about_on)}` : ''].filter(Boolean).join(' · ') || 'date unknown';

export function TopicDetail() {
  const { tag = '' } = useParams();
  // A guest reads the page; reading marks, Prep and Ask are Mark's.
  const guest = useIsGuest();
  const topic = decodeURIComponent(tag);
  const result = useQuery<any>(`/topics?tag=${encodeURIComponent(topic)}`, [topic], guest ? GUEST_REFRESH_MS : 30_000);
  // A topic merged into another opens the topic it now lives in.
  const navigate = useNavigate();
  const movedTo: string | undefined = result.data?.moved_to;
  useEffect(() => {
    if (movedTo) navigate(`/topics/${encodeURIComponent(movedTo)}`, { replace: true });
  }, [movedTo, navigate]);
  const [speaker, setSpeaker] = useState('Everyone');
  const [sourceType, setSourceType] = useState<string | null>(null);
  const [window, setWindow] = useState('All time');
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Text highlighted inside the page can be asked about.
  const page = useRef<HTMLElement>(null);
  const claims: Claim[] = result.data?.claims ?? [];
  const relatedTags: RelatedTag[] = result.data?.related_tags ?? [];
  const category: string | null = result.data?.version === 2 ? result.data?.category ?? null : null;
  const dek: string = result.data?.topic_dek ?? '';
  const description: string = result.data?.topic_description ?? '';
  // The page and its reading bar share one copy, so a change shows everywhere at once.
  const savedReading: Reading = result.data?.reading ?? NO_READING;
  const [reading, setReading] = useState<Reading>(savedReading);
  useEffect(() => { setReading(savedReading); }, [savedReading]);
  const newRefs = useMemo(() => new Set(reading.new_refs), [reading.new_refs]);
  const claimsByRef = useMemo(() => new Map<string, CitedClaim>(claims.map((claim) => [`${claim.event_id}:${claim.position}`, {
    text: claim.text, source: compact(plainTitle(claim.source_title), 110) || claimSpeaker(claim), date: claim.released_on,
  }])), [claims]);
  // A numbered mark in the analysis shows the claim it cites: filters are cleared and the claim is scrolled to and outlined.
  // Each click is a new request, so the same mark clicked again scrolls back to its claim.
  const [cited, setCited] = useState<{ ref: string; click: number } | null>(null);
  const cite = (ref: string) => {
    setSpeaker('Everyone');
    setSourceType(null);
    setWindow('All time');
    const claim = claims.find((item) => `${item.event_id}:${item.position}` === ref);
    if (claim) setOpen((current) => current === 'all' ? current : new Set([...current, bySourceKey(claim)]));
    setCited((current) => ({ ref, click: (current?.click ?? 0) + 1 }));
  };
  useEffect(() => {
    if (!cited) return;
    // `window` is this page's time filter here, so browser globals are reached through globalThis.
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(`claim-${cited.ref.replace(':', '-')}`)?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    const timer = setTimeout(() => setCited(null), 2_500);
    return () => clearTimeout(timer);
  }, [cited]);

  const speakers = useMemo<FilterItem[]>(() => {
    const counts = new Map<string, number>();
    claims.forEach((claim) => counts.set(claimSpeaker(claim), (counts.get(claimSpeaker(claim)) ?? 0) + 1));
    return [
      { label: 'Everyone', n: claims.length },
      ...Array.from(counts, ([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)),
    ];
  }, [claims]);
  const sourceTypes = useMemo<FilterItem[]>(() => {
    const labels = [...new Set(claims.map(sourceFilterLabel))].sort();
    return labels.map((label) => ({
      label,
      n: claims.filter((claim) => sourceFilterLabel(claim) === label).length,
    }));
  }, [claims]);
  const windows = useMemo<FilterItem[]>(() => {
    const countWithin = (days: number) => claims.filter((claim) => saidWithin(claim, days)).length;
    return [
      { label: 'All time', n: claims.length },
      { label: 'Last 30 days', n: countWithin(30) },
      { label: 'Last 90 days', n: countWithin(90) },
    ];
  }, [claims]);
  const visible = claims.filter((claim) => {
    if (speaker !== 'Everyone' && claimSpeaker(claim) !== speaker) return false;
    if (sourceType && sourceFilterLabel(claim) !== sourceType) return false;
    if (window === 'Last 30 days' || window === 'Last 90 days') {
      const days = window === 'Last 30 days' ? 30 : 90;
      return saidWithin(claim, days);
    }
    return true;
  });
  // Topics built from categories hold one category, so their evidence reads best grouped by source.
  const bySource = result.data?.version === 2;
  const bySourceKey = (claim: Claim) => (bySource ? claim.source_id : claim.primary_category);
  // Long topics open with only the first source's claims showing; a cited claim opens its source.
  const [open, setOpen] = useState<Set<string> | 'all'>('all');
  useEffect(() => {
    setOpen(claims.length > OPEN_ALL_UP_TO ? new Set(claims.length ? [bySource ? claims[0].source_id : claims[0].primary_category] : []) : 'all');
    // Once per topic, when its claims arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, claims.length > 0]);
  const groups = useMemo(() => {
    const keyOf = (claim: Claim) => (bySource ? claim.source_id : claim.primary_category);
    return Array.from(new Set(visible.map(keyOf))).map((key) => {
      const items = visible.filter((claim) => keyOf(claim) === key);
      return { key, heading: bySource ? compact(plainTitle(items[0].source_title), 110) || claimSpeaker(items[0]) : titleCase(key), items };
    });
  }, [visible, bySource]);
  const filtered = speaker !== 'Everyone' || sourceType !== null || window !== 'All time';
  const isOpen = (key: string) => filtered || open === 'all' || open.has(key);
  const toggleGroup = (key: string) => setOpen((current) => {
    const next = new Set(current === 'all' ? groups.map((group) => group.key) : current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const allOpen = groups.every((group) => isOpen(group.key));
  const list = useQuery<TopicsV2 | { version?: undefined }>(category ? '/topics' : null, [category]);
  const listed = list.data?.version === 2 ? list.data : null;
  // Position and Next follow the order Browse lists a section in, newest additions first.
  const siblings = useMemo(() => (listed && category ? listed.topics.filter((item) => item.category === category).sort(sorters[DEFAULT_SORT]) : []), [listed, category]);
  const at = siblings.findIndex((item) => item.tag === topic);
  const next = at >= 0 && at + 1 < siblings.length ? siblings[at + 1] : null;
  const entry = at >= 0 ? siblings[at] : null;
  const analysis = result.data?.analysis ?? null;
  const title: string = result.data?.topic_title ?? titleCase(topic);
  const outline = [
    analysis ? { id: 'analysis-argument', label: 'The argument' } : null,
    analysis?.points?.length ? { id: 'analysis-points', label: 'Key points' } : null,
    analysis?.counterpoints?.length ? { id: 'analysis-pushback', label: 'Pushback' } : null,
    analysis?.quotes?.length ? { id: 'analysis-quotes', label: 'Key quotes' } : null,
    analysis ? { id: 'analysis-meaning', label: 'What it means' } : null,
    analysis ? { id: 'analysis-contested', label: "Where it's contested" } : null,
    analysis?.watch?.length ? { id: 'analysis-watch', label: 'What to watch' } : null,
    analysis?.connections?.length ? { id: 'analysis-connections', label: 'Connected topics' } : null,
    claims.length ? { id: 'evidence', label: bySource ? 'Evidence by source' : 'Evidence by category' } : null,
  ].filter((item): item is { id: string; label: string } => item != null);
  const jump = (id: string) => {
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  };
  const years = claims.map((claim) => Number((claim.released_on ?? claim.subject_date)?.slice(0, 4))).filter(Boolean);
  const coverage = years.length
    ? Math.min(...years) === Math.max(...years)
      ? String(Math.min(...years))
      : `${Math.min(...years)} to ${Math.max(...years)}`
    : '';

  if (result.loading && !result.data) return <LoadingRows rows={7} />;
  if (result.error) return <ErrorState error={result.error} retry={result.refetch} />;

  const filters = (
    <>
      <Filter testId="topic-filter-source" label="Filter by source" values={speakers} active={speaker} setActive={setSpeaker} />
      <Filter testId="topic-filter-window" label="Window" values={windows} active={window} setActive={setWindow} />
      <Filter testId="topic-filter-type" label="Source type" values={sourceTypes} active={sourceType ?? ''} setActive={(value) => setSourceType(value === sourceType ? null : value)} />
    </>
  );

  return (
    <section ref={page}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-[11.5px]">
        {category ? (
          <Link className="text-dim hover:text-[var(--accent-text)]" to={`/?category=${encodeURIComponent(category)}`}>← {categoryLabel(category)} topics</Link>
        ) : (
          <Link className="text-dim hover:text-[var(--accent-text)]" to="/">← All topics</Link>
        )}
        {at >= 0 && siblings.length > 1 ? (
          <span className="text-dim" data-testid="topic-position">
            {at + 1} of {siblings.length} in {categoryLabel(category)}
            {next ? <> · <Link className="text-[var(--accent-text)] underline-offset-2 hover:underline" to={topicHref(next.tag)}>Next: {compact(next.title, 52)} →</Link></> : null}
          </span>
        ) : null}
      </div>
      <div className="mb-5 border-b border-[var(--line)] pb-4">
        {category ? (
          <p className="mb-2 flex items-center gap-1.5 font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
            <span aria-hidden="true" className="size-[7px] rounded-full" style={{ background: categoryColor(category) }} />
            {categoryLabel(category)}
          </p>
        ) : null}
        <h1 className="mb-[7px] max-w-[34ch] text-[23px] leading-tight font-medium tracking-[-0.025em] text-foreground md:text-[28px]">{title}</h1>
        {dek ? <p className="mb-2.5 max-w-[70ch] font-serif text-[16px] leading-relaxed text-pretty text-muted-foreground">{dek}</p> : null}
        <p className="font-mono text-[11px] text-dim">
          {plural(claims.length, 'claim')}
          {bySource ? '' : ` · ${plural(new Set(claims.map(claimSpeaker)).size, 'source label')}`} · {plural(result.data?.sources?.length ?? 0, 'source')}
          {coverage ? ` · ${coverage}` : ''}
          {entry?.latest_added_at ? ` · last claim added ${formatDate(entry.latest_added_at)}` : ''}
          {analysis?.generated_at ? ` · analysis written ${formatDate(analysis.generated_at)}` : ''}
        </p>
        {category && !guest ? <ReadingBar tag={topic} reading={reading} setReading={setReading} onSaved={result.refetch} /> : null}
        {claims.length && !guest ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5" data-testid="topic-ask">
            <Link to={exploreHref({ kind: 'topic', id: topic, title })} data-testid="topic-explore" className="inline-flex min-h-[34px] items-center rounded-md border border-[var(--brass)] bg-[color-mix(in_srgb,var(--brass)_14%,transparent)] px-3 py-1 font-mono text-[11.5px] text-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--brass)_24%,transparent)]">Explore this topic</Link>
            <Link to={prepHref(title, topic)} data-testid="topic-prep" className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[var(--brass)] bg-[color-mix(in_srgb,var(--brass)_14%,transparent)] px-3 py-1 font-mono text-[11.5px] text-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--brass)_24%,transparent)]">Prep from this topic</Link>
            <KeepTopic key={topic} title={title} topic={topic} className="inline-flex min-h-[34px] items-center rounded-md border border-[var(--line-strong)] px-3 py-1 font-mono text-[11.5px] text-foreground transition-colors hover:border-[var(--brass)]" />
            <TopicAsk tag={topic} title={title} scope={page} />
          </div>
        ) : null}
      </div>

      {relatedTags.length ? (
        <div className="mb-5 flex flex-wrap items-center gap-1.5">
          {relatedTags.slice(0, 6).map((item) => (
            <span key={item.tag} className="rounded-[3px] bg-surface-800 px-2 py-1 font-mono text-[11px] text-muted-foreground">
              {item.tag}
            </span>
          ))}
        </div>
      ) : null}

      <div data-testid="topic-layout" className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(0,1fr)_214px]">
        <div className="min-w-0">
          {category ? <TopicAnalysisSection tag={topic} analysis={analysis} kept={result.data?.analysis_kept ?? null} models={result.data?.page_models ?? []} claimCount={claims.length} claimsByRef={claimsByRef} onCite={cite} onWritten={result.refetch} /> : null}

          <section id="evidence" className="scroll-mt-24" aria-labelledby="evidence-heading">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
              <h2 id="evidence-heading" className="desk-eyebrow">{bySource ? `Evidence by source · ${plural(groups.length, 'source')}` : 'Evidence by category'}</h2>
              {groups.length > 1 && !filtered ? (
                <button type="button" onClick={() => setOpen(allOpen ? new Set() : 'all')} className="cursor-pointer font-mono text-[11.5px] text-[var(--accent-text)] underline-offset-2 hover:underline">{allOpen ? 'Close all' : 'Open all'}</button>
              ) : null}
            </div>
            <p className="mb-4 max-w-[72ch] text-[13px] leading-relaxed text-muted-foreground">{bySource
              ? description || 'Each source\'s claims are listed together. Read them to judge agreement, disagreement and uncertainty.'
              : 'Categories organize the retained claims. Read the evidence to assess agreement, disagreement, and uncertainty.'}</p>

            <button type="button" aria-expanded={filtersOpen} aria-controls="claim-filters-narrow" onClick={() => setFiltersOpen((open) => !open)} className="mb-4 flex w-full cursor-pointer items-center justify-between rounded-lg border border-[var(--line-strong)] px-3.5 py-2.5 text-left text-[13.5px] lg:hidden">
              <span>Filter claims <span className="font-mono text-[11px] text-dim">· {[speaker, window, sourceType].filter((value) => value && value !== 'Everyone' && value !== 'All time').join(' · ') || 'none applied'}</span></span>
              <span aria-hidden="true" className="font-mono text-[15px] text-dim">{filtersOpen ? '−' : '+'}</span>
            </button>
            {filtersOpen ? <div id="claim-filters-narrow" className="mb-4 lg:hidden">{filters}</div> : null}

            {filtered ? <div className="mb-5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-dim"><span>showing {visible.length} of {claims.length} filed claims</span><button className="cursor-pointer rounded-[3px] bg-surface-800 px-[6px] py-[2px] text-[11px] text-[var(--accent-text)]" type="button" onClick={() => { setSpeaker('Everyone'); setSourceType(null); setWindow('All time'); }}>clear filters</button></div> : null}

            {visible.length === 0 ? (
              <EmptyState title="No claims match those filters">Choose another source, window, or source type.</EmptyState>
            ) : groups.map((group) => {
              const shown = isOpen(group.key);
              const panel = `claims-${group.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
              return (
                <div className="mb-3 rounded-lg border border-[var(--line-strong)]" key={group.key}>
                  <h3 className="text-[14.5px] font-medium tracking-tight text-foreground">
                    <button type="button" aria-expanded={shown} aria-controls={panel} onClick={() => toggleGroup(group.key)} className="flex w-full cursor-pointer items-start justify-between gap-3 px-4 py-3 text-left">
                      <span className="min-w-0">
                        <span className="block leading-snug">{group.heading}</span>
                        {/* Separators end each item so a wrapped line never starts with one. */}
                        {bySource ? (
                          <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] font-normal text-dim"><span>{plural(group.items.length, 'claim')} ·</span><span>{sourceKind(group.items[0].source_type)} ·</span><span data-testid="topic-source-date">{group.items[0].released_on ? `came out ${formatDate(group.items[0].released_on)}` : 'release date unknown'}</span></span>
                        ) : (
                          <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] font-normal text-dim"><span><span className="text-[var(--accent-text)]">{plural(new Set(group.items.map(claimSpeaker)).size, 'source label')}</span> ·</span><span>{plural(group.items.length, 'claim')} ·</span><span>grounded in stored sources</span></span>
                        )}
                      </span>
                      <span aria-hidden="true" className="font-mono text-[15px] text-dim">{shown ? '−' : '+'}</span>
                    </button>
                  </h3>
                  {shown ? (
                    <div id={panel} className="border-t border-[var(--line)] px-4 pt-3 pb-1">
                      {group.items.map((claim) => (
                        <article data-testid="topic-claim" id={`claim-${claim.event_id}-${claim.position}`} className={`mb-3 scroll-mt-24 border-b border-[var(--line)] pb-3 transition-shadow last:border-0 ${cited?.ref === `${claim.event_id}:${claim.position}` ? 'rounded-[4px] shadow-[0_0_0_2px_var(--brass)]' : ''}`} data-cited={cited?.ref === `${claim.event_id}:${claim.position}` ? 'true' : undefined} key={`${claim.event_id}-${claim.position}`}>
                          {newRefs.has(`${claim.event_id}:${claim.position}`) ? <p className="mb-1 font-mono text-[10.5px] tracking-[0.06em] text-[var(--accent-text)] uppercase" data-testid="topic-claim-new">New since you read</p> : null}
                          <p className="mb-[7px] font-serif text-[15px] leading-relaxed text-pretty text-foreground">{claim.text}</p>
                          {claim.spelling?.length ? <p className="mb-1.5 font-mono text-[11px] text-dim" data-testid="topic-claim-spelling">Spelling corrected: {claim.spelling.map((pair) => `${pair.wrong} → ${pair.right}`).join(', ')}. Quotes keep the transcript's spelling.</p> : null}
                          {claim.evidence_quote ? <details className="mb-2 text-[13px] text-muted-foreground"><summary className="cursor-pointer">Supporting passage</summary><blockquote className="mt-2 border-l-2 border-[var(--brass)] pl-3">{claim.evidence_quote}</blockquote></details> : null}
                          <Link to={`/sources/${encodeURIComponent(claim.source_id)}`} className="mb-2 inline-block font-mono text-[11.5px] text-[var(--accent-text)] underline decoration-[var(--line-strong)] underline-offset-2 hover:decoration-current">{guest ? 'About this source' : 'Read retained source'}</Link>
                          {claim.source_url ? <a href={claim.source_url} target="_blank" rel="noreferrer" aria-label={`Open original source for ${claimSpeaker(claim)}`} className="block no-underline"><Provenance source={claimSpeaker(claim)} kind={sourceKind(claim.source_type)} when={claimDate(claim)} /></a> : <Provenance source={claimSpeaker(claim)} kind={sourceKind(claim.source_type)} when={claimDate(claim)} />}
                        </article>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </section>
        </div>

        <aside id="claim-filters" aria-label="On this page and claim filters" className="hidden lg:sticky lg:top-[34px] lg:block lg:max-h-[calc(100vh-68px)] lg:overflow-y-auto">
          {outline.length > 1 ? (
            <nav aria-label="On this page" className="mb-5 rounded-lg border border-[var(--line-strong)] px-3 py-3" data-testid="topic-outline">
              <p className="desk-eyebrow mb-2">On this page</p>
              <ul className="space-y-0.5">
                {outline.map((item) => (
                  <li key={item.id}><a href={`#${item.id}`} onClick={(event) => { event.preventDefault(); jump(item.id); }} className="block rounded px-1.5 py-[3px] text-[12.5px] text-muted-foreground hover:bg-[var(--panel)] hover:text-foreground">{item.label}</a></li>
                ))}
              </ul>
            </nav>
          ) : null}
          {filters}
        </aside>
      </div>
    </section>
  );
}

function Filter({ testId, label, values, active, setActive }: { testId: string; label: string; values: FilterItem[]; active: string; setActive: (value: string) => void }) {
  return (
    <div className="mb-3 lg:mb-[18px]" data-testid={testId}>
      <Eyebrow>{label}</Eyebrow>
      <div className="flex flex-wrap gap-1.5 lg:block">
      {values.map((item) => {
        const selected = active === item.label;
        return (
          <button
            key={item.label}
            type="button"
            onClick={() => setActive(item.label)}
            aria-pressed={selected}
            className={`flex max-w-full cursor-pointer items-baseline justify-between gap-2 rounded border px-2.5 py-[6px] text-left text-[13px] transition-colors lg:w-full lg:border-transparent lg:px-2 lg:py-[5px] lg:text-[12.5px] ${selected ? 'border-[var(--brass)] bg-[var(--panel-2)] text-foreground' : 'border-[var(--line-strong)] text-muted-foreground hover:bg-[var(--panel)] hover:text-foreground'}`}
          >
            <span className="min-w-0 truncate">{item.label}</span>
            <span className="shrink-0 font-mono text-[11px] text-dim">{item.n}</span>
          </button>
        );
      })}
      </div>
    </div>
  );
}

/**
 * Mark read, rate how interesting the topic was, and bookmark it to come back
 * to. Each change shows at once and is saved straight away; the Topics list
 * shows the same marks.
 */
function ReadingBar({ tag, reading, setReading, onSaved }: { tag: string; reading: Reading; setReading: (reading: Reading) => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = async (patch: { read?: boolean; rating?: number | null; bookmarked?: boolean }) => {
    const before = reading;
    setReading({
      ...reading, ...patch,
      read_at: patch.read ? new Date().toISOString() : patch.read === false ? null : reading.read_at,
      new_claims: patch.read !== undefined ? 0 : reading.new_claims,
      new_refs: patch.read !== undefined ? [] : reading.new_refs,
    } as Reading);
    setSaving(true);
    setError(null);
    try {
      setReading(await api<Reading>(`/topics/${encodeURIComponent(tag)}/reading`, { method: 'POST', body: JSON.stringify(patch) }));
      invalidate('/topics');
      onSaved();
    } catch (failure) {
      setReading(before);
      setError(failure instanceof Error ? failure.message : 'That change was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const pill = 'inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1 font-mono text-[11.5px] transition-colors disabled:cursor-wait';
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3" data-testid="topic-reading">
      {reading.read ? (
        <span className="inline-flex items-center gap-2.5 font-mono text-[11.5px]">
          <span className="inline-flex items-center gap-1 text-[var(--sage)]"><IconCheck size={15} />Read{reading.read_at ? ` ${formatDate(reading.read_at)}` : ''}</span>
          <button type="button" disabled={saving} onClick={() => change({ read: false })} className="cursor-pointer text-dim underline-offset-2 hover:text-foreground hover:underline">Mark unread</button>
        </span>
      ) : (
        <button type="button" disabled={saving} onClick={() => change({ read: true })} className={`${pill} border-[var(--line-strong)] text-foreground hover:border-[var(--brass)]`}>
          <IconCheck size={14} />Mark as read
        </button>
      )}

      <div role="radiogroup" aria-label="How interesting was this topic?" className="inline-flex items-center">
        <span className="mr-1.5 font-mono text-[11px] text-dim">Interest</span>
        {[1, 2, 3, 4, 5].map((value) => {
          const on = (reading.rating ?? 0) >= value;
          return (
            <button key={value} type="button" role="radio" aria-checked={reading.rating === value} disabled={saving}
              aria-label={`${value} of 5: ${RATING_WORDS[value]}${reading.rating === value ? ' (select again to clear)' : ''}`}
              title={RATING_WORDS[value]}
              onClick={() => change({ rating: reading.rating === value ? null : value })}
              className={`grid size-8 cursor-pointer place-items-center rounded transition-colors ${on ? 'text-[var(--brass)]' : 'text-dim hover:text-muted-foreground'}`}>
              <IconStar filled={on} size={18} />
            </button>
          );
        })}
        {reading.rating ? <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">{RATING_WORDS[reading.rating]}</span> : null}
      </div>

      <button type="button" aria-pressed={reading.bookmarked} disabled={saving} onClick={() => change({ bookmarked: !reading.bookmarked })}
        className={`${pill} ${reading.bookmarked ? 'border-[var(--brass)] bg-[var(--panel-2)] text-foreground' : 'border-[var(--line-strong)] text-muted-foreground hover:border-[var(--brass)] hover:text-foreground'}`}>
        <span className={reading.bookmarked ? 'text-[var(--brass)]' : ''}><IconBookmark filled={reading.bookmarked} size={15} /></span>
        {reading.bookmarked ? 'Bookmarked' : 'Bookmark'}
      </button>

      {reading.read && reading.new_claims ? (
        <span className="inline-flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--accent-text)]">
          <span>{plural(reading.new_claims, 'claim')} added since you read this</span>
          <button type="button" disabled={saving} onClick={() => change({ read: true })} className="cursor-pointer underline underline-offset-2 hover:text-foreground">Mark read again</button>
        </span>
      ) : null}
      {error ? <span role="alert" className="font-mono text-[11px] text-[var(--danger-text)]">{error}</span> : null}
    </div>
  );
}
