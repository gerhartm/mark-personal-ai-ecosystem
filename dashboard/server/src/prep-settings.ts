/**
 * What Mark can choose on the Prep page, and the instructions behind each
 * choice (design and wording agreed with Mark on 16 December 2026, built on
 * 26 December 2026).
 *
 * The page gets its choices from here, so a tone or a format is named in one
 * place. The instructions themselves are only the defaults: the voice and how a
 * piece is written are the Prep page's instruction in Control center, the tones
 * and goals are the page next to it, and Mark can change both without a release.
 *
 * Since 29 December 2026 a post starts with the answer to Mark's question. Until
 * then he picked openers and a harder version of the question before anything was
 * written, and got four hook versions with two test drafts: the drafts followed
 * the harder question and left his own one unanswered.
 */
import { randomUUID } from 'node:crypto';
import { audit, one, run } from './db.js';

export class PrepError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export const PREP_FORMATS = [
  { id: 'x', label: 'X post', note: 'First the answer to your question, then two posts built on it. Each stays under 280 characters and comes with other first lines to choose from.', takes: 'one to two minutes' },
  { id: 'thread', label: 'X thread', note: 'First the answer to your question, then one thread of 5 to 7 posts that carries it, with other first lines to choose from.', takes: 'one to two minutes' },
  { id: 'linkedin', label: 'LinkedIn post', note: 'First the answer to your question, then two posts built on it. Each has up to 1,300 characters and comes with other first lines to choose from.', takes: 'one to two minutes' },
  { id: 'points', label: 'Talking points', note: 'An opener, 3 to 5 points with evidence, answers to pushback, questions to ask, and a close.', takes: 'one to two minutes' },
  { id: 'blog', label: 'Blog post', note: 'Three titles and an outline first. Then the sections, one at a time or all at once, each built on its own evidence.', takes: 'under a minute' },
] as const;
export type PrepFormat = (typeof PREP_FORMATS)[number]['id'];
/** The formats that are posts: an answer, and drafts built on it. */
export type PostFormat = Exclude<PrepFormat, 'points' | 'blog'>;
/** How many drafts come with the answer. */
export const PREP_DRAFTS: Record<PostFormat, number> = { x: 2, thread: 1, linkedin: 2 };

/** How long a blog post gets, and in how many sections. */
export const PREP_LENGTHS = [
  { id: 'short', label: 'About 600 words', words: 600, sections: [3, 4] },
  { id: 'medium', label: 'About 1,200 words', words: 1_200, sections: [5, 6] },
  { id: 'long', label: 'About 1,800 words', words: 1_800, sections: [6, 8] },
] as const;
export type PrepLength = (typeof PREP_LENGTHS)[number]['id'];
/** The titles a blog post comes with, each from another side. */
export const BLOG_TITLES = [
  { id: 'flip', label: 'A contrast' },
  { id: 'hard', label: 'The problem, then the answer' },
  { id: 'number', label: 'Number first' },
] as const;
export type BlogTitle = (typeof BLOG_TITLES)[number]['id'];

export const PREP_AUDIENCES = [
  { id: 'payments', label: 'Payments and fintech operators' },
  { id: 'investors', label: 'Crypto-native investors' },
  { id: 'institutions', label: 'TradFi and institutions' },
  { id: 'builders', label: 'Founders and builders' },
  { id: 'hiring', label: 'Hiring managers' },
] as const;
export type PrepAudience = (typeof PREP_AUDIENCES)[number]['id'];

export const PREP_TONES = [
  { id: 'spicy', label: 'Spicy', how: 'takes a side, names the uncomfortable trade-off, and calls out people and companies by name when the evidence backs it.' },
  { id: 'sharp', label: 'Sharp', how: 'short sentences, confident, no hedging words.' },
  { id: 'neutral', label: 'Neutral', how: 'lays out both sides and lets the reader decide.' },
  { id: 'serious', label: 'Serious', how: 'lets the numbers and sources carry the weight.' },
  { id: 'wry', label: 'Wry', how: 'one dry line about an irony in the facts.' },
  { id: 'playful', label: 'Playful', how: 'a light, self-aware joke or two; the facts stay exact.' },
  { id: 'story', label: 'Story', how: 'opens with a scene or a moment, then the point.' },
  { id: 'teacher', label: 'Teacher', how: 'explains the mechanism step by step for newcomers.' },
] as const;
export type PrepTone = (typeof PREP_TONES)[number]['id'];
/** Tones that work against each other; picking one drops the other. */
export const TONE_CLASH: Partial<Record<PrepTone, PrepTone>> = { spicy: 'neutral', neutral: 'spicy', serious: 'playful', playful: 'serious' };

export const PREP_GOALS = [
  { id: 'conversation', label: 'Start a conversation' },
  { id: 'expertise', label: 'Show expertise' },
  { id: 'persuade', label: 'Persuade' },
  { id: 'noticed', label: 'Get noticed' },
] as const;
export type PrepGoal = (typeof PREP_GOALS)[number]['id'];

/** The names of the drafts from before 29 December 2026, by the hook version each was built on; newer ones are p1, p2 ... in the order they were written. */
export const EARLIER_DRAFTS: Readonly<Record<string, string>> = { hard: 'Test A', flip: 'Test B', number: 'Test C', plain: 'Test D' };

export const PREP_LIMITS = { question: 500, note: 200, tones: 2, post: 280, linkedin: 1_300, thread: [5, 7] as const, points: [3, 5] as const, parts: [2, 8] as const, openings: 3, deeper: 5, story: 12, drafts: 5, presets: 12, presetName: 40 };

/* ------------------------------------------------------------------ *
 * The instructions behind them
 * ------------------------------------------------------------------ */

/** What makes a post good was worked out on 27 December 2026 against the live site; the answer and the openings came on 29 December, when Mark's hook ladder moved from a table on the page into the first lines he can pick from. */
export const DEFAULT_PREP_INSTRUCTION = [
  'Voice: Sophisticated but conversational; well read, never stiff or MBA-speak.',
  "Facts: Only from the claims. What comes from outside Mark's research is marked as outside. Never stretch a claim, and never make up a quote.",
  'Two tones: The first sets the structure, the second the texture.',
  'Answer: Comes before any post. After reading it Mark knows what he asked, without opening a source. Everyday words, whole sentences, and for each person or company who that is.',
  'Posts: One post makes one argument from the answer, the way Mark would tell a smart friend over coffee what he just worked out. A short post has room for one fact, two at most, and the fact is a number, a date or something a named company or person did. Leave out the rest, however good, and every caveat the argument does not need. Each sentence follows from the one before, so that in a row they tell one small story: the tension, the answer, the proof, what it means for the reader, the close. Nothing that only makes sense with the source open. Say who a person is and what a product is the first time ("Ada Cole, who runs payments at Orlo", "USDH, Hyperliquid\'s own dollar"), or leave the name out.',
  [
    'Openings: The first line earns the second. What works, each sharper than the one before:',
    '1 The number that shows how big this is or what it costs, never a minor detail.',
    '2 The usual view turned around: what most people in this audience really think, said outright, then what is true.',
    '3 The hard question: the toughest version of the situation, asked as "Is it possible...?" in at most 20 words, and answered outright in the next line.',
    '4 A promise that the very next line keeps: "Nobody tells you this", "I bet you didn\'t know this", "This will cost you money".',
    'Never write "I shouldn\'t be saying this", and never add a line about Mark\'s credentials.',
  ].join('\n'),
  [
    'Posts: Two examples of the form, invented and about something else. / is a new line, // a blank line.',
    'Is it possible to pay a driver in Lagos on a Sunday night? // By bank, no. The transfer sits until Monday, and so does the driver. // Orlo already pays 4,000 drivers every Sunday in stablecoins. The rail stopped being the hard part. // Who at your company is allowed to say yes to it?',
    'Most people think airlines sell seats. They sell points. // Banks paid Meridian $5.6 billion for miles last year, more than it earned from flying. The planes are the marketing. // What is your company really selling?',
  ].join('\n'),
  'Talking points: Made to be said out loud to one person. Open with the news and what is interesting about it for them, in about 15 seconds. Each point is one sentence to say, then what backs it up, then why it matters to them. Take the pushback they are most likely to raise, and answer it by first granting what is true.',
  'Blog post: One story for one reader. Open on a moment, a figure or a choice the reader can see, never on a definition or a look back. Each section answers the question the one before it left open: what happened, why it matters, how it works, who already does something about it, what could go wrong, what to watch. Leave out what this story does not need.',
  'Blog post: A heading says something ("Why bank hours break a 24/7 market"), never just "Introduction" or "Conclusion". A paragraph has two to four sentences and makes one point. Explain a term in half a sentence where it first comes up. The last section says what to watch or decide next and never sums up what was said.',
].join('\n\n');

export const DEFAULT_PREP_TONES = [
  "Spicy: Take a clear side in the first or last line and name the trade-off most people avoid saying. Call out people and companies by name when the evidence warrants it: aim at what they said or did, and cite it. Don't claim motives or wrongdoing the sources don't show. Mark the lines that take the side.",
  'Sharp: Short declarative sentences, one idea each. Cut hedges (might, arguably, it seems) unless the evidence is genuinely uncertain, and cut adjectives that add nothing. Stop when the point lands. Mark the sentence that carries the main claim.',
  "Neutral: Give the strongest version of each side from the evidence, in similar space. Don't pick a winner; end with what would settle it. Mark the sentences that state each side.",
  'Serious: Lead with the figure or finding and say who it comes from. Plain words; no jokes, rhetorical questions or exclamation marks. Mark the sentences that are pure sourced fact.',
  'Wry: One understated, dry line about an irony in the facts, never aimed at a person or group. No puns or emoji. If it needs explaining, cut it. Mark the wry line.',
  'Playful: One or two light, self-aware jokes about the situation, the industry, a company or yourself, set up by the facts. The facts stay exact and the joke never replaces the point. No puns or emoji. Mark the jokes.',
  'Story: Open on a specific moment or scene in one or two sentences, then make the point and tie it to the evidence. An invented scene is flagged as an illustration, never presented as fact. Mark the scene.',
  'Teacher: Explain the mechanism step by step for a smart reader who is new to it. Define each term in plain words the first time it appears, and use one concrete example. Mark each definition.',
  'Start a conversation: Take a position people can agree or disagree with, and end with one specific question to this audience (never "Thoughts?").',
  "Show expertise: Show the mechanism others miss: how it works, the exact numbers, and one implication that isn't obvious. End on the insight, not a question.",
  "Persuade: Make one claim early, back it with the two strongest pieces of evidence, answer the likeliest objection from the topic's counterpoints, and end with what the reader should believe or do.",
  'Get noticed: Make the first line stop the scroll with a surprising number or a sharp contrast in the first ten words. The post must make sense on its own when shared. Never claim more than the evidence supports to get reach.',
].join('\n\n');

const ENTRY_LABELS = [...PREP_TONES, ...PREP_GOALS].map((item) => item.label as string);
const ENTRY = new RegExp(`^\\s*(${ENTRY_LABELS.join('|')})\\s*:\\s*(.*)$`, 'i');

/** The tones and goals page, entry by entry: "Spicy: …" up to the line where the next name starts. */
export function readEntries(text: string) {
  const entries = new Map<string, string>();
  let current = '';
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const start = ENTRY.exec(line);
    if (start) {
      current = ENTRY_LABELS.find((label) => label.toLowerCase() === start[1].toLowerCase())!;
      entries.set(current, start[2].trim());
    } else if (current) {
      entries.set(current, `${entries.get(current)}\n${line}`.trim());
    }
  }
  return entries;
}

/** The names on the tones and goals page that have no text, so a save that would lose one can be refused. */
export function missingEntries(text: string) {
  const entries = readEntries(text);
  return ENTRY_LABELS.filter((label) => !entries.get(label));
}

/** What one tone or goal asks for: Mark's text, or the default when his page does not have it. */
export function entryFor(label: string, text: string) {
  return readEntries(text).get(label) || readEntries(DEFAULT_PREP_TONES).get(label)!;
}

/** The voice as the page shows it: what follows "Voice:" in the instruction, or its first line. */
export function voiceLine(instruction: string) {
  const line = /^\s*voice\s*:\s*(.+)$/im.exec(instruction)?.[1] ?? instruction.trim().split('\n')[0] ?? '';
  return line.trim().slice(0, 300);
}

/* ------------------------------------------------------------------ *
 * One request
 * ------------------------------------------------------------------ */

export type PrepSettings = {
  question: string;
  /** The topic page it was started from, whose claims are always looked at. */
  topic: string | null;
  format: PrepFormat;
  audience: PrepAudience | null;
  audience_note: string;
  /** In the order picked: the first sets the structure, the second the texture. */
  tones: PrepTone[];
  goal: PrepGoal;
  /** Only a blog post has one. */
  length?: PrepLength;
  /** The Explore trail it comes from, with what Mark worked out on it, one step after the other. */
  trail?: { id: string; name: string; story: string[] };
  /** A harder version of the question and the openers picked for it, on pieces from before 29 December 2026. */
  harder?: string;
  openers?: string[];
};

const text = (value: unknown, limit: number) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, limit);
const known = <T extends { id: string }>(list: readonly T[], value: unknown): T | undefined => list.find((item) => item.id === value);
const picks = <T extends { id: string }>(list: readonly T[], value: unknown) =>
  [...new Set(Array.isArray(value) ? value : [])].map((id) => known(list, id)?.id).filter((id): id is T['id'] => Boolean(id));

/** The choices without the question: what a preset keeps. */
function choices(value: any): Omit<PrepSettings, 'question' | 'topic' | 'trail' | 'harder' | 'openers'> {
  const format = known(PREP_FORMATS, value?.format);
  if (!format) throw new PrepError('invalid_format', 'Choose what you are making.');
  const goal = known(PREP_GOALS, value?.goal);
  if (!goal) throw new PrepError('invalid_goal', 'Choose a goal.');
  const tones = picks(PREP_TONES, value?.tones);
  if (tones.length > PREP_LIMITS.tones) throw new PrepError('too_many_tones', 'Pick up to two tones.');
  if (tones.length === 2 && TONE_CLASH[tones[0]] === tones[1]) {
    throw new PrepError('tones_clash', `${tones.map((id) => known(PREP_TONES, id)!.label).join(' and ')} don't mix. Pick another pair.`);
  }
  return {
    format: format.id, audience: known(PREP_AUDIENCES, value?.audience)?.id ?? null, audience_note: text(value?.audience_note, PREP_LIMITS.note),
    tones, goal: goal.id,
    ...(format.id === 'blog' ? { length: known(PREP_LENGTHS, value?.length)?.id ?? 'medium' } : {}),
  };
}

/** What came along from an Explore trail, if anything did. */
function trailOf(value: any): Pick<PrepSettings, 'trail'> {
  const story = (Array.isArray(value?.story) ? value.story : []).map((step: unknown) => text(step, 240)).filter(Boolean).slice(0, PREP_LIMITS.story);
  return story.length ? { trail: { id: text(value.id, 24), name: text(value.name, 60), story } } : {};
}
/** Checks what the page sends; an unknown choice is refused, not guessed. */
export function prepSettings(value: any): PrepSettings {
  const question = text(value?.question, PREP_LIMITS.question);
  if (question.length < 3) throw new PrepError('no_question', 'Write a question or a topic first.');
  return { question, topic: text(value?.topic, 120) || null, ...choices(value), ...trailOf(value?.trail) };
}

/** Who it is for, in words: the group, Mark's own description, or both. */
export function audienceText(settings: Pick<PrepSettings, 'audience' | 'audience_note'>) {
  const group = known(PREP_AUDIENCES, settings.audience)?.label ?? '';
  return [group, settings.audience_note].filter(Boolean).join('. ') || 'People who follow crypto and payments';
}

/* ------------------------------------------------------------------ *
 * Presets
 * ------------------------------------------------------------------ */

export type PrepPreset = { id: string; name: string; settings: Omit<PrepSettings, 'question' | 'topic' | 'trail' | 'harder' | 'openers'> };
const PRESETS_KEY = 'prep.presets';

export function prepPresets(): PrepPreset[] {
  try {
    const saved = JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key=?', PRESETS_KEY)?.value ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function savePresets(actor: string, action: string, before: PrepPreset[], after: PrepPreset[]) {
  run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', PRESETS_KEY, JSON.stringify(after));
  audit(actor, action, PRESETS_KEY, { before: before.map((preset) => preset.name), after: after.map((preset) => preset.name) });
  return after;
}

/** Keeps a set of choices under a name; the same name replaces the earlier one. */
export function savePreset(actor: string, value: any) {
  const name = text(value?.name, PREP_LIMITS.presetName);
  if (name.length < 2) throw new PrepError('no_name', 'Give the preset a name.');
  const settings = choices(value?.settings);
  const before = prepPresets();
  const same = before.find((preset) => preset.name.toLowerCase() === name.toLowerCase());
  if (!same && before.length >= PREP_LIMITS.presets) throw new PrepError('too_many_presets', `There is room for ${PREP_LIMITS.presets} presets. Delete one first.`);
  const preset = { id: same?.id ?? randomUUID(), name, settings };
  return savePresets(actor, 'prep.preset.save', before, same ? before.map((item) => (item.id === same.id ? preset : item)) : [...before, preset]);
}

export function deletePreset(actor: string, id: string) {
  const before = prepPresets();
  if (!before.some((preset) => preset.id === id)) throw new PrepError('not_found', 'That preset is already gone.', 404);
  return savePresets(actor, 'prep.preset.delete', before, before.filter((preset) => preset.id !== id));
}
