/**
 * Blog posts on the Prep page (28 December 2026; board 4 of the design Mark
 * approved on 16 December 2026).
 *
 * A blog post is planned before it is written: three titles to pick from, and
 * an outline whose sections each say what they are about and which evidence
 * they are built on. Mark moves, renames, adds and drops sections, and has them
 * written one at a time or all at once. A section is checked like a post and
 * keeps its own warnings, so they stay with it wherever it moves.
 */
import { audit } from './db.js';
import { BLOG_TITLES, PREP_LENGTHS, PrepError, type PrepSettings } from './prep-settings.js';
import type { Pack, PackItem } from './prep-evidence.js';
import { compareWithSources, stillThere, type Mismatch, type NamedText } from './prep-check.js';
import {
  anglesIn, both, contextFor, currentModel, factIssues, fixedRules, flat, foundEvidence, givenEvidence, instructionsFor, KEEP, list, loadPiece, mismatchIssue, notes, notesFor, oneLine, outcome,
  postIssues, requestFor, save, toneMarks, unknownIssue, updatePiece, warningsFrom, writeChecked,
  type Blog, type BlogSection, type Context, type Issue, type PrepPiece, type Read, type Stage, type ToneNote,
} from './prep-piece.js';
import { moveMarks, readMarked, writeMarked, type Marked } from './prep-text.js';
import { DATE_FIELDS, todayUtc } from './release-dates.js';

/** The most sections a post can have, how long one may be planned, and how much evidence it is built on. */
export const BLOG_LIMITS = { sections: 12, words: [60, 500] as const, ids: 6, title: 120, argument: 400, heading: 90, about: 260, checks: 5, add: 3 };
const lengthOf = (settings: PrepSettings) => PREP_LENGTHS.find((length) => length.id === settings.length) ?? PREP_LENGTHS[1];
export const wordsIn = (text: string) => text.match(/\S+/g)?.length ?? 0;
const ids = (value: unknown, known: ReadonlySet<string>) => [...new Set(list(value).map((id) => String(id).replace(/[[\]\s]/g, '').toLowerCase()))].filter((id) => known.has(id)).slice(0, BLOG_LIMITS.ids);
const sectionName = (index: number) => `Section ${index + 1}`;
const titleName = (label: string) => `The title "${label}"`;
const ARGUMENT = 'The argument';

/** The piece as a blog post, or a refusal in plain words. */
function blogOf(id: unknown, revision?: unknown): PrepPiece & { blog: Blog } {
  const piece = loadPiece(String(id ?? ''), revision);
  if (!piece.blog) throw new PrepError('no_blog', 'That piece is not a blog post.', 409);
  return piece as PrepPiece & { blog: Blog };
}

/* ------------------------------------------------------------------ *
 * The outline
 * ------------------------------------------------------------------ */

const OUTLINE_SHAPE = '{"angles":[{"id":"c4","angle":"..."}],"argument":"...","titles":[{"id":"flip","text":"..."},{"id":"hard","text":"..."},{"id":"number","text":"..."}],"sections":[{"title":"...","about":"...","words":150,"ids":["c1","w1"]}],"add":[{"id":"c9","section":2,"why":"..."}],"checks":["..."]}';
function outlineRules(settings: PrepSettings, changing: boolean) {
  const { words, sections: [fewest, most] } = lengthOf(settings);
  return [
    `You plan a blog post of about ${words.toLocaleString('en-US')} words for AUDIENCE: its titles and its outline. The sections are written later, one at a time, from what the outline says, so the outline has to hold the whole story.`,
    'angles: before anything else, four different ones, each resting on a different piece of the evidence, whether Mark ticked it or not. An angle says in one sentence what this reader believes now, what that piece shows instead, and what it changes for them.',
    'argument: the angle with the most in it, as the one thing this post argues, in a sentence of at most 40 words that Mark could say out loud. Every section moves it along; what does not is left out.',
    'titles: three, each at most 75 characters, true to the evidence, and none with a colon and a subtitle. flip: a contrast, what seems true against what is. hard: the problem QUESTION turns on, then the answer, in one or two short sentences. number: opens with the figure from the evidence that matters most.',
    `sections: ${fewest} to ${most}, in the order they are read. title: the heading, at most 8 words. about: what the section says, in one sentence of at most 25 words, as a note to the writer. words: how long it should be; together about ${words.toLocaleString('en-US')}. ids: the one to four pieces of evidence it is built on, the most important first. Only an opening scene can do without.`,
    'Each piece of evidence carries one section; name it in a second one only when that section cannot do without it. One section takes the strongest objection or risk in the evidence seriously.',
    'add: up to three pieces of evidence that no section uses and that would make one better: id, section (its number), and why, one sentence on what it would add there. [] when there is none.',
    'checks: three or four things Mark should look at before he publishes this piece, each in one short sentence: wording that has to stay because of what the evidence says (It says "plans", not "launches": approval is pending.), the section that answers the main objection, what comes from outside his research, a made-up scene that has to read as one. Call a section by its heading, never by its number, because Mark may move it. Nothing that would be true of any blog post.',
    ...(changing ? ['CURRENT is the outline there is, with its argument. A section that stays keeps its id, also when it moves or gets another heading; a new one has none. Leave a section that is written as it is unless CHANGE is about it.'] : []),
    "Say nothing the evidence does not have: every figure, name and date is in a claim (c1, c2 ...) or an outside fact (w1 ...). An estimate stays an estimate, a plan stays planned, and one person's view stays theirs. Write a figure the way the evidence has it. Ids stand only in the ids fields, never in a title, a heading or a note.",
    `Dates: today is ${todayUtc()}. ${DATE_FIELDS} Nothing older than about three months is new.`,
    'Plain text: no Markdown, emoji or dashes between clauses. why_it_connects is a note for you, not a fact.',
  ];
}

/** Section lengths that add up to the length asked for, each to the nearest ten. */
function sized(sections: BlogSection[], total: number) {
  const sum = sections.reduce((all, section) => all + section.words, 0);
  const factor = sum && Math.abs(sum - total) > total * 0.15 ? total / sum : 1;
  const [least, most] = BLOG_LIMITS.words;
  return sections.map((section) => ({ ...section, words: Math.min(most, Math.max(least, Math.round((section.words * factor) / 10) * 10)) }));
}
const nextId = (sections: Array<{ id: string }>) => `s${Math.max(0, ...sections.map((section) => Number(/^s(\d+)$/.exec(section.id)?.[1] ?? 0))) + 1}`;

/** Reads titles and an outline out of an answer. `before`: the outline it changes, whose written sections stay written. */
export function readOutline(raw: any, context: Context, before?: Blog): Read<Blog> {
  const { settings, ids: known } = context;
  const issues: Issue[] = [];
  const everyId = [...known];
  const titles = BLOG_TITLES.flatMap(({ id, label }) => {
    const text = oneLine(list(raw?.titles).find((item) => item?.id === id)?.text, BLOG_LIMITS.title).replace(/^["“](.*)["”]$/, '$1');
    if (text.length < 10) { issues.push(both(`${titleName(label)} is missing.`)); return []; }
    issues.push(...factIssues(titleName(label), text, everyId, context));
    return [{ id, text }];
  });
  const argument = oneLine(raw?.argument, BLOG_LIMITS.argument) || before?.argument || '';
  if (argument.length < 20) issues.push(both('The outline does not say what the post argues.'));
  else issues.push(...factIssues(ARGUMENT, argument, everyId, context));
  const { words: total, sections: [fewest] } = lengthOf(settings);
  const rows = list(raw?.sections).filter((row) => oneLine(row?.title, BLOG_LIMITS.heading).length > 2 && oneLine(row?.about, BLOG_LIMITS.about).length > 9).slice(0, BLOG_LIMITS.sections);
  const taken: BlogSection[] = [];
  const sections = rows.map((row, index) => {
    const there = before?.sections.find((section) => section.id === row.id && !taken.some((other) => other.id === section.id));
    const section: BlogSection = {
      id: there?.id ?? nextId([...(before?.sections ?? []), ...taken]),
      title: oneLine(row.title, BLOG_LIMITS.heading).replace(/^\d+[.)]\s*/, ''), about: oneLine(row.about, BLOG_LIMITS.about), words: Number(row.words) > 0 ? Number(row.words) : Math.round(total / rows.length),
      ids: ids(row.ids, known), body: there?.body ?? null, tones: there?.tones ?? [], warnings: there?.body ? there.warnings : [],
      ...(there?.body ? { compared: there.compared, mismatches: there.mismatches, edited: there.edited } : {}),
    };
    taken.push(section);
    if (!section.ids.length && index) issues.push(both(`${sectionName(index)} has nothing from the evidence to build on.`));
    issues.push(...factIssues(sectionName(index), `${section.title}. ${section.about}`, everyId, context));
    return section;
  });
  if (sections.length < fewest - 1) issues.push(both(`The outline has ${sections.length} section${sections.length === 1 ? '' : 's'} instead of at least ${fewest}.`));
  const used = new Set(sections.flatMap((section) => section.ids));
  const add = list(raw?.add).flatMap((item) => {
    const [id] = ids([item?.id], known);
    const section = sections[Number(item?.section) - 1];
    const why = oneLine(item?.why, 260);
    return id && section && !used.has(id) && why.length > 11 ? [{ id, section: section.id, why }] : [];
  }).filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index).slice(0, BLOG_LIMITS.add);
  const checks = notes(raw?.checks, BLOG_LIMITS.checks).map((text) => ({ text, done: before?.checks.find((check) => check.text === text)?.done ?? false }));
  // A title Mark wrote himself, or picked and that is still there, stays the title.
  const own = before && (!before.titles.some((title) => title.text === before.title) || titles.some((title) => title.text === before.title));
  return { value: titles.length && sections.length ? { titles, title: own ? before.title : titles[0].text, argument, sections: sized(sections, total), checks, add } : null, issues };
}

const compareOutline = (pack: Pack) => ({ titles, argument, sections }: Blog) => compareWithSources([
  { where: ARGUMENT, text: argument },
  ...titles.map(({ id, text }) => ({ where: titleName(BLOG_TITLES.find((title) => title.id === id)!.label), text })),
  // A heading and its note, with the evidence they were planned on.
  ...sections.map(({ title, about, ids: from }, index) => ({ where: sectionName(index), text: `${title}: ${about}${from.length ? ` [${from.join(', ')}]` : ''}` })),
], pack);

/**
 * What was found about one section goes with it, unless it is written already:
 * its warnings are about its text then. The rest is about the titles and the
 * outline, and names a section by its heading, because sections move.
 */
function sorted(blog: Blog, all: { warnings: string[]; mismatches?: Mismatch[]; compared?: boolean; fixed?: string[] }, only?: ReadonlySet<string>) {
  const about = (text: string) => blog.sections.findIndex((_section, index) => text === sectionName(index) || text.startsWith(`${sectionName(index)} `));
  const takes = (section?: BlogSection) => Boolean(section && (only ? only.has(section.id) : !section.body));
  const ofSection = (text: string) => takes(blog.sections[about(text)]);
  const named = (text: string) => { const index = about(text); return index < 0 ? text : `"${blog.sections[index].title}"${text.slice(sectionName(index).length)}`; };
  const found = all.mismatches ?? [];
  const sections = blog.sections.map((section, index) => (!takes(section) ? section : {
    ...section, compared: all.compared,
    warnings: all.warnings.filter((warning) => about(warning) === index).map((warning) => warning.replace(sectionName(index), 'This section')),
    mismatches: found.filter((item) => about(item.where) === index).map((item) => ({ ...item, where: section.id })),
  }));
  return {
    blog: { ...blog, sections }, warnings: all.warnings.filter((warning) => !ofSection(warning)).map(named),
    mismatches: found.filter((item) => !ofSection(item.where)).map((item) => ({ ...item, where: named(item.where) })), fixed: all.fixed?.map(named),
  };
}

const outlineRequest = (settings: PrepSettings, pack: Pack, extra: string[]) => requestFor(settings, pack, [...(settings.harder ? [`HARDER\n${settings.harder}`] : []), ...extra]);
const outlineInstructions = (settings: PrepSettings, changing: boolean) => [...instructionsFor(settings), `FIXED RULES\n${outlineRules(settings, changing).map((rule) => `- ${rule}`).join('\n')}`, `Return JSON only: ${changing ? OUTLINE_SHAPE.replace('{"title":"..."', '{"id":"s1","title":"..."') : OUTLINE_SHAPE}`];

/** Plans a new blog post: three titles and an outline. Nothing of it is written yet. */
export async function writeOutline(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const { settings, pack, connections, coverage, outside } = givenEvidence(body) ?? await foundEvidence(body, stage);
  const context = contextFor(settings, pack);
  stage('Planning the titles and the outline');
  let angles: PrepPiece['angles'];
  const checked = await writeChecked({ request: outlineRequest(settings, pack, []), rules: outlineInstructions(settings, false), read: (raw) => { angles = anglesIn(raw, context.ids); return readOutline(raw, context); }, compare: compareOutline(pack), stage });
  return save(actor, {
    version: 2, format: 'blog', settings, model: currentModel(), harder: settings.harder, hooks: [], drafts: [], spicier: null, could_name: null, points: null, careful: [], ...(angles?.length ? { angles } : {}), pack, coverage, connections, outside,
    ...outcome(checked), ...sorted(checked.value, outcome(checked)),
  }, { action: 'write', settings });
}

/** Changes the outline as Mark asks. What is written stays, also when its section moves; a section that goes takes its text with it. */
export async function changeOutline(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = blogOf(body?.id, body?.revision);
  const note = oneLine(body?.note, 600);
  if (note.length < 3) throw new PrepError('no_change', 'Say what should change.');
  const { settings, pack, blog } = piece;
  const context = contextFor(settings, pack);
  stage('Changing the outline');
  const current = { argument: blog.argument, titles: blog.titles, sections: blog.sections.map(({ id, title, about, words, ids: from, body: text }) => ({ id, title, about, words, ids: from, written: Boolean(text) })), add: blog.add.map(({ id, section, why }) => ({ id, section: blog.sections.findIndex((item) => item.id === section) + 1, why })), checks: blog.checks.map((check) => check.text) };
  const checked = await writeChecked({
    request: outlineRequest(settings, pack, [`CURRENT\n${JSON.stringify(current)}`, `CHANGE\n${note}\nChange only what CHANGE asks for and what has to change with it. Keep everything else word for word. The rules above still hold.`]),
    rules: outlineInstructions(settings, true), read: (raw) => readOutline(raw, context, blog), compare: compareOutline(pack), stage,
  });
  return save(actor, { ...piece, model: currentModel(), ...outcome(checked), ...sorted(checked.value, outcome(checked)) }, { action: 'outline', note, of: piece.revision }, piece.id);
}

/* ------------------------------------------------------------------ *
 * The sections
 * ------------------------------------------------------------------ */

const SECTION_SHAPE = '{"sections":[{"id":"s2","text":"...","tones":[{"tone":"story","how":"..."}]}]}';
const sectionRules = (settings: PrepSettings) => [
  'You write sections of the blog post in OUTLINE, only those named under WRITE. TITLE is its title, ARGUMENT what the whole post argues, and WRITTEN SO FAR holds the sections there are.',
  'text: the section without its heading, in paragraphs of two to four sentences with a blank line between them, about as many words as OUTLINE says.',
  'Each section picks up where the one before it stops. No summary of what was said, no "in this section", no announcement of what comes next; its last sentence may open the question the next one answers.',
  'A fact, a figure or an example comes once in the whole post: none that WRITTEN SO FAR already has, and none that OUTLINE gives to another section.',
  'Build a section on the evidence OUTLINE names for it (built_on). Take another piece only where it does the job better, or where none is named.',
  'A made-up person or scene is told as one ("Picture a trader", "Say you run a small desk"), never as something that happened.',
  toneMarks(settings, 'A section shows at least one of the tones picked.'),
];

export type WrittenSection = { id: string; body: Marked; tones: ToneNote[] };
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/u).map(flat).filter((sentence) => sentence.split(' ').length > 7);

/** Reads written sections out of an answer. `kept`: those of an earlier answer, for one that only brings back what had to be put right. */
export function readSections(raw: any, wanted: string[], blog: Blog, context: Context, kept: Map<string, WrittenSection> = new Map()): Read<WrittenSection[]> {
  const { settings, ids: known } = context;
  const issues: Issue[] = [];
  const rows = list(raw?.sections);
  for (const id of wanted) {
    const row = rows.find((item) => item?.id === id) ?? (rows.length === 1 && wanted.length === 1 ? rows[0] : undefined);
    const plan = blog.sections.find((section) => section.id === id)!;
    const name = sectionName(blog.sections.indexOf(plan));
    if (typeof row?.text !== 'string' || !row.text.trim()) continue;
    const { unknown, ...marked } = readMarked(row.text, known, settings.tones);
    issues.push(...unknownIssue(name, unknown));
    // The heading stands above the section already.
    const [first, ...rest] = marked.text.split('\n');
    const body = flat(first) === flat(plan.title) && rest.length ? moveMarks(marked, rest.join('\n')) : marked;
    kept.set(id, { id, body, tones: notesFor(settings, row.tones) });
  }
  const others = new Map(blog.sections.filter((section) => section.body && !wanted.includes(section.id)).map((section) => [section.id, section.body!.text]));
  const written = wanted.flatMap((id) => {
    const plan = blog.sections.find((section) => section.id === id)!;
    const index = blog.sections.indexOf(plan);
    const name = sectionName(index);
    const found = kept.get(id);
    if (!found) { issues.push(both(`${name} is missing.`)); return []; }
    const { body: { text, cites, marks } } = found;
    const cited = cites.flatMap((cite) => cite.ids);
    issues.push(...postIssues(name, text), ...factIssues(name, text, cited, context));
    if (!cited.length && plan.ids.length) issues.push(both(`${name} cites no evidence.`));
    const length = wordsIn(text);
    if (length > plan.words * 1.6 || length < plan.words * 0.5) issues.push(both(`${name} has ${length} words instead of about ${plan.words}.`, length > plan.words * 2.2 || length < plan.words * 0.3));
    if (settings.tones.length && !marks.length) issues.push(both(`${name} marks no tone.`, false));
    const own = new Set(sentences(text));
    const twice = [...others].find(([, other]) => sentences(other).some((sentence) => own.has(sentence)));
    // By its heading, because the sections may be moved.
    if (twice) issues.push(both(`${name} repeats a sentence of "${blog.sections.find((section) => section.id === twice[0])!.title}".`));
    others.set(id, text);
    return [found];
  });
  return { value: written.length ? written : null, issues };
}

const NUMBER = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

/**
 * Writes sections: one, or with `rest` every one that is not written yet, in one
 * go so that they do not repeat each other. One that is written is written
 * again, as `note` asks. Mark may move sections while this runs, so the texts go
 * into the piece as it is by then.
 */
export async function writeSections(actor: string, body: any, stage: Stage = () => undefined): Promise<PrepPiece> {
  const piece = blogOf(body?.id, body?.revision);
  const { blog, settings, pack } = piece;
  const asked = new Set(list(body?.sections).map(String));
  const wanted = blog.sections.filter((section) => (body?.rest === true ? !section.body : asked.has(section.id)));
  if (!wanted.length) throw new PrepError('nothing_to_write', body?.rest === true ? 'Every section is written already.' : 'That section is not in the outline.', 409);
  const note = oneLine(body?.note, 600);
  const context = contextFor(settings, pack);
  const index = blog.sections.indexOf(wanted[0]);
  stage(wanted.length > 1 ? `Writing the other ${NUMBER[wanted.length] ?? wanted.length} sections` : `Writing section ${index + 1}: ${wanted[0].title}`);
  const names = wanted.map((section) => section.id);
  const again = wanted.filter((section) => section.body);
  const before = blog.sections.filter((section) => section.body && !names.includes(section.id));
  const text = (section: BlogSection) => JSON.stringify({ id: section.id, text: writeMarked(section.body!) });
  const outline = blog.sections.map((section, place) => JSON.stringify({
    id: section.id, place: place + 1, title: section.title, about: section.about, words: section.words, built_on: section.ids,
    state: names.includes(section.id) ? 'write this now' : section.body ? 'written' : 'not written yet',
  }));
  const kept = new Map<string, WrittenSection>();
  const checked = await writeChecked({
    request: requestFor(settings, pack, [
      `TITLE\n${blog.title}`, `ARGUMENT\n${blog.argument}`, `OUTLINE\n${outline.join('\n')}`,
      ...(before.length ? [`WRITTEN SO FAR\n${before.map(text).join('\n')}`] : []),
      ...(again.length ? [`CURRENT\n${again.map(text).join('\n')}`, `CHANGE\n${note ? `${note}\n${KEEP}` : 'Write it again from another side: another way in and other words, on the same evidence.'}`] : note ? [`CHANGE\n${note}`] : []),
      `WRITE\n${names.join(', ')}`,
    ]),
    rules: [...instructionsFor(settings), ...fixedRules(sectionRules(settings), SECTION_SHAPE)],
    read: (raw) => readSections(raw, names, blog, context, kept),
    compare: (written) => compareWithSources(written.map(({ id, body: marked }): NamedText => ({ where: sectionName(blog.sections.findIndex((section) => section.id === id)), text: writeMarked({ ...marked, marks: [] }) })), pack),
    stage,
    again: 'Return the JSON with only the sections that have something to fix, each one in full, with everything in it that was fine word for word as it was.',
  });
  // Warnings name a section by its place in the outline it was written from.
  const marked = sorted({ ...blog, sections: blog.sections.map((section) => { const now = checked.value.find((item) => item.id === section.id); return now ? { ...section, body: now.body, tones: now.tones, edited: undefined } : section; }) }, outcome(checked), new Set(checked.value.map((item) => item.id)));
  const texts = new Map(marked.blog.sections.filter((section) => names.includes(section.id) && section.body).map((section) => [section.id, section]));
  const latest = blogOf(piece.id);
  const sections = latest.blog.sections.map((section) => {
    const now = texts.get(section.id);
    return now ? { ...section, body: now.body, tones: now.tones, warnings: now.warnings, compared: now.compared, mismatches: now.mismatches, edited: undefined } : section;
  });
  return save(actor, { ...latest, model: currentModel(), blog: { ...latest.blog, sections }, fixed: marked.fixed }, { action: 'sections', sections: names, ...(note ? { note } : {}), of: piece.revision }, piece.id);
}

/** Saves a section Mark changed by hand, as a further revision. Its citations and marks stay where their words still are. */
export function editSection(actor: string, body: any): PrepPiece {
  const piece = blogOf(body?.id, body?.revision);
  const section = piece.blog.sections.find((item) => item.id === body?.section);
  if (!section?.body) throw new PrepError('not_found', 'That section is not written yet.', 404);
  const text = String(body?.text ?? '').trim();
  if (!text || text.length > 12_000) throw new PrepError('invalid_text', 'Write something first, up to 12,000 characters.');
  const moved = moveMarks(section.body, text);
  if (moved.text === section.body.text) return piece;
  const name = 'This section';
  // What was found before stays while its words are there; his own words are his.
  const mismatches = stillThere(section.mismatches ?? [], [{ where: section.id, text: moved.text }]);
  const warnings = warningsFrom([...postIssues(name, moved.text), ...factIssues(name, moved.text, moved.cites.flatMap((cite) => cite.ids), contextFor(piece.settings, piece.pack)), ...mismatches.map((item) => mismatchIssue({ ...item, where: name }))]);
  audit(actor, 'prep.edit', piece.id, { section: section.id });
  const sections = piece.blog.sections.map((item) => (item === section ? { ...item, body: moved, warnings, mismatches, compared: false, edited: true } : item));
  return save(actor, { ...piece, blog: { ...piece.blog, sections } }, { action: 'edit', section: section.id, of: piece.revision }, piece.id);
}

/* ------------------------------------------------------------------ *
 * What Mark changes himself, without an AI
 * ------------------------------------------------------------------ */

/**
 * One change to the plan: another title or argument, another order, a section renamed,
 * added or dropped, evidence added to one, a check ticked. It is kept with the
 * revision it was made on, so moving things about does not fill the history;
 * only dropping a section that is written makes a new one, so its text can be
 * found again.
 */
export function arrangeBlog(actor: string, body: any): PrepPiece {
  const piece = blogOf(body?.id);
  const { blog } = piece;
  const find = (id: unknown) => {
    const section = blog.sections.find((item) => item.id === id);
    if (!section) throw new PrepError('not_found', 'That section is no longer in the outline.', 404);
    return section;
  };
  const keep = (next: Partial<Blog>, what: string) => { audit(actor, 'prep.arrange', piece.id, { what }); return updatePiece({ ...piece, blog: { ...blog, ...next } }); };
  if (typeof body?.title === 'string') {
    const title = oneLine(body.title, BLOG_LIMITS.title);
    if (title.length < 3) throw new PrepError('no_title', 'Write a title first.');
    return keep({ title }, 'title');
  }
  if (typeof body?.argument === 'string') {
    const argument = oneLine(body.argument, BLOG_LIMITS.argument);
    if (argument.length < 10) throw new PrepError('no_argument', 'Say in a sentence what the post argues.');
    return keep({ argument }, 'argument');
  }
  if (Array.isArray(body?.order)) {
    const order: unknown[] = body.order;
    // A section that came or went in the meantime is not lost by an older order: it keeps its place at the end.
    const place = (id: string) => { const at = order.indexOf(id); return at < 0 ? order.length : at; };
    return keep({ sections: [...blog.sections].sort((a, b) => place(a.id) - place(b.id)) }, 'order');
  }
  if (body?.section) {
    const section = find(body.section.id);
    const title = body.section.title === undefined ? section.title : oneLine(body.section.title, BLOG_LIMITS.heading);
    const about = body.section.about === undefined ? section.about : oneLine(body.section.about, BLOG_LIMITS.about);
    if (title.length < 2) throw new PrepError('no_title', 'Give the section a heading.');
    const words = Math.min(BLOG_LIMITS.words[1], Math.max(BLOG_LIMITS.words[0], Math.round(Number(body.section.words ?? section.words)) || section.words));
    return keep({ sections: blog.sections.map((item) => (item === section ? { ...item, title, about, words } : item)) }, 'section');
  }
  if (body?.insert) {
    if (blog.sections.length >= BLOG_LIMITS.sections) throw new PrepError('too_many_sections', `There is room for ${BLOG_LIMITS.sections} sections.`);
    const title = oneLine(body.insert.title, BLOG_LIMITS.heading);
    if (title.length < 2) throw new PrepError('no_title', 'Give the section a heading.');
    const section: BlogSection = { id: nextId(blog.sections), title, about: oneLine(body.insert.about, BLOG_LIMITS.about), words: 150, ids: [], body: null, tones: [], warnings: [] };
    const after = blog.sections.findIndex((item) => item.id === body.insert.after);
    const at = after < 0 ? blog.sections.length : after + 1;
    return keep({ sections: [...blog.sections.slice(0, at), section, ...blog.sections.slice(at)] }, 'insert');
  }
  if (body?.remove) {
    const section = find(body.remove);
    if (blog.sections.length < 2) throw new PrepError('last_section', 'A blog post needs at least one section.');
    const next = { sections: blog.sections.filter((item) => item !== section), add: blog.add.filter((item) => item.section !== section.id) };
    if (!section.body) return keep(next, 'remove');
    audit(actor, 'prep.arrange', piece.id, { what: 'remove' });
    return save(actor, { ...piece, blog: { ...blog, ...next } }, { action: 'remove', section: section.id, of: piece.revision }, piece.id);
  }
  if (body?.use) {
    const section = find(body.use.section);
    const [id] = ids([body.use.id], new Set(piece.pack.items.map((item) => item.id)));
    if (!id) throw new PrepError('not_found', 'That claim is not among the evidence of this piece.', 404);
    if (section.ids.length >= BLOG_LIMITS.ids && !section.ids.includes(id)) throw new PrepError('too_much', `A section is built on at most ${BLOG_LIMITS.ids} pieces of evidence.`);
    return keep({ sections: blog.sections.map((item) => (item === section ? { ...item, ids: [...new Set([...item.ids, id])] } : item)), add: blog.add.filter((item) => item.id !== id) }, 'use');
  }
  if (body?.check) {
    const at = Number(body.check.index);
    if (!blog.checks[at]) throw new PrepError('not_found', 'That check is no longer there.', 404);
    return keep({ checks: blog.checks.map((check, index) => (index === at ? { ...check, done: body.check.done === true } : check)) }, 'check');
  }
  throw new PrepError('no_change', 'Say what should change.');
}

/* ------------------------------------------------------------------ *
 * Taking it out
 * ------------------------------------------------------------------ */

/** The page behind a piece of evidence that a reader can open, if there is one. */
const linkOf = (item: PackItem | undefined) => {
  const url = item?.kind === 'web' ? item.fact.url : item?.claim.url;
  return url && /^https?:\/\/[^\s<>"]+$/i.test(url) ? url : null;
};
type Run = { text: string; link: string | null };
/**
 * A section's text with its sources as links on the words they stand behind,
 * the way a blog shows where something is from: up to six words before the
 * citation, from the last comma or full stop at the most. A source without a
 * page of its own leaves no trace.
 */
function linked({ text, cites }: Marked, items: Map<string, PackItem>): Run[] {
  const runs: Run[] = [];
  let from = 0;
  for (const cite of cites) {
    // What comes from outside his research has to be linked, so it goes first.
    const link = [...cite.ids].sort((a, b) => Number(b.startsWith('w')) - Number(a.startsWith('w'))).map((id) => linkOf(items.get(id))).find(Boolean) ?? null;
    if (!link) continue;
    const end = cite.at - (/[.,;:!?)"”’]*$/.exec(text.slice(from, cite.at))?.[0].length ?? 0);
    // A full stop or comma between two digits ends nothing: "$4.9 billion".
    const words = (/(?:(?:[^\s.,;:!?()“”"]|[.,](?=\d))+ ){0,5}(?:[^\s,;:!?()“”"]|,(?=\d))+$/.exec(text.slice(from, end))?.[0] ?? '').replace(/^(?:of|and|or|to|that|by|with|for|in|on|at|as|than|but) (?=\S+ \S)/i, '');
    if (!words) continue;
    runs.push({ text: text.slice(from, end - words.length), link: null }, { text: words, link });
    from = end;
  }
  return [...runs, { text: text.slice(from), link: null }].filter((run) => run.text);
}
/** Signs that mean something in Markdown stay signs, also at the start of a line, where a number with a full stop would make a list. */
const forMarkdown = (text: string) => text.replace(/[\\`*_<]/g, '\\$&').replace(/^(#{1,6} |> |[-+] )/gm, '\\$1').replace(/^(\d+)([.)] )/gm, '$1\\$2');
const forHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The post to paste elsewhere: as Markdown with its title, and formatted without it, for an editor that keeps the title in a field of its own. Sections that are not written are left out. */
export function blogCopy(piece: Pick<PrepPiece, 'blog' | 'pack'>): { markdown: string; html: string; words: number } {
  const blog = piece.blog;
  if (!blog) throw new PrepError('no_blog', 'That piece is not a blog post.', 409);
  const items = new Map(piece.pack.items.map((item) => [item.id, item]));
  const written = blog.sections.filter((section) => section.body);
  const join = (runs: Run[], write: (run: Run) => string) => runs.map(write).join('');
  const markdown = [`# ${forMarkdown(blog.title)}`, ...written.flatMap((section) => [`## ${forMarkdown(section.title)}`, join(linked(section.body!, items), ({ text, link }) => (link ? `[${forMarkdown(text)}](${link.replace(/\(/g, '%28').replace(/\)/g, '%29')})` : forMarkdown(text)))])].join('\n\n');
  const html = written.map((section) => `<h2>${forHtml(section.title)}</h2>${join(linked(section.body!, items), ({ text, link }) => (link ? `<a href="${forHtml(link)}">${forHtml(text)}</a>` : forHtml(text))).split(/\n{2,}/).map((paragraph) => `<p>${paragraph.replace(/\n/g, '<br>')}</p>`).join('')}`).join('');
  return { markdown, html, words: written.reduce((sum, section) => sum + wordsIn(section.body!.text), 0) };
}
export const blogText = (id: string, revision?: unknown) => blogCopy(blogOf(id, revision));
