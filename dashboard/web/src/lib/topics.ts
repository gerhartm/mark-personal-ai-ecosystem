import { useEffect, useState } from 'react';

/** Read, rating, bookmark and new-claim state for one topic. */
export type Reading = { read: boolean; read_at: string | null; rating: number | null; bookmarked: boolean; new_claims: number };

export type CategoryTopic = {
  tag: string;
  title: string;
  dek: string;
  description?: string;
  category: string;
  claim_count: number;
  source_count: number;
  latest_subject_date: string | null;
  latest_added_at: string | null;
  reading?: Reading | null;
};

export type CategorySummary = { id: string; label: string; scope: string; topic_count: number; claim_count: number; unsorted_count: number };
export type WaitingClaim = { ref: string; source_id: string; text: string; source: string; category: string; added_at: string | null };
export type TopicsV2 = { version: 2; categories: CategorySummary[]; topics: CategoryTopic[]; unsorted: WaitingClaim[] };

/** A topic with this many claims or more counts as a big story. */
export const BIG_STORY = 10;

export const topicHref = (tag: string) => `/topics/${encodeURIComponent(tag)}`;
/** Prep opens with the topic's title as its question. */
export const prepHref = (title: string) => `/prep?topic=${encodeURIComponent(title)}`;

/** The calendar day of a timestamp in the reader's own time zone. */
const dayOf = (value: string | number | Date) => {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};
export const addedToday = (topic: CategoryTopic, now = Date.now()) => Boolean(topic.latest_added_at) && dayOf(topic.latest_added_at!) === dayOf(now);
export const addedWithin = (topic: CategoryTopic, days: number, now = Date.now()) => {
  const added = topic.latest_added_at ? Date.parse(topic.latest_added_at) : NaN;
  return Number.isFinite(added) && now - added <= days * 86_400_000;
};

export type Sort = 'claims' | 'recent' | 'sources' | 'rating' | 'az';
export const SORTS: Record<Sort, string> = { claims: 'Most claims', recent: 'Recently added', sources: 'Most sources', rating: 'Highest rated', az: 'A to Z' };
export const byClaims = (a: CategoryTopic, b: CategoryTopic) => b.claim_count - a.claim_count || b.source_count - a.source_count || a.title.localeCompare(b.title);
export const byRecent = (a: CategoryTopic, b: CategoryTopic) => String(b.latest_added_at).localeCompare(String(a.latest_added_at)) || byClaims(a, b);
export const sorters: Record<Sort, (a: CategoryTopic, b: CategoryTopic) => number> = {
  claims: byClaims,
  recent: byRecent,
  sources: (a, b) => b.source_count - a.source_count || b.claim_count - a.claim_count || a.title.localeCompare(b.title),
  rating: (a, b) => (b.reading?.rating ?? 0) - (a.reading?.rating ?? 0) || byClaims(a, b),
  az: (a, b) => a.title.localeCompare(b.title),
};

/**
 * Shelves cut across sections: what is new, what is big, and the reader's own
 * bookmarks and reading. Older links used the same `show` values.
 */
export type Shelf = 'all' | 'today' | 'week' | 'big' | 'bookmarked' | 'unread' | 'read';
export const SHELVES: Record<Shelf, string> = {
  all: 'All topics',
  today: 'New today',
  week: 'New this week',
  big: `Big stories, ${BIG_STORY}+ claims`,
  bookmarked: 'Bookmarked',
  unread: 'Not yet read',
  read: 'Read',
};
export const shelfTest: Record<Shelf, (topic: CategoryTopic) => boolean> = {
  all: () => true,
  today: (topic) => addedToday(topic),
  week: (topic) => addedWithin(topic, 7),
  big: (topic) => topic.claim_count >= BIG_STORY,
  bookmarked: (topic) => Boolean(topic.reading?.bookmarked),
  unread: (topic) => !topic.reading?.read,
  read: (topic) => Boolean(topic.reading?.read),
};
export const isShelf = (value: string | null): value is Shelf => value != null && Object.hasOwn(SHELVES, value);

/** True while the viewport matches the media query. */
export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => globalThis.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const list = globalThis.matchMedia?.(query);
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}
