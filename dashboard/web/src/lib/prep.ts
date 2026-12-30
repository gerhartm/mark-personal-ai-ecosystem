/**
 * The shapes the Prep page works with, and how a draft's text, citations and
 * tone marks are put on the page. The server sends each text with the places
 * its citations and marks belong to (see prep-text.ts there).
 */
import { invalidate } from './api';
import { formatDate, plainTitle } from './desk';

export type Tone = 'spicy' | 'sharp' | 'neutral' | 'serious' | 'wry' | 'playful' | 'story' | 'teacher';
export type Format = 'x' | 'thread' | 'linkedin' | 'points' | 'blog';
export type Settings = {
  question: string; topic: string | null; format: Format; audience: string | null; audience_note: string;
  tones: Tone[]; goal: string; length?: string;
  /** The Explore trail it comes from, with what was worked out on it, one step after the other. */
  trail?: { id: string; name: string; story: string[] };
};
export type Preset = { id: string; name: string; settings: Omit<Settings, 'question' | 'topic' | 'trail'> };
export type Setup = {
  formats: Array<{ id: Format; label: string; note: string; takes: string }>;
  audiences: Array<{ id: string; label: string }>;
  tones: Array<{ id: Tone; label: string; how: string }>;
  clash: Partial<Record<Tone, Tone>>;
  goals: Array<{ id: string; label: string }>;
  lengths: Array<{ id: string; label: string; words: number }>;
  titles: Array<{ id: string; label: string }>;
  limits: { question: number; note: number; tones: number; post: number; linkedin: number; drafts: number };
  presets: Preset[];
  voice: string;
  topics: Array<{ key: string; title: string }>;
  models: { write: string; research: string };
  web: boolean;
};

/** What each step costs on the models it runs on, as measured on the live site on 30 December 2026. */
export const COST = { look: 'about 5 cents', web: 'about 15 cents', write: '15 to 35 cents' };

/** Words that say nothing about what a question is about. */
const ORDINARY = new Set(('the and for are but not you all any can has had have was were who why how what when where which will would could should did does done its our out own his her him she they them their there then than this that these those '
  + 'with from about into onto over under after before again also been being both each even ever just only other some such still through very really here more most much many less like same get gets got give good make made need take want way work now new may one two too your mean means say says said think ask tell know use used lot thing things people happen happens next today don doesn didn isn aren won').split(' '));
/** The words a text is about, short enough that "laws" is "law" and "regulators" is "regulation". */
const subjectWords = (text: string) => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !ORDINARY.has(word)).map((word) => word.replace(/(?<=\p{L}{3})s$/u, '').slice(0, 6)));
/** Whether a question is still about what a text is about: at least half of its words come up there. */
export function sameSubject(question: string, text: string) {
  const [words, known] = [[...subjectWords(question)], subjectWords(text)];
  return words.filter((word) => known.has(word)).length * 2 >= words.length;
}

export type NameCount = { name: string; claims: number; newest: string | null };
export type Coverage = { text: string; missing: string | null; names: NameCount[] };
export type Claim = { ref: string; text: string; source_id: string; source: string; said: string | null; url: string | null };
export type Connection = Claim & { why: string; picked: boolean };
export type Outside = { fact: string; date: string | null; url: string; title: string; picked: boolean };
export type Research = { coverage: Coverage; connections: Connection[]; model: string };

export type Marked = { text: string; cites: Array<{ at: number; ids: string[] }>; marks: Array<{ start: number; end: number; tone: Tone }> };
export type ToneNote = { tone: Tone; how: string };
/** The answer to the question, which the posts are built on. */
export type Answer = { short: Marked; parts: Array<{ head: string; text: Marked }>; open: string | null };
/** One draft; `hook` says which of the piece it is. Its first text starts with the first line, and `openings` are others that fit there. */
export type Draft = { hook: string; about?: string; opener_end: number; posts: Marked[]; openings?: Marked[]; tones: ToneNote[]; edited?: boolean };
export type Points = {
  title: string; open: Marked; points: Array<{ say: Marked; back: Marked; why: Marked }>; pushback: Array<{ they: string; you: Marked }>;
  ask: Marked[]; close: Marked; line: string; careful: Marked[]; tones: ToneNote[]; seconds: number;
};
/** One section of a blog post; it has no body until it is written. */
export type BlogSection = {
  id: string; title: string; about: string; words: number; ids: string[]; body: Marked | null; tones: ToneNote[]; warnings: string[]; compared?: boolean; edited?: boolean;
};
export type Blog = {
  titles: Array<{ id: string; text: string }>; title: string; argument: string; sections: BlogSection[]; checks: Array<{ text: string; done: boolean }>; add: Array<{ id: string; section: string; why: string }>;
};
export type PackItem = { id: string; picked: boolean } & ({ kind: 'claim'; claim: Claim } | { kind: 'web'; fact: Outside });
export type Piece = {
  version: 2; id: string; revision: number; format: Format; settings: Settings; model: string;
  answer?: Answer | null; drafts: Draft[]; points: Points | null; blog?: Blog | null;
  /** Harder versions of the question, and a format that would hold the answer better. */
  deeper?: string[]; better?: { format: Format; why: string } | null;
  /** What a post came with before 29 December 2026. */
  hooks?: Array<{ id: string } & Marked>;
  careful: string[]; warnings: string[]; compared?: boolean; fixed?: string[]; pack: { items: PackItem[] }; coverage: Coverage | null; connections: Connection[]; outside: Outside[];
  from?: { id: string; format: Format };
};
export type { Job } from './jobs';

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
/** A text cut where a mark starts or ends, where the first line ends and where a citation stands. */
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

/** What a draft is called, as in the warnings the site writes about it (draftName in prep-piece.ts there). */
const EARLIER_DRAFTS: Record<string, string> = { hard: 'Test A', flip: 'Test B', number: 'Test C', plain: 'Test D' };
export const draftName = (piece: Piece, hook: string) => { const noun = piece.format === 'thread' ? 'thread' : 'post'; return piece.drafts.length < 2 ? `The ${noun}` : EARLIER_DRAFTS[hook] ?? `${noun === 'post' ? 'Post' : 'Thread'} ${hook.slice(1)}`; };

/** Every text of a piece, in the order it is read. */
export function textsOf(piece: Piece): Marked[] {
  const { points, blog } = piece;
  if (blog) return blog.sections.flatMap((section) => section.body ?? []);
  if (points) return [points.open, ...points.points.flatMap((point) => [point.say, point.back, point.why]), ...points.pushback.map((item) => item.you), ...points.ask, points.close, ...points.careful];
  return [...(piece.answer ? [piece.answer.short, ...piece.answer.parts.map((part) => part.text)] : []), ...piece.drafts.flatMap((draft) => draft.posts), ...(piece.hooks ?? [])];
}

export type Cited = { id: string; mark: string; item: PackItem };
const idsIn = (texts: Marked[]) => texts.flatMap((text) => text.cites.flatMap((cite) => cite.ids));
/** The evidence a piece cites, numbered in the order it comes up; outside facts are marked "web" instead. A blog post counts what its outline is built on as well. */
export function citedIn(piece: Piece): Cited[] {
  const ids = [...new Set(piece.blog ? piece.blog.sections.flatMap((section) => [...section.ids, ...idsIn(section.body ? [section.body] : [])]) : idsIn(textsOf(piece)))];
  const items = ids.flatMap((id) => piece.pack.items.find((item) => item.id === id) ?? []);
  const web = items.filter((item) => item.kind === 'web');
  let number = 0;
  return items.map((item) => ({ id: item.id, item, mark: item.kind === 'web' ? (web.length > 1 ? `web ${web.indexOf(item) + 1}` : 'web') : String(++number) }));
}

/** Where a claim is from and when it was said. */
export const claimSource = (claim: Claim) => [plainTitle(claim.source), claim.said ? formatDate(claim.said) : ''].filter(Boolean).join(' · ');

/** The answer as plain text to paste into notes. */
export const answerText = (question: string, { short, parts, open }: Answer) => [question, short.text, parts.map((part) => `${part.head}: ${part.text.text}`).join('\n'), open ?? ''].filter(Boolean).join('\n\n');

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

export const wordsIn = (text: string) => text.match(/\S+/g)?.length ?? 0;

/* ------------------------------------------------------------------ *
 * The plan
 * ------------------------------------------------------------------ */

export type PlanStatus = 'idea' | 'draft' | 'ready' | 'posted';
export type PlanCard = {
  id: string | null; day: string | null; time: string | null; status: PlanStatus; piece: string | null; hook: string | null; format: Format; name: string | null; text: string; detail: string;
  unfinished: boolean; warnings: number; saved: string | null; news: { text: string; source_id: string; said: string | null } | null; problem: string | null; writing: boolean;
  /** The tones an idea is to be written in. */
  tones?: Tone[];
};
export type PlanView = { cards: PlanCard[]; loose: PlanCard[]; drafts: PlanCard[]; missed: { count: number; day: string } | null };
/** A draft's place in the plan, as its own page shows it. */
export type Place = { id: string; day: string | null; time: string | null; status: PlanStatus; hook: string | null; aside: boolean };
export type Suggestion = { key: string; title: string; category: string; claims: number; newest: string };
export type BatchRow = { format: Format; tone: Tone };

/** Sent when something in the plan changed, so that the count in the menu follows. */
export const PLAN_CHANGED = 'desk-plan-changed';
export function planChanged() {
  invalidate('/prep/plan');
  invalidate('/prep/suggest');
  window.dispatchEvent(new Event(PLAN_CHANGED));
}

const pad = (number: number) => String(number).padStart(2, '0');
/** Today where Mark is, as 2026-12-31. */
export const today = () => { const now = new Date(); return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; };
/** Days are plain dates; they are counted in UTC so that no clock change can move one. */
const at = (day: string) => new Date(`${day}T00:00:00Z`);
export const addDays = (day: string, count: number) => new Date(at(day).getTime() + count * 86_400_000).toISOString().slice(0, 10);
/** The Monday of a day's week. */
export const weekOf = (day: string) => addDays(day, -((at(day).getUTCDay() + 6) % 7));
export const isWeekday = (day: string) => { const number = at(day).getUTCDay(); return number > 0 && number < 6; };
const written = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).format(at(day));
/** "Thu 31" at the top of a day. */
export const dayName = (day: string) => `${written(day, { weekday: 'short' })} ${at(day).getUTCDate()}`;
/** "Thu, Dec 31" where the month matters. */
export const longDay = (day: string) => written(day, { weekday: 'short', month: 'short', day: 'numeric' });
/** The day something was saved, where Mark is. */
export const savedOn = (moment: string) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(new Date(moment));
/** "Dec 28 – Jan 3", or "Dec 14 – 20" within one month. */
export const weekLabel = (monday: string) => {
  const sunday = addDays(monday, 6);
  const start = written(monday, { month: 'short', day: 'numeric' });
  return `${start} – ${monday.slice(0, 7) === sunday.slice(0, 7) ? at(sunday).getUTCDate() : written(sunday, { month: 'short', day: 'numeric' })}`;
};
export const planHref = (day?: string | null) => `/prep/plan${day ? `?week=${weekOf(day)}` : ''}`;
/** Where a card leads: the piece, at the draft it stands for. */
export const pieceHref = (card: Pick<PlanCard, 'piece' | 'hook'>) => `/prep?saved=${card.piece}${card.hook ? `#draft-${card.hook}` : ''}`;
export const SHORT_FORMAT: Record<Format, string> = { x: 'X', thread: 'Thread', linkedin: 'LinkedIn', points: 'Meeting', blog: 'Blog' };
