/**
 * What Mark's research holds on a question, for the Prep page (26 December
 * 2026): how often it mentions the names in the question, which claims could
 * carry an answer, and the pack of evidence a draft is written from.
 *
 * Nothing here asks an AI. Which claims connect with the question, and why, is
 * chosen in prep-research.ts; this module finds what it can choose from.
 */
import { all } from './db.js';
import { prose } from './editorial.js';
import { storedAnalysis } from './topic-analysis.js';
import { activeOrganizationV2, liveClaimRefs, loadClaims, ungroundedNumbers, type ClaimRow, type TopicV2 } from './topic-organization.js';
import { audienceText, type PrepSettings } from './prep-settings.js';

/* ------------------------------------------------------------------ *
 * Words and names
 * ------------------------------------------------------------------ */

const WORD = /[\p{L}\p{N}]+(?:['’.&+-][\p{L}\p{N}]+)*/gu;
/** A word as it is compared: lower case, without a possessive or a plural s. */
const stem = (word: string) => { const lower = word.toLowerCase().replace(/['’]s$/, ''); return lower.length > 3 ? lower.replace(/s$/, '') : lower; };
const words = (text: string) => (text.match(WORD) ?? []).map(stem);

/** Words that say nothing about what a question is about. */
const COMMON = new Set(words(`the and for are but not you all any can has have had was were why how what when where who whom whose which will would could should
  with from about into onto than then them they their there these this that those here just like more most much many some such very really also only over under
  does did doing done its our out own same she his her him one two get got make made use used using think thinks say says said take takes point points talk talking
  because while still even ever been being both each other again against between through during before after above below off once your yours we us me my mine is
  of in on at to a an or as by it be do so if no up am i thing things people look forward lot way ways need want know good new now going happen happens happening
  main main key core currently today moment working post tweet thread article blog question topic idea ideas view views vs via per`));

/** The words of a text that are worth searching the claims for. */
export const searchWords = (text: string) => [...new Set(words(text).filter((word) => word.length > 1 && !COMMON.has(word)))];

const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newestOf = (claims: ClaimRow[]) => claims.map((claim) => claim.said_on).filter((date): date is string => Boolean(date)).sort().at(-1) ?? null;

export type NameCount = { name: string; claims: number; newest: string | null };
/** The most common of a list of spellings. */
function usual(spellings: string[]) {
  const counts = new Map<string, number>();
  for (const spelling of spellings) counts.set(spelling, (counts.get(spelling) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * The names in a question and how many claims mention each. Mark types in
 * lower case, so what counts as a name is decided by the claims: "usdt" is one
 * because they write USDT, "capitalize" is none. A name typed as one that no
 * claim mentions is listed with zero.
 */
export function nameCounts(question: string, claims = loadClaims(), most = 6): NameCount[] {
  const found: NameCount[] = [];
  const seen = new Set<string>();
  question.split(/\s+/).forEach((typed, index) => {
    const bare = typed.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\]]+$/gu, '').replace(/['’]s$/, '');
    const key = squash(bare);
    if (key.length < 2 || seen.has(key) || COMMON.has(stem(bare))) return;
    // Letters with anything or nothing between them: "trade[xyz]" finds TradeXYZ, Trade XYZ and Trade[XYZ].
    const joined = /[^\p{L}\p{N}]/u.test(bare);
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${joined ? `${[...key].map(escape).join('[^\\p{L}\\p{N}]?')}\\]?` : escape(bare)}(?:['’]?s)?(?![\\p{L}\\p{N}])`, 'giu');
    const mentions: ClaimRow[] = [];
    /** Those that write it as a name: "Bridge" the company, not a bridge between chains. */
    const named: ClaimRow[] = [];
    const spellings: string[] = [];
    let capital = 0;
    let lower = 0;
    let opening = 0;
    for (const claim of claims) {
      const matches = [...claim.text.matchAll(pattern)];
      if (!matches.length) continue;
      mentions.push(claim);
      for (const match of matches) {
        const spelling = match[0].replace(/['’]s$/, '');
        // A capital at the start of a sentence says nothing, unless there are more in the word (USDT, x402).
        const opens = match.index === 0 || /[.!?]["'”’)]*\s$/.test(claim.text.slice(0, match.index));
        const capitals = /\p{Lu}|\p{N}/u;
        if (capitals.test(spelling)) { spellings.push(spelling); if (named.at(-1) !== claim) named.push(claim); }
        if (capitals.test(opens ? spelling.slice(1) : spelling)) capital++; else if (opens) opening++; else lower++;
      }
    }
    const typedAsName = /\p{Lu}/u.test(index ? bare : bare.slice(1)) || /\p{N}/u.test(bare);
    // "Haseeb said ..." always opens its sentence, so a word seen a few times and never in lower case is a name as well.
    if (!(capital > lower || (!lower && (typedAsName || opening > 2)))) return;
    seen.add(key);
    const counted = named.length ? named : mentions;
    found.push({ name: usual(spellings) ?? bare, claims: counted.length, newest: newestOf(counted) });
  });
  return found.slice(0, most);
}

/** Whether the research knows a word as a name, for one that opens a sentence, where its capital says nothing. */
export const isKnownName = (word: string, claims: ClaimRow[]) => nameCounts(word, claims).some((item) => item.claims > 0);

/* ------------------------------------------------------------------ *
 * Which claims could carry an answer
 * ------------------------------------------------------------------ */

/** Topics that still have claims, as a short numbered list an AI can choose from. */
export function topicChoices() {
  const live = liveClaimRefs();
  return (activeOrganizationV2()?.topics ?? []).filter((topic) => topic.claims.some((ref) => live.has(ref)));
}

/** Claims in the order they match a question: rare words count more, and a phrase found whole counts more than its words apart. */
export function rankClaims(claims: ClaimRow[], question: string, phrases: string[] = []) {
  const sets = claims.map((claim) => new Set(words(`${claim.text} ${claim.source}`)));
  const spread = new Map<string, number>();
  for (const set of sets) for (const word of set) spread.set(word, (spread.get(word) ?? 0) + 1);
  const weight = (word: string) => Math.log(1 + claims.length / (spread.get(word) ?? claims.length));
  const single = searchWords(question);
  const whole = phrases.map(searchWords).filter((phrase) => phrase.length);
  return claims
    .map((claim, index) => {
      const has = (word: string) => sets[index].has(word);
      let score = single.reduce((sum, word) => sum + (has(word) ? weight(word) : 0), 0);
      for (const phrase of whole) {
        const hit = phrase.filter(has);
        score += hit.reduce((sum, word) => sum + weight(word), 0) * (hit.length === phrase.length ? 1.2 : 0.4);
      }
      return { claim, score: score * (1 + 0.05 * (claim.significance - 3)) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || (b.claim.said_on ?? '').localeCompare(a.claim.said_on ?? '') || a.claim.ref.localeCompare(b.claim.ref))
    .map((item) => item.claim);
}

/** In how many claims each word stands, to tell a rare one from one that is everywhere. */
export function wordSpread(claims: ClaimRow[]) {
  const spread = new Map<string, number>();
  for (const claim of claims) for (const word of new Set(words(claim.text))) spread.set(word, (spread.get(word) ?? 0) + 1);
  return spread;
}
/**
 * The claim that is plainly about the same thing as a question, among those
 * that came in later: it shares two words with it that few claims have, such as
 * two names. Sharing only common words is no reason to interrupt Mark.
 */
export function closestClaim(question: string, later: ClaimRow[], spread: Map<string, number>, total: number): ClaimRow | null {
  const wanted = searchWords(question);
  const few = Math.max(3, total * 0.02);
  let best: ClaimRow | null = null;
  let top = 0;
  for (const claim of later) {
    const has = new Set(words(claim.text));
    const shared = wanted.filter((word) => has.has(word));
    if (shared.filter((word) => (spread.get(word) ?? 0) <= few).length < 2) continue;
    const score = shared.reduce((sum, word) => sum + Math.log(1 + total / (spread.get(word) ?? 1)), 0) * (1 + 0.05 * (claim.significance - 3));
    if (score > top) { best = claim; top = score; }
  }
  return best;
}

export const CANDIDATES = { topic: 7, search: 30, total: 90 };
/**
 * The claims to choose connections from: the strongest of each topic picked,
 * then the best matches for the words of the question and the phrases to look
 * for. `exclude`: those already shown.
 */
export function candidateClaims(input: { question: string; topics: TopicV2[]; phrases: string[]; exclude?: string[] }, claims = loadClaims(), limits = CANDIDATES) {
  const byRef = new Map(claims.map((claim) => [claim.ref, claim]));
  const taken = new Set(input.exclude ?? []);
  const chosen: ClaimRow[] = [];
  const take = (claim: ClaimRow | undefined) => {
    if (!claim || taken.has(claim.ref) || chosen.length >= limits.total) return false;
    taken.add(claim.ref);
    chosen.push(claim);
    return true;
  };
  for (const topic of input.topics) {
    topic.claims.map((ref) => byRef.get(ref)).filter((claim): claim is ClaimRow => Boolean(claim))
      .sort((a, b) => b.significance - a.significance || (b.said_on ?? '').localeCompare(a.said_on ?? ''))
      .filter((claim) => !taken.has(claim.ref)).slice(0, limits.topic).forEach(take);
  }
  let found = 0;
  for (const claim of rankClaims(claims, input.question, input.phrases)) {
    if (found >= limits.search) break;
    if (take(claim)) found++;
  }
  return chosen;
}

/* ------------------------------------------------------------------ *
 * The evidence a draft is written from
 * ------------------------------------------------------------------ */

/** A source's title without the file ending and underscores it was uploaded with. */
export const sourceName = (title: string) => prose(title).replace(/(\.(?:docx?|txt|pdf|md))+$/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim() || 'Stored source';

/** One claim as the page and the drafts show it. */
export type PrepClaim = { ref: string; text: string; source_id: string; source: string; said: string | null; url: string | null };
/** A claim with why it connects with the question; picked: Mark wants the piece built on it. */
export type Connection = PrepClaim & { why: string; picked: boolean };
/** A fact from the web, always shown as coming from outside Mark's research. */
export type OutsideFact = { fact: string; date: string | null; url: string; title: string; picked: boolean };

const linkOf = (sources: string[]) => new Map(sources.length
  ? all<{ source_id: string; source_url: string | null }>(`SELECT source_id, source_url FROM sources WHERE source_id IN (${sources.map(() => '?').join(',')})`, ...sources).map((row) => [row.source_id, row.source_url])
  : []);
export function describeClaims(claims: ClaimRow[]): PrepClaim[] {
  const links = linkOf([...new Set(claims.map((claim) => claim.source_id))]);
  return claims.map((claim) => ({ ref: claim.ref, text: claim.text, source_id: claim.source_id, source: sourceName(claim.source), said: claim.said_on, url: links.get(claim.source_id) || null }));
}

/** One line of the pack: a claim (c1, c2 …) or an outside fact (w1, w2 …). */
export type PackItem = { id: string; picked: boolean; why?: string } & (
  | { kind: 'claim'; claim: PrepClaim; about: string | null; passage: string }
  | { kind: 'web'; fact: OutsideFact });
export type Pack = { items: PackItem[]; counterpoints: Array<{ text: string; ids: string[] }> };

export const PACK = { posts: 24, points: 24, blog: 26, passage: 600, otherPassage: 320, counterpoints: 5 };

/** Objections written on the pages of the topics these claims belong to, with the claims they rest on. */
function counterpointsFor(refs: string[], live: Set<string>) {
  const wanted = new Set(refs);
  const topics = (activeOrganizationV2()?.topics ?? []).map((topic) => ({ topic, shared: topic.claims.filter((ref) => wanted.has(ref)).length }))
    .filter((item) => item.shared).sort((a, b) => b.shared - a.shared).slice(0, 4);
  return topics.flatMap(({ topic }) => storedAnalysis(topic.key)?.counterpoints ?? [])
    .map((point) => ({ text: point.text, refs: point.claims.filter((ref) => live.has(ref)) }))
    .filter((point) => point.refs.length).slice(0, PACK.counterpoints);
}

/** Claims with the passage each was taken from, as items c1, c2 … in the order given. */
export function claimItems(refs: string[]) {
  const full = new Map(loadClaims({ refs, withEvidence: true }).map((claim) => [claim.ref, claim]));
  const rows = refs.map((ref) => full.get(ref)).filter((claim): claim is ClaimRow => Boolean(claim));
  const described = describeClaims(rows);
  return rows.map((row, index) => ({ id: `c${index + 1}`, kind: 'claim' as const, picked: false, claim: described[index], about: row.about_on, passage: prose(row.evidence).slice(0, PACK.passage) }));
}

/**
 * Everything a draft may use: the claims Mark ticked, the others found with
 * them, the best matches for the question, objections from the topic pages with
 * their claims, and the outside facts he ticked. Each gets a short id the AI
 * cites it by. The pack is kept with the piece, so ids mean the same in every
 * later change.
 */
export function buildPack(settings: PrepSettings, connections: Array<{ ref: string; why: string; picked: boolean }>, outside: OutsideFact[]): Pack {
  const claims = loadClaims();
  const live = new Set(claims.map((claim) => claim.ref));
  const known = connections.filter((item) => live.has(item.ref));
  const picked = known.filter((item) => item.picked);
  const objections = counterpointsFor((picked.length ? picked : known).map((item) => item.ref), live);
  const room = settings.format === 'points' || settings.format === 'blog' ? PACK[settings.format] : PACK.posts;
  const refs = [...new Set([...picked, ...known].map((item) => item.ref)), ...objections.flatMap((point) => point.refs)];
  for (const claim of rankClaims(claims, `${settings.question} ${settings.harder ?? ''}`)) {
    if (new Set(refs).size >= room) break;
    refs.push(claim.ref);
  }
  const items: PackItem[] = claimItems([...new Set(refs)]).map(({ claim, about, passage, ...item }) => {
    const connection = known.find((given) => given.ref === claim.ref);
    return { ...item, picked: Boolean(connection?.picked), ...(connection?.why ? { why: connection.why } : {}), claim, about, passage: passage.slice(0, connection?.picked ? PACK.passage : PACK.otherPassage) };
  });
  const idOf = new Map(items.map((item) => [item.kind === 'claim' ? item.claim.ref : '', item.id]));
  return {
    items: [...items, ...outside.filter((fact) => fact.picked).map((fact, index): PackItem => ({ id: `w${index + 1}`, kind: 'web', picked: true, fact }))],
    counterpoints: objections.map((point) => ({ text: point.text, ids: point.refs.map((ref) => idOf.get(ref)).filter((id): id is string => Boolean(id)) })),
  };
}

/** The words behind one item: what its figures, names and quotes are checked against. */
export const wordsBehind = (item: PackItem) => (item.kind === 'web'
  ? [item.fact.fact, item.fact.title, item.fact.date].filter(Boolean).join('\n')
  : [item.claim.text, item.passage, item.claim.source, item.claim.said, item.about].filter(Boolean).join('\n'));

/** One piece of evidence as a line of JSON. `notes`: with why it connects, which is written by an AI and proves nothing. */
const evidenceLine = (item: PackItem, notes: boolean) => JSON.stringify(item.kind === 'web'
  ? { id: item.id, outside_fact: item.fact.fact, date: item.fact.date, page: item.fact.title }
  : { id: item.id, claim: item.claim.text, source: item.claim.source, said: item.claim.said, about: item.about, ...(notes && item.why ? { why_it_connects: item.why } : {}), passage: item.passage || null });
/** Every piece of evidence and nothing else, for comparing a text with it. */
export const evidenceText = (pack: Pack) => `EVIDENCE\n${pack.items.map((item) => evidenceLine(item, false)).join('\n')}`;

/** The evidence as the AI writes from it: ticked claims first, then the others, outside facts and objections. */
export function packText(pack: Pack, format: PrepSettings['format']) {
  const line = (item: PackItem) => evidenceLine(item, true);
  const claims = pack.items.filter((item) => item.kind === 'claim');
  const section = (title: string, items: PackItem[]) => (items.length ? [`${title}\n${items.map(line).join('\n')}`] : []);
  return [
    ...section('BUILD ON THESE (Mark ticked them)', claims.filter((item) => item.picked)),
    ...section(!claims.some((item) => item.picked) ? 'CLAIMS' : format === 'points' ? 'MORE CLAIMS (for the other points, the answers and the questions)' : format === 'blog' ? 'MORE CLAIMS (for the other sections, the examples and the objections)' : 'MORE CLAIMS (for the answer, and in a post where one does the job better)', claims.filter((item) => !item.picked)),
    ...section('OUTSIDE FACTS (from the web, not from the research)', pack.items.filter((item) => item.kind === 'web')),
    ...(pack.counterpoints.length ? [`OBJECTIONS FROM THE TOPIC PAGES\n${pack.counterpoints.map((point) => JSON.stringify({ text: point.text, claims: point.ids })).join('\n')}`] : []),
  ].join('\n\n');
}

/** Figures in a text that its evidence does not have. "24/7" is a way of saying always, and a time of day sets a scene ("Saturday, 11 p.m."): neither is a figure. */
export const missingFigures = (text: string, support: string) => ungroundedNumbers(text.replace(/\b24\/7\b|\b\d{1,2}(?::\d{2})? ?[ap]\.?m\b\.?|\b\d{1,2}:\d{2}\b/gi, ''), support).filter((item) => /\d/.test(item));

/** Everything the question itself brings in: its names and figures may be used without a source. */
export const questionWords = (settings: Pick<PrepSettings, 'question' | 'harder' | 'audience' | 'audience_note'>) => [settings.question, settings.harder ?? '', audienceText(settings)].join('\n');
