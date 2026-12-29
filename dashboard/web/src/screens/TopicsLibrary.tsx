import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { LoadingRows } from '../components/Desk';
import { FundingRounds } from '../components/FundingRounds';
import { IconBookmark } from '../components/icons';
import { useIsGuest } from '../lib/viewer';
import { ReadingMarks } from '../components/TopicMarks';
import { api, invalidate, useQuery } from '../lib/api';
import { CATEGORIES } from '../lib/categories';
import { categoryColor, categoryLabel, compact, formatDate, plural } from '../lib/desk';
import { exploreHref } from '../lib/explore';
import {
  DEFAULT_SORT, isShelf, prepHref, SHELVES, shelfTest, SORTS, sorters, topicHref, useMediaQuery,
  type CategoryTopic, type Reading, type Shelf, type Sort, type TopicsV2, type WaitingClaim,
} from '../lib/topics';

const PAGE = 60;
const SOURCE_PAGE = 20;
const SHELF_ORDER: Shelf[] = ['all', 'bookmarked', 'unread', 'read'];
/** A guest has no reading marks, so there is one shelf and the shelf controls are left out. */
const GUEST_SHELVES: Shelf[] = ['all'];
const isSort = (value: string | null): value is Sort => value != null && Object.hasOwn(SORTS, value);
const railLabel = 'mb-1.5 px-2 font-mono text-[11px] tracking-[0.1em] text-dim uppercase';
const accentLink = 'cursor-pointer text-[var(--accent-text)] underline-offset-2 hover:underline';
const moreButton = 'mt-4 w-full cursor-pointer rounded-lg border border-[var(--line-strong)] py-2.5 font-mono text-[12px] text-muted-foreground hover:border-[var(--brass)] hover:text-foreground';
const pill = 'inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1 font-mono text-[12px] transition-colors';

/** Claims that are not in a topic, kept together under the source they came from. */
type SourceGroup = { source_id: string; source: string; latest: string; claims: WaitingClaim[] };
function bySourceGroups(claims: WaitingClaim[]): SourceGroup[] {
  const groups = new Map<string, SourceGroup>();
  for (const claim of claims) {
    const group = groups.get(claim.source_id) ?? { source_id: claim.source_id, source: claim.source, latest: '', claims: [] };
    group.claims.push(claim);
    if (String(claim.added_at ?? '') > group.latest) group.latest = String(claim.added_at ?? '');
    groups.set(claim.source_id, group);
  }
  return [...groups.values()].sort((a, b) => b.claims.length - a.claims.length || b.latest.localeCompare(a.latest));
}

/**
 * Browse every topic, newest additions first: shelves and sections on the left,
 * the topics in the middle and, on wide screens, a preview of the selected topic
 * on the right.
 */
export function TopicsLibrary({ data, query, onChanged }: { data: TopicsV2; query: string; onChanged: () => void }) {
  const guest = useIsGuest();
  const shelves = guest ? GUEST_SHELVES : SHELF_ORDER;
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const wide = useMediaQuery('(min-width: 1280px)');
  const requested = params.get('category');
  const category = CATEGORIES.some((item) => item.id === requested) ? requested! : 'all';
  const requestedShelf = params.get('show');
  const shelf: Shelf = isShelf(requestedShelf) && shelves.includes(requestedShelf) ? requestedShelf : 'all';
  const requestedSort = params.get('sort');
  const sort: Sort = isSort(requestedSort) ? requestedSort : DEFAULT_SORT;
  const [shown, setShown] = useState(PAGE);
  const [waitingOpen, setWaitingOpen] = useState(params.get('unfiled') === '1');
  const [waitingShown, setWaitingShown] = useState(SOURCE_PAGE);
  // A bookmark shows at once; the saved state replaces it when the list reloads.
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>({});
  const [bookmarkError, setBookmarkError] = useState<string | null>(null);
  useEffect(() => { setBookmarks({}); }, [data]);
  const unfiledRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (params.get('unfiled') !== '1') return;
    unfiledRef.current?.scrollIntoView({ block: 'start' });
    // Only on arrival from a link that asks for the unfiled claims.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matches = (topic: CategoryTopic) => !query || `${topic.title} ${topic.dek} ${topic.description ?? ''} ${categoryLabel(topic.category)}`.toLowerCase().includes(query);
  const inCategory = useMemo(() => data.topics.filter((topic) => (category === 'all' || topic.category === category) && matches(topic)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.topics, category, query]);
  const shelfCounts = useMemo(() => Object.fromEntries(SHELF_ORDER.map((key) => [key, inCategory.filter(shelfTest[key]).length])) as Record<Shelf, number>, [inCategory]);
  const sectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const topic of data.topics) if (shelfTest[shelf](topic) && matches(topic)) counts.set(topic.category, (counts.get(topic.category) ?? 0) + 1);
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.topics, shelf, query]);
  const sections = useMemo(() => [...data.categories].sort((a, b) => b.topic_count - a.topic_count
    || CATEGORIES.findIndex((item) => item.id === a.id) - CATEGORIES.findIndex((item) => item.id === b.id)), [data.categories]);
  const topics = useMemo(() => inCategory.filter(shelfTest[shelf]).sort(sorters[sort]), [inCategory, shelf, sort]);
  const claimsInView = topics.reduce((total, topic) => total + topic.claim_count, 0);
  const visibleTopics = topics.slice(0, shown);
  const requestedTag = params.get('topic');
  const selectedTag = visibleTopics.some((topic) => topic.tag === requestedTag) ? requestedTag : visibleTopics[0]?.tag ?? null;
  const selected = visibleTopics.find((topic) => topic.tag === selectedTag) ?? null;

  const waiting = useMemo(() => data.unsorted
    .filter((claim) => category === 'all' || claim.category === category)
    .filter((claim) => !query || `${claim.text} ${claim.source}`.toLowerCase().includes(query))
    .sort((a, b) => String(b.added_at).localeCompare(String(a.added_at))), [data.unsorted, category, query]);
  const waitingGroups = useMemo(() => bySourceGroups(waiting), [waiting]);
  const filtering = category !== 'all' || Boolean(query) || shelf !== 'all';
  const showWaiting = shelf === 'all' && (waitingOpen || (filtering && topics.length === 0 && waiting.length > 0));
  const scope = data.categories.find((item) => item.id === category)?.scope;
  const heading = [category !== 'all' ? categoryLabel(category) : null, shelf !== 'all' ? SHELVES[shelf] : null].filter(Boolean).join(' · ') || 'All topics';

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    // Left over from links made while Topics had a Today view.
    next.delete('view');
    next.delete('unfiled');
    for (const [key, value] of Object.entries(changes)) {
      if (value == null) next.delete(key); else next.set(key, value);
    }
    setParams(next, { replace: true });
  };
  const resetPaging = () => { setShown(PAGE); setWaitingShown(SOURCE_PAGE); };
  const chooseCategory = (id: string) => { update({ category: id === 'all' ? null : id, topic: null }); resetPaging(); };
  const chooseShelf = (value: Shelf) => { update({ show: value === 'all' ? null : value, topic: null }); resetPaging(); };
  const chooseSort = (value: Sort) => { update({ sort: value === DEFAULT_SORT ? null : value, topic: null }); resetPaging(); };
  const clearFilters = () => { update({ category: null, show: null, topic: null }); resetPaging(); };

  const bookmarked = (topic: CategoryTopic) => bookmarks[topic.tag] ?? Boolean(topic.reading?.bookmarked);
  const toggleBookmark = async (topic: CategoryTopic) => {
    const next = !bookmarked(topic);
    setBookmarks((current) => ({ ...current, [topic.tag]: next }));
    setBookmarkError(null);
    try {
      await api<Reading>(`/topics/${encodeURIComponent(topic.tag)}/reading`, { method: 'POST', body: JSON.stringify({ bookmarked: next }) });
      invalidate('/topics');
      onChanged();
    } catch (failure) {
      setBookmarks((current) => ({ ...current, [topic.tag]: !next }));
      setBookmarkError(failure instanceof Error ? failure.message : 'The bookmark was not saved. Try again.');
    }
  };

  // j and k (or the arrow keys) move through the list, Enter opens the topic and b bookmarks it.
  const list = useRef<HTMLUListElement>(null);
  const moveTo = (index: number) => {
    const topic = visibleTopics[Math.max(0, Math.min(visibleTopics.length - 1, index))];
    if (!topic) return;
    update({ topic: topic.tag });
    list.current?.querySelector<HTMLButtonElement>(`[data-tag="${CSS.escape(topic.tag)}"]`)?.focus();
  };
  const onListKey = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // The row with focus wins over the selected one, so Tab then Enter opens what has focus.
    const focusedTag = (event.target as HTMLElement).closest('[data-tag]')?.getAttribute('data-tag') ?? selectedTag;
    const index = visibleTopics.findIndex((topic) => topic.tag === focusedTag);
    const target = visibleTopics[index] ?? null;
    if (event.key === 'j' || event.key === 'ArrowDown') { event.preventDefault(); moveTo(index + 1); }
    else if (event.key === 'k' || event.key === 'ArrowUp') { event.preventDefault(); moveTo(index - 1); }
    else if (event.key === 'Enter' && target) { event.preventDefault(); navigate(topicHref(target.tag)); }
    else if (event.key === 'b' && target && !guest) { event.preventDefault(); void toggleBookmark(target); }
  };

  const railButton = (active: boolean) => `flex w-full cursor-pointer items-baseline justify-between gap-2 rounded-md px-2 py-[6px] text-left text-[13px] transition-colors ${active ? 'bg-[var(--panel-2)] font-medium text-foreground' : 'text-muted-foreground hover:bg-[var(--panel)] hover:text-foreground'}`;

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[190px_minmax(0,1fr)] xl:grid-cols-[190px_minmax(0,1fr)_minmax(300px,340px)]" data-testid="topics-library">
      {/* Narrow screens: a shelf menu and a row of section chips. */}
      <div className="flex flex-col gap-3 lg:hidden">
        <label className={`${guest ? 'hidden' : 'flex'} items-center gap-2 font-mono text-[11.5px] text-dim`}>
          <span>Shelf</span>
          <select value={shelf} onChange={(event) => chooseShelf(event.target.value as Shelf)} className="min-h-9 min-w-0 flex-1 rounded-md border border-[var(--line-strong)] bg-[var(--panel)] px-2 font-mono text-[12px] text-foreground">
            {SHELF_ORDER.map((key) => <option key={key} value={key}>{SHELVES[key]} ({shelfCounts[key]})</option>)}
          </select>
        </label>
        <div aria-label="Sections" className="no-scrollbar -mx-5 flex items-center gap-1.5 overflow-x-auto px-5 pb-1">
          <button type="button" aria-pressed={category === 'all'} onClick={() => chooseCategory('all')} className={`shrink-0 cursor-pointer rounded-[4px] border px-2.5 py-1 font-mono text-[11.5px] ${category === 'all' ? 'border-[var(--brass)] text-foreground' : 'border-[var(--line-strong)] text-muted-foreground'}`}>All sections</button>
          {sections.map((section) => (
            <button key={section.id} type="button" aria-pressed={category === section.id} onClick={() => chooseCategory(section.id)} className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[4px] border px-2.5 py-1 font-mono text-[11.5px] ${category === section.id ? 'border-[var(--brass)] text-foreground' : 'border-[var(--line-strong)] text-muted-foreground'}`}>
              <span aria-hidden="true" className="size-[7px] rounded-full" style={{ background: categoryColor(section.id) }} />
              {section.label} <span className="text-dim">{sectionCounts.get(section.id) ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Wide screens: shelves and sections as a rail. */}
      <nav aria-label="Shelves and sections" className="sticky top-[34px] hidden max-h-[calc(100vh-68px)] overflow-y-auto pr-1 lg:block">
        {guest ? null : <>
        <p className={railLabel}>Shelves</p>
        <ul className="mb-5 space-y-px">
          {shelves.map((key) => (
            <li key={key}>
              <button type="button" aria-pressed={shelf === key} onClick={() => chooseShelf(key)} className={railButton(shelf === key)}>
                <span className="min-w-0">{SHELVES[key]}</span><span className="font-mono text-[11px] text-dim">{shelfCounts[key]}</span>
              </button>
            </li>
          ))}
        </ul>
        </>}
        <p className={railLabel}>Sections</p>
        <ul className="space-y-px">
          <li>
            <button type="button" aria-pressed={category === 'all'} onClick={() => chooseCategory('all')} className={railButton(category === 'all')}>
              <span>All sections</span><span className="font-mono text-[11px] text-dim">{[...sectionCounts.values()].reduce((total, count) => total + count, 0)}</span>
            </button>
          </li>
          {sections.map((section) => (
            <li key={section.id}>
              <button type="button" aria-pressed={category === section.id} onClick={() => chooseCategory(section.id)} className={railButton(category === section.id)}>
                <span className="flex min-w-0 items-center gap-1.5"><span aria-hidden="true" className="size-[7px] shrink-0 rounded-full" style={{ background: categoryColor(section.id) }} /><span className="truncate">{section.label}</span></span>
                <span className="font-mono text-[11px] text-dim">{sectionCounts.get(section.id) ?? 0}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 border-b border-[var(--line)] pb-2.5">
          <p className="min-w-0 text-[15px] font-medium text-foreground">
            {heading} <span className="font-mono text-[11px] font-normal text-dim">{plural(topics.length, 'topic')} · {plural(claimsInView, 'claim')}</span>
          </p>
          <label className="flex items-center gap-2 font-mono text-[11px] text-dim">
            <span>Sort</span>
            <select value={sort} onChange={(event) => chooseSort(event.target.value as Sort)} className="rounded-md border border-[var(--line-strong)] bg-[var(--panel)] px-2 py-1 font-mono text-[11.5px] text-foreground">
              {(Object.keys(SORTS) as Sort[]).map((key) => <option key={key} value={key}>{SORTS[key]}</option>)}
            </select>
          </label>
        </div>
        {scope ? <p className="mb-3 max-w-[72ch] font-serif text-[14px] leading-relaxed text-muted-foreground">{scope}</p> : null}
        {filtering ? (
          <p role="status" className="mb-3 font-mono text-[11px] text-dim">
            {plural(topics.length, 'topic')}{shelf === 'all' ? <> and {plural(waiting.length, 'unfiled claim')}</> : null} match · <button type="button" onClick={clearFilters} className={accentLink}>Clear filters</button>
          </p>
        ) : null}
        {bookmarkError ? <p role="alert" className="mb-3 font-mono text-[11px] text-[var(--danger-text)]">{bookmarkError}</p> : null}

        {category === 'venture' ? <FundingRounds search={query} /> : null}

        {topics.length === 0 ? (
          <p className="mb-6 rounded-lg border border-dashed border-[var(--line-strong)] p-5 text-[13.5px] text-muted-foreground">
            {shelf === 'bookmarked' && !shelfCounts.bookmarked ? 'No bookmarks yet. Bookmark a topic to come back to it.'
              : shelf === 'read' && !shelfCounts.read ? 'Nothing marked read yet. Mark a topic read from its page.'
                : filtering ? 'No topics match.' : 'No topics yet.'}
            {' '}{shelf === 'all' && waiting.length ? 'Matching claims that are not in a topic yet are listed below.' : ''}
          </p>
        ) : wide ? (
          <ul ref={list} onKeyDown={onListKey} aria-label={`${heading}, ${plural(topics.length, 'topic')}`} className="divide-y divide-[var(--line)] overflow-hidden rounded-lg border border-[var(--line-strong)]" data-testid="topics-list">
            {visibleTopics.map((topic) => {
              const current = topic.tag === selectedTag;
              return (
                <li key={topic.tag}>
                  <button type="button" data-tag={topic.tag} aria-current={current ? 'true' : undefined} onClick={() => update({ topic: topic.tag })} onDoubleClick={() => navigate(topicHref(topic.tag))}
                    className={`grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brass)] ${current ? 'bg-[color-mix(in_srgb,var(--brass)_12%,transparent)]' : 'hover:bg-[var(--panel)]'}`}>
                    <span className="min-w-0 truncate text-[14px] font-medium text-foreground">{topic.title}</span>
                    <span className="whitespace-nowrap font-mono text-[11px] text-dim">{topic.claim_count} · {topic.source_count} src</span>
                    <span className="min-w-0 truncate font-serif text-[13px] text-muted-foreground">{topic.dek}</span>
                    <span className="flex items-center justify-end gap-2 whitespace-nowrap font-mono text-[11px] text-dim">
                      <ReadingMarks reading={topic.reading} />
                      {topic.latest_added_at ? formatDate(topic.latest_added_at) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul aria-label={`${heading}, ${plural(topics.length, 'topic')}`} className="divide-y divide-[var(--line)] overflow-hidden rounded-lg border border-[var(--line-strong)]" data-testid="topics-list">
            {visibleTopics.map((topic) => (
              <li key={topic.tag}>
                <Link to={topicHref(topic.tag)} className="block px-3.5 py-3 transition-colors hover:bg-[var(--panel)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--brass)]">
                  <span className="mb-1 flex items-center justify-between gap-2 font-mono text-[11px] tracking-[0.04em] text-muted-foreground uppercase">
                    <span className="flex min-w-0 items-center gap-1.5"><span aria-hidden="true" className="size-[7px] shrink-0 rounded-full" style={{ background: categoryColor(topic.category) }} />{categoryLabel(topic.category)}</span>
                    <ReadingMarks reading={topic.reading} />
                  </span>
                  <span className="block text-[14.5px] leading-snug font-medium text-foreground">{topic.title}</span>
                  {topic.dek ? <span className="mt-1 line-clamp-2 block font-serif text-[13.5px] leading-relaxed text-muted-foreground">{topic.dek}</span> : null}
                  <span className="mt-1.5 block font-mono text-[11px] text-dim">{plural(topic.claim_count, 'claim')} · {plural(topic.source_count, 'source')}{topic.latest_added_at ? ` · added ${formatDate(topic.latest_added_at)}` : ''}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {topics.length > shown ? (
          <button type="button" onClick={() => setShown((count) => count + PAGE)} className={moreButton}>
            Show {Math.min(PAGE, topics.length - shown)} more of {topics.length - shown} remaining topics
          </button>
        ) : null}

        {shelf === 'all' && waiting.length ? (
          <section ref={unfiledRef} className="mt-10 scroll-mt-24 border-t border-[var(--line)] pt-5" aria-labelledby="waiting-heading" data-testid="topics-unfiled">
            <h2 id="waiting-heading" className="text-[15px] font-medium text-foreground">
              <button type="button" aria-expanded={showWaiting} aria-controls="waiting-claims" onClick={() => setWaitingOpen(!showWaiting)} className="flex w-full cursor-pointer items-center justify-between gap-4 text-left">
                <span>Points not in a topic yet <span className="font-normal text-dim">({plural(waiting.length, 'claim')} from {plural(waitingGroups.length, 'source')})</span></span>
                <span aria-hidden="true" className="font-mono text-[15px] text-dim">{showWaiting ? '−' : '+'}</span>
              </button>
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">One-off points stay with their source. A point joins a topic when another claim tells the same story.</p>
            {showWaiting ? (
              <>
                <div id="waiting-claims" className="mt-4 space-y-5">
                  {waitingGroups.slice(0, waitingShown).map((group) => (
                    <section key={group.source_id} aria-label={group.source} className="border-l-2 border-[var(--line-strong)] pl-4">
                      <h3 className="text-[14px] font-medium leading-snug text-foreground">
                        <Link to={`/sources/${encodeURIComponent(group.source_id)}`} className="hover:text-[var(--accent-text)]">{group.source}</Link>
                      </h3>
                      <p className="mb-1.5 font-mono text-[11px] text-dim">{plural(group.claims.length, 'point')}</p>
                      <ul className="divide-y divide-[var(--line)]">
                        {group.claims.map((claim) => (
                          <li key={claim.ref} className="py-2">
                            <span className="block text-[13.5px] leading-relaxed text-foreground">{claim.text}</span>
                            <span className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-dim">
                              <span aria-hidden="true" className="size-[6px] shrink-0 rounded-full" style={{ background: categoryColor(claim.category) }} />
                              {categoryLabel(claim.category)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
                {waitingGroups.length > waitingShown ? (
                  <button type="button" onClick={() => setWaitingShown((count) => count + SOURCE_PAGE)} className={moreButton}>
                    Show {Math.min(SOURCE_PAGE, waitingGroups.length - waitingShown)} more of {waitingGroups.length - waitingShown} remaining sources
                  </button>
                ) : null}
              </>
            ) : null}
          </section>
        ) : null}
      </div>

      {wide && selected ? <TopicPreview key={selected.tag} topic={selected} bookmarked={bookmarked(selected)} onBookmark={guest ? null : () => void toggleBookmark(selected)} /> : null}
    </div>
  );
}

type PreviewClaim = { event_id: string; position: number; text: string };
type PreviewAnalysis = {
  thesis: string;
  points: Array<{ text: string; claims: string[] }>;
  watch: string[];
  connections: Array<{ topic: string; title: string; category: string }>;
};

/** The selected topic's argument, three claims to know, its connections and what to watch. */
/** onBookmark is null for a guest, who reads the preview without Prep or bookmarks. */
function TopicPreview({ topic, bookmarked, onBookmark }: { topic: CategoryTopic; bookmarked: boolean; onBookmark: (() => void) | null }) {
  const detail = useQuery<{ claims?: PreviewClaim[]; analysis?: PreviewAnalysis | null }>(`/topics?tag=${encodeURIComponent(topic.tag)}`, [topic.tag]);
  const claims = detail.data?.claims ?? [];
  const analysis = detail.data?.analysis ?? null;
  // The first claim each of the first points rests on; without an analysis, the first claims.
  const toKnow = useMemo(() => {
    const byRef = new Map(claims.map((claim) => [`${claim.event_id}:${claim.position}`, claim.text]));
    const picked: string[] = [];
    for (const point of analysis?.points ?? []) {
      const ref = point.claims.find((item) => byRef.has(item) && !picked.includes(item));
      if (ref) picked.push(ref);
      if (picked.length === 3) break;
    }
    return picked.length ? picked.map((ref) => byRef.get(ref)!) : claims.slice(0, 3).map((claim) => claim.text);
  }, [claims, analysis]);
  const heading = 'mb-1.5 font-mono text-[11px] tracking-[0.1em] text-dim uppercase';

  return (
    <section aria-label={`Preview of ${topic.title}`} aria-live="polite" className="sticky top-[34px] max-h-[calc(100vh-68px)] overflow-y-auto rounded-lg border border-[var(--line-strong)] bg-card p-4" data-testid="topic-preview">
      <p className="mb-2 flex flex-wrap items-center gap-x-1.5 font-mono text-[11px] tracking-[0.04em] text-muted-foreground uppercase">
        <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full" style={{ background: categoryColor(topic.category) }} />
        {categoryLabel(topic.category)} <span className="normal-case tracking-normal text-dim">· {plural(topic.claim_count, 'claim')} · {plural(topic.source_count, 'source')}</span>
      </p>
      <h2 className="text-[18px] leading-snug font-medium tracking-tight text-foreground">{topic.title}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link to={topicHref(topic.tag)} className={`${pill} border-[var(--brass)] bg-[color-mix(in_srgb,var(--brass)_14%,transparent)] text-foreground`}>Open topic</Link>
        {onBookmark ? <>
        <Link to={exploreHref({ kind: 'topic', id: topic.tag, title: topic.title })} className={`${pill} border-[var(--line-strong)] text-foreground hover:border-[var(--brass)]`}>Explore</Link>
        <Link to={prepHref(topic.title, topic.tag)} className={`${pill} border-[var(--line-strong)] text-foreground hover:border-[var(--brass)]`}>Prep from this</Link>
        <button type="button" aria-pressed={bookmarked} onClick={onBookmark} className={`${pill} ${bookmarked ? 'border-[var(--brass)] text-foreground' : 'border-[var(--line-strong)] text-muted-foreground hover:border-[var(--brass)] hover:text-foreground'}`}>
          <span className={bookmarked ? 'text-[var(--brass)]' : ''}><IconBookmark filled={bookmarked} size={14} /></span>{bookmarked ? 'Bookmarked' : 'Bookmark'}
        </button>
        </> : null}
      </div>

      {detail.loading && !detail.data ? <div className="mt-4"><LoadingRows rows={4} /></div> : (
        <div className="mt-4 space-y-4">
          <div>
            <p className={heading}>{analysis ? 'The argument' : 'In short'}</p>
            <p className="font-serif text-[15px] leading-relaxed text-pretty text-foreground">{analysis?.thesis || topic.dek || 'No summary yet.'}</p>
            {!analysis && onBookmark ? <p className="mt-1.5 font-mono text-[11px] text-dim">No analysis yet. Open the topic to write one.</p> : null}
          </div>
          {toKnow.length ? (
            <div>
              <p className={heading}>{plural(toKnow.length, 'claim')} to know</p>
              <ul className="space-y-2">
                {toKnow.map((text, index) => <li key={index} className="border-b border-[var(--line)] pb-2 text-[13.5px] leading-relaxed text-foreground last:border-0 last:pb-0">{compact(text, 260)}</li>)}
              </ul>
            </div>
          ) : null}
          {analysis?.connections?.length ? (
            <div>
              <p className={heading}>Connected topics</p>
              <ul className="space-y-1.5">
                {analysis.connections.slice(0, 4).map((connection) => (
                  <li key={connection.topic} className="flex gap-1.5 text-[13px] leading-snug">
                    <span aria-hidden="true" className="mt-[6px] size-[6px] shrink-0 rounded-full" style={{ background: categoryColor(connection.category) }} />
                    <Link to={topicHref(connection.topic)} className="text-[var(--accent-text)] underline-offset-2 hover:underline">{connection.title}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {analysis?.watch?.length ? (
            <div>
              <p className={heading}>What to watch</p>
              <p className="font-serif text-[14px] leading-relaxed text-muted-foreground">{analysis.watch[0]}</p>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
