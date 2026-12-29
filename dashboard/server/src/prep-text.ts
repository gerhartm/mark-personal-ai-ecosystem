/**
 * The text of a draft with its citations and tone marks (26 December 2026).
 *
 * The AI writes a post with the ids of its evidence in square brackets and the
 * stretches that carry a tone in tags: "<spicy>On bank rails, no.</spicy> Cards
 * already run through weekends.[c1]". Here that becomes the text Mark would
 * post, and the places where a citation or a mark belongs. A mark can so never
 * point at words that are not in the draft.
 */
import { PREP_TONES, type PrepTone } from './prep-settings.js';

/** at: the citation stands after this many characters of the text. */
export type Cite = { at: number; ids: string[] };
/** A stretch that carries a tone, from start up to end. Marks never overlap. */
export type Mark = { start: number; end: number; tone: PrepTone };
export type Marked = { text: string; cites: Cite[]; marks: Mark[] };

/** One or more ids in brackets, alone or side by side, or a tag. */
const TOKEN = /((?:\[\s*[cw]\d+(?:\s*[,;]?\s*[cw]\d+)*\s*\])(?:\s*\[\s*[cw]\d+(?:\s*[,;]?\s*[cw]\d+)*\s*\])*)|<(\/?)\s*([a-z]+)\s*>/gi;
const TONES = new Set<string>(PREP_TONES.map((tone) => tone.id));

/** A dash between two figures is a range and stays; any other becomes a comma. */
const dashes = (text: string) => text.replace(/([ \t]*)[—–]([ \t]*)/g, (match: string, before: string, after: string, at: number) => {
  const left = text[at - 1] ?? '\n';
  const right = text[at + match.length] ?? '\n';
  const range = /[\d$€£]/.test(right) && (/\d/.test(left) || (!before && !after && /[\p{L}%]/u.test(left)));
  return range ? '–' : left === '\n' || right === '\n' ? '' : ', ';
});
/** Whitespace, Markdown and dashes as they should be in a post; line breaks stay. */
const tidy = (raw: unknown) => dashes(String(raw ?? '')
  .replace(/\r\n?/g, '\n').replace(/\*\*|__|`/g, '').replace(/(^|[\s("“])\*(\S(?:[^*\n]*[^\s*])?)\*(?=$|[\s.,;:!?)"”[])/gm, '$1$2').replace(/^[ \t]*#{1,6}[ \t]+/gm, ''))
  .replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n')
  .trim();

/**
 * Reads the AI's text. `known`: the ids of the evidence; others are left out
 * and named in `unknown`. Only tags of the tones Mark picked are kept.
 */
export function readMarked(raw: unknown, known: ReadonlySet<string>, tones: readonly PrepTone[] = []): Marked & { unknown: string[] } {
  const source = tidy(raw);
  const cites: Cite[] = [];
  const marks: Mark[] = [];
  const unknown: string[] = [];
  const open: Array<{ tone: PrepTone; from: number }> = [];
  let text = '';
  const close = (item: { tone: PrepTone; from: number }) => {
    const words = text.slice(item.from);
    const start = item.from + words.length - words.trimStart().length;
    const end = item.from + words.trimEnd().length;
    if (end > start) marks.push({ start, end, tone: item.tone });
  };
  let from = 0;
  for (const match of source.matchAll(TOKEN)) {
    if (match.index < from) continue;
    text += source.slice(from, match.index);
    from = match.index + match[0].length;
    if (match[1]) {
      const ids = [...new Set(match[1].toLowerCase().match(/[cw]\d+/g)!)];
      unknown.push(...ids.filter((id) => !known.has(id)));
      // "holidays [c1]." reads as "holidays.[c1]": the number goes after the punctuation, without a gap before it.
      if (/ $/.test(text)) text = text.slice(0, -1);
      const punctuation = /^[.,;:!?]+/.exec(source.slice(from))?.[0] ?? '';
      text += punctuation;
      from += punctuation.length;
      const kept = ids.filter((id) => known.has(id));
      if (kept.length) {
        const last = cites.at(-1);
        if (last?.at === text.length) last.ids = [...new Set([...last.ids, ...kept])];
        else cites.push({ at: text.length, ids: kept });
      }
      continue;
    }
    const tone = match[3].toLowerCase() as PrepTone;
    if (!TONES.has(tone) || !tones.includes(tone)) continue;
    if (!match[2]) {
      // A tag inside another one interrupts it, so that marks never overlap.
      const outer = open.at(-1);
      if (outer) close(outer);
      open.push({ tone, from: text.length });
    } else {
      const at = open.map((item) => item.tone).lastIndexOf(tone);
      if (at < 0) continue;
      close(open[at]);
      open.splice(at);
      if (open.length) open.at(-1)!.from = text.length;
    }
  }
  text += source.slice(from);
  const last = open.at(-1);
  if (last) close(last);
  const lead = text.length - text.trimStart().length;
  const body = text.trim();
  const inside = (at: number) => Math.min(Math.max(at - lead, 0), body.length);
  return {
    text: body,
    cites: cites.map((cite) => ({ ...cite, at: inside(cite.at) })),
    marks: marks.map((mark) => ({ ...mark, start: inside(mark.start), end: inside(mark.end) })).filter((mark) => mark.end > mark.start).sort((a, b) => a.start - b.start),
    unknown: [...new Set(unknown)],
  };
}

/** The text with its ids and tags back in, as the AI wrote it: what a later change starts from. */
export function writeMarked(marked: Marked) {
  const inserts = [
    ...marked.marks.flatMap((mark) => [{ at: mark.start, order: 2, text: `<${mark.tone}>` }, { at: mark.end, order: 0, text: `</${mark.tone}>` }]),
    ...marked.cites.map((cite) => ({ at: cite.at, order: 1, text: `[${cite.ids.join(', ')}]` })),
  ].sort((a, b) => a.at - b.at || a.order - b.order);
  let out = '';
  let from = 0;
  for (const insert of inserts) {
    out += marked.text.slice(from, insert.at) + insert.text;
    from = insert.at;
  }
  return out + marked.text.slice(from);
}

/**
 * The length of a post as X counts it: most characters are one, others such as
 * emoji, Chinese or an ellipsis two, and every link 23. Line breaks count.
 */
export function postLength(text: string) {
  const single = (code: number) => code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247);
  const links = text.match(/https?:\/\/\S+/g) ?? [];
  const rest = links.reduce((value, link) => value.replace(link, ''), text.normalize('NFC'));
  return [...rest].reduce((sum, character) => sum + (single(character.codePointAt(0)!) ? 1 : 2), 0) + links.length * 23;
}

/**
 * The citations and marks of a text after Mark edited it by hand. A mark stays
 * where its words are still there; a citation follows the words before it, and
 * goes when those are gone.
 */
export function moveMarks(before: Marked, edited: string): Marked {
  const text = edited.replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  /** Where words that ended at `was` are now: of several places, the one nearest to where they were. */
  const find = (words: string, was: number) => {
    let best = -1;
    for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) if (best < 0 || Math.abs(at - was) < Math.abs(best - was)) best = at;
    return best;
  };
  const marks = before.marks.flatMap((mark) => {
    const at = find(before.text.slice(mark.start, mark.end), mark.start);
    return at < 0 ? [] : [{ start: at, end: at + mark.end - mark.start, tone: mark.tone }];
  }).sort((a, b) => a.start - b.start).filter((mark, index, all) => !index || mark.start >= all[index - 1].end);
  const cites: Cite[] = [];
  for (const cite of before.cites) {
    // The five words before it, then the three, then the two.
    const lead = before.text.slice(0, cite.at);
    for (const count of [5, 3, 2]) {
      const words = new RegExp(`(?:\\S+\\s+){0,${count - 1}}\\S+$`).exec(lead)?.[0];
      const at = words && words.length > 5 ? find(words, cite.at - words.length) : -1;
      if (at < 0) continue;
      const place = at + words!.length;
      const same = cites.find((item) => item.at === place);
      if (same) same.ids = [...new Set([...same.ids, ...cite.ids])]; else cites.push({ at: place, ids: cite.ids });
      break;
    }
  }
  return { text, cites: cites.sort((a, b) => a.at - b.at), marks };
}

/** A text in two, each citation and mark on its side; a mark that runs across the cut ends there and goes on behind it. */
export function splitMarked({ text, cites, marks }: Marked, at: number): [Marked, Marked] {
  return [
    { text: text.slice(0, at), cites: cites.filter((cite) => cite.at <= at), marks: marks.filter((mark) => mark.start < at).map((mark) => ({ ...mark, end: Math.min(mark.end, at) })) },
    { text: text.slice(at), cites: cites.filter((cite) => cite.at > at).map((cite) => ({ ...cite, at: cite.at - at })), marks: marks.filter((mark) => mark.end > at).map((mark) => ({ ...mark, start: Math.max(mark.start - at, 0), end: mark.end - at })) },
  ];
}
/** Two texts as one, with the second right behind the first. */
export const joinMarked = (first: Marked, second: Marked): Marked => {
  const by = first.text.length;
  return { text: first.text + second.text, cites: [...first.cites, ...second.cites.map((cite) => ({ ...cite, at: cite.at + by }))], marks: [...first.marks, ...second.marks.map((mark) => ({ ...mark, start: mark.start + by, end: mark.end + by }))] };
};
