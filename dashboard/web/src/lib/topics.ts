import { useEffect, useState } from 'react';
import { formatDate } from './desk';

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

export const topicHref = (tag: string) => `/topics/${encodeURIComponent(tag)}`;
/** Prep opens with the topic's title as its question, and looks at the topic's own claims first. */
export const prepHref = (title: string, tag: string) => `/prep?topic=${encodeURIComponent(title)}&from=${encodeURIComponent(tag)}`;

/**
 * When claims were last added and how many topics gained claims that day.
 * Sources arrive in batches, not daily, so this counts from the newest claim
 * rather than from today. The day is the one the topic list shows.
 */
export function lastAddition(topics: CategoryTopic[]) {
  let latest = '';
  for (const topic of topics) if (topic.latest_added_at && topic.latest_added_at > latest) latest = topic.latest_added_at;
  if (!latest) return null;
  const day = formatDate(latest);
  return { at: latest, topics: topics.filter((topic) => topic.latest_added_at && formatDate(topic.latest_added_at) === day).length };
}

export type Sort = 'recent' | 'claims' | 'sources' | 'rating' | 'az';
export const SORTS: Record<Sort, string> = { recent: 'Recently added', claims: 'Most claims', sources: 'Most sources', rating: 'Highest rated', az: 'A to Z' };
/** Browse lists the newest additions first. */
export const DEFAULT_SORT: Sort = 'recent';
export const byClaims = (a: CategoryTopic, b: CategoryTopic) => b.claim_count - a.claim_count || b.source_count - a.source_count || a.title.localeCompare(b.title);
/** Newest claim first; topics without a date come last. */
export const byRecent = (a: CategoryTopic, b: CategoryTopic) => (b.latest_added_at ?? '').localeCompare(a.latest_added_at ?? '') || byClaims(a, b);
export const sorters: Record<Sort, (a: CategoryTopic, b: CategoryTopic) => number> = {
  recent: byRecent,
  claims: byClaims,
  sources: (a, b) => b.source_count - a.source_count || b.claim_count - a.claim_count || a.title.localeCompare(b.title),
  rating: (a, b) => (b.reading?.rating ?? 0) - (a.reading?.rating ?? 0) || byClaims(a, b),
  az: (a, b) => a.title.localeCompare(b.title),
};

/**
 * Shelves cut across sections by the reader's own bookmarks and reading.
 * Links from before carried `show=today`, `week` or `big`; those open all topics.
 */
export type Shelf = 'all' | 'bookmarked' | 'unread' | 'read';
export const SHELVES: Record<Shelf, string> = {
  all: 'All topics',
  bookmarked: 'Bookmarked',
  unread: 'Not yet read',
  read: 'Read',
};
export const shelfTest: Record<Shelf, (topic: CategoryTopic) => boolean> = {
  all: () => true,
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
