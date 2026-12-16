import { randomUUID } from 'node:crypto';
import { AI_MODELS, AI_REASONING, AiConfigurationError, failureLabel, openAIConfigured, type AiRoute, type AiUsage } from './ai-client.js';
import { all, audit, one, run } from './db.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import { sourceContent } from './ingestion.js';
import { extractChunk, splitSource, type ExtractedClaim } from './source-processor.js';

/**
 * Try extraction: re-runs claim extraction on a source already on the site
 * with a model chosen for the run, so models can be compared before a large
 * batch of sources is processed. It uses the source processor's own parts,
 * passages, instructions and checks, but saves nothing to the research: the
 * claims are kept only as a trial run, shown beside the claims stored now.
 * Trials go to OpenAI direct; the claims stored now are what Hermes made.
 */
export const TRIAL_KEY = 'claims.trial';
const MAX_RUNS = 12;
const MAX_BODY = 1_000_000;

export type TrialRun = {
  id: string;
  source_id: string;
  source_title: string;
  route: AiRoute;
  actor: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  requested_at: string;
  finished_at?: string;
  seconds: number;
  parts: number;
  done: number;
  calls: number;
  usage: AiUsage;
  claims: Array<ExtractedClaim & { part: number }>;
  failures: Array<{ part: number; error: string }>;
  error?: string;
};
type TrialState = { runs: TrialRun[] };

export class TrialError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

let busy = false;
let timer: NodeJS.Timeout | undefined;
const now = () => new Date().toISOString();

function state(): TrialState {
  try {
    const value = JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', TRIAL_KEY)?.value ?? '{}');
    return { runs: Array.isArray(value.runs) ? value.runs : [] };
  } catch {
    return { runs: [] };
  }
}

function save(value: TrialState) {
  run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', TRIAL_KEY, JSON.stringify(value));
}

function update(id: string, change: (trial: TrialRun) => void) {
  const current = state();
  const trial = current.runs.find((item) => item.id === id);
  if (!trial) return null;
  change(trial);
  save(current);
  return trial;
}

export const trialBusy = () => state().runs.some((trial) => trial.status === 'queued' || trial.status === 'running');

/** The claims the research holds now for a source, to show beside a trial. */
function storedClaims(sourceId: string) {
  return all<{ event_id: string; position: number; claim: string; category: string | null; significance: number | null; headline: string | null; quote: string | null }>(
    `SELECT e.id AS event_id, i.position, i.text AS claim, e.primary_category AS category, e.significance,
            (SELECT ed.headline FROM event_editorial ed WHERE ed.event_id = e.id) AS headline,
            COALESCE((SELECT ev.quote FROM event_evidence ev WHERE ev.event_id = e.id), e.raw_text) AS quote
       FROM events e JOIN event_insights i ON i.event_id = e.id
      WHERE e.source_id = ? AND ${RESEARCH_EVENT}
      ORDER BY e.id, i.position`,
    sourceId,
  );
}

export function trialStatus() {
  const runs = state().runs;
  const stored = Object.fromEntries([...new Set(runs.map((trial) => trial.source_id))].map((id) => [id, storedClaims(id)]));
  return { key: openAIConfigured(), models: AI_MODELS, reasoning: AI_REASONING, busy: runs.some((trial) => trial.status === 'queued' || trial.status === 'running'), runs, stored };
}

/** Queues a trial run of one source on OpenAI direct with the model and reasoning chosen for it. */
export function queueTrial(actor: string, input: unknown) {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const sourceId = String(body.source_id ?? '');
  const model = body.model as AiRoute['model'];
  const reasoning = body.reasoning as AiRoute['reasoning'];
  const source = one<{ source_id: string; title: string }>('SELECT source_id, title FROM sources WHERE source_id = ?', sourceId);
  if (!source) throw new TrialError('unknown_source', 'Choose a source that is on the site.');
  if (!AI_MODELS.includes(model)) throw new TrialError('invalid_model', `Choose one of these models: ${AI_MODELS.join(', ')}.`);
  if (!AI_REASONING.includes(reasoning)) throw new TrialError('invalid_reasoning', 'Choose low, medium or high reasoning.');
  if (!openAIConfigured()) throw new TrialError('no_key', 'Trials run on OpenAI direct, and no OpenAI key is set on the server.', 409);
  if (trialBusy()) throw new TrialError('trial_running', 'Wait for the trial that is running to finish first.', 409);
  const trial: TrialRun = {
    id: `trial_${randomUUID()}`, source_id: source.source_id, source_title: source.title, route: { via: 'openai', model, reasoning },
    actor, status: 'queued', requested_at: now(), seconds: 0, parts: 0, done: 0, calls: 0,
    usage: { input: 0, output: 0, reasoning: 0 }, claims: [], failures: [],
  };
  const current = state();
  save({ runs: [trial, ...current.runs].slice(0, MAX_RUNS) });
  audit(actor, 'claims.trial', source.source_id, { model, reasoning });
  return trial;
}

export function discardTrial(actor: string, id: unknown) {
  const current = state();
  const trial = current.runs.find((item) => item.id === id);
  if (!trial) throw new TrialError('unknown_trial', 'That trial is no longer listed.', 404);
  if (trial.status === 'queued' || trial.status === 'running') throw new TrialError('trial_running', 'A trial cannot be removed while it runs.', 409);
  save({ runs: current.runs.filter((item) => item.id !== id) });
  audit(actor, 'claims.trial.discard', trial.source_id, { id });
  return { discarded: true };
}

/** Runs the oldest queued trial, part by part, keeping progress so the panel can show it. */
export async function processTrial() {
  if (busy) return false;
  const queued = state().runs.filter((trial) => trial.status === 'queued').at(-1);
  if (!queued) return false;
  busy = true;
  const started = Date.now();
  const id = queued.id;
  try {
    update(id, (trial) => { trial.status = 'running'; });
    const body = await sourceContent(queued.source_id, MAX_BODY + 1);
    if (body.length > MAX_BODY) throw new TrialError('too_large', 'This source is over the one-million-character limit.');
    if (body.trim().length < 80) throw new TrialError('no_text', 'The text of this source could not be read.');
    const parts = splitSource(body);
    update(id, (trial) => { trial.parts = parts.length; });
    const byPart: ExtractedClaim[][] = [];
    for (let index = 0; index < parts.length; index++) {
      // Like the source processor, each part sees the claims of the three parts before it.
      const prior = byPart.slice(-3).flat().map((claim) => claim.claim);
      let spent: AiUsage = { input: 0, output: 0, reasoning: 0 };
      let calls = 0;
      try {
        const claims = await extractChunk(parts[index], queued.source_title, prior, {
          route: queued.route,
          spent: (usage) => {
            calls++;
            spent = { input: spent.input + usage.input, output: spent.output + usage.output, reasoning: spent.reasoning + usage.reasoning };
          },
        });
        byPart.push(claims);
        update(id, (trial) => {
          trial.claims.push(...claims.map((claim) => ({ ...claim, part: index + 1 })));
          trial.done = index + 1;
          trial.calls += calls;
          trial.usage = { input: trial.usage.input + spent.input, output: trial.usage.output + spent.output, reasoning: trial.usage.reasoning + spent.reasoning };
          trial.seconds = Math.round((Date.now() - started) / 1000);
        });
      } catch (error) {
        if (error instanceof AiConfigurationError || /\b401\b|invalid_api_key|insufficient_quota/i.test(String((error as Error)?.message))) throw error;
        // One part that fails its checks twice is noted, and the trial carries on with the next.
        byPart.push([]);
        update(id, (trial) => {
          trial.failures.push({ part: index + 1, error: failureLabel(error) });
          trial.done = index + 1;
          trial.calls += Math.max(calls, 1);
          trial.usage = { input: trial.usage.input + spent.input, output: trial.usage.output + spent.output, reasoning: trial.usage.reasoning + spent.reasoning };
          trial.seconds = Math.round((Date.now() - started) / 1000);
        });
      }
    }
    update(id, (trial) => { trial.status = 'ready'; trial.finished_at = now(); trial.seconds = Math.round((Date.now() - started) / 1000); });
    return true;
  } catch (error) {
    update(id, (trial) => {
      trial.status = 'failed';
      trial.finished_at = now();
      trial.seconds = Math.round((Date.now() - started) / 1000);
      trial.error = error instanceof TrialError ? error.message : `The trial stopped: ${failureLabel(error)}. Nothing was saved to the research.`;
    });
    return false;
  } finally {
    busy = false;
  }
}

export function startTrialWorker() {
  if (timer) return;
  const current = state();
  if (current.runs.some((trial) => trial.status === 'running')) {
    for (const trial of current.runs) {
      if (trial.status === 'running') {
        trial.status = 'failed';
        trial.finished_at = now();
        trial.error = 'The trial was interrupted by a dashboard restart. Nothing was saved to the research. Run it again.';
      }
    }
    save(current);
  }
  timer = setInterval(() => void processTrial(), 5_000);
  timer.unref();
}
