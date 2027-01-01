/**
 * What an Explore answer holds to: its limits, and how Mark wants his questions
 * answered (29 December 2026). He can change that text in Control center.
 */
export class ExploreError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export const EXPLORE = {
  question: 500, passage: 700, name: 60, stops: 150,
  /** Topics and words picked to look in; claims read: those a question brings along, those of the topics, those found by their words. */
  topics: 14, words: 12, first: 45, perTopic: 10, fromTopics: 90, search: 40,
  /** Facts one web search may bring back, and how often it may look. */
  web: { facts: 12, searches: 8 },
  parts: 6, lines: 4, columns: 4, groups: 5, rows: 8, next: 5, names: 8, path: 8,
};

/** What a group in a table stands for: gaining, losing, gone, or deciding right now. */
export const GROUP_TONES = ['up', 'down', 'out', 'now'] as const;
export type GroupTone = (typeof GROUP_TONES)[number];

export const DEFAULT_EXPLORE_INSTRUCTION = [
  'Answering: The way a colleague who has read everything would tell me over coffee. First the answer, then what it rests on. Everyday words and short, whole sentences. I know crypto, so skip what a stablecoin or a perp is; say in a few words what a less common term means and who a person is, the first time only.',
  'Everything I asked: When my question has several parts, each part gets its answer, in my order. When my sources do not have something, say so plainly.',
  'Headings: A heading says something ("The airlines lost the fight over points"), never just "Background" or "Key players". Read one after the other, the headings already give the answer.',
  'Who says it: What happened, what a law says and what a product does is a plain fact, with its date where that matters, and not something somebody mentioned on a show: "Calder\'s bill lets shops issue coins", never "Jim said that Calder\'s bill lets shops issue coins". A view, a forecast or an accusation comes with the full name of the person who holds it. Someone my sources only call Jim is a host or a guest of the show he said it on. When two people disagree, put them next to each other and say what they disagree about.',
  'People, companies, choices: When I ask who or which ones, or want things compared, give me a table I can scan, sorted by what decides the question, such as who is gaining power and who is losing it. Only the ones that matter, the most important first.',
  'Questions to go on with: The ones a curious person would ask next, concrete enough to click: what is behind it, who pays for it, who says the opposite, where it has happened before, what it means for one kind of company. One of them may lead somewhere I would not expect. Never "What are the implications?".',
  'Length: No introduction, no summary at the end, and nothing said twice. I can always ask on.',
].join('\n\n');
