import { plural } from '../lib/desk';
import type { Reading } from '../lib/topics';
import { IconBookmark, IconCheck, IconStar } from './icons';

/** Read, rating, bookmark and new-claim marks shown beside a topic. */
export function ReadingMarks({ reading }: { reading?: Reading | null }) {
  if (!reading) return null;
  const parts: string[] = [];
  if (reading.bookmarked) parts.push('bookmarked');
  if (reading.read) parts.push('read');
  if (reading.rating) parts.push(`rated ${reading.rating} of 5`);
  if (reading.read && reading.new_claims) parts.push(`${plural(reading.new_claims, 'new claim')} since you read it`);
  if (!parts.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] normal-case tracking-normal" aria-label={parts.join(', ')} data-testid="topic-reading-marks">
      {reading.read && reading.new_claims ? <span aria-hidden="true" className="rounded-[3px] bg-[var(--brass)]/15 px-1.5 py-[1px] text-[var(--accent-text)]">{reading.new_claims} new</span> : null}
      {reading.rating ? <span aria-hidden="true" className="inline-flex items-center gap-0.5 text-[var(--brass)]"><IconStar filled size={12} />{reading.rating}</span> : null}
      {reading.read ? <span aria-hidden="true" className="text-[var(--sage)]"><IconCheck size={13} /></span> : null}
      {reading.bookmarked ? <span aria-hidden="true" className="text-[var(--brass)]"><IconBookmark filled size={13} /></span> : null}
    </span>
  );
}
