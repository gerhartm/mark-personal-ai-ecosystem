import { readFileSync } from 'node:fs';
import { audit, one, run } from './db.js';
import { generateWithHermes, type HermesGenerationOptions } from './hermes-client.js';

/**
 * Where the site's AI jobs run.
 *
 * Hermes was the central brain and answered everything, but its one-shot calls
 * end any answer that shows no progress for 60 seconds, which a reasoning model
 * working on a large request often needs, and it cannot pick a model per job.
 * Claim extraction, topic sorting, analysis pages, the Haseeb and Tarun bots,
 * Ask, Explore and Prep can therefore go straight to OpenAI instead: the request runs in
 * OpenAI's background mode and the site checks back until it is done, with no
 * 60-second limit. Each job's route, model and reasoning level are chosen in Control
 * Center. Without an OpenAI key every job goes through Hermes, and a failed
 * direct call is reported, never quietly sent elsewhere.
 */
/** Why an AI call (through Hermes or OpenAI) produced no answer. Only these fixed descriptions are shown; provider messages never are. */
export type HermesFailure = 'timeout' | 'empty' | 'quota' | 'rate_limit' | 'auth' | 'connection' | 'error';
const FAILURE_TEXT: Record<HermesFailure, string> = {
  timeout: 'The AI took longer than the time limit to answer.',
  empty: 'The AI returned an empty answer, which usually means the request was too large.',
  quota: 'The AI provider reported that the account is out of credits.',
  rate_limit: 'The AI provider reported a rate limit.',
  auth: 'The AI provider refused the API key.',
  connection: 'The AI service could not be reached.',
  error: 'The AI service returned an error.',
};
export const failureText = (failure: HermesFailure | null | undefined) => (failure ? FAILURE_TEXT[failure] : '');

export function classifyHermesFailure(error: unknown): HermesFailure {
  const text = error instanceof Error ? error.message : String(error ?? '');
  if (/timeout|timed out/i.test(text)) return 'timeout';
  // Hermes ends a streamed answer that shows no progress for 60 seconds ("stalled", "produced no
  // output"), and the cut-off also breaks a call running beside it ("Broken pipe"). Hermes then falls
  // back to its main model, which rejects the task's reasoning setting; that 400 is what arrives here.
  // All of these mean the answer took too long.
  if (/stalled|produced no output|no-progress|broken pipe|unknown parameter: 'reasoning'/i.test(text)) return 'timeout';
  if (/empty response/i.test(text)) return 'empty';
  if (/insufficient_quota|quota|billing|credit/i.test(text)) return 'quota';
  if (/\b429\b|rate.?limit/i.test(text)) return 'rate_limit';
  if (/\b401\b|invalid_api_key|incorrect api key|no openai key/i.test(text)) return 'auth';
  if (/websocket|socket|ECONN|ENOTFOUND|ticket|login|fetch failed|network/i.test(text)) return 'connection';
  return 'error';
}

const FAILURE_LABEL: Record<HermesFailure, string> = {
  timeout: 'time limit', empty: 'empty answer', quota: 'out of credits', rate_limit: 'rate limit',
  auth: 'key refused', connection: 'unreachable', error: 'error',
};
/**
 * What a usage record keeps about a failed call: the kind of failure, plus
 * OpenAI's status and code when it sent them ("rate limit, OpenAI 429
 * rate_limit_exceeded"). Never a provider's own message, which can quote part of a key.
 */
/** OpenAI's status, code and the parameter it objected to, from the start of an error ("400 invalid_request_error (input)"). */
export const OPENAI_CODE = /^OpenAI (\d{3} [\w.-]+(?: \([\w.[\]-]{1,40}\))?)/;
export function failureLabel(error: unknown) {
  const text = error instanceof Error ? error.message : String(error ?? '');
  const code = OPENAI_CODE.exec(text)?.[1];
  return `${FAILURE_LABEL[classifyHermesFailure(error)]}${code ? `, OpenAI ${code}` : ''}`;
}

export const AI_JOBS = [
  { task: 'crypto_claims', label: 'Claim extraction', detail: 'Pulling claims out of each new source, part by part' },
  { task: 'crypto_topics', label: 'Topic sorting', detail: 'Filing new claims, grouping waiting claims, rebuilds and previews' },
  { task: 'crypto_analysis', label: 'Analysis pages', detail: 'One call per topic page' },
  { task: 'crypto_timeline', label: 'Timeline events', detail: 'Finding what happened in each source, and when' },
  { task: 'crypto_dates', label: 'Dates from the web', detail: 'Searching the web for the day of an event that has only a rough date' },
  { task: 'crypto_creators', label: 'Haseeb and Tarun bots', detail: 'Your posts with their lines and opinions from every episode they speak on' },
  { task: 'crypto_ask', label: 'Ask', detail: 'Answers to questions asked from a topic page' },
  { task: 'crypto_explore', label: 'Explore', detail: 'The answers on your trails, and the questions that lead on from them' },
  { task: 'crypto_prep', label: 'Prep', detail: 'The answer to your question and the posts built on it, talking points and blog posts' },
  { task: 'crypto_prep_research', label: 'Explore and Prep research', detail: 'Finding the claims that fit your question, facts on the web when you ask for them, and comparing each text with its sources' },
] as const;
export type AiTask = (typeof AI_JOBS)[number]['task'];
/** Jobs that search the web, which only OpenAI direct does for them (26 Dec 2026, approved by Mark). */
const WEB_TASKS: readonly string[] = ['crypto_dates', 'crypto_prep_research'];
export const searchesWeb = (task: string) => WEB_TASKS.includes(task);
/** OpenAI models a job or a trial can use. gpt-6.2-astra, gpt-6.2-sol and gpt-6.1-terra added 16 Dec 2026 (approved by Mark). */
export const AI_MODELS = ['gpt-6.2-astra', 'gpt-6-astra', 'gpt-6.2-sol', 'gpt-5.6-sol', 'gpt-6.1-terra'] as const;
export const AI_REASONING = ['low', 'medium', 'high'] as const;
/**
 * OpenAI's standard prices in US dollars per million tokens, as listed in
 * December 2026, for cost estimates only. Reasoning tokens are part of the
 * output tokens and billed as output; cached input is not discounted here.
 */
export const AI_PRICES: Record<(typeof AI_MODELS)[number], { input: number; output: number }> = {
  'gpt-6.2-astra': { input: 8, output: 40 },
  'gpt-6-astra': { input: 10, output: 50 },
  'gpt-6.2-sol': { input: 2, output: 10 },
  'gpt-5.6-sol': { input: 4, output: 20 },
  'gpt-6.1-terra': { input: 1, output: 5 },
};
/** What one web search costs on top of the tokens it brings in, in dollars. Opening a page it found is free. */
export const WEB_SEARCH_PRICE = 0.01;
/** What tokens on a model, and web searches, cost at standard prices, in dollars, or null for a model without a listed price. */
export function estimateCost(model: string, usage: { input: number; output: number; searches?: number }) {
  const price = AI_PRICES[model as keyof typeof AI_PRICES];
  return price ? (usage.input * price.input + usage.output * price.output) / 1_000_000 + (usage.searches ?? 0) * WEB_SEARCH_PRICE : null;
}
export type AiRoute = { via: 'openai' | 'hermes'; model: (typeof AI_MODELS)[number]; reasoning: (typeof AI_REASONING)[number] };

const DEFAULT_ROUTE: AiRoute = { via: 'openai', model: 'gpt-6-astra', reasoning: 'high' };
/**
 * Claim extraction stays on Hermes, which runs it on its main model, until
 * Mark picks a model after comparing them with Try extraction.
 */
const DEFAULT_ROUTES: Partial<Record<AiTask, AiRoute>> = {
  crypto_claims: { via: 'hermes', model: 'gpt-5.6-sol', reasoning: 'high' },
  // Sol, 23 Dec 2026 (approved by Mark): one long reading job over every source.
  crypto_timeline: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'high' },
  // One small question at a time, with the pages in front of it.
  crypto_dates: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'medium' },
  // The bots moved off Hermes on 18 Dec 2026 (approved by Mark); a person waits for these, so medium reasoning.
  crypto_creators: { via: 'openai', model: 'gpt-6.2-astra', reasoning: 'medium' },
  // Ask moved off Hermes on 18 Dec 2026 (approved by Mark); answers should come back quickly.
  crypto_ask: { via: 'openai', model: 'gpt-6.2-astra', reasoning: 'low' },
  // Explore, 29 Dec 2026, with the page Mark asked for. Sol, as for analysis pages: it got the facts as right as Astra at an
  // eighth of the price, and a question can be answered again by Astra. Medium, because a person waits for it.
  crypto_explore: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'medium' },
  // Prep moved off Hermes with its new page on 26 Dec 2026 (approved by Mark). Astra writes; finding claims is a smaller job.
  crypto_prep: { via: 'openai', model: 'gpt-6.2-astra', reasoning: 'medium' },
  crypto_prep_research: { via: 'openai', model: 'gpt-6.2-sol', reasoning: 'medium' },
};
export const defaultRoute = (task: AiTask): AiRoute => DEFAULT_ROUTES[task] ?? DEFAULT_ROUTE;
/**
 * Jobs that can also write on a second model, shown side by side with the
 * first. The bots, 19 Dec 2026 (asked for by Mark): Sol next to Astra, so he
 * can take the best lines from each. The second model is always OpenAI direct.
 */
export const SIDE_BY_SIDE_TASKS = ['crypto_creators'] as const;
export type SideBySideTask = (typeof SIDE_BY_SIDE_TASKS)[number];
const DEFAULT_SECOND_ROUTES: Record<SideBySideTask, AiRoute | null> = {
  crypto_creators: { via: 'openai', model: 'gpt-5.6-sol', reasoning: 'medium' },
};
const isSideBySideTask = (value: unknown): value is SideBySideTask => SIDE_BY_SIDE_TASKS.includes(value as SideBySideTask);
const ROUTES_KEY = 'ai.routes';
const SECOND_ROUTES_KEY = 'ai.second';
const USAGE_KEY = 'ai.usage';
const USAGE_DAYS = 30;

/** Waiting between checks on a background answer, the longest an answer may stay queued, and per-job time limits. */
export const openAITiming = { pollMs: 4_000, queuedLimitMs: 5 * 60_000, httpTimeoutMs: 60_000 };
const OPENAI_TIME_LIMIT: Record<string, number> = { crypto_claims: 15 * 60_000, crypto_topics: 25 * 60_000, crypto_analysis: 30 * 60_000, crypto_timeline: 15 * 60_000, crypto_dates: 4 * 60_000, crypto_creators: 5 * 60_000, crypto_ask: 3 * 60_000, crypto_explore: 5 * 60_000, crypto_prep: 8 * 60_000, crypto_prep_research: 4 * 60_000 };
/** Jobs a person waits on, checked every second instead of every four, so an answer shows soon after it is ready (Ask, 18 Dec 2026, approved by Mark). */
const QUICK_POLL_MS: Record<string, number> = { crypto_ask: 1_000, crypto_explore: 1_000, crypto_prep: 1_000, crypto_prep_research: 1_000 };

/**
 * The wait before checking a background answer again. After a failed check it
 * is the normal pace, so a short network drop is ridden out as before.
 */
export function pollDelay(task?: string, networkErrors = 0) {
  const quick = task ? QUICK_POLL_MS[task] : undefined;
  return quick === undefined || networkErrors > 0 ? openAITiming.pollMs : Math.min(quick, openAITiming.pollMs);
}

export class AiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiConfigurationError';
  }
}

/* ------------------------------------------------------------------ *
 * Settings
 * ------------------------------------------------------------------ */

const isTask = (value: unknown): value is AiTask => AI_JOBS.some((job) => job.task === value);

export function aiRoutes(): Record<AiTask, AiRoute> {
  let saved: Partial<Record<AiTask, Partial<AiRoute>>> = {};
  try {
    saved = JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key=?', ROUTES_KEY)?.value ?? '{}');
  } catch {
    saved = {};
  }
  return Object.fromEntries(AI_JOBS.map((job) => [job.task, { ...defaultRoute(job.task), ...(saved[job.task] ?? {}) }])) as Record<AiTask, AiRoute>;
}

/** One route as sent by Control Center; an unknown model or reasoning level is refused, not guessed. */
function parseRoute(value: any, task: string): AiRoute {
  const via = value?.via;
  const model = value?.model;
  const reasoning = value?.reasoning;
  if (via !== 'openai' && via !== 'hermes') throw new AiConfigurationError('Choose OpenAI direct or Hermes.');
  if (!AI_MODELS.includes(model)) throw new AiConfigurationError(`Choose one of these models: ${AI_MODELS.join(', ')}.`);
  if (!AI_REASONING.includes(reasoning)) throw new AiConfigurationError('Choose low, medium or high reasoning.');
  if (via === 'hermes' && searchesWeb(task)) throw new AiConfigurationError('Searching the web only works with OpenAI direct.');
  return { via, model, reasoning };
}

function nextRoutes(input: unknown) {
  if (!input || typeof input !== 'object') throw new AiConfigurationError('Send a route for each job.');
  const next = { ...aiRoutes() };
  for (const [task, value] of Object.entries(input as Record<string, any>)) {
    if (!isTask(task)) throw new AiConfigurationError(`Unknown job: ${task}.`);
    next[task] = parseRoute(value, task);
  }
  return next;
}

function nextSecondRoutes(input: unknown) {
  if (!input || typeof input !== 'object') throw new AiConfigurationError('Send the second model for each job that has one.');
  const next = { ...secondRoutes() };
  for (const [task, value] of Object.entries(input as Record<string, any>)) {
    if (!isSideBySideTask(task)) throw new AiConfigurationError(`${isTask(task) ? 'This job has no second model' : 'Unknown job'}: ${task}.`);
    if (value === null) { next[task] = null; continue; }
    const route = parseRoute(value, task);
    if (route.via !== 'openai') throw new AiConfigurationError('The second model runs on OpenAI direct.');
    next[task] = route;
  }
  return next;
}

/** Validates and saves every job's route. */
export function saveAiRoutes(actor: string, input: unknown) {
  const current = aiRoutes();
  const next = nextRoutes(input);
  run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', ROUTES_KEY, JSON.stringify(next));
  audit(actor, 'ai.routes', ROUTES_KEY, { before: current, after: next });
  return next;
}

/** The second model of each side-by-side job, or null where it is turned off. */
export function secondRoutes(): Record<SideBySideTask, AiRoute | null> {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key=?', SECOND_ROUTES_KEY)?.value ?? '{}');
  } catch {
    saved = {};
  }
  return Object.fromEntries(SIDE_BY_SIDE_TASKS.map((task) => [task, task in saved ? saved[task] ?? null : DEFAULT_SECOND_ROUTES[task]])) as Record<SideBySideTask, AiRoute | null>;
}

/**
 * Saves what Control Center sends: every job's route, and the second models.
 * Both are checked before either is written, so a refused value changes nothing.
 */
export function saveAiConnection(actor: string, body: { jobs?: unknown; second?: unknown } | undefined) {
  const routes = nextRoutes(body?.jobs);
  const second = body?.second === undefined ? null : nextSecondRoutes(body.second);
  const before = { routes: aiRoutes(), second: secondRoutes() };
  run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', ROUTES_KEY, JSON.stringify(routes));
  audit(actor, 'ai.routes', ROUTES_KEY, { before: before.routes, after: routes });
  if (second) {
    run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', SECOND_ROUTES_KEY, JSON.stringify(second));
    audit(actor, 'ai.second', SECOND_ROUTES_KEY, { before: before.second, after: second });
  }
}

/* ------------------------------------------------------------------ *
 * The OpenAI key
 * ------------------------------------------------------------------ */

/** The key from OPENAI_API_KEY_FILE (a mounted secret file), else OPENAI_API_KEY. Never logged or returned. */
function openAIKey() {
  const file = process.env.OPENAI_API_KEY_FILE?.trim();
  if (file) {
    try {
      return readFileSync(file, 'utf8').trim();
    } catch {
      return '';
    }
  }
  return process.env.OPENAI_API_KEY?.trim() ?? '';
}

export const openAIConfigured = () => openAIKey().length >= 20;
const apiBase = () => (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/$/, '');

type EffectiveRoute = { via: 'openai' | 'hermes'; model?: string; reasoning?: string; reason: '' | 'no_key' };

/** Where a route goes right now: a direct route without a key falls back to Hermes, and says so. */
export function routeNow(route: AiRoute): EffectiveRoute {
  if (route.via === 'openai' && !openAIConfigured()) return { via: 'hermes', model: route.model, reasoning: route.reasoning, reason: 'no_key' };
  return { ...route, reason: '' };
}

/** Which route a job will take right now. */
export function effectiveRoute(task: string | undefined): EffectiveRoute {
  if (!isTask(task)) return { via: 'hermes', reason: '' };
  return routeNow(aiRoutes()[task]);
}

/** A route's short name for the screens: the OpenAI model, or Hermes. */
export const routeLabel = (route: EffectiveRoute) => (route.via === 'openai' && route.model ? route.model : 'Hermes');

/** The models a side-by-side job writes on right now: its own, and the second one or null. */
export function sideBySideModels(task: SideBySideTask) {
  const second = secondRoutes()[task];
  return { main: routeLabel(effectiveRoute(task)), second: second ? routeLabel(routeNow(second)) : null };
}

/* ------------------------------------------------------------------ *
 * Usage
 * ------------------------------------------------------------------ */

type DayUsage = { calls: number; failures: number; input: number; output: number; reasoning: number; seconds: number; searches?: number };
type JobUsage = { days: Record<string, DayUsage>; last?: { at: string; ok: boolean; via: string; model?: string; seconds: number; error?: string } };

function readUsage(): Record<string, JobUsage> {
  try {
    return JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key=?', USAGE_KEY)?.value ?? '{}');
  } catch {
    return {};
  }
}

function recordUsage(task: string, entry: { ok: boolean; via: string; model?: string; seconds: number; error?: unknown; input?: number; output?: number; reasoning?: number; searches?: number }) {
  if (!isTask(task)) return;
  const usage = readUsage();
  const job = usage[task] ?? { days: {} };
  const day = new Date().toISOString().slice(0, 10);
  const today = job.days[day] ?? { calls: 0, failures: 0, input: 0, output: 0, reasoning: 0, seconds: 0 };
  today.calls += 1;
  if (!entry.ok) today.failures += 1;
  today.input += entry.input ?? 0;
  today.output += entry.output ?? 0;
  today.reasoning += entry.reasoning ?? 0;
  today.seconds += Math.round(entry.seconds);
  if (entry.searches) today.searches = (today.searches ?? 0) + entry.searches;
  job.days[day] = today;
  for (const old of Object.keys(job.days).sort().slice(0, -USAGE_DAYS)) delete job.days[old];
  job.last = { at: new Date().toISOString(), ok: entry.ok, via: entry.via, model: entry.model, seconds: Math.round(entry.seconds), ...(entry.ok ? {} : { error: failureLabel(entry.error) }) };
  usage[task] = job;
  run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', USAGE_KEY, JSON.stringify(usage));
}

/** A job's calls, tokens and web searches over the days kept, so a run can say what it used. */
export function taskTotals(task: AiTask) {
  const days = Object.values(readUsage()[task]?.days ?? {});
  const sum = (field: keyof DayUsage) => days.reduce((total, day) => total + (day[field] ?? 0), 0);
  return { calls: sum('calls'), input: sum('input'), output: sum('output'), searches: sum('searches') };
}

/** Each job's route, what it will actually use, and its calls and tokens over the last seven days. */
export function aiConnection() {
  const routes = aiRoutes();
  const second = secondRoutes();
  const usage = readUsage();
  const since = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  return {
    key: openAIConfigured(),
    models: AI_MODELS,
    reasoning: AI_REASONING,
    jobs: AI_JOBS.map((job) => {
      const days = Object.entries(usage[job.task]?.days ?? {}).filter(([day]) => day >= since).map(([, value]) => value);
      const sum = (field: keyof DayUsage) => days.reduce((total, value) => total + (value[field] ?? 0), 0);
      return {
        ...job,
        route: routes[job.task],
        // Only side-by-side jobs carry a second model: null when it is off.
        ...(isSideBySideTask(job.task) ? { second: second[job.task] } : {}),
        ...(searchesWeb(job.task) ? { web: true } : {}),
        effective: effectiveRoute(job.task).via,
        week: { calls: sum('calls'), failures: sum('failures'), input: sum('input'), output: sum('output'), reasoning: sum('reasoning'), seconds: sum('seconds'), ...(searchesWeb(job.task) ? { searches: sum('searches') } : {}) },
        last: usage[job.task]?.last ?? null,
      };
    }),
  };
}

/* ------------------------------------------------------------------ *
 * Calls
 * ------------------------------------------------------------------ */

/** A route given here replaces the job's saved one for this call (a side-by-side job's second model); usage still counts for the job. */
export type AiGenerationOptions = HermesGenerationOptions & { task: string; route?: AiRoute };

/**
 * Sends one request along the job's route and returns the answer text. Errors
 * keep the wording the topic and analysis code already classifies (time limit,
 * rate limit, credits, connection), so retries and splitting work on both routes.
 */
export async function generate(input: string, options: AiGenerationOptions): Promise<string> {
  const route = options.route ? routeNow(options.route) : effectiveRoute(options.task);
  const started = Date.now();
  if (route.via === 'hermes') {
    try {
      const text = await generateWithHermes(input, options);
      recordUsage(options.task, { ok: true, via: 'hermes', seconds: (Date.now() - started) / 1000 });
      return text;
    } catch (error) {
      recordUsage(options.task, { ok: false, via: 'hermes', seconds: (Date.now() - started) / 1000, error });
      throw error;
    }
  }
  const model = route.model ?? DEFAULT_ROUTE.model;
  const reasoning = route.reasoning ?? DEFAULT_ROUTE.reasoning;
  try {
    const answer = await generateWithOpenAI(input, { instructions: options.instructions ?? [], model, reasoning, timeoutMs: OPENAI_TIME_LIMIT[options.task] ?? 20 * 60_000, task: options.task });
    recordUsage(options.task, { ok: true, via: 'openai', model, seconds: (Date.now() - started) / 1000, ...answer.usage });
    return answer.text;
  } catch (error) {
    recordUsage(options.task, { ok: false, via: 'openai', model, seconds: (Date.now() - started) / 1000, error });
    throw error;
  }
}

export type WebPage = { url: string; title?: string };
/**
 * One request that can search the web, along the job's route. The answer comes
 * with the pages the search returned, so that the caller can refuse one that
 * names a page nobody read. It is plain text: OpenAI does not combine its web
 * search with JSON mode. `most` is how often the model may search or open a page.
 */
export async function searchWeb(input: string, options: { task: AiTask; instructions: string[]; most: number }): Promise<{ text: string; pages: WebPage[] }> {
  const route = effectiveRoute(options.task);
  if (route.via !== 'openai') throw new AiConfigurationError('No OpenAI key is set on the server, so the web cannot be searched.');
  const started = Date.now();
  const model = route.model ?? DEFAULT_ROUTE.model;
  try {
    const answer = await generateWithOpenAI(input, { instructions: options.instructions, model, reasoning: route.reasoning ?? DEFAULT_ROUTE.reasoning, timeoutMs: OPENAI_TIME_LIMIT[options.task] ?? 20 * 60_000, task: options.task, web: options.most });
    recordUsage(options.task, { ok: true, via: 'openai', model, seconds: (Date.now() - started) / 1000, ...answer.usage, searches: answer.searches });
    return { text: answer.text, pages: answer.pages };
  } catch (error) {
    recordUsage(options.task, { ok: false, via: 'openai', model, seconds: (Date.now() - started) / 1000, error });
    throw error;
  }
}

export type AiUsage = { input: number; output: number; reasoning: number };

/**
 * One request on a route chosen for this call rather than the job's saved one,
 * so Try extraction can compare models without changing what new sources use.
 * Its calls are not added to the job's usage; the caller keeps its own count.
 */
export async function generateOnRoute(input: string, options: AiGenerationOptions, route: AiRoute): Promise<{ text: string; usage: AiUsage; seconds: number }> {
  const started = Date.now();
  if (route.via === 'hermes') {
    const text = await generateWithHermes(input, options);
    return { text, usage: { input: 0, output: 0, reasoning: 0 }, seconds: (Date.now() - started) / 1000 };
  }
  if (!openAIConfigured()) throw new AiConfigurationError('No OpenAI key is set on the server, so OpenAI direct cannot be tried.');
  const answer = await generateWithOpenAI(input, {
    instructions: options.instructions ?? [], model: route.model, reasoning: route.reasoning,
    timeoutMs: OPENAI_TIME_LIMIT[options.task] ?? 20 * 60_000,
  });
  return { text: answer.text, usage: answer.usage, seconds: (Date.now() - started) / 1000 };
}

type OpenAIResponse = {
  id: string;
  status: 'queued' | 'in_progress' | 'completed' | 'failed' | 'incomplete' | 'cancelled' | string;
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string; annotations?: Array<{ type?: string; url?: string; title?: string }> }>;
    /** What a web search call did: searched, opened a page or looked for words in one. */
    action?: { type?: string; url?: string; sources?: Array<{ url?: string }> };
  }>;
  error?: { code?: string; message?: string } | null;
  incomplete_details?: { reason?: string } | null;
  usage?: { input_tokens?: number; output_tokens?: number; output_tokens_details?: { reasoning_tokens?: number } };
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `waitMs`: for a request that is waited for until its answer is there. */
async function openAIRequest<T>(path: string, init: { method: string; body?: unknown }, waitMs?: number): Promise<T> {
  const key = openAIKey();
  if (!key) throw new AiConfigurationError('No OpenAI key is set on the server.');
  let response: Response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(waitMs ?? openAITiming.httpTimeoutMs),
    });
  } catch (error) {
    if (waitMs && error instanceof Error && error.name === 'TimeoutError') throw new Error(`OpenAI request timeout: no answer after ${Math.round(waitMs / 60_000)} minutes.`);
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    // An HTTP request that hangs is a connection problem; the job's own time limit is reported separately.
    throw new Error(`OpenAI network error (fetch failed): ${reason.replace(/timeout/gi, 'stall')}`);
  }
  const text = await response.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const code = body?.error?.code || body?.error?.type || 'error';
    // The parameter OpenAI objects to is a field name, never a secret, and says what to fix.
    const param = typeof body?.error?.param === 'string' && /^[\w.[\]-]{1,40}$/.test(body.error.param) ? ` (${body.error.param})` : '';
    const message = String(body?.error?.message ?? text ?? '').slice(0, 300);
    throw new Error(`OpenAI ${response.status} ${code}${param}: ${message}`);
  }
  return body as T;
}

/** The text of a finished response: every output_text part of its message items. */
export function outputText(response: OpenAIResponse) {
  return (response.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('')
    .trim();
}

/** The pages a web search returned, the model opened or the answer cites, each once. */
export function webPages(response: OpenAIResponse): WebPage[] {
  const pages = new Map<string, WebPage>();
  const add = (url: unknown, title?: unknown) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || pages.get(url)?.title) return;
    pages.set(url, { url, ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}) });
  };
  for (const item of response.output ?? []) {
    if (item.type === 'web_search_call') for (const url of [...(item.action?.sources ?? []).map((source) => source.url), item.action?.url]) add(url);
    for (const note of (item.content ?? []).flatMap((part) => part.annotations ?? [])) if (note.type === 'url_citation') add(note.url, note.title);
  }
  return [...pages.values()];
}

/**
 * One request in OpenAI's background mode: create it, check back until it
 * finishes, read the answer, then delete the stored copy. The answer is asked
 * for as JSON. A request still queued after five minutes, or unfinished at the
 * job's time limit, is cancelled and reported as over the time limit.
 *
 * A request that may search the web (`web`, how often) is waited for instead
 * and never stored: it takes a minute, and OpenAI is reported to leave the list
 * of pages out of answers from background mode. It cannot ask for JSON.
 */
/**
 * OpenAI's JSON mode refuses a request whose input never says "JSON"
 * (400 invalid_request_error), and the instructions do not count. The jobs'
 * inputs are data, so a request that does not say it gets this line.
 */
export const JSON_REQUEST = 'Answer with the JSON object the instructions describe.';
export const withJsonRequest = (input: string) => (/json/i.test(input) ? input : `${input}\n\n${JSON_REQUEST}`);

export async function generateWithOpenAI(input: string, options: { instructions: string[]; model: string; reasoning: string; timeoutMs: number; task?: string; web?: number }) {
  const started = Date.now();
  const created = await openAIRequest<OpenAIResponse>('/responses', {
    method: 'POST',
    body: {
      model: options.model,
      instructions: options.instructions.join('\n\n'),
      input: options.web ? input : withJsonRequest(input),
      reasoning: { effort: options.reasoning },
      ...(options.web
        ? { tools: [{ type: 'web_search', search_context_size: 'low' }], max_tool_calls: options.web, include: ['web_search_call.action.sources'], store: false }
        // Stored so a long answer can still be read when it finishes; deleted as soon as it has been read.
        : { text: { format: { type: 'json_object' } }, background: true, store: true }),
    },
  }, options.web ? options.timeoutMs : undefined);
  let response = created;
  let networkErrors = 0;
  while (response.status === 'queued' || response.status === 'in_progress') {
    const elapsed = Date.now() - started;
    if (elapsed > options.timeoutMs || (response.status === 'queued' && elapsed > openAITiming.queuedLimitMs)) {
      await openAIRequest(`/responses/${created.id}/cancel`, { method: 'POST' }).catch(() => undefined);
      throw new Error(`OpenAI request timeout: no answer after ${Math.round(elapsed / 60_000)} minutes (${response.status}).`);
    }
    await pause(pollDelay(options.task, networkErrors));
    try {
      response = await openAIRequest<OpenAIResponse>(`/responses/${created.id}`, { method: 'GET' });
      networkErrors = 0;
    } catch (error) {
      // A dropped check does not lose the answer, which keeps running on OpenAI's side.
      if (++networkErrors >= 5) throw error;
    }
  }
  if (!options.web) void openAIRequest(`/responses/${created.id}`, { method: 'DELETE' }).catch(() => undefined);
  const usage = {
    input: response.usage?.input_tokens ?? 0,
    output: response.usage?.output_tokens ?? 0,
    reasoning: response.usage?.output_tokens_details?.reasoning_tokens ?? 0,
  };
  if (response.status === 'completed') {
    const text = outputText(response);
    if (!text) throw new Error('OpenAI returned an empty response.');
    const calls = (response.output ?? []).filter((item) => item.type === 'web_search_call');
    // Only a search is paid for; opening a page it found is not.
    return { text, usage, searches: calls.filter((item) => (item.action?.type ?? 'search') === 'search').length, pages: webPages(response) };
  }
  if (response.status === 'incomplete') throw new Error(`OpenAI returned an empty response: the answer was incomplete (${response.incomplete_details?.reason ?? 'unknown reason'}).`);
  if (response.status === 'cancelled') throw new Error('OpenAI request timeout: the request was cancelled before it finished.');
  throw new Error(`OpenAI ${response.error?.code ?? 'error'}: ${response.error?.message ?? `the request ended as ${response.status}`}`);
}

/** A small request along a job's route, to check the key, model and reasoning setting before a long run. */
export async function testAiRoute(task: string) {
  if (!isTask(task)) throw new AiConfigurationError(`Unknown job: ${task}.`);
  const route = effectiveRoute(task);
  const started = Date.now();
  const result = (ok: boolean) => ({ ok, via: route.via, model: route.via === 'openai' ? route.model ?? null : null, seconds: Math.round((Date.now() - started) / 100) / 10 });
  if (searchesWeb(task)) {
    const { text, pages } = await searchWeb('Search the web for the home page of the US Securities and Exchange Commission. Then reply with the JSON object {"ok": true}.', {
      task, instructions: ['You check that a web search works. Search once, then return JSON only.'], most: 2,
    });
    // An answer without a page was not looked up.
    return result(pages.length > 0 && /"ok"\s*:\s*true/.test(text));
  }
  const text = await generate('Reply with the JSON object {"ok": true}.', {
    task, instructions: ['You check that a connection works. Return JSON only.'], maxTokens: 200, timeoutMs: 120_000, temperature: 0,
  });
  try {
    return result(JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))?.ok === true);
  } catch {
    return result(false);
  }
}
