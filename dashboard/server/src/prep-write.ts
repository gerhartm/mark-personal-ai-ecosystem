/**
 * Posts and talking points for the Prep page (26 December 2026, design and
 * instructions agreed with Mark on 16 December 2026).
 *
 * A post comes as four versions of its hook, each sharper than the last, and
 * two test drafts built on the strongest two. Talking points come as an opener,
 * three to five points with what backs them up, answers to pushback, questions
 * and a close. Both are written from the claims Mark ticked, other claims that
 * fit, and outside facts he asked for. How they are checked, and how a piece is
 * kept, is in prep-piece.ts; blog posts are in prep-blog.ts.
 */
import { audit } from './db.js';
import {
  PREP_FORMATS, PREP_HOOKS, PREP_LIMITS, PREP_OPENERS, PREP_TONES, PrepError, prepSettings, TEST_HOOKS,
  type PrepFormat, type PrepHook, type PrepOpener, type PrepSettings, type PrepTone,
} from './prep-settings.js';
import type { Pack } from './prep-evidence.js';
import { compareWithSources, cutToFit, stillThere, type NamedText } from './prep-check.js';
import {
  anglesIn, both, contextFor, currentModel, draftLabel, factIssues, fixedRules, flat, foundEvidence, givenEvidence, hookOf, instructionsFor, KEEP, labelOf, list, loadPiece, mismatchIssue, notes, notesFor, oneLine,
  outcome, postIssues, requestFor, save, toneMarks, unknownIssue, warningsFrom, writeChecked,
  type Context, type Cut, type Fitted, type HookVersion, type Issue, type Outcome, type PrepDraft, type PrepPiece, type Read, type Stage, type TalkingPoints,
} from './prep-piece.js';
import { moveMarks, postLength, readMarked, writeMarked, type Marked } from './prep-text.js';

export { loadPiece, pageText, PREP_TASK } from './prep-piece.js';

/** The formats that are posts: hook versions and test drafts. */
type PostFormat = Exclude<PrepFormat, 'points' | 'blog'>;

/* ------------------------------------------------------------------ *
 * What is asked
 * ------------------------------------------------------------------ */

/** Openers that lead into a question; the others promise something to know. */
const ASKING = new Set<PrepOpener>(['question', 'whatif']);
/**
 * Which opener a draft gets. "I have a question" belongs to the draft that asks
 * one and "Nobody tells you this" to the one that tells something; two of a kind
 * go in the order they were picked. The two extra hook versions share them.
 */
export function openerFor(settings: Pick<PrepSettings, 'openers'>, hook: PrepHook): PrepOpener | null {
  const asking = settings.openers.filter((opener) => ASKING.has(opener));
  const telling = settings.openers.filter((opener) => !ASKING.has(opener));
  const pair = telling.length > 1 ? telling : [asking[0] ?? null, asking[1] ?? telling[0] ?? null];
  return pair[hook === 'hard' || hook === 'number' ? 0 : 1] ?? null;
}

const POST_FORMAT: Record<PostFormat, string> = {
  x: `Each draft is one X post of at most ${PREP_LIMITS.post} characters, counting spaces and line breaks but not ids and tags; aim for 220 to 260. "posts" holds that one text. Short paragraphs with a blank line between them.`,
  thread: `Each draft is a thread of ${PREP_LIMITS.thread[0]} to ${PREP_LIMITS.thread[1]} posts, each at most ${PREP_LIMITS.post} characters, counting spaces and line breaks but not ids and tags; aim for 190 to 260. "posts" holds them in order, without numbers. The first is the hook and makes sense on its own. Then the mechanism, then the evidence with one fact per post, then the turn (the objection, or what people get wrong), then the ask. Each post reads on its own.`,
  linkedin: `Each draft is one LinkedIn post of 700 to ${PREP_LIMITS.linkedin.toLocaleString('en-US')} characters, counting spaces and line breaks but not ids and tags. "posts" holds that one text. The first line is the hook. Paragraphs of one to three sentences with a blank line between them. Close with one question, unless the goal says how to end.`,
};

/** `drafts`: how many test drafts come with new hook versions; 0 when there are none to write. */
function postRules(settings: PrepSettings, drafts: number) {
  const spicy = settings.tones.includes('spicy');
  return [
    POST_FORMAT[settings.format as PostFormat],
    'OPENERS names the opener of each draft: the draft starts with it, word for word, then a colon and a new line, or it runs straight into the sentence. Where it says none, the draft starts straight with its hook. The hook version follows, fitted to the opener: after one that promises something it is told, not asked. A question that the hook or the goal calls for stays, whatever the tone says. pays_off: one short line on how the next line pays the opener off.',
    toneMarks(settings, 'Every draft has at least one for each tone picked.'),
    ...(drafts ? [
      `angles: before anything else, five different ones, each resting on a different piece of the evidence, whether Mark ticked it or not. An angle says in one sentence what this reader believes now, what that piece shows instead, and what it changes for them. Look for what surprises, not for what sits closest to the question. Then take the two angles this reader would most likely repeat to a colleague, and write the hook versions and ${drafts > 1 ? 'both drafts' : 'the draft'} from those.`,
      'hooks: the four versions, with the ids plain, number, flip and hard, each 40 to 260 characters and cited where it gives a fact. They are about the same question, and each is sharper than the one before.',
      'harder: the version of the situation the hard question is asked about, in 3 to 10 words. Use HARDER when the request gives one; when it is long, keep the one or two conditions that matter most.',
      ...(spicy ? ['spicier: one more line of at most 200 characters, spicier than the drafts, aimed at something a company or a person in the evidence said or did, cited. null when the evidence does not warrant one.'] : []),
      'could_name: the name of one company or person in the evidence that the drafts leave out and that would sharpen them. null when none would.',
    ] : []),
    'careful: up to three short notes for Mark on wording that has to stay because of what the evidence says, such as: "Planned" stays, because the market still needs approval. [] when there is nothing to watch.',
  ];
}

const DRAFT_SHAPE = '{"hook":"hard","posts":["..."],"pays_off":"...","tones":[{"tone":"spicy","how":"..."}]}';
const POST_SHAPE = (settings: PrepSettings, drafts: number) => (drafts
  ? `{"angles":[{"id":"c4","angle":"..."}],"harder":"...","hooks":[{"id":"plain","text":"..."},{"id":"number","text":"..."},{"id":"flip","text":"..."},{"id":"hard","text":"..."}],"drafts":[${DRAFT_SHAPE}${drafts > 1 ? ',{"hook":"flip", ...}' : ''}],${settings.tones.includes('spicy') ? '"spicier":null,' : ''}"careful":["..."],"could_name":null}`
  : `{"drafts":[${DRAFT_SHAPE}],"careful":["..."]}`);

const pointsRules = (settings: PrepSettings) => [
  'You write talking points for a meeting: what Mark says out loud, to AUDIENCE, about QUESTION. Spoken sentences, short enough to say in one breath.',
  'title: what it is about, in at most 80 characters, without the words "talking points".',
  'open: what he says first, in about 15 seconds: 30 to 50 words in two or three sentences.',
  `points: ${PREP_LIMITS.points[0]} to ${PREP_LIMITS.points[1]}, the strongest first. say: the point in one sentence of at most 20 words. back: one or two sentences with the facts that back it up, cited. why: one or two sentences on why it matters to them.`,
  'pushback: two to four things they are likely to answer. they: what they would say, in their words, at most 15 words, without quotation marks. you: his answer in one to three sentences, first granting what is true, cited.',
  'ask: three questions to ask them, each about something only they can know, in at most 25 words.',
  'close: what he says last, in one or two sentences, with a concrete next step he can offer.',
  'line: the whole thing in one line of at most 25 words.',
  'careful: one to three things to be careful with when saying this, such as a plan that is not approved yet or two terms people mix up, cited where a claim shows it.',
  settings.tones.length ? 'tones: for each tone, one short line on how it shows up, such as "each point opens with a fact you can source". No tags in the texts.' : 'tones: [].',
];
const POINTS_SHAPE = '{"title":"...","open":"...","points":[{"say":"...","back":"...[c1]","why":"..."}],"pushback":[{"they":"...","you":"...[c5]"}],"ask":["..."],"close":"...","line":"...","careful":["..."],"tones":[{"tone":"serious","how":"..."}]}';

function instructions(settings: PrepSettings, drafts: number) {
  const points = settings.format === 'points';
  return [...instructionsFor(settings), ...fixedRules(points ? pointsRules(settings) : postRules(settings, drafts), points ? POINTS_SHAPE : POST_SHAPE(settings, drafts))];
}

type OpenerOf = (hook: PrepHook) => PrepOpener | null;
const openersText = (openerOf: OpenerOf, hooks: PrepHook[]) => `OPENERS\n${hooks.map((hook) => `${hook}: ${labelOf(PREP_OPENERS, openerOf(hook)) || 'none'}`).join('\n')}`;

/* ------------------------------------------------------------------ *
 * What is checked
 * ------------------------------------------------------------------ */

/** Where the opener ends when the text starts with it, with the colon or full stop after it; otherwise 0. */
export function openerEnd(text: string, opener: PrepOpener | null) {
  const label = labelOf(PREP_OPENERS, opener);
  if (!label || text.slice(0, label.length).replace(/[’‘]/g, "'").toLowerCase() !== label.toLowerCase()) return 0;
  return label.length + (/^[:.,!?]/.exec(text.slice(label.length))?.[0].length ?? 0);
}

/** How long a post may be where it is posted, and how long a text is there. */
const limitIn = (format: PrepFormat) => (format === 'linkedin' ? PREP_LIMITS.linkedin : PREP_LIMITS.post);
const lengthIn = (format: PrepFormat, text: string) => (format === 'linkedin' ? text.length : postLength(text));
/** What the page and the checks call one text of a draft. */
const placeOf = (draft: PrepDraft, index: number, single: boolean, format: PrepFormat) => `${draftLabel(draft.hook, single)}${format === 'thread' ? `, post ${index + 1}` : ''}`;

/** Everything that is checked on the drafts as they stand; also after Mark edited one by hand. */
export function draftIssues(drafts: PrepDraft[], context: Context, options: { edited?: boolean } = {}): Issue[] {
  const { format, goal, tones } = context.settings;
  return drafts.flatMap((draft) => {
    const label = draftLabel(draft.hook, drafts.length === 1);
    const issues: Issue[] = [];
    const cited = draft.posts.flatMap((post) => post.cites.flatMap((cite) => cite.ids));
    const last = draft.posts.at(-1)?.text ?? '';
    if (draft.opener && !draft.opener_end && !options.edited) issues.push(both(`${label} does not start with its opener, "${labelOf(PREP_OPENERS, draft.opener)}".`));
    if (format === 'thread' && (draft.posts.length < PREP_LIMITS.thread[0] || draft.posts.length > PREP_LIMITS.thread[1])) {
      issues.push(both(`${label} has ${draft.posts.length} posts instead of ${PREP_LIMITS.thread[0]} to ${PREP_LIMITS.thread[1]}.`));
    }
    draft.posts.forEach((post, index) => {
      const place = placeOf(draft, index, drafts.length === 1, format);
      const [length, limit] = [lengthIn(format, post.text), limitIn(format)];
      if (length > limit) issues.push(both(`${place} is ${length.toLocaleString('en-US')} characters; the limit is ${limit.toLocaleString('en-US')}.`));
      issues.push(...postIssues(place, post.text), ...factIssues(place, post.text, cited, context));
    });
    if (options.edited) return issues;
    for (const tone of tones) if (!draft.posts.some((post) => post.marks.some((mark) => mark.tone === tone))) issues.push(both(`${label} marks nothing as ${labelOf(PREP_TONES, tone)}.`, false));
    if (goal === 'conversation' && (!last.includes('?') || /\bthoughts\?\s*$/i.test(last))) issues.push(both(`${label} does not end with a specific question to the audience.`, false));
    if (!cited.length) issues.push(both(`${label} cites no evidence.`));
    return issues;
  });
}

type Posts = Pick<PrepPiece, 'harder' | 'hooks' | 'drafts' | 'spicier' | 'could_name' | 'careful' | 'angles'>;
/** Reads the hook versions and drafts out of an answer. `expected`: the hook each draft should be built on. */
export function readPosts(raw: any, context: Context, expected: PrepHook[], hooksToo: boolean, openerOf: OpenerOf = (hook) => openerFor(context.settings, hook)): Read<Posts> {
  const { settings, ids } = context;
  const issues: Issue[] = [];
  const mark = (value: unknown, label: string, tones: PrepTone[] = []) => {
    const { unknown, ...marked } = readMarked(value, ids, tones);
    issues.push(...unknownIssue(label, unknown));
    return marked;
  };
  const rows: any[] = Array.isArray(raw?.drafts) ? raw.drafts : [];
  const drafts = expected.flatMap((hook, index): PrepDraft[] => {
    const row = rows.find((item) => item?.hook === hook) ?? (rows[index]?.hook === undefined ? rows[index] : undefined);
    const label = draftLabel(hook, expected.length === 1);
    const texts = (Array.isArray(row?.posts) ? row.posts : [row?.posts ?? row?.text]).filter((text: unknown) => typeof text === 'string' && text.trim());
    if (!texts.length) { issues.push(both(`${label}, built on ${hookOf(hook).short}, is missing.`)); return []; }
    // A thread's posts are numbered on the page; a post that came in pieces is one text.
    const parts: string[] = settings.format === 'thread' ? texts.map((text: string, at: number) => text.replace(new RegExp(`^\\s*${at + 1}\\s*(?:/\\s*\\d+|[.)])\\s+`), '')) : [texts.join('\n\n')];
    const posts = parts.map((text) => mark(text, label, settings.tones));
    const opener = openerOf(hook);
    return [{ hook, opener, opener_end: openerEnd(posts[0].text, opener), pays_off: oneLine(row?.pays_off, 200).replace(/[.]$/, ''), posts, tones: notesFor(settings, row?.tones) }];
  });
  issues.push(...draftIssues(drafts, context));
  const hooks = hooksToo ? PREP_HOOKS.flatMap(({ id, label }): HookVersion[] => {
    const marked = mark((Array.isArray(raw?.hooks) ? raw.hooks : []).find((item: any) => item?.id === id)?.text, `The hook version "${label}"`);
    if (marked.text.length < 12) { issues.push(both(`The hook version "${label}" is missing.`)); return []; }
    issues.push(...postIssues(`The hook version "${label}"`, marked.text), ...factIssues(`The hook version "${label}"`, marked.text, marked.cites.flatMap((cite) => cite.ids), context));
    return [{ id, ...marked }];
  }) : [];
  let spicier = hooksToo && settings.tones.includes('spicy') && raw?.spicier ? mark(raw.spicier?.text ?? raw.spicier, 'The spicier line') : null;
  // An extra line that fails its check is left out rather than written again.
  if (spicier && (spicier.text.length < 20 || !spicier.cites.length || factIssues('', spicier.text, spicier.cites.flatMap((cite) => cite.ids), context).length)) spicier = null;
  const written = flat(drafts.flatMap((draft) => draft.posts.map((post) => post.text)).join(' '));
  const name = oneLine(raw?.could_name, 40);
  const named = name && flat(context.everything).includes(flat(name)) && !written.includes(flat(name)) ? name : null;
  const angles = hooksToo ? anglesIn(raw, ids) : [];
  return {
    value: drafts.length ? { harder: settings.harder || oneLine(raw?.harder, PREP_LIMITS.harder), hooks, drafts, spicier, could_name: named, careful: notes(raw?.careful), ...(angles.length ? { angles } : {}) } : null,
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
    issues.push(...unknownIssue(label, unknown), ...factIssues(label, marked.text, [...marked.cites.flatMap((cite) => cite.ids), ...also], context));
    return marked;
  };
  const idsIn = (value: unknown) => readMarked(value, ids).cites.flatMap((cite) => cite.ids);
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

const SPICIER = 'The spicier line';
const bare = (marked: Marked) => writeMarked({ ...marked, marks: [] });
/** Every text of a post under the name its other checks use. */
function postTexts({ hooks, drafts, spicier }: Posts): NamedText[] {
  return [
    ...hooks.map((hook) => ({ where: `The hook version "${hookOf(hook.id).label}"`, text: bare(hook) })),
    ...drafts.flatMap((draft) => draft.posts.map((post, index) => ({ where: `${draftLabel(draft.hook, drafts.length === 1)}${draft.posts.length > 1 ? `, post ${index + 1}` : ''}`, text: bare(post) }))),
    ...(spicier ? [{ where: SPICIER, text: bare(spicier) }] : []),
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
/** Compares a post with its evidence. A sharper line that does not hold up is left out, not written again. */
const comparePosts = (pack: Pack) => async (posts: Posts) => {
  const found = await compareWithSources(postTexts(posts), pack);
  if (found?.some((item) => item.where === SPICIER)) posts.spicier = null;
  return found?.filter((item) => item.where !== SPICIER) ?? null;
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
    if (unknown.length || length > limit || length < limit * 0.5 || (post.cites.length && !marked.cites.length) || !onlyCut(marked, post, index ? 0 : draft.opener_end)) return;
    shorter.set(post, marked);
    const place = placeOf(draft, index, drafts.length === 1, format);
    cuts.push({ ai: `${place} was too long. It has been cut to this, so write it like this: ${JSON.stringify(writeMarked(marked))}`, mark: `${place} was ${lengthIn(format, post.text).toLocaleString('en-US')} characters, so it was cut to ${length.toLocaleString('en-US')}.` });
  });
  if (!shorter.size) return null;
  const fitted = drafts.map((draft) => ({ ...draft, posts: draft.posts.map((post) => shorter.get(post) ?? post) }));
  const before = new Set(draftIssues(drafts, context).map((issue) => issue.ai));
  return { value: { ...answer.value, drafts: fitted }, issues: [...answer.issues.filter((issue) => !before.has(issue.ai)), ...draftIssues(fitted, context)], cuts };
};

/* ------------------------------------------------------------------ *
 * Writing it
 * ------------------------------------------------------------------ */

const aboutHooks = (where: string) => where.startsWith('The hook version');
/** What was wrong with the hook versions stays while only the drafts are written again. */
const withHooks = (piece: PrepPiece, own: Outcome): Outcome => ({
  ...own, warnings: [...piece.warnings.filter(aboutHooks), ...own.warnings], mismatches: [...(piece.mismatches ?? []).filter((item) => aboutHooks(item.where)), ...own.mismatches!],
});

/** Which hook versions get a test draft: the strongest two, or the one that is asked for. */
function testsFrom(value: unknown): PrepHook[] {
  const known = [...new Set(list(value))].filter((id): id is PrepHook => PREP_HOOKS.some((hook) => hook.id === id));
  return known.length ? known.slice(0, 2) : TEST_HOOKS;
}

/** Writes a new piece: the hook versions with their test drafts, or talking points. `tests`: the hook versions to draft, for one that is not to get two. */
export async function writePiece(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const { settings, pack, connections, coverage, outside } = givenEvidence(body) ?? await foundEvidence(body, stage);
  if (settings.format === 'blog') throw new PrepError('invalid_format', 'A blog post starts with its outline.');
  const context = contextFor(settings, pack);
  const model = currentModel();
  const base = { version: 2 as const, format: settings.format, settings, model, pack, coverage, connections, outside };
  if (settings.format === 'points') {
    stage('Writing your talking points');
    const checked = await writeChecked({ request: requestFor(settings, pack, []), rules: instructions(settings, 0), read: (raw) => readPoints(raw, context), compare: comparePoints(pack), stage });
    return save(actor, { ...base, harder: '', hooks: [], drafts: [], spicier: null, could_name: null, points: checked.value, careful: [], ...outcome(checked) }, { action: 'write', settings });
  }
  const tests = testsFrom(body?.tests);
  const one = tests.length === 1;
  // A draft of its own has the opener picked for it, whichever hook version it is built on.
  const openerOf: OpenerOf = one ? () => settings.openers[0] ?? null : (hook) => openerFor(settings, hook);
  stage(settings.format === 'thread' ? `Writing the hook versions and ${one ? 'a test thread' : 'two test threads'}` : `Writing the hook versions and ${one ? 'a test draft' : 'two test drafts'}`);
  const request = requestFor(settings, pack, [
    ...(settings.harder ? [`HARDER\n${settings.harder}`] : []), openersText(openerOf, tests),
    ...(one ? [`WRITE\nOnly one test draft this time, built on the hook version ${tests[0]}: "drafts" holds that one.`] : []),
  ]);
  const checked = await writeChecked({ request, rules: instructions(settings, tests.length), read: (raw) => readPosts(raw, context, tests, true, openerOf), compare: comparePosts(pack), fit: fitPosts(context, stage), stage });
  return save(actor, { ...base, ...checked.value, points: null, ...outcome(checked) }, { action: 'write', settings, ...(one ? { tests } : {}) });
}

const draftJson = (draft: PrepDraft) => ({ hook: draft.hook, posts: draft.posts.map(writeMarked), pays_off: draft.pays_off, tones: draft.tones });
const pointsJson = (points: TalkingPoints) => ({
  title: points.title, open: writeMarked(points.open), points: points.points.map((point) => ({ say: writeMarked(point.say), back: writeMarked(point.back), why: writeMarked(point.why) })),
  pushback: points.pushback.map((item) => ({ they: item.they, you: writeMarked(item.you) })), ask: points.ask.map(writeMarked), close: writeMarked(points.close), line: points.line,
  careful: points.careful.map(writeMarked), tones: points.tones,
});

/** Rewrites a piece the way Mark asks, as a further revision of it. New openers may come with the request. */
export async function changePiece(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const note = oneLine(body?.note, 600);
  if (piece.format === 'blog') throw new PrepError('invalid_format', 'A blog post is changed section by section.');
  const settings = Array.isArray(body?.openers) && piece.format !== 'points' ? prepSettings({ ...piece.settings, openers: body.openers }) : piece.settings;
  const swapped = settings !== piece.settings;
  if (note.length < 3 && !swapped) throw new PrepError('no_change', 'Say what should change.');
  const context = contextFor(settings, piece.pack);
  const change = `CHANGE\n${[note, swapped ? 'Open the drafts with the openers under OPENERS instead of the ones they have now.' : ''].filter(Boolean).join('\n')}\n${KEEP}`;
  stage('Rewriting');
  const input = { action: 'change', note, ...(swapped ? { openers: settings.openers } : {}), of: piece.revision };
  if (piece.points) {
    const checked = await writeChecked({ request: requestFor(settings, piece.pack, [`CURRENT\n${JSON.stringify(pointsJson(piece.points))}`, change]), rules: instructions(settings, 0), read: (raw) => readPoints(raw, context), compare: comparePoints(piece.pack), stage });
    return save(actor, { ...piece, model: currentModel(), points: checked.value, ...outcome(checked) }, input, piece.id);
  }
  const hooks = piece.drafts.map((draft) => draft.hook);
  // Without new ones asked for, each draft keeps the opener it has.
  const openerOf: OpenerOf = (hook) => (swapped ? openerFor(settings, hook) : piece.drafts.find((draft) => draft.hook === hook)?.opener ?? null);
  const checked = await writeChecked({
    request: requestFor(settings, piece.pack, [openersText(openerOf, hooks), `CURRENT\n${JSON.stringify({ drafts: piece.drafts.map(draftJson) })}`, change]),
    rules: instructions(settings, 0), read: (raw) => readPosts(raw, context, hooks, false, openerOf), compare: comparePosts(piece.pack), fit: fitPosts(context, stage), stage,
  });
  const { drafts, careful } = checked.value;
  return save(actor, { ...piece, settings, model: currentModel(), drafts, careful: careful.length ? careful : piece.careful, could_name: note && piece.could_name && note.includes(piece.could_name) ? null : piece.could_name, ...withHooks(piece, outcome(checked)) }, input, piece.id);
}

/** Drafts one of the other two hook versions as well, next to the drafts there are. */
export async function draftHook(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const hook = piece.hooks.find((item) => item.id === body?.hook);
  if (!hook) throw new PrepError('no_hook', 'That hook version is not on this piece.');
  if (piece.drafts.some((draft) => draft.hook === hook.id)) throw new PrepError('drafted', 'That hook version already has a draft.', 409);
  const context = contextFor(piece.settings, piece.pack);
  stage(`Drafting ${hookOf(hook.id).short}`);
  const checked = await writeChecked({
    request: requestFor(piece.settings, piece.pack, [
      openersText((id) => openerFor(piece.settings, id), [hook.id]), `WRITE\nOne more test draft, built on this hook version (id ${hook.id}): ${writeMarked(hook)}\nIt must not repeat the drafts there are.`,
      `DRAFTS THERE ARE\n${JSON.stringify(piece.drafts.map(draftJson))}`,
    ]),
    rules: instructions(piece.settings, 0), read: (raw) => readPosts(raw, context, [hook.id], false), compare: comparePosts(piece.pack), fit: fitPosts(context, stage), stage,
  });
  const order = PREP_HOOKS.map((item) => item.id);
  const drafts = [...piece.drafts, ...checked.value.drafts].sort((a, b) => order.indexOf(b.hook) - order.indexOf(a.hook));
  const own = outcome(checked);
  // A draft that stood alone was "The draft"; next to another one each is a test.
  const asTest = (id: PrepHook) => (text: string) => text.replace(/^The draft/, `Test ${hookOf(id).test}`);
  const [before, now] = [asTest(piece.drafts[0].hook), asTest(hook.id)];
  return save(actor, {
    ...piece, model: currentModel(), drafts, careful: [...new Set([...piece.careful, ...checked.value.careful])].slice(0, 4),
    warnings: [...piece.warnings.map(before), ...own.warnings.map(now)], compared: own.compared && piece.compared === true, fixed: [...(piece.fixed ?? []).map(before), ...own.fixed!.map(now)],
    mismatches: [...(piece.mismatches ?? []).map((item) => ({ ...item, where: before(item.where) })), ...own.mismatches!.map((item) => ({ ...item, where: now(item.where) }))],
  }, { action: 'hook', hook: hook.id, of: piece.revision }, piece.id);
}

/** Turns one draft into another format, as a piece of its own with the same evidence. */
export async function convertDraft(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const draft = piece.drafts.find((item) => item.hook === body?.hook) ?? piece.drafts[0];
  const format = PREP_FORMATS.find((item) => item.id === body?.format)?.id;
  if (!draft || !format || format === 'points' || format === 'blog' || format === piece.format) throw new PrepError('invalid_format', 'Choose another format for this draft.');
  const settings: PrepSettings = { ...piece.settings, format };
  const line = body?.line === true ? piece.spicier : null;
  const context = contextFor(settings, piece.pack);
  const name = PREP_FORMATS.find((item) => item.id === format)!.label;
  stage(format === 'thread' ? 'Turning it into a thread' : `Turning it into ${/^X/.test(name) ? 'an' : 'a'} ${name}`);
  const checked = await writeChecked({
    request: requestFor(settings, piece.pack, [
      openersText(() => draft.opener, [draft.hook]),
      `WRITE\nTurn DRAFT into ${format === 'thread' ? 'an X thread' : `${/^X/.test(name) ? 'an' : 'a'} ${name}`}. Keep its hook, its argument and its tone. ${format === 'x' ? 'Keep only what carries the point.' : 'Where there is more room, use more of the evidence rather than more words.'}${line ? `\nWork this line in where it fits: ${writeMarked(line)}` : ''}`,
      `DRAFT\n${JSON.stringify(draftJson(draft))}`,
    ]),
    rules: instructions(settings, 0), read: (raw) => readPosts(raw, context, [draft.hook], false, () => draft.opener), compare: comparePosts(piece.pack), fit: fitPosts(context, stage), stage,
  });
  const { id: from, revision, ...rest } = piece;
  return save(actor, { ...rest, format, settings, model: currentModel(), drafts: checked.value.drafts, careful: checked.value.careful, could_name: null, spicier: line ? null : piece.spicier, ...withHooks(piece, outcome(checked)), from: { id: from, format: piece.format } }, { action: 'convert', format, of: { id: from, revision, hook: draft.hook } });
}

/** Saves a text Mark changed by hand, as a further revision; citations and marks stay where their words still are. His own words are not sent to be compared. */
export function editDraft(actor: string, body: any): PrepPiece {
  const piece = loadPiece(String(body?.id ?? ''), body?.revision);
  const index = Number(body?.post ?? 0);
  const draft = piece.drafts.find((item) => item.hook === body?.hook);
  const post = draft?.posts[index];
  if (!draft || !post) throw new PrepError('not_found', 'That draft is not on this piece.', 404);
  const text = String(body?.text ?? '').trim();
  if (!text || text.length > 5_000) throw new PrepError('invalid_text', 'Write something first, up to 5,000 characters.');
  const moved = moveMarks(post, text);
  if (moved.text === post.text) return piece;
  const posts = draft.posts.map((item, at) => (at === index ? moved : item));
  const drafts = piece.drafts.map((item) => (item === draft ? { ...item, posts, opener_end: openerEnd(posts[0].text, item.opener), edited: true } : item));
  // What was found before stays while its words are there; his own words are his.
  const mismatches = stillThere(piece.mismatches ?? [], postTexts({ ...piece, drafts }));
  const warnings = [...piece.warnings.filter(aboutHooks), ...warningsFrom([...draftIssues(drafts, contextFor(piece.settings, piece.pack), { edited: true }), ...mismatches.filter((item) => !aboutHooks(item.where)).map(mismatchIssue)])];
  audit(actor, 'prep.edit', piece.id, { hook: draft.hook, post: index });
  return save(actor, { ...piece, drafts, warnings, mismatches, compared: false }, { action: 'edit', hook: draft.hook, post: index, of: piece.revision }, piece.id);
}