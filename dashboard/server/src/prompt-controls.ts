import { createHash } from 'node:crypto';
import { all, audit, db, one } from './db.js';
import { DEFAULT_EXPLORE_INSTRUCTION } from './explore-settings.js';
import { DEFAULT_PREP_INSTRUCTION, DEFAULT_PREP_TONES, missingEntries } from './prep-settings.js';
import { DEFAULT_TIMELINE_INSTRUCTION } from './timeline-events.js';
import { DEFAULT_ANALYSIS_INSTRUCTION } from './topic-analysis.js';
import { DEFAULT_TOPICS_INSTRUCTION, groupWaitingClaims, previewTopicsV2, rebuildTopicsV2, type Progress } from './topic-organization.js';

export const PROMPT_PAGE_IDS = ['topics', 'analysis', 'timeline', 'explore', 'prep', 'prep_tones', 'haseeb', 'tarun'] as const;
export type PromptPageId = (typeof PROMPT_PAGE_IDS)[number];

type PromptDefinition = {
  id: PromptPageId;
  label: string;
  purpose: string;
  instructions: string;
  application: string;
};

const DEFINITIONS: PromptDefinition[] = [
  {
    id: 'topics',
    label: 'Topics',
    purpose: 'Controls how claims are grouped into topics and how topic titles and context lines are written.',
    application: 'New claims are filed with this instruction as sources finish processing. Preview it on a sample, then rebuild Topics to apply it to everything.',
    instructions: DEFAULT_TOPICS_INSTRUCTION,
  },
  {
    id: 'analysis',
    label: 'Topic analysis',
    purpose: 'Controls how Hermes writes each topic\'s analysis page: the argument in outline, key quotes, what it means, what is contested, what to watch, and connections to other topics.',
    application: 'Saved changes apply to the next analysis pages written. Write five samples first, then the rest; pages already written keep the instruction they were written with until they are rewritten.',
    instructions: DEFAULT_ANALYSIS_INSTRUCTION,
  },
  {
    id: 'timeline',
    label: 'Timeline',
    purpose: 'Controls which events the site takes from your sources for the Timeline, and what goes together in one entry.',
    application: 'Saved changes apply to the next sources read; sources read before can be read again. The site always checks every date against the words of the source, whatever is written here.',
    instructions: DEFAULT_TIMELINE_INSTRUCTION,
  },
  {
    id: 'explore',
    label: 'Explore',
    purpose: 'How your questions on the Explore page are answered: what comes first, how much, when it is a table, and what kind of questions to go on with.',
    application: 'Saved changes apply to the next question you ask or open. The site always checks figures, names and citations against your sources, whatever is written here.',
    instructions: DEFAULT_EXPLORE_INSTRUCTION,
  },
  {
    id: 'prep',
    label: 'Prep',
    purpose: 'Your voice, how your question is answered, what makes a post and a first line good, and the rules for blog posts and talking points on the Prep page.',
    application: 'Saved changes apply to the next post, blog post or set of talking points. The site always checks lengths, figures and names against the evidence, whatever is written here.',
    instructions: DEFAULT_PREP_INSTRUCTION,
  },
  {
    id: 'prep_tones',
    label: 'Prep tones and goals',
    purpose: 'What each tone and each goal on the Prep page asks for. Only the ones you pick are sent.',
    application: 'Saved changes apply to the next draft. Keep each name at the start of its own line with a colon, such as "Spicy:".',
    instructions: DEFAULT_PREP_TONES,
  },
  {
    id: 'haseeb',
    label: 'Haseeb bot',
    purpose: 'Controls the editorial lens used with Haseeb creator reference material.',
    application: 'Saved changes apply to the next Haseeb draft or revision.',
    instructions: 'Write with a direct, analytical, mechanism-first lens. Correct lazy consensus when the evidence supports it. Make each output feel native to its selected format and stop when the argument is complete. Use creator reference material for supported expression and framing, never for invented opinions or personal details.',
  },
  {
    id: 'tarun',
    label: 'Tarun bot',
    purpose: 'Controls the editorial lens used with Tarun creator reference material.',
    application: 'Saved changes apply to the next Tarun draft or revision.',
    instructions: 'Write with a calm, first-principles lens. Make incentives, power, legitimacy, constraints, and value capture explicit. Make each output feel native to its selected format and stop when the argument is complete. Use creator reference material for supported expression and framing, never for invented opinions or personal details.',
  },
];

/**
 * What a page's default was before, as the SHA-256 of the text. "Restore
 * default" keeps a copy of the default of that day. A copy that nobody changed
 * since is no choice of Mark's, so it follows the default of today instead of
 * holding on to rules the page no longer works by.
 */
const EARLIER_DEFAULTS: Partial<Record<PromptPageId, readonly string[]>> = {
  prep: [
    '4295c7c6c0ed5192f5d0cfb182a731bc6c4b9bc26052f8bb52fee1f8f939df8b', // 26 December 2026
    'cb3a8455a47c1c861f4fafb25e8dd45cdafb0d171be005bb78e9295c0839d38d', // 27 December 2026
    '9adcd911154dc0b750eb8a88179469d03c4661ca46ec13892ce7b0691df2ee67', // 28 December 2026
  ],
};
const isEarlierDefault = (id: PromptPageId, instructions: string) => EARLIER_DEFAULTS[id]?.includes(createHash('sha256').update(instructions).digest('hex')) === true;

const MIN_LENGTH = 80;
const MAX_LENGTH = 4_000;

type SettingRow = {
  page_id: string;
  instructions: string;
  revision: number;
  updated_at: string;
  updated_by: string;
};

export class PromptControlError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

function definition(pageId: string) {
  const item = DEFINITIONS.find((candidate) => candidate.id === pageId);
  if (!item) throw new PromptControlError('unknown_page', 'That page does not have a prompt control.', 404);
  return item;
}

function setting(pageId: string) {
  return one<SettingRow>('SELECT * FROM prompt_settings WHERE page_id = ?', pageId);
}

function publicControl(item: PromptDefinition) {
  const saved = setting(item.id);
  const instructions = !saved || isEarlierDefault(item.id, saved.instructions) ? item.instructions : saved.instructions;
  return {
    id: item.id,
    label: item.label,
    purpose: item.purpose,
    application: item.application,
    instructions,
    default_instructions: item.instructions,
    customized: instructions !== item.instructions,
    revision: saved?.revision ?? 0,
    updated_at: saved?.updated_at ?? null,
    updated_by: saved?.updated_by ?? null,
  };
}

export function listPromptControls() {
  return DEFINITIONS.map(publicControl);
}

export function getPromptControl(pageId: string) {
  return publicControl(definition(pageId));
}

export function getPageInstructions(pageId: PromptPageId) {
  return getPromptControl(pageId).instructions;
}

export function promptHistory(pageId: string, limit = 30) {
  definition(pageId);
  const safeLimit = Math.max(1, Math.min(Number(limit) || 30, 100));
  return all(
    `SELECT page_id, revision, instructions, actor, action, created_at
       FROM prompt_revisions WHERE page_id = ? ORDER BY revision DESC LIMIT ?`,
    pageId,
    safeLimit,
  );
}

function cleanInstructions(value: unknown) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function validateInstructions(pageId: string, value: unknown) {
  definition(pageId);
  const instructions = cleanInstructions(value);
  if (instructions.length < MIN_LENGTH) {
    throw new PromptControlError('instructions_too_short', `Use at least ${MIN_LENGTH} characters so the instruction is specific enough.`);
  }
  if (instructions.length > MAX_LENGTH) {
    throw new PromptControlError('instructions_too_long', `Keep the instruction under ${MAX_LENGTH} characters.`);
  }
  // Prep looks each tone and goal up by its name, so one without text would silently fall back to the default.
  const missing = pageId === 'prep_tones' ? missingEntries(instructions) : [];
  if (missing.length) throw new PromptControlError('entries_missing', `Keep every name at the start of its own line, followed by a colon and what it asks for. Missing: ${missing.join(', ')}.`);
  return instructions;
}

function writePrompt(pageId: string, instructions: string, actor: string, action: 'save' | 'restore') {
  const now = new Date().toISOString();
  return db.transaction(() => {
    const current = setting(pageId);
    const revision = (current?.revision ?? 0) + 1;
    db.prepare(
      `INSERT INTO prompt_settings (page_id, instructions, revision, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(page_id) DO UPDATE SET
         instructions=excluded.instructions,
         revision=excluded.revision,
         updated_at=excluded.updated_at,
         updated_by=excluded.updated_by`,
    ).run(pageId, instructions, revision, now, actor);
    db.prepare(
      `INSERT INTO prompt_revisions (page_id, revision, instructions, actor, action, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(pageId, revision, instructions, actor, action, now);
    audit(actor, `prompt.${action}`, pageId, { revision });
    return getPromptControl(pageId);
  })();
}

export function savePromptControl(pageId: string, value: unknown, actor: string) {
  return writePrompt(pageId, validateInstructions(pageId, value), actor, 'save');
}

export function restorePromptControl(pageId: string, actor: string) {
  return writePrompt(pageId, definition(pageId).instructions, actor, 'restore');
}

export type TopicOrganizationItem = {
  key: string;
  title: string;
  description: string;
  event_ids: string[];
  tags: string[];
};

export type TopicOrganization = {
  version: 1;
  generated_at: string;
  generated_by: string;
  prompt_revision: number;
  topics: TopicOrganizationItem[];
};

export function activeTopicOrganization(): TopicOrganization | null {
  const row = one<{ value: string }>("SELECT value FROM generation_meta WHERE key='topics.organization.v1'");
  if (!row?.value) return null;
  try {
    const value = JSON.parse(row.value) as TopicOrganization;
    return value?.version === 1 && Array.isArray(value.topics) ? value : null;
  } catch {
    return null;
  }
}

const cleanText = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const incompleteTitleEnding = /\b(?:a|an|and|as|at|by|for|from|in|of|on|or|the|to|with)$/i;

/** Validates the earlier event-level organization, which remains readable until the first new rebuild. */
export function validateTopicOrganization(raw: any, validEventIds: Set<string>) {
  const rows = Array.isArray(raw?.topics) ? raw.topics : [];
  const issues: string[] = [];
  const minimum = Math.min(6, Math.max(1, Math.floor(validEventIds.size / 2)));
  if (rows.length < minimum || rows.length > 24) issues.push(`Return ${minimum} to 24 focused topics.`);
  const titles = new Set<string>();
  const topics = rows.map((row: any, index: number) => {
    const title = cleanText(row?.title);
    const description = cleanText(row?.description);
    const eventIds = Array.isArray(row?.event_ids)
      ? [...new Set<string>(row.event_ids.map((id: unknown) => cleanText(id).slice(0, 120)).filter(Boolean))]
      : [];
    if (title.length < 12) issues.push(`Topic ${index + 1} needs a specific title.`);
    if (title.length > 96) issues.push(`Topic ${index + 1} title must be 96 characters or fewer.`);
    if (title.split(/\s+/).filter(Boolean).length > 16) issues.push(`Topic ${index + 1} title must use 16 words or fewer.`);
    if (incompleteTitleEnding.test(title)) issues.push(`Topic ${index + 1} title ends with an incomplete phrase.`);
    if (/(?:\*\*|__|```|^#{1,6}\s)/.test(title)) issues.push(`Topic ${index + 1} title must be plain text.`);
    if (titles.has(title.toLowerCase())) issues.push(`Topic ${index + 1} duplicates another title.`);
    titles.add(title.toLowerCase());
    if (description.length < 40) issues.push(`Topic ${index + 1} needs a useful description.`);
    if (description.length > 420) issues.push(`Topic ${index + 1} description must be 420 characters or fewer.`);
    if (eventIds.length < 2 || eventIds.length > 12) issues.push(`Topic ${index + 1} must connect 2 to 12 evidence records.`);
    if (eventIds.some((id) => !validEventIds.has(id))) issues.push(`Topic ${index + 1} references unknown evidence.`);
    return { title, description, event_ids: eventIds };
  });
  if (issues.length) throw new PromptControlError('invalid_topics', `The new organization was not saved. ${issues.slice(0, 4).join(' ')}`, 503);
  return topics;
}

/**
 * Rebuilds Topics with thirteen categories and claim-level grouping. Kept here
 * so the background job and its tests have one stable entry point.
 */
export async function rebuildTopics(actor: string, onProgress?: (progress: Progress) => void) {
  const control = getPromptControl('topics');
  return rebuildTopicsV2(actor, control.instructions, control.revision, onProgress);
}

export async function previewTopics(actor: string, onProgress?: (progress: Progress) => void) {
  return previewTopicsV2(actor, getPromptControl('topics').instructions, onProgress);
}

export async function groupWaitingTopics(actor: string, onProgress?: (progress: Progress) => void) {
  return groupWaitingClaims(actor, getPromptControl('topics').instructions, onProgress);
}
