/**
 * The shapes the Prep page works with, and how a draft's text, citations and
 * tone marks are put on the page. The server sends each text with the places
 * its citations and marks belong to (see prep-text.ts there).
 */
import { formatDate, plainTitle } from './desk';

export type Tone = 'spicy' | 'sharp' | 'neutral' | 'serious' | 'wry' | 'playful' | 'story' | 'teacher';
export type Format = 'x' | 'thread' | 'linkedin' | 'points';
export type HookId = 'plain' | 'number' | 'flip' | 'hard';
export type Settings = {
  question: string; topic: string | null; format: Format; audience: string | null; audience_note: string;
  tones: Tone[]; goal: string; harder: string; openers: string[];
};
export type Preset = { id: string; name: string; settings: Omit<Settings, 'question' | 'topic' | 'harder'> };
export type Setup = {
  formats: Array<{ id: Format; label: string; note: string; takes: string }>;
  audiences: Array<{ id: string; label: string }>;
  tones: Array<{ id: Tone; label: string; how: string }>;
  clash: Partial<Record<Tone, Tone>>;
  goals: Array<{ id: string; label: string }>;
  openers: Array<{ id: string; label: string; when_true: boolean }>;
  hooks: Array<{ id: HookId; label: string; about: string; short: string; test: string }>;
  limits: { question: number; note: number; harder: number; tones: number; openers: number; post: number; linkedin: number };
  presets: Preset[];
  voice: string;
  topics: Array<{ key: string; title: string }>;
  models: { write: string; research: string };
  web: boolean;
};

export type NameCount = { name: string; claims: number; newest: string | null };
export type Coverage = { text: string; missing: string | null; names: NameCount[] };
export type Claim = { ref: string; text: string; source_id: string; source: string; said: string | null; url: string | null };
export type Connection = Claim & { why: string; picked: boolean };
export type Outside = { fact: string; date: string | null; url: string; title: string; picked: boolean };
export type Research = { coverage: Coverage; connections: Connection[]; harder: string; model: string };

export type Marked = { text: string; cites: Array<{ at: number; ids: string[] }>; marks: Array<{ start: number; end: number; tone: Tone }> };
export type ToneNote = { tone: Tone; how: string };
export type Draft = { hook: HookId; opener: string | null; opener_end: number; pays_off: string; posts: Marked[]; tones: ToneNote[]; edited?: boolean };
export type Points = {
  title: string; open: Marked; points: Array<{ say: Marked; back: Marked; why: Marked }>; pushback: Array<{ they: string; you: Marked }>;
  ask: Marked[]; close: Marked; line: string; careful: Marked[]; tones: ToneNote[]; seconds: number;
};
export type PackItem = { id: string; picked: boolean } & ({ kind: 'claim'; claim: Claim } | { kind: 'web'; fact: Outside });
export type Piece = {
  version: 2; id: string; revision: number; format: Format; settings: Settings; model: string; harder: string;
  hooks: Array<{ id: HookId } & Marked>; drafts: Draft[]; spicier: Marked | null; could_name: string | null; points: Points | null;
  careful: string[]; warnings: string[]; compared?: boolean; pack: { items: PackItem[] }; coverage: Coverage | null; connections: Connection[]; outside: Outside[];
  from?: { id: string; format: Format };
};
export type Job = { id: string; kind: string; status: 'running' | 'done' | 'failed'; stage: string; seconds: number; result?: any; error?: { code: string; message: string } };

export const labelOf = (list: ReadonlyArray<{ id: string; label: string }>, id: string | null | undefined) => list.find((item) => item.id === id)?.label ?? '';
export const lowerFirst = (text: string) => (/^\p{Lu}\p{Lu}/u.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));

/** The length of a post as X counts it: emoji, Chinese or an ellipsis count as two, a link as 23. */
export function postLength(text: string) {
  const single = (code: number) => code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247);
  const links = text.match(/https?:\/\/\S+/g) ?? [];
  const rest = links.reduce((value, link) => value.replace(link, ''), text.normalize('NFC'));
  return [...rest].reduce((sum, character) => sum + (single(character.codePointAt(0)!) ? 1 : 2), 0) + links.length * 23;
}
export const lengthOf = (format: Format, text: string) => (format === 'linkedin' ? text.length : postLength(text));

/** One stretch of a text that looks the same throughout, and the citations that stand after it. */
export type Stretch = { text: string; tone: Tone | null; bold: boolean; cites: string[] };
/** A text cut where a mark starts or ends, where the opener ends and where a citation stands. */
export function stretches(marked: Marked, bold = 0): Stretch[] {
  const { text, cites, marks } = marked;
  const cuts = [...new Set([0, bold, text.length, ...marks.flatMap((mark) => [mark.start, mark.end]), ...cites.map((cite) => cite.at)])]
    .filter((at) => at >= 0 && at <= text.length).sort((a, b) => a - b);
  const out: Stretch[] = [];
  const opening = cites.filter((cite) => cite.at === 0).flatMap((cite) => cite.ids);
  if (opening.length) out.push({ text: '', tone: null, bold: false, cites: opening });
  for (let index = 0; index + 1 < cuts.length; index++) {
    const [from, to] = [cuts[index], cuts[index + 1]];
    out.push({
      text: text.slice(from, to), bold: to <= bold,
      tone: marks.find((mark) => mark.start <= from && mark.end >= to)?.tone ?? null,
      cites: cites.filter((cite) => cite.at === to).flatMap((cite) => cite.ids),
    });
  }
  return out;
}

/** Every text of a piece, in the order it is read. */
export function textsOf(piece: Piece): Marked[] {
  const { points } = piece;
  if (points) return [points.open, ...points.points.flatMap((point) => [point.say, point.back, point.why]), ...points.pushback.map((item) => item.you), ...points.ask, points.close, ...points.careful];
  return [...piece.drafts.flatMap((draft) => draft.posts), ...(piece.spicier ? [piece.spicier] : []), ...piece.hooks];
}

export type Cited = { id: string; mark: string; item: PackItem };
/** The evidence a piece cites, numbered in the order it comes up; outside facts are marked "web" instead. */
export function citedIn(piece: Piece): Cited[] {
  const ids = [...new Set(textsOf(piece).flatMap((text) => text.cites.flatMap((cite) => cite.ids)))];
  const items = ids.flatMap((id) => piece.pack.items.find((item) => item.id === id) ?? []);
  const web = items.filter((item) => item.kind === 'web');
  let number = 0;
  return items.map((item) => ({ id: item.id, item, mark: item.kind === 'web' ? (web.length > 1 ? `web ${web.indexOf(item) + 1}` : 'web') : String(++number) }));
}

/** Where a claim is from and when it was said. */
export const claimSource = (claim: Claim) => [plainTitle(claim.source), claim.said ? formatDate(claim.said) : ''].filter(Boolean).join(' · ');

/** Talking points as plain text to paste into notes. */
export function asNotes(points: Points) {
  const block = (title: string, lines: string[]) => (lines.filter(Boolean).length ? [`${title.toUpperCase()}\n${lines.filter(Boolean).join('\n')}`] : []);
  return [
    points.title,
    ...block('Open with', [points.open.text]),
    ...points.points.map((point, index) => `${index + 1}. ${point.say.text}\n   ${point.back.text}\n   Why it matters: ${point.why.text}`),
    ...block('If they push back', points.pushback.map((item) => `They say: ${item.they}\nYou say: ${item.you.text}`)),
    ...block('Ask them', points.ask.map((item) => `- ${item.text}`)),
    ...block('Close with', [points.close.text]),
    ...block('In one line', [points.line]),
    ...block('Be careful with', points.careful.map((item) => `- ${item.text}`)),
  ].join('\n\n');
}

export const speakingTime = (seconds: number) => (seconds < 90 ? 'About a minute' : `About ${Math.round(seconds / 60)} minutes`);
