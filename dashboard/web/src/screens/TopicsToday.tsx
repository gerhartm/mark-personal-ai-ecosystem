import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CATEGORIES } from '../lib/categories';
import { categoryColor, categoryLabel, plural } from '../lib/desk';
import { addedToday, addedWithin, byClaims, byRecent, prepHref, topicHref, type CategoryTopic, type TopicsV2 } from '../lib/topics';

const sectionLabel = 'font-mono text-[11px] tracking-[0.1em] text-dim uppercase';
const accentLink = 'font-mono text-[11.5px] text-[var(--accent-text)] underline-offset-2 hover:underline';
const railCard = 'rounded-lg border border-[var(--line-strong)] bg-card p-4';
const SECTION_CARDS = 6;

/**
 * The Topics landing page: what gained claims today, the biggest stories,
 * each section's three biggest topics, and the reader's own shelf.
 */
export function TopicsToday({ data }: { data: TopicsV2 }) {
  // One clock reading per refresh of the data, so "today" is stable between renders.
  const now = useMemo(() => Date.now(), [data]);
  const today = useMemo(() => data.topics.filter((topic) => addedToday(topic, now)).sort(byRecent), [data.topics, now]);
  const week = useMemo(() => data.topics.filter((topic) => addedWithin(topic, 7, now)).sort(byRecent), [data.topics, now]);
  const fresh = today.length ? today : week;
  const biggest = useMemo(() => [...data.topics].sort(byClaims).slice(0, 5), [data.topics]);
  const most = biggest[0]?.claim_count || 1;
  const byCategory = useMemo(() => {
    const groups = new Map<string, CategoryTopic[]>();
    for (const topic of data.topics) groups.set(topic.category, [...(groups.get(topic.category) ?? []), topic]);
    for (const list of groups.values()) list.sort(byClaims);
    return groups;
  }, [data.topics]);
  const sections = useMemo(() => data.categories.filter((item) => item.topic_count > 0).sort((a, b) => b.topic_count - a.topic_count
    || CATEGORIES.findIndex((item) => item.id === a.id) - CATEGORIES.findIndex((item) => item.id === b.id)), [data.categories]);
  const bookmarked = useMemo(() => data.topics.filter((topic) => topic.reading?.bookmarked)
    .sort((a, b) => (b.reading?.read ? b.reading.new_claims : 0) - (a.reading?.read ? a.reading.new_claims : 0) || byRecent(a, b)), [data.topics]);
  const readCount = useMemo(() => data.topics.filter((topic) => topic.reading?.read).length, [data.topics]);
  const ideas = (fresh.length ? fresh : biggest).slice(0, 2);

  if (!data.topics.length) {
    return <p className="rounded-lg border border-dashed border-[var(--line-strong)] p-5 text-[13.5px] text-muted-foreground">No topics yet. They appear as sources finish processing.</p>;
  }

  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_260px]" data-testid="topics-today">
      <div className="min-w-0 space-y-9">
        <section aria-labelledby="fresh-heading">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 id="fresh-heading" className={sectionLabel}>
              {today.length ? <>New today · {plural(today.length, 'topic')} gained claims</> : <>New this week · {plural(week.length, 'topic')} gained claims</>}
            </h2>
            {fresh.length > 4 ? <Link className={accentLink} to={`/?view=browse&show=${today.length ? 'today' : 'week'}&sort=recent`}>See all {fresh.length}</Link> : null}
          </div>
          {fresh.length ? (
            <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {fresh.slice(0, 4).map((topic) => (
                <li key={topic.tag} className="flex">
                  <Link to={topicHref(topic.tag)} className="flex min-h-[150px] w-full flex-col rounded-lg border-2 border-[var(--line-strong)] bg-card p-4 transition-colors hover:border-[var(--brass)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--brass)]">
                    <p className="mb-2 flex items-center justify-between gap-2 font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full" style={{ background: categoryColor(topic.category) }} />
                        {categoryLabel(topic.category)}
                      </span>
                      {topic.reading?.read && topic.reading.new_claims ? <span className="rounded-[3px] bg-[var(--brass)]/15 px-1.5 py-[1px] normal-case tracking-normal text-[var(--accent-text)]">{topic.reading.new_claims} new since you read it</span> : null}
                    </p>
                    <h3 className="text-[15px] leading-snug font-medium tracking-tight text-foreground">{topic.title}</h3>
                    {topic.dek ? <p className="mt-1.5 line-clamp-3 font-serif text-[14px] leading-relaxed text-muted-foreground">{topic.dek}</p> : null}
                    <p className="mt-auto pt-3 font-mono text-[11px] text-dim"><b className="font-medium text-muted-foreground">{topic.claim_count}</b> {topic.claim_count === 1 ? 'claim' : 'claims'} · {plural(topic.source_count, 'source')}</p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-[var(--line-strong)] p-4 text-[13.5px] text-muted-foreground">No topic gained claims this week.</p>
          )}
        </section>

        <section aria-labelledby="biggest-heading">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h2 id="biggest-heading" className={sectionLabel}>Biggest stories · most claims and sources</h2>
            <Link className={accentLink} to="/?view=browse&show=big">All big stories</Link>
          </div>
          <ol className="divide-y divide-[var(--line)]">
            {biggest.map((topic, index) => (
              <li key={topic.tag} className="grid grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-3 py-2.5">
                <span className="font-mono text-[12px] text-dim">{index + 1}</span>
                <Link to={topicHref(topic.tag)} className="line-clamp-2 min-w-0 text-[14px] leading-snug text-foreground hover:text-[var(--accent-text)]">{topic.title}</Link>
                <span className="flex items-center gap-2.5">
                  <span aria-hidden="true" className="hidden h-[5px] w-20 overflow-hidden rounded-full bg-[var(--panel-2)] sm:block">
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(8, (topic.claim_count / most) * 100)}%`, background: categoryColor(topic.category) }} />
                  </span>
                  <span className="whitespace-nowrap font-mono text-[11px] text-dim">{topic.claim_count} · {topic.source_count} src</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="sections-heading">
          <h2 id="sections-heading" className={`${sectionLabel} mb-3`}>Sections · each shows its three biggest topics</h2>
          <ul className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {sections.slice(0, SECTION_CARDS).map((section) => (
              <li key={section.id} className="flex flex-col rounded-lg border border-[var(--line-strong)] bg-card p-3.5">
                <p className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
                    <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full" style={{ background: categoryColor(section.id) }} />
                    {section.label}
                  </span>
                  <span className="font-mono text-[11px] text-dim">{section.topic_count}</span>
                </p>
                <ul className="mb-2.5 space-y-1">
                  {(byCategory.get(section.id) ?? []).slice(0, 3).map((topic) => (
                    <li key={topic.tag}><Link to={topicHref(topic.tag)} title={topic.title} className="line-clamp-1 text-[13px] text-muted-foreground hover:text-foreground">{topic.title}</Link></li>
                  ))}
                </ul>
                <Link className={`${accentLink} mt-auto`} to={`/?view=browse&category=${encodeURIComponent(section.id)}`}>All {plural(section.topic_count, 'topic')}</Link>
              </li>
            ))}
          </ul>
          {sections.length > SECTION_CARDS ? (
            <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
              More sections:{' '}
              {sections.slice(SECTION_CARDS).map((section, index) => (
                <span key={section.id}>
                  {index ? ' · ' : ''}
                  <Link className="text-[var(--accent-text)] underline-offset-2 hover:underline" to={`/?view=browse&category=${encodeURIComponent(section.id)}`}>{section.label}</Link>
                  <span className="text-dim"> {section.topic_count}</span>
                </span>
              ))}
            </p>
          ) : null}
        </section>
      </div>

      <aside className="space-y-3.5" aria-label="Your shelf and shortcuts">
        <section className={railCard} aria-labelledby="shelf-heading">
          <h2 id="shelf-heading" className={sectionLabel}>My shelf</h2>
          {bookmarked.length ? (
            <ul className="mt-2.5 space-y-2">
              {bookmarked.slice(0, 5).map((topic) => (
                <li key={topic.tag} className="text-[13.5px] leading-snug">
                  <Link to={topicHref(topic.tag)} className="text-foreground hover:text-[var(--accent-text)]">{topic.title}</Link>
                  {topic.reading?.read && topic.reading.new_claims ? <span className="ml-1.5 whitespace-nowrap font-mono text-[11px] text-[var(--accent-text)]">{topic.reading.new_claims} new</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2.5 font-serif text-[14px] leading-relaxed text-muted-foreground">Bookmark a topic and it waits here, with a count of claims added since you read it.</p>
          )}
          <p className="mt-3 font-mono text-[11px] text-dim">
            {plural(bookmarked.length, 'bookmark')} · {readCount} read{bookmarked.length ? <> · <Link className={accentLink} to="/?view=browse&show=bookmarked">Open shelf</Link></> : null}
          </p>
        </section>

        <section className={railCard} aria-labelledby="prep-heading">
          <h2 id="prep-heading" className={sectionLabel}>Prep from what's new</h2>
          <ul className="mt-2.5 space-y-3">
            {ideas.map((topic) => (
              <li key={topic.tag}>
                <p className="text-[13.5px] leading-snug text-foreground">{topic.title}</p>
                <Link className={accentLink} to={prepHref(topic.title)}>Prep from this</Link>
              </li>
            ))}
          </ul>
        </section>

        {data.unsorted.length ? (
          <section className={railCard} aria-labelledby="unfiled-heading">
            <h2 id="unfiled-heading" className={sectionLabel}>Not in a topic yet</h2>
            <p className="mt-1.5 text-[26px] font-medium tabular-nums text-foreground">{data.unsorted.length.toLocaleString()}</p>
            <p className="mb-2 text-[13px] leading-relaxed text-muted-foreground">claims, kept with their source until another claim tells the same story.</p>
            <Link className={accentLink} to="/?view=browse&unfiled=1">Review them by source</Link>
          </section>
        ) : null}
      </aside>
    </div>
  );
}
