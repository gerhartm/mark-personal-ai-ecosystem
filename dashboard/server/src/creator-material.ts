import { all } from './db.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import { sourceContent } from './ingestion.js';
import { eventRecord } from './studio.js';

/**
 * Material for the Haseeb and Tarun bots: every Chopping Block episode on the
 * site. Each request searches the episodes' transcripts for the creator's own
 * words on the subject, plus the claims the site took from those episodes, so a
 * draft is written from what Haseeb or Tarun actually said on the show rather
 * than from a small hand-picked reference set. New episodes count as soon as
 * they are on the site.
 */

export const CREATORS = {
  Haseeb: { fullName: 'Haseeb Qureshi', labels: ['haseeb', 'haseeb qureshi'] },
  Tarun: { fullName: 'Tarun Chitra', labels: ['tarun', 'tarun chitra'] },
} as const;
export type CreatorName = keyof typeof CREATORS;

export type Turn = { speaker: string; text: string };
export type Episode = { source_id: string; title: string; captured_at: string; content: string };
export type Passage = { source_id: string; title: string; captured_at: string; text: string };

/** A speaker label alone on its line, like "[Haseeb]", "[Tarun Chitra]" or "[Speaker 2]". */
const LABEL = /^\[((?:[A-Z][\p{L}.'’-]*)(?: [A-Z][\p{L}.'’-]*){0,3}|Speaker \d+)\]$/u;
/** Stage directions inside a turn, like "[laughs]" or "[acting as Tom]"; they all start in lower case. */
const CUE = /\[[a-z][^\]\n]{0,60}\]/g;
const PASSAGE_CHARS = 1_200;
const MIN_PASSAGE = 160;

/** Splits a transcript into speaker turns, joining consecutive turns by the same speaker. */
export function speakerTurns(content: string): Turn[] {
  const turns: Turn[] = [];
  let current = null as Turn | null;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    const label = LABEL.exec(line);
    if (label) {
      if (current?.speaker === label[1]) continue;
      if (current) turns.push(current);
      current = { speaker: label[1], text: '' };
    } else if (current && line) {
      current.text += `${current.text ? ' ' : ''}${line}`;
    }
  }
  if (current) turns.push(current);
  return turns
    .map((turn) => ({ speaker: turn.speaker, text: turn.text.replace(CUE, '').replace(/\s+/g, ' ').trim() }))
    .filter((turn) => turn.text);
}

export const isCreator = (speaker: string, creator: CreatorName) =>
  (CREATORS[creator].labels as readonly string[]).includes(speaker.trim().toLowerCase());

/** Cuts a long turn into passages of whole sentences, each at most about PASSAGE_CHARS long. */
export function splitPassages(text: string, maximum = PASSAGE_CHARS) {
  if (text.length <= maximum) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+["'”’)]*\s*|[^.!?]+$/g) ?? [text];
  const passages: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > maximum) {
      passages.push(current.trim());
      current = '';
    }
    current += sentence;
  }
  if (current.trim()) passages.push(current.trim());
  return passages.flatMap((passage) => passage.length > maximum * 1.5
    ? Array.from({ length: Math.ceil(passage.length / maximum) }, (_, index) => passage.slice(index * maximum, (index + 1) * maximum))
    : [passage]);
}

/** The creator's own passages across the episodes, without repeats (the same episode can be on the site twice). */
export function creatorPassages(episodes: Episode[], creator: CreatorName): Passage[] {
  const seen = new Set<string>();
  const passages: Passage[] = [];
  for (const episode of episodes) {
    for (const turn of speakerTurns(episode.content)) {
      if (!isCreator(turn.speaker, creator)) continue;
      for (const text of splitPassages(turn.text)) {
        if (text.length < MIN_PASSAGE) continue;
        const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 200);
        if (seen.has(key)) continue;
        seen.add(key);
        passages.push({ source_id: episode.source_id, title: episode.title, captured_at: episode.captured_at, text });
      }
    }
  }
  return passages;
}

const STOP_WORDS = new Set(`the and for are but not you all any can has have had was were why how what when where who whom whose
will with from about this that these those into than then them they their there here just like more most much many some such very
really also only over under does did doing done should would could its our out own same she his her him one two get got make made
use used using tweet tweets thread blog post write writing think thinks thought say says said argue argues argued view views take
story point points talk talking about because while which still even ever been being both each other again against between through
during before after above below off once why your yours yourself we us me my mine haseeb tarun qureshi chitra chopping block`.split(/\s+/));

/** The words of a request that are worth searching for. */
export function searchTerms(text: string) {
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((term) => !STOP_WORDS.has(term)))];
}

/** How well a text matches the request: repeated terms count less each time, and rare terms count more. */
function scorer(texts: string[], terms: string[]) {
  const lower = texts.map((text) => text.toLowerCase());
  const documents = new Map(terms.map((term) => [term, lower.filter((text) => text.includes(term)).length]));
  return (index: number) => terms.reduce((score, term) => {
    const count = lower[index].split(term).length - 1;
    const documentCount = documents.get(term) ?? 0;
    return count ? score + (1 + Math.log(count)) * Math.log(1 + lower.length / Math.max(1, documentCount)) : score;
  }, 0);
}

/**
 * Picks the creator's passages for one request: the best matches first (no more
 * than three from one episode), then, so the voice comes through even on a
 * subject the show barely covered, one substantial passage from each of the most
 * recent episodes not yet used, until the budget is spent.
 */
export function choosePassages(passages: Passage[], focus: string, budget = 14_000): Passage[] {
  const score = scorer(passages.map((passage) => passage.text), searchTerms(focus));
  const ranked = passages.map((passage, index) => ({ passage, index, score: score(index) }));
  const chosen = new Set<number>();
  const perEpisode = new Map<string, number>();
  let size = 0;
  const take = (index: number) => {
    const length = passages[index].text.length + 1;
    if (size + length > budget) return false;
    chosen.add(index);
    size += length;
    perEpisode.set(passages[index].source_id, (perEpisode.get(passages[index].source_id) ?? 0) + 1);
    return true;
  };
  for (const item of ranked.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (size > budget * 0.7) break;
    if ((perEpisode.get(item.passage.source_id) ?? 0) >= 3) continue;
    take(item.index);
  }
  const byRecency = ranked
    .filter((item) => !chosen.has(item.index) && item.passage.text.length >= 400)
    .sort((a, b) => b.passage.captured_at.localeCompare(a.passage.captured_at) || b.passage.text.length - a.passage.text.length);
  for (const item of byRecency) {
    if (perEpisode.has(item.passage.source_id)) continue;
    take(item.index);
  }
  return [...chosen].sort((a, b) => a - b).map((index) => passages[index]);
}

/** Every Chopping Block episode on the site, newest first, matched by its title, label or channel. */
export function choppingBlockSources() {
  return all<{ source_id: string; title: string; captured_at: string }>(
    `SELECT source_id, COALESCE(NULLIF(title,''), NULLIF(source_label,''), 'Chopping Block episode') AS title, COALESCE(captured_at,'') AS captured_at
       FROM sources
      WHERE lower(COALESCE(title,'') || ' ' || COALESCE(source_label,'') || ' ' || COALESCE(source_channel,'')) LIKE '%chopping%block%'
      ORDER BY captured_at DESC`,
  );
}

const transcriptCache = new Map<string, Episode>();

/** The episodes with their transcripts, read from the site's own copy (the memory service only as a fallback). */
export async function choppingBlockEpisodes(): Promise<Episode[]> {
  const sources = choppingBlockSources();
  if (!sources.length) return [];
  const placeholders = sources.map(() => '?').join(',');
  const stored = new Map(all<{ canonical_id: string; body: string }>(
    `SELECT canonical_id, body FROM search_index WHERE kind='source' AND field='content' AND canonical_id IN (${placeholders})`,
    ...sources.map((source) => source.source_id),
  ).map((row) => [row.canonical_id, row.body ?? '']));
  const episodes: Episode[] = [];
  for (const source of sources) {
    let content = stored.get(source.source_id) ?? '';
    const cacheKey = `${source.source_id}:${content.length}`;
    const cached = transcriptCache.get(cacheKey);
    if (cached) { episodes.push(cached); continue; }
    if (!content.trim()) content = await sourceContent(source.source_id, 1_000_000).catch(() => '');
    const episode = { ...source, content };
    transcriptCache.set(cacheKey, episode);
    episodes.push(episode);
  }
  return episodes;
}

type ClaimRecord = NonNullable<ReturnType<typeof eventRecord>> & { context_role: 'show_claim' };

/** The claims the site took from the episodes that best match the request. */
export function showClaims(sourceIds: string[], focus: string, budget = 8_000): ClaimRecord[] {
  if (!sourceIds.length) return [];
  const ids = all<{ id: string }>(
    `SELECT e.id FROM events e WHERE e.source_id IN (${sourceIds.map(() => '?').join(',')}) AND ${RESEARCH_EVENT}`,
    ...sourceIds,
  ).map((row) => row.id);
  const records = ids.map((id) => eventRecord(id)).filter((record): record is NonNullable<typeof record> => Boolean(record));
  const texts = records.map((record) => [record.summary, ...(record.key_takeaways ?? [])].join(' '));
  const score = scorer(texts, searchTerms(focus));
  const ranked = records.map((record, index) => ({ record, score: score(index) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  const chosen: ClaimRecord[] = [];
  let size = 0;
  for (const { record } of ranked) {
    const item = { ...record, context_role: 'show_claim' as const };
    const length = JSON.stringify(item).length + 1;
    if (size + length > budget) continue;
    chosen.push(item);
    size += length;
  }
  return chosen;
}

export type VoiceRecord = {
  id: string;
  kind: 'source';
  context_role: 'creator_voice';
  title: string;
  captured_at: string;
  speaker: string;
  passages: string[];
};

/** Everything the bot writes from for one request: the creator's words, the show's claims, and how many episodes they came from. */
export async function creatorMaterial(creator: CreatorName, focus: string) {
  const episodes = await choppingBlockEpisodes();
  const passages = creatorPassages(episodes, creator);
  const chosen = choosePassages(passages, focus);
  const bySource = new Map<string, VoiceRecord>();
  for (const passage of chosen) {
    const record = bySource.get(passage.source_id) ?? {
      id: passage.source_id,
      kind: 'source' as const,
      context_role: 'creator_voice' as const,
      title: passage.title,
      captured_at: passage.captured_at,
      speaker: CREATORS[creator].fullName,
      passages: [],
    };
    record.passages.push(passage.text);
    bySource.set(passage.source_id, record);
  }
  const voice = [...bySource.values()];
  const claims = showClaims(episodes.map((episode) => episode.source_id), focus);
  return {
    voice,
    claims,
    episodes: new Set(passages.map((passage) => passage.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim())).size,
  };
}

/** For the bot page: how many Chopping Block episodes have the creator's own words. */
export async function creatorMaterialSummary(creator: CreatorName) {
  const episodes = await choppingBlockEpisodes();
  const titles = new Set(creatorPassages(episodes, creator)
    .map((passage) => passage.title.toLowerCase().replace(/\.(docx?|txt|pdf)$/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()));
  return { creator, episodes: titles.size };
}
