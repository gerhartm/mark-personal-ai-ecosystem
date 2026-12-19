import { all } from './db.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import { sourceContent } from './ingestion.js';
import { eventRecord } from './studio.js';

/**
 * Material for the Haseeb and Tarun bots: every episode on the site where the
 * creator speaks, on The Chopping Block or any other show (see creatorEpisodes).
 * Each request searches the transcripts for the creator's own words on the
 * subject (longer passages, and the short remarks from quick exchanges where
 * his quips usually are), plus the claims the site took from those episodes, so
 * Mark's draft can fold in what Haseeb or Tarun actually said. New episodes
 * count as soon as they are on the site.
 */

export const CREATORS = {
  Haseeb: { fullName: 'Haseeb Qureshi', labels: ['haseeb', 'haseeb qureshi'] },
  Tarun: { fullName: 'Tarun Chitra', labels: ['tarun', 'tarun chitra'] },
} as const;
export type CreatorName = keyof typeof CREATORS;

export type Turn = { speaker: string; text: string };
/** `first_name: false` means only a full-name label counts as him (a show that never names him). */
export type Episode = { source_id: string; title: string; captured_at: string; content: string; first_name?: boolean };
export type Passage = { source_id: string; title: string; captured_at: string; text: string };
/** A short line of his from a quick exchange, with what someone else said just before it. */
export type Remark = Passage & { in_reply_to?: string };

/** A speaker label alone on its line, like "[Haseeb]", "[Tarun Chitra]" or "[Speaker 2]". */
const LABEL = /^\[((?:[A-Z][\p{L}.'’-]*)(?: [A-Z][\p{L}.'’-]*){0,3}|Speaker \d+)\]$/u;
/** Stage directions inside a turn, like "[laughs]" or "[acting as Tom]"; they all start in lower case. */
const CUE = /\[[a-z][^\]\n]{0,60}\]/g;
const PASSAGE_CHARS = 1_200;
const MIN_PASSAGE = 160;
/** Shorter turns are remarks: long enough to say something (50 characters, 8 words), too short to be a passage. */
const MIN_REMARK = 50;
const MIN_REMARK_WORDS = 8;
const REPLY_CONTEXT = 160;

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

export const isCreator = (speaker: string, creator: CreatorName, firstName = true) => {
  const label = speaker.trim().toLowerCase();
  return label === CREATORS[creator].fullName.toLowerCase() || (firstName && (CREATORS[creator].labels as readonly string[]).includes(label));
};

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

/**
 * The show's own script: the sign-on, the round of introductions, the
 * disclaimer and thanks to guests. These sentences are dropped before a turn
 * becomes a passage or a remark, so Haseeb's material is what he argues rather
 * than what he says as the host (19 Dec 2026).
 */
const SCRIPT = [
  /\bnext,? we(?:'ve|’ve| have)? got\b/i,
  /\b(?:i'm|i’m|i am) haseeb\b/i,
  /\bhead hype man\b/i,
  /\bgiga ?brain\b/i,
  /\bgrand poo?bah\b/i,
  /\bcrypto connoisseur\b/i,
  /\b[tc]sar of superstate\b/i,
  /\bwelcome (?:back )?to (?:the )?chopping block\b/i,
  /\bchoppingblock\.xyz\b|\bfor more disclosures\b/i,
  /\bearly-stage investors in crypto\b|\bnothing we say here is\b/i,
  /\b(?:glad you could join us|joining us today|thanks (?:so much )?for (?:coming|joining)(?: us)?)\b/i,
  /\bhello,? everyone\b/i,
];
/** A host's prompt to someone else, which says nothing of his own view. */
const HOST_PROMPT = /\b(?:what(?:'|’)?s your take|your take on|what do you (?:guys )?think|how do you (?:guys )?(?:think|see)|any thoughts on)\b/i;

/** A turn without the show's script sentences. */
export function withoutScript(text: string) {
  // A sentence ends at . ! or ? followed by a space, so "choppingblock.xyz" stays one word.
  const sentences = text.match(/.*?[.!?]+["'”’)]*(?=\s|$)|.+$/gs) ?? [text];
  return sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence && !SCRIPT.some((pattern) => pattern.test(sentence))).join(' ').replace(/\s+/g, ' ').trim();
}

/** The creator's own passages across the episodes, without repeats (the same episode can be on the site twice). */
export function creatorPassages(episodes: Episode[], creator: CreatorName): Passage[] {
  const seen = new Set<string>();
  const passages: Passage[] = [];
  for (const episode of episodes) {
    for (const turn of speakerTurns(episode.content)) {
      if (!isCreator(turn.speaker, creator, episode.first_name !== false)) continue;
      const own = withoutScript(turn.text);
      if (!own) continue;
      for (const text of splitPassages(own)) {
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

/** The end of a turn, at most about `maximum` characters, starting at a word. */
function tail(text: string, maximum: number) {
  if (text.length <= maximum) return text;
  const cut = text.slice(-maximum);
  return `…${cut.slice(cut.indexOf(' ') + 1)}`;
}

/**
 * The creator's short turns in quick exchanges, where quips usually are. A turn
 * under the passage length was dropped before 19 Dec 2026; each remark now
 * keeps the end of what another speaker said just before it, so it makes sense
 * on its own.
 */
export function creatorRemarks(episodes: Episode[], creator: CreatorName): Remark[] {
  const seen = new Set<string>();
  const remarks: Remark[] = [];
  for (const episode of episodes) {
    const turns = speakerTurns(episode.content);
    const firstName = episode.first_name !== false;
    turns.forEach((turn, index) => {
      if (!isCreator(turn.speaker, creator, firstName)) return;
      const text = withoutScript(turn.text);
      if (text.length < MIN_REMARK || text.length >= MIN_PASSAGE || text.split(/\s+/).length < MIN_REMARK_WORDS || HOST_PROMPT.test(text)) return;
      const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (seen.has(key)) return;
      seen.add(key);
      const before = turns[index - 1];
      const remark: Remark = { source_id: episode.source_id, title: episode.title, captured_at: episode.captured_at, text };
      const said = before && !isCreator(before.speaker, creator, firstName) ? withoutScript(before.text) : '';
      if (said) remark.in_reply_to = tail(said, REPLY_CONTEXT);
      remarks.push(remark);
    });
  }
  return remarks;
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

/** The episodes whose passages match the request, best first (by their best passage). */
export function episodeRanks(passages: Passage[], focus: string) {
  const score = scorer(passages.map((passage) => passage.text), searchTerms(focus));
  const best = new Map<string, number>();
  passages.forEach((passage, index) => {
    const value = score(index);
    if (value > (best.get(passage.source_id) ?? 0)) best.set(passage.source_id, value);
  });
  return new Map([...best.entries()].sort((a, b) => b[1] - a[1]).map(([sourceId], rank) => [sourceId, rank]));
}

/**
 * Picks his remarks for one request: those that match the request first, then
 * the ones from the episodes that discussed it most, since a quip in the middle
 * of the right conversation rarely repeats its words. At most eight from one
 * episode, until the budget is spent.
 */
export function chooseRemarks(remarks: Remark[], focus: string, ranks: Map<string, number>, budget = 3_500): Remark[] {
  const score = scorer(remarks.map((remark) => remark.text), searchTerms(focus));
  const ranked = remarks.map((remark, index) => ({ remark, index, score: score(index), rank: ranks.get(remark.source_id) ?? Number.MAX_SAFE_INTEGER }))
    .filter((item) => item.score > 0 || ranks.has(item.remark.source_id))
    .sort((a, b) => b.score - a.score || a.rank - b.rank || b.remark.captured_at.localeCompare(a.remark.captured_at) || a.index - b.index);
  const chosen = new Set<number>();
  const perEpisode = new Map<string, number>();
  let size = 0;
  for (const item of ranked) {
    const length = item.remark.text.length + (item.remark.in_reply_to?.length ?? 0) + 30;
    if (size + length > budget || (perEpisode.get(item.remark.source_id) ?? 0) >= 8) continue;
    chosen.add(item.index);
    size += length;
    perEpisode.set(item.remark.source_id, (perEpisode.get(item.remark.source_id) ?? 0) + 1);
  }
  return [...chosen].sort((a, b) => a - b).map((index) => remarks[index]);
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

/** Transcripts for the given sources, read from the site's own copy (the memory service only as a fallback). */
async function loadEpisodes(sources: Array<{ source_id: string; title: string; captured_at: string }>): Promise<Episode[]> {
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
    const episode = { source_id: source.source_id, title: source.title, captured_at: source.captured_at, content };
    transcriptCache.set(cacheKey, episode);
    episodes.push(episode);
  }
  return episodes;
}

/** The Chopping Block episodes with their transcripts. */
export async function choppingBlockEpisodes(): Promise<Episode[]> {
  return loadEpisodes(choppingBlockSources());
}

/**
 * Every episode on the site where the creator speaks, newest first (Mark's
 * direction, 19 Dec 2026, as more shows come onto the site): all Chopping Block
 * episodes, and any other show whose transcript labels him by his full name, or
 * by his first name when the show names him (his full or last name in its
 * title, label, channel or opening), so another Tarun on someone else's show
 * is not mixed in.
 */
export async function creatorEpisodes(creator: CreatorName): Promise<Episode[]> {
  const chopping = choppingBlockSources();
  const choppingIds = new Set(chopping.map((source) => source.source_id));
  const fullName = CREATORS[creator].fullName;
  const [first, last] = fullName.split(' ');
  const others = all<{ source_id: string; title: string; captured_at: string; named_in: string }>(
    `SELECT source_id, COALESCE(NULLIF(title,''), NULLIF(source_label,''), 'Untitled source') AS title, COALESCE(captured_at,'') AS captured_at,
            lower(COALESCE(title,'') || ' ' || COALESCE(source_label,'') || ' ' || COALESCE(source_channel,'')) AS named_in
       FROM sources
      WHERE source_id IN (SELECT canonical_id FROM search_index WHERE kind='source' AND field='content' AND search_index MATCH ?)
      ORDER BY captured_at DESC`,
    `"${first}" OR "${last}"`,
  ).filter((source) => !choppingIds.has(source.source_id));
  const names = (text: string) => text.toLowerCase().includes(fullName.toLowerCase()) || text.toLowerCase().includes(last.toLowerCase());
  const guests: Episode[] = [];
  for (const episode of await loadEpisodes(others)) {
    const labels = new Set(speakerTurns(episode.content).map((turn) => turn.speaker.trim().toLowerCase()));
    const named = names(others.find((source) => source.source_id === episode.source_id)?.named_in ?? '') || names(episode.content.slice(0, 3_000));
    if (labels.has(fullName.toLowerCase()) || (named && labels.has(first.toLowerCase()))) guests.push({ ...episode, first_name: named });
  }
  return [...(await loadEpisodes(chopping)), ...guests].sort((a, b) => b.captured_at.localeCompare(a.captured_at));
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
  /** His short lines; `in_reply_to` is someone else's words, never his. */
  remarks: Array<{ text: string; in_reply_to?: string }>;
};

/** Only his own words in a voice record, for checking that a borrowed line is really his. */
export const creatorWords = (record: Pick<VoiceRecord, 'passages' | 'remarks'>) =>
  [...(record.passages ?? []), ...(record.remarks ?? []).map((remark) => remark.text)].join('\n');

/** Everything the bot writes from for one request: the creator's words, the show's claims, and how many episodes they came from. */
export async function creatorMaterial(creator: CreatorName, focus: string) {
  const episodes = await creatorEpisodes(creator);
  const passages = creatorPassages(episodes, creator);
  const chosen = choosePassages(passages, focus);
  const remarks = chooseRemarks(creatorRemarks(episodes, creator), focus, episodeRanks(passages, focus));
  const bySource = new Map<string, VoiceRecord>();
  const recordFor = (item: Passage) => {
    const record = bySource.get(item.source_id) ?? {
      id: item.source_id,
      kind: 'source' as const,
      context_role: 'creator_voice' as const,
      title: item.title,
      captured_at: item.captured_at,
      speaker: CREATORS[creator].fullName,
      passages: [],
      remarks: [],
    };
    bySource.set(item.source_id, record);
    return record;
  };
  for (const passage of chosen) recordFor(passage).passages.push(passage.text);
  for (const remark of remarks) recordFor(remark).remarks.push(remark.in_reply_to ? { text: remark.text, in_reply_to: remark.in_reply_to } : { text: remark.text });
  const voice = [...bySource.values()];
  const claims = showClaims(episodes.map((episode) => episode.source_id), focus);
  return {
    voice,
    claims,
    episodes: new Set(passages.map((passage) => passage.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim())).size,
  };
}

/** For the bot page: how many episodes, on any show, have the creator's own words. */
export async function creatorMaterialSummary(creator: CreatorName) {
  const episodes = await creatorEpisodes(creator);
  const titles = new Set(creatorPassages(episodes, creator)
    .map((passage) => passage.title.toLowerCase().replace(/\.(docx?|txt|pdf)$/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()));
  return { creator, episodes: titles.size };
}
