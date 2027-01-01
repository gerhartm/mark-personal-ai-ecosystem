/**
 * Posts and talking points for the Prep page (26 December 2026; posts start with
 * the answer since 29 December 2026).
 *
 * A post starts with the answer to Mark's question and what it rests on. Then
 * come one or two drafts, each carrying a part of that answer, with other first
 * lines he can swap in, and harder versions of the question to go on with.
 * Talking points come as an opener, three to five points with what backs them
 * up, answers to pushback, questions and a close. Both are written from the
 * claims Mark ticked, other claims that fit, and outside facts he asked for. How
 * they are checked, and how a piece is kept, is in prep-piece.ts; blog posts are
 * in prep-blog.ts.
 */
import { audit } from './db.js';
import { PREP_DRAFTS, PREP_FORMATS, PREP_LIMITS, PREP_TONES, PrepError, type PostFormat, type PrepFormat, type PrepSettings, type PrepTone } from './prep-settings.js';
import type { Pack } from './prep-evidence.js';
import { compareWithSources, cutToFit, partName, SHORT_ANSWER, stillThere, type Mismatch, type NamedText } from './prep-check.js';
import {
  both, contextFor, currentModel, DEEPER, deeperIn, draftName, factIssues, fixedRules, flat, foundEvidence, givenEvidence, instructionsFor, KEEP, labelOf, list, loadPiece, mismatchIssue, notes, notesFor, oneLine,
  outcome, postIssues, requestFor, save, toneMarks, unknownIssue, warningsFrom, writeChecked,
  type Answer, type Context, type Cut, type Fitted, type Issue, type Outcome, type PrepDraft, type PrepPiece, type Read, type Stage, type TalkingPoints,
} from './prep-piece.js';
import { joinMarked, moveMarks, postLength, readMarked, splitMarked, writeMarked, type Marked } from './prep-text.js';

export { loadPiece, pageText, PREP_TASK } from './prep-piece.js';

/* ------------------------------------------------------------------ *
 * What is asked
 * ------------------------------------------------------------------ */

const POST_FORMAT: Record<PostFormat, string> = {
  x: `A draft is one X post of at most ${PREP_LIMITS.post} characters, counting spaces and line breaks but not ids and tags; aim for 200 to 260. "posts" holds that one text. Short paragraphs with a blank line between them.`,
  thread: `A draft is a thread of ${PREP_LIMITS.thread[0]} to ${PREP_LIMITS.thread[1]} posts, each at most ${PREP_LIMITS.post} characters, counting spaces and line breaks but not ids and tags; aim for 190 to 260. "posts" holds them in order, without numbers. The thread carries the whole answer. The first post makes sense on its own. Then how it works or who it is about, then the evidence with one fact per post, then the turn (the objection, or what people get wrong), then the ask. Each post reads on its own.`,
  linkedin: `A draft is one LinkedIn post of 700 to ${PREP_LIMITS.linkedin.toLocaleString('en-US')} characters, counting spaces and line breaks but not ids and tags. "posts" holds that one text. Paragraphs of one to three sentences with a blank line between them. Close with one question, unless the goal says how to end.`,
};

/** What a request for posts wants back: how many drafts, and whether the answer and what goes on after it are written too. */
type Wanted = { drafts: number; answer: boolean; onward: boolean };

const ANSWER_RULE = `answer: before you think of a post, answer QUESTION the way you would tell Mark if he asked you over coffee. It is for him alone, so it is plain: TONE and GOAL are for the drafts. short: the answer itself in one or two sentences of at most 45 words, so that he could stop reading there. parts: what it rests on, two to eight of them, the most important first, each with a head of one to six words and one to three plain sentences, cited. A part holds only what helps to answer QUESTION: a claim that does not is left out, even one Mark ticked. When QUESTION asks who, which or what the choices are, each part is one of them, the head is its name, and the text says everything QUESTION asks about it that the evidence has. When it asks several things, all of them are answered. When it only names a subject, as a title does, answer what AUDIENCE would ask about it first: what happened or what is true, and what that means for them. open: what QUESTION asks that the evidence does not say, in one plain sentence of at most 30 words, such as "Nothing here says how Ada Cole got involved."; null when it says all of it.`;
const BETTER_RULE = 'better: when QUESTION asks for more than this format can hold, or is plainly meant for another use, the format that fits it: {"format":"points","why":"..."}, one of thread, linkedin, points and blog, with why in at most 15 words. null when this format is right, which is usual.';

function postRules(settings: PrepSettings, { drafts, answer, onward }: Wanted) {
  const several = drafts > 1;
  return [
    ...(answer ? [ANSWER_RULE] : []),
    `drafts: ${several ? 'two' : 'one'}, built on the answer. ${several ? 'Each takes' : 'It takes'} one thing the answer says, the one this reader would most likely repeat to a colleague, and makes it the point${several ? '; the two take different ones' : ''}. A reader who sees only ${several ? 'one of them' : 'the draft'} has learned part of the answer to QUESTION. A fact by itself, such as who keeps which job, is no point yet: the point is what follows from it for this reader. Never write about something the answer does not say, however catchy it is.`,
    POST_FORMAT[settings.format as PostFormat],
    'about: what the draft says, in three to eight words, as a label for Mark, without a full stop.',
    `The first line of a draft is its opening: at most 120 characters, on a line of its own, with a blank line after it. openings: ${PREP_LIMITS.openings === 3 ? 'three' : PREP_LIMITS.openings} other first lines for the same draft, each of another kind. Each can take the place of the first line word for word while everything after it stays as it is, and is cited where it gives a fact.`,
    toneMarks(settings, 'Every draft has at least one for each tone picked.'),
    ...(onward ? [DEEPER, BETTER_RULE] : []),
    'careful: up to three short notes for Mark on wording that has to stay because of what the evidence says, such as: "Planned" stays, because the market still needs approval. [] when there is nothing to watch.',
  ];
}

const DRAFT_SHAPE = '{"about":"...","posts":["..."],"openings":["...","...","..."],"tones":[{"tone":"spicy","how":"..."}]}';
const POST_SHAPE = ({ drafts, answer, onward }: Wanted) => [
  '{', ...(answer ? ['"answer":{"short":"...","parts":[{"head":"...","text":"...[c1]"}],"open":null},'] : []), `"drafts":[${DRAFT_SHAPE}${drafts > 1 ? ',{...}' : ''}],`, ...(onward ? ['"deeper":["..."],"better":null,'] : []), '"careful":["..."]}',
].join('');

const pointsRules = (settings: PrepSettings) => [
  'You write talking points for a meeting: what Mark says out loud, to AUDIENCE, about QUESTION. Spoken sentences, short enough to say in one breath.',
  'The points together answer QUESTION: everything it asks is in them, or stands under careful as something the evidence does not say.',
  'title: what it is about, in at most 80 characters, without the words "talking points".',
  'open: what he says first, in about 15 seconds: 30 to 50 words in two or three sentences.',
  `points: ${PREP_LIMITS.points[0]} to ${PREP_LIMITS.points[1]}, the strongest first. say: the point in one sentence of at most 20 words. back: one or two sentences with the facts that back it up, cited. why: one or two sentences on why it matters to them.`,
  'pushback: two to four things they are likely to answer. they: what they would say, in their words, at most 15 words, without quotation marks. you: his answer in one to three sentences, first granting what is true, cited.',
  'ask: three questions to ask them, each about something only they can know, in at most 25 words.',
  'close: what he says last, in one or two sentences, with a concrete next step he can offer.',
  'line: the whole thing in one line of at most 25 words.',
  DEEPER,
  'careful: one to three things to be careful with when saying this, such as a plan that is not approved yet or two terms people mix up, cited where a claim shows it.',
  settings.tones.length ? 'tones: for each tone, one short line on how it shows up, such as "each point opens with a fact you can source". No tags in the texts.' : 'tones: [].',
];
const POINTS_SHAPE = '{"title":"...","open":"...","points":[{"say":"...","back":"...[c1]","why":"..."}],"pushback":[{"they":"...","you":"...[c5]"}],"ask":["..."],"close":"...","line":"...","deeper":["..."],"careful":["..."],"tones":[{"tone":"serious","how":"..."}]}';

const forPosts = (settings: PrepSettings, wanted: Wanted) => [...instructionsFor(settings), ...fixedRules(postRules(settings, wanted), POST_SHAPE(wanted))];
const forPoints = (settings: PrepSettings) => [...instructionsFor(settings), ...fixedRules(pointsRules(settings), POINTS_SHAPE)];

/* ------------------------------------------------------------------ *
 * What is checked
 * ------------------------------------------------------------------ */

/** How long a post may be where it is posted, and how long a text is there. */
const limitIn = (format: PrepFormat) => (format === 'linkedin' ? PREP_LIMITS.linkedin : PREP_LIMITS.post);
const lengthIn = (format: PrepFormat, text: string) => (format === 'linkedin' ? text.length : postLength(text));
/** What the page and the checks call one text of a draft. */
const placeOf = (draft: PrepDraft, index: number, single: boolean, format: PrepFormat) => `${draftName(draft.hook, single, format)}${format === 'thread' ? `, post ${index + 1}` : ''}`;
/** Where the first line of a draft ends. The first post of a thread can be nothing else; any other post without a second line has no opening that could be swapped. */
export const openingEnd = (text: string, format: PrepFormat) => { const end = text.indexOf('\n'); return end > 0 ? end : format === 'thread' ? text.length : 0; };

/** Everything that is checked on the drafts as they stand. How one Mark changed himself is built is his business; its figures and names are still checked. */
export function draftIssues(drafts: PrepDraft[], context: Context): Issue[] {
  const { format, goal, tones } = context.settings;
  const single = drafts.length === 1;
  return drafts.flatMap((draft) => {
    const name = draftName(draft.hook, single, format);
    const issues: Issue[] = [];
    const cited = draft.posts.flatMap((post) => post.cites.flatMap((cite) => cite.ids));
    const last = draft.posts.at(-1)?.text ?? '';
    if (format === 'thread' && (draft.posts.length < PREP_LIMITS.thread[0] || draft.posts.length > PREP_LIMITS.thread[1])) {
      issues.push(both(`${name} has ${draft.posts.length} posts instead of ${PREP_LIMITS.thread[0]} to ${PREP_LIMITS.thread[1]}.`));
    }
    draft.posts.forEach((post, index) => {
      const place = placeOf(draft, index, single, format);
      const [length, limit] = [lengthIn(format, post.text), limitIn(format)];
      if (length > limit) issues.push(both(`${place} is ${length.toLocaleString('en-US')} characters; the limit is ${limit.toLocaleString('en-US')}.`));
      issues.push(...postIssues(place, post.text), ...factIssues(place, post.text, cited, context));
    });
    if (draft.edited) return issues;
    if (!draft.opener_end) issues.push(both(`${name} has no first line of its own: put a blank line after the opening.`, false));
    for (const tone of tones) if (!draft.posts.some((post) => post.marks.some((mark) => mark.tone === tone))) issues.push(both(`${name} marks nothing as ${labelOf(PREP_TONES, tone)}.`, false));
    if (goal === 'conversation' && (!last.includes('?') || /\bthoughts\?\s*$/i.test(last))) issues.push(both(`${name} does not end with a specific question to the audience.`, false));
    if (!cited.length) issues.push(both(`${name} cites no evidence.`));
    return issues;
  });
}

const idsOf = (marked: Marked) => marked.cites.flatMap((cite) => cite.ids);
/** Whether something that was found is about the answer and not about a draft. */
const aboutAnswer = (text: string) => [SHORT_ANSWER, 'The part "', 'The answer '].some((name) => text.startsWith(name));

/** Reads the answer to Mark's question out of what came back. */
export function readAnswer(raw: any, context: Context): Read<Answer> {
  const issues: Issue[] = [];
  const mark = (value: unknown, name: string) => {
    const { unknown, ...marked } = readMarked(String(value ?? '').replace(/\s+/g, ' '), context.ids);
    issues.push(...unknownIssue(name, unknown));
    return marked;
  };
  const short = mark(raw?.short, SHORT_ANSWER);
  if (short.text.length < 12) return { value: null, issues: [...issues, both('The answer to the question is missing.')] };
  const parts = list(raw?.parts).slice(0, PREP_LIMITS.parts[1]).flatMap((item) => {
    const head = oneLine(item?.head, 60).replace(/[.:]+$/, '');
    if (head.length < 2 || String(item?.text ?? '').trim().length < 12) return [];
    const text = mark(item.text, partName(head));
    issues.push(...factIssues(partName(head), `${head}. ${text.text}`, idsOf(text), context));
    if (!text.cites.length) issues.push(both(`${partName(head)} cites no evidence.`));
    return [{ head, text }];
  });
  // What the parts are cited for counts for the sentence that sums them up.
  issues.push(...factIssues(SHORT_ANSWER, short.text, [short, ...parts.map((part) => part.text)].flatMap(idsOf), context));
  if (parts.length < PREP_LIMITS.parts[0]) issues.push(both(`The answer rests on ${parts.length ? 'only one part' : 'nothing'}; give at least ${PREP_LIMITS.parts[0]} parts.`, !parts.length));
  return { value: { short, parts, open: oneLine(raw?.open, 260) || null }, issues };
}

/** The other first lines that can stand where the opening does: one line each, and right by their own citations and those of the post. */
function openingsFor(draft: PrepDraft, raw: unknown, context: Context): Marked[] {
  const { settings: { tones }, ids } = context;
  const seen = new Set([flat(draft.posts[0].text.slice(0, draft.opener_end))]);
  return list(raw).flatMap((item) => {
    const { unknown, ...marked } = readMarked(String(item ?? '').replace(/\s+/g, ' '), ids, tones);
    const words = flat(marked.text);
    if (marked.text.length < 12 || unknown.length || seen.has(words)) return [];
    if (postIssues('', marked.text).length || factIssues('', marked.text, [...idsOf(marked), ...draft.posts.flatMap(idsOf)], context).length) return [];
    seen.add(words);
    return [marked];
  }).slice(0, PREP_LIMITS.openings);
}

type Posts = Pick<PrepPiece, 'answer' | 'drafts' | 'deeper' | 'better' | 'careful'>;
/** Reads an answer with its drafts, or drafts alone. `names`: what each draft is saved as, in the order they come. */
export function readPosts(raw: any, context: Context, names: string[], { answer: withAnswer, onward }: Pick<Wanted, 'answer' | 'onward'>): Read<Posts> {
  const { settings, ids } = context;
  const { format } = settings;
  const issues: Issue[] = [];
  const answer = withAnswer ? readAnswer(raw?.answer, context) : null;
  if (answer) issues.push(...answer.issues);
  const rows = list(raw?.drafts);
  const drafts = names.flatMap((hook, index): PrepDraft[] => {
    const row = rows[index];
    const name = draftName(hook, names.length === 1, format);
    const texts = (Array.isArray(row?.posts) ? row.posts : [row?.posts ?? row?.text]).filter((text: unknown) => typeof text === 'string' && text.trim());
    if (!texts.length) { issues.push(both(`${name} is missing.`)); return []; }
    // A thread's posts are numbered on the page; a post that came in pieces is one text.
    const parts: string[] = format === 'thread' ? texts.map((text: string, at: number) => text.replace(new RegExp(`^\\s*${at + 1}\\s*(?:/\\s*\\d+|[.)])\\s+`), '')) : [texts.join('\n\n')];
    const posts = parts.map((text) => {
      const { unknown, ...marked } = readMarked(text, ids, settings.tones);
      issues.push(...unknownIssue(name, unknown));
      return marked;
    });
    const draft: PrepDraft = { hook, about: oneLine(row?.about, 90).replace(/[.]$/, ''), opener_end: openingEnd(posts[0].text, format), posts, tones: notesFor(settings, row?.tones) };
    return [{ ...draft, openings: openingsFor(draft, row?.openings, context) }];
  });
  issues.push(...draftIssues(drafts, context));
  const better = onward ? PREP_FORMATS.find((item) => item.id === raw?.better?.format && item.id !== format && item.id !== 'x')?.id : undefined;
  const why = oneLine(raw?.better?.why, 140).replace(/[.]$/, '');
  return {
    value: drafts.length && (!withAnswer || answer?.value) ? {
      drafts, careful: notes(raw?.careful), ...(withAnswer ? { answer: answer!.value } : {}), ...(onward ? { deeper: deeperIn(raw, context), better: better && why.length > 7 ? { format: better, why } : null } : {}),
    } : null,
    issues,
  };
}

const wordCount = (texts: string[]) => texts.reduce((sum, text) => sum + (text.match(/\S+/g)?.length ?? 0), 0);

/** Reads talking points out of an answer. */
export function readPoints(raw: any, context: Context): Read<TalkingPoints> {
  const { settings, ids } = context;
  const issues: Issue[] = [];
  const mark = (value: unknown, label: string, also: string[] = []): Marked => {
    const { unknown, ...marked } = readMarked(String(value ?? '').replace(/\s+/g, ' '), ids);
    issues.push(...unknownIssue(label, unknown), ...factIssues(label, marked.text, [...idsOf(marked), ...also], context));
    return marked;
  };
  const idsIn = (value: unknown) => idsOf(readMarked(value, ids));
  const open = mark(raw?.open, 'The opener');
  const points = list(raw?.points).slice(0, PREP_LIMITS.points[1]).map((point, index) => {
    const label = `Point ${index + 1}`;
    // What backs a point up counts for the line itself and for why it matters.
    const cited = idsIn(point?.back);
    return { say: mark(point?.say, label, cited), back: mark(point?.back, label), why: mark(point?.why, label, cited) };
  }).filter((point) => point.say.text && point.back.text);
  const pushback = list(raw?.pushback).slice(0, 4).map((item, index) => ({ they: oneLine(item?.they, 160).replace(/^["“]|["”]$/g, ''), you: mark(item?.you, `Answer ${index + 1}`) })).filter((item) => item.they && item.you.text);
  const ask = list(raw?.ask).slice(0, 4).map((item) => mark(item, 'A question')).filter((item) => item.text);
  const close = mark(raw?.close, 'The close');
  const line = oneLine(raw?.line, 240);
  const careful = list(raw?.careful).slice(0, 3).map((item) => mark(item, 'A note')).filter((item) => item.text);
  if (points.length < PREP_LIMITS.points[0]) issues.push(both(`There ${points.length === 1 ? 'is' : 'are'} ${points.length} point${points.length === 1 ? '' : 's'} instead of at least ${PREP_LIMITS.points[0]}.`));
  points.forEach((point, index) => { if (!point.back.cites.length) issues.push(both(`Point ${index + 1} has nothing that backs it up.`)); });
  if (!open.text) issues.push(both('The opener is missing.'));
  if (!close.text) issues.push(both('The close is missing.'));
  if (pushback.length < 2) issues.push(both('There should be at least two answers to pushback.', false));
  if (ask.length < 2) issues.push(both('There should be three questions to ask.', false));
  if (wordCount([open.text]) > 65) issues.push(both(`The opener is ${wordCount([open.text])} words; 15 seconds is about 40.`, false));
  const spoken = wordCount([open.text, close.text, ...points.flatMap((point) => [point.say.text, point.back.text, point.why.text])]);
  return {
    value: open.text && points.length ? {
      title: oneLine(raw?.title, 100).replace(/^talking points\s*[:,]\s*/i, '') || settings.question,
      open, points, pushback, ask, close, line, careful, tones: notesFor(settings, raw?.tones),
      // About 150 words a minute, as people talk.
      seconds: Math.round(spoken / 2.5),
    } : null,
    issues,
  };
}

/* ------------------------------------------------------------------ *
 * What a second model compares with the sources
 * ------------------------------------------------------------------ */

const bare = (marked: Marked) => writeMarked({ ...marked, marks: [] });
const openingName = (name: string, index: number) => `${name}, other first line ${index + 1}`;
/** Every text of a post under the name its other checks use. */
function postTexts({ answer, drafts }: Pick<Posts, 'answer' | 'drafts'>, format: PrepFormat): NamedText[] {
  const single = drafts.length === 1;
  return [
    ...(answer ? [{ where: SHORT_ANSWER, text: bare(answer.short) }, ...answer.parts.map((part) => ({ where: partName(part.head), text: `${part.head}: ${bare(part.text)}` }))] : []),
    ...drafts.flatMap((draft) => [
      ...draft.posts.map((post, index) => ({ where: placeOf(draft, index, single, format), text: bare(post) })),
      ...(draft.openings ?? []).map((line, index) => ({ where: openingName(draftName(draft.hook, single, format), index), text: bare(line) })),
    ]),
  ];
}
function pointTexts(points: TalkingPoints): NamedText[] {
  return [
    { where: 'The opener', text: bare(points.open) },
    ...points.points.map((point, index) => ({ where: `Point ${index + 1}`, text: [point.say, point.back, point.why].map(bare).join(' ') })),
    ...points.pushback.map((item, index) => ({ where: `Answer ${index + 1}`, text: bare(item.you) })),
    { where: 'The close', text: bare(points.close) },
    ...(points.careful.length ? [{ where: 'A note', text: points.careful.map(bare).join(' ') }] : []),
  ].filter((item) => item.text);
}
/** The other first lines that are short enough for what follows them. */
function stillFit(draft: PrepDraft, format: PrepFormat): Marked[] {
  const rest = draft.posts[0].text.slice(draft.opener_end);
  return draft.opener_end ? (draft.openings ?? []).filter((line) => lengthIn(format, line.text + rest) <= limitIn(format)) : [];
}
/** Compares an answer and its drafts with the evidence. Another first line that is too long for its post or does not hold up is left out, not written again. */
const comparePosts = ({ settings, pack }: Context) => async (posts: Posts) => {
  const { format, question } = settings;
  posts.drafts = posts.drafts.map((draft) => ({ ...draft, openings: stillFit(draft, format) }));
  const found = await compareWithSources(postTexts(posts, format), pack, posts.answer ? question : undefined);
  if (!found) return null;
  const wrong = new Set(found.map((item) => item.where));
  const names = new Set<string>();
  posts.drafts = posts.drafts.map((draft) => ({
    ...draft, openings: draft.openings?.filter((_line, index) => { const name = openingName(draftName(draft.hook, posts.drafts.length === 1, format), index); names.add(name); return !wrong.has(name); }),
  }));
  return found.filter((item) => !names.has(item.where));
};
const comparePoints = (pack: Pack) => (points: TalkingPoints) => compareWithSources(pointTexts(points), pack);

/** A text that was cut has to be the same text with words taken out: hardly a new word, no new figure, the same opening. */
function onlyCut(after: Marked, before: Marked, opening: number) {
  const left = new Map<string, number>();
  for (const word of flat(before.text).split(' ')) left.set(word, (left.get(word) ?? 0) + 1);
  const words = flat(after.text).split(' ');
  const added = words.filter((word) => { const has = left.get(word) ?? 0; if (has) left.set(word, has - 1); return !has; });
  return added.length <= Math.max(2, words.length * 0.08) && !added.some((word) => /\d/.test(word)) && after.text.slice(0, opening) === before.text.slice(0, opening);
}
/** Cuts drafts that are too long for where they are posted. One that cannot be cut cleanly stays, and is warned about. */
const fitPosts = (context: Context, stage: Stage) => async (answer: Read<Posts> & { value: Posts }): Promise<Fitted<Posts> | null> => {
  const { settings: { format, tones }, ids } = context;
  const limit = limitIn(format);
  const { drafts } = answer.value;
  const long = drafts.flatMap((draft) => draft.posts.flatMap((post, index) => (lengthIn(format, post.text) > limit ? [{ draft, index, post }] : [])));
  if (!long.length) return null;
  stage('Cutting what is too long');
  const texts = await cutToFit(long.map(({ post }) => ({ text: writeMarked(post), now: lengthIn(format, post.text), limit })));
  const cuts: Cut[] = [];
  const shorter = new Map<Marked, Marked>();
  long.forEach(({ draft, index, post }, at) => {
    if (!texts[at]) return;
    const { unknown, ...marked } = readMarked(texts[at], ids, tones);
    const length = lengthIn(format, marked.text);
    // The first line stays as it is, unless the whole text is one.
    const opening = index || draft.opener_end === post.text.length ? 0 : draft.opener_end;
    if (unknown.length || length > limit || length < limit * 0.5 || (post.cites.length && !marked.cites.length) || !onlyCut(marked, post, opening)) return;
    shorter.set(post, marked);
    const place = placeOf(draft, index, drafts.length === 1, format);
    cuts.push({ ai: `${place} was too long. It has been cut to this, so write it like this: ${JSON.stringify(writeMarked(marked))}`, mark: `${place} was ${lengthIn(format, post.text).toLocaleString('en-US')} characters, so it was cut to ${length.toLocaleString('en-US')}.` });
  });
  if (!shorter.size) return null;
  const fitted = drafts.map((draft) => { const posts = draft.posts.map((post) => shorter.get(post) ?? post); return { ...draft, posts, opener_end: openingEnd(posts[0].text, format) }; });
  const before = new Set(draftIssues(drafts, context).map((issue) => issue.ai));
  return { value: { ...answer.value, drafts: fitted }, issues: [...answer.issues.filter((issue) => !before.has(issue.ai)), ...draftIssues(fitted, context)], cuts };
};

/* ------------------------------------------------------------------ *
 * Writing it
 * ------------------------------------------------------------------ */

const isPost = (format: PrepFormat): format is PostFormat => format !== 'points' && format !== 'blog';
const nounOf = (format: PrepFormat) => (format === 'thread' ? 'thread' : 'post');
/** What was wrong with the answer stays while only drafts are written. */
const keepingAnswer = (piece: PrepPiece, own: Outcome): Outcome => ({
  ...own, warnings: [...piece.warnings.filter(aboutAnswer), ...own.warnings], mismatches: [...(piece.mismatches ?? []).filter((item) => aboutAnswer(item.where)), ...own.mismatches!],
});

/** Writes a new piece: the answer with its drafts, or talking points. `drafts`: how many, for one that is to have fewer than usual. */
export async function writePiece(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const { settings, pack, connections, coverage, outside } = givenEvidence(body) ?? await foundEvidence(body, stage);
  const { format } = settings;
  if (format === 'blog') throw new PrepError('invalid_format', 'A blog post starts with its outline.');
  const context = contextFor(settings, pack);
  const base = { version: 2 as const, format, settings, model: currentModel(), pack, coverage, connections, outside };
  if (format === 'points') {
    stage('Writing your talking points');
    let deeper: string[] = [];
    const checked = await writeChecked({ request: requestFor(settings, pack, []), rules: forPoints(settings), read: (raw) => { deeper = deeperIn(raw, context); return readPoints(raw, context); }, compare: comparePoints(pack), stage });
    return save(actor, { ...base, drafts: [], points: checked.value, deeper, careful: [], ...outcome(checked) }, { action: 'write', settings });
  }
  const most = PREP_DRAFTS[format];
  const count = Math.min(most, Math.max(1, Math.round(Number(body?.drafts)) || most));
  const wanted: Wanted = { drafts: count, answer: true, onward: true };
  stage(`Answering your question, then writing ${count > 1 ? 'two posts' : `the ${nounOf(format)}`} from it`);
  const names = Array.from({ length: count }, (_, index) => `p${index + 1}`);
  const checked = await writeChecked({ request: requestFor(settings, pack, []), rules: forPosts(settings, wanted), read: (raw) => readPosts(raw, context, names, wanted), compare: comparePosts(context), fit: fitPosts(context, stage), stage });
  return save(actor, { ...base, ...checked.value, points: null, ...outcome(checked) }, { action: 'write', settings });
}

const answerJson = (answer: Answer) => ({ short: writeMarked(answer.short), parts: answer.parts.map((part) => ({ head: part.head, text: writeMarked(part.text) })), open: answer.open });
const draftJson = (draft: PrepDraft) => ({ about: draft.about ?? '', posts: draft.posts.map(writeMarked), openings: (draft.openings ?? []).map(writeMarked), tones: draft.tones });
const pointsJson = (points: TalkingPoints) => ({
  title: points.title, open: writeMarked(points.open), points: points.points.map((point) => ({ say: writeMarked(point.say), back: writeMarked(point.back), why: writeMarked(point.why) })),
  pushback: points.pushback.map((item) => ({ they: item.they, you: writeMarked(item.you) })), ask: points.ask.map(writeMarked), close: writeMarked(points.close), line: points.line,
  careful: points.careful.map(writeMarked), tones: points.tones,
});

/** Rewrites a piece the way Mark asks, as a further revision of it; what he asks may be about the answer as well. */
export async function changePiece(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const note = oneLine(body?.note, 600);
  if (piece.format === 'blog') throw new PrepError('invalid_format', 'A blog post is changed section by section.');
  if (note.length < 3) throw new PrepError('no_change', 'Say what should change.');
  const { settings, pack } = piece;
  const context = contextFor(settings, pack);
  const change = `CHANGE\n${note}\n${KEEP}`;
  stage('Rewriting');
  const input = { action: 'change', note, of: piece.revision };
  if (piece.points) {
    const checked = await writeChecked({ request: requestFor(settings, pack, [`CURRENT\n${JSON.stringify({ ...pointsJson(piece.points), deeper: piece.deeper ?? [] })}`, change]), rules: forPoints(settings), read: (raw) => readPoints(raw, context), compare: comparePoints(pack), stage });
    return save(actor, { ...piece, model: currentModel(), points: checked.value, ...outcome(checked) }, input, piece.id);
  }
  const answer = piece.answer ?? null;
  const wanted: Wanted = { drafts: piece.drafts.length, answer: Boolean(answer), onward: false };
  const checked = await writeChecked({
    request: requestFor(settings, pack, [`CURRENT\n${JSON.stringify({ ...(answer ? { answer: answerJson(answer) } : {}), drafts: piece.drafts.map(draftJson) })}`, change]),
    rules: forPosts(settings, wanted), read: (raw) => readPosts(raw, context, piece.drafts.map((draft) => draft.hook), wanted), compare: comparePosts(context), fit: fitPosts(context, stage), stage,
  });
  const { drafts, careful, answer: next } = checked.value;
  return save(actor, { ...piece, model: currentModel(), ...(next ? { answer: next } : {}), drafts, careful: careful.length ? careful : piece.careful, ...outcome(checked) }, input, piece.id);
}

/** Writes one more post from the same answer, next to those there are. */
export async function anotherPost(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const { settings, pack, drafts, answer } = piece;
  if (!isPost(piece.format) || !drafts.length) throw new PrepError('invalid_format', 'Only posts can have another one next to them.');
  if (drafts.length >= PREP_LIMITS.drafts) throw new PrepError('too_many_drafts', `There is room for ${PREP_LIMITS.drafts} on one question. Ask another one for more.`, 409);
  const context = contextFor(settings, pack);
  const hook = `p${Math.max(drafts.length, ...drafts.map((draft) => Number(/^p(\d+)$/.exec(draft.hook)?.[1] ?? 0))) + 1}`;
  const wanted: Wanted = { drafts: 1, answer: false, onward: false };
  stage(`Writing another ${nounOf(piece.format)}`);
  const checked = await writeChecked({
    request: requestFor(settings, pack, [
      ...(answer ? [`ANSWER\n${JSON.stringify(answerJson(answer))}`] : []), `DRAFTS THERE ARE\n${JSON.stringify(drafts.map(draftJson))}`,
      `WRITE\nOne more draft from ${answer ? 'ANSWER' : 'what the evidence says on QUESTION'}, on something none of the drafts there are makes its point. Another way in as well.`,
    ]),
    rules: forPosts(settings, wanted), read: (raw) => readPosts(raw, context, [hook], wanted), compare: comparePosts(context), fit: fitPosts(context, stage), stage,
  });
  const own = outcome(checked);
  // What was found was named for a post that stands alone; next to others each goes by its number.
  const numbered = (name: string) => (text: string) => text.replace(new RegExp(`^The ${nounOf(piece.format)}(?=[ ,]|$)`), name);
  const [before, now] = [drafts.length === 1 ? numbered(draftName(drafts[0].hook, false, piece.format)) : (text: string) => text, numbered(draftName(hook, false, piece.format))];
  return save(actor, {
    ...piece, model: currentModel(), drafts: [...drafts, ...checked.value.drafts], careful: [...new Set([...piece.careful, ...checked.value.careful])].slice(0, 4),
    warnings: [...piece.warnings.map(before), ...own.warnings.map(now)], compared: own.compared && piece.compared === true, fixed: [...(piece.fixed ?? []).map(before), ...own.fixed!.map(now)],
    mismatches: [...(piece.mismatches ?? []).map((item) => ({ ...item, where: before(item.where) })), ...own.mismatches!.map((item) => ({ ...item, where: now(item.where) }))],
  }, { action: 'another', of: piece.revision }, piece.id);
}

/** Turns one draft into another format, as a piece of its own with the same answer and evidence. */
export async function convertDraft(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const draft = piece.drafts.find((item) => item.hook === body?.hook) ?? piece.drafts[0];
  const format = PREP_FORMATS.find((item) => item.id === body?.format)?.id;
  if (!draft || !format || !isPost(format) || format === piece.format) throw new PrepError('invalid_format', 'Choose another format for this draft.');
  const settings: PrepSettings = { ...piece.settings, format };
  const context = contextFor(settings, piece.pack);
  const name = PREP_FORMATS.find((item) => item.id === format)!.label;
  const wanted: Wanted = { drafts: 1, answer: false, onward: false };
  stage(format === 'thread' ? 'Turning it into a thread' : `Turning it into ${/^X/.test(name) ? 'an' : 'a'} ${name}`);
  const checked = await writeChecked({
    request: requestFor(settings, piece.pack, [
      ...(piece.answer ? [`ANSWER\n${JSON.stringify(answerJson(piece.answer))}`] : []),
      `WRITE\nTurn DRAFT into ${format === 'thread' ? 'an X thread' : `${/^X/.test(name) ? 'an' : 'a'} ${name}`}. Keep its point and its tone. ${format === 'x' ? 'Keep only what carries the point.' : 'Where there is more room, say more of the answer rather than using more words.'}`,
      `DRAFT\n${JSON.stringify(draftJson(draft))}`,
    ]),
    rules: forPosts(settings, wanted), read: (raw) => readPosts(raw, context, ['p1'], wanted), compare: comparePosts(context), fit: fitPosts(context, stage), stage,
  });
  const { id: from, revision, hooks: _hooks, better: _better, ...rest } = piece;
  return save(actor, { ...rest, format, settings, model: currentModel(), drafts: checked.value.drafts, careful: checked.value.careful, ...keepingAnswer(piece, outcome(checked)), from: { id: from, format: piece.format } }, { action: 'convert', format, of: { id: from, revision, hook: draft.hook } });
}

/* ------------------------------------------------------------------ *
 * What Mark changes himself, without an AI
 * ------------------------------------------------------------------ */

const draftOf = (piece: PrepPiece, hook: unknown) => {
  const draft = piece.drafts.find((item) => item.hook === hook);
  if (!draft) throw new PrepError('not_found', 'That draft is not on this piece.', 404);
  return draft;
};

/** Where what was found about a first line is kept while that line stands with the others. */
const asideName = (name: string) => `${name}, first line put aside`;
/** What was found before and still holds: the answer is as it was, and in the drafts the words it is about are still there. */
function afterwards(piece: PrepPiece, drafts: PrepDraft[], found: Mismatch[]) {
  const { settings, pack, format } = piece;
  const name = (draft: PrepDraft) => draftName(draft.hook, drafts.length === 1, format);
  const aside = drafts.map((draft) => ({ where: asideName(name(draft)), text: (draft.openings ?? []).map(bare).join('\n') }));
  const mismatches = stillThere(found, [...postTexts({ ...piece, drafts }, format), ...aside]);
  const shown = mismatches.filter((item) => !aboutAnswer(item.where) && !aside.some(({ where }) => where === item.where));
  const issues = [...draftIssues(drafts, contextFor(settings, pack)), ...shown.map(mismatchIssue)];
  return { drafts, mismatches, warnings: [...piece.warnings.filter(aboutAnswer), ...warningsFrom(issues)] };
}

/** Puts another first line above a draft, word for word as it was proposed. The one it replaces is kept with the others, so that every swap can be undone. */
export function useOpening(actor: string, body: any): PrepPiece {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const draft = draftOf(piece, body?.hook);
  const index = Number(body?.opening);
  const line = draft.openings?.[index];
  if (!line) throw new PrepError('not_found', 'That first line is not there any more.', 404);
  const [now, rest] = splitMarked(draft.posts[0], draft.opener_end);
  const next: PrepDraft = { ...draft, posts: [joinMarked(line, rest), ...draft.posts.slice(1)], opener_end: line.text.length, openings: draft.openings!.map((item, at) => (at === index ? now : item)) };
  const drafts = piece.drafts.map((item) => (item === draft ? next : item));
  // Every line offered was compared with its sources. What was found about one goes where it goes: aside with it, and back when it comes back.
  const single = drafts.length === 1;
  const [place, aside] = [placeOf(draft, 0, single, piece.format), asideName(draftName(draft.hook, single, piece.format))];
  const has = (words: Marked, item: Mismatch) => flat(words.text).includes(flat(item.says));
  const found = (piece.mismatches ?? []).map((item) => (item.where === place && has(now, item) ? { ...item, where: aside } : item.where === aside && has(line, item) ? { ...item, where: place } : item));
  audit(actor, 'prep.edit', piece.id, { hook: draft.hook, opening: index });
  return save(actor, { ...piece, ...afterwards(piece, drafts, found) }, { action: 'opening', hook: draft.hook, of: piece.revision }, piece.id);
}

/** Saves a text Mark changed by hand, as a further revision; citations and marks stay where their words still are. His own words are not sent to be compared. */
export function editDraft(actor: string, body: any): PrepPiece {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const index = Number(body?.post ?? 0);
  const draft = draftOf(piece, body?.hook);
  const post = draft.posts[index];
  if (!post) throw new PrepError('not_found', 'That draft is not on this piece.', 404);
  const text = String(body?.text ?? '').trim();
  if (!text || text.length > 5_000) throw new PrepError('invalid_text', 'Write something first, up to 5,000 characters.');
  const moved = moveMarks(post, text);
  if (moved.text === post.text) return piece;
  const posts = draft.posts.map((item, at) => (at === index ? moved : item));
  const changed: PrepDraft = { ...draft, posts, opener_end: openingEnd(posts[0].text, piece.format), edited: true };
  const drafts = piece.drafts.map((item) => (item === draft ? { ...changed, openings: stillFit(changed, piece.format) } : item));
  audit(actor, 'prep.edit', piece.id, { hook: draft.hook, post: index });
  return save(actor, { ...piece, ...afterwards(piece, drafts, piece.mismatches ?? []), compared: false }, { action: 'edit', hook: draft.hook, post: index, of: piece.revision }, piece.id);
}
