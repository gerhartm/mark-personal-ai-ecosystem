import { randomUUID } from 'node:crypto';
import { effectiveRoute } from './ai-client.js';
import { audit, one, run } from './db.js';
import { getPromptControl } from './prompt-controls.js';
import { ANALYSIS_TASK, analysisSummary, analysisTargets, pageModels, TopicAnalysisError, writeTopicAnalysis, type AnalysisTarget } from './topic-analysis.js';
import { HermesUnavailableError, activeOrganizationV2, failureText } from './topic-organization.js';

/**
 * Writes analysis pages in the background, one topic at a time, saving each
 * page as it is finished. "sample" writes the five largest topics that need a
 * page, "all" writes every topic whose page is missing or out of date,
 * "list" writes the topics it is given, in that order, and "one" rewrites a
 * single topic, on another model when Mark picks one. A topic that gets no usable answer is listed
 * with the reason and the job moves on; running it again retries those topics.
 * Two topics in a row with no answer from the AI at all stop the job, keeping
 * every page already written. On the direct OpenAI route several pages are
 * written at once; through Hermes, one at a time.
 */
export type AnalysisMode = 'sample' | 'all' | 'list' | 'one';
export const SAMPLE_SIZE = 5;
/** Topics one "list" run may name. */
export const LIST_LIMIT = 800;
type Failure = { key: string; title: string; reason: string };
type AnalysisJob = {
  id?: string;
  status: 'idle' | 'queued' | 'running' | 'ready' | 'failed';
  mode?: AnalysisMode;
  topic?: string;
  /** The topics of a "list" run. */
  topics?: string[];
  /** The model Mark picked for a single page; the job's own when empty. */
  model?: string;
  actor?: string;
  requested_at?: string;
  updated_at?: string;
  /** current: the pages being written, joined; writing: the same titles as a list. */
  progress?: { done: number; total: number; current: string; writing?: string[] };
  written?: number;
  /** The pages this run wrote, so the panel can link to them (up to 50). */
  written_topics?: Array<{ key: string; title: string }>;
  dropped?: number;
  failures?: Failure[];
  /** Why a run ended before its last page: the AI went silent, or Mark stopped it. */
  stopped?: boolean;
  stopped_by?: 'silence' | 'mark';
  error?: string;
};
const KEY = 'topics.analysis.job';
const MAX_SILENT_TOPICS = 2;
/** Pages written at once on the direct OpenAI route. Hermes gets one at a time: a cut-off on one call breaks a call beside it. */
export const ANALYSIS_CONCURRENCY = { openai: 4, hermes: 1 };
let busy = false;
let stopAsked = false;
let timer: NodeJS.Timeout | undefined;
// A queued job starts once a running filing run has finished, so pages are
// written from topics that are not changing (and, on the Hermes route, so the
// two never share Hermes's connection, where a cut-off on one call breaks the other).
let hermesInUse: () => boolean = () => false;

function job(): AnalysisJob {
  const row = one<{ value: string }>('SELECT value FROM app_settings WHERE key=?', KEY);
  return row ? JSON.parse(row.value) : { status: 'idle' };
}

function save(value: AnalysisJob) {
  run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', KEY, JSON.stringify(value));
  return value;
}

export const topicAnalysisBusy = () => ['queued', 'running'].includes(job().status);

/** Ends a run once the pages being written are finished; they are kept. */
export function stopTopicAnalysis(actor: string) {
  const current = job();
  if (current.status === 'queued') {
    audit(actor, 'topics.analysis.stop', 'topics.analysis', { mode: current.mode, before_start: true });
    return save({ ...current, status: 'ready', written: 0, written_topics: [], failures: [], stopped: true, stopped_by: 'mark', updated_at: new Date().toISOString() });
  }
  if (current.status !== 'running') return current;
  if (!stopAsked) audit(actor, 'topics.analysis.stop', 'topics.analysis', { mode: current.mode });
  stopAsked = true;
  return current;
}

/** The job, the page counts, and what a run would write next. */
export function topicAnalysisStatus() {
  const organization = activeOrganizationV2();
  const targets = organization ? analysisTargets(organization) : [];
  // The list of a long run stays on the server; the screens show its progress.
  const { topics: listed, ...current } = job();
  return {
    ...current,
    ...(listed ? { listed: listed.length } : {}),
    stopping: stopAsked && current.status === 'running',
    models: pageModels(),
    pages: analysisSummary(organization),
    remaining: targets.length,
    next_sample: targets.slice(0, SAMPLE_SIZE).map((target) => ({ key: target.key, title: target.title })),
  };
}

export function queueTopicAnalysis(actor: string, mode: AnalysisMode, topic?: string, options: { model?: string; topics?: string[] } = {}) {
  const current = job();
  if (current.status === 'queued' || current.status === 'running') return current;
  const now = new Date().toISOString();
  return save({ id: randomUUID(), status: 'queued', mode, topic, topics: options.topics, model: options.model, actor, requested_at: now, updated_at: now });
}

function targetsFor(current: AnalysisJob): AnalysisTarget[] {
  const organization = activeOrganizationV2();
  if (!organization) throw new TopicAnalysisError('no_topics', 'Rebuild Topics first. There are no topics to analyse yet.', 409);
  if (current.mode === 'one') {
    const topic = organization.topics.find((item) => item.key === current.topic);
    if (!topic) throw new TopicAnalysisError('not_found', 'That topic no longer exists.', 404);
    return [{ key: topic.key, title: topic.title, claims: topic.claims.length }];
  }
  if (current.mode === 'list') {
    const byKey = new Map(organization.topics.map((topic) => [topic.key, topic]));
    return [...new Set(current.topics ?? [])].flatMap((key) => {
      const topic = byKey.get(key);
      return topic ? [{ key, title: topic.title, claims: topic.claims.length }] : [];
    });
  }
  const targets = analysisTargets(organization);
  return current.mode === 'sample' ? targets.slice(0, SAMPLE_SIZE) : targets;
}

export async function processTopicAnalysisJob() {
  if (busy || hermesInUse()) return false;
  const current = job();
  if (current.status !== 'queued') return false;
  busy = true;
  stopAsked = false;
  const running: AnalysisJob = { ...current, status: 'running', updated_at: new Date().toISOString(), written: 0, written_topics: [], dropped: 0, failures: [] };
  save(running);
  try {
    const targets = targetsFor(current);
    const control = getPromptControl('analysis');
    const width = Math.max(1, Math.min(ANALYSIS_CONCURRENCY[effectiveRoute(ANALYSIS_TASK).via], targets.length));
    const writing = new Map<string, string>();
    let next = 0;
    let done = 0;
    let silentInRow = 0;
    const report = () => save({ ...running, progress: { done, total: targets.length, current: [...writing.values()].join('; '), writing: [...writing.values()] }, updated_at: new Date().toISOString() });
    const worker = async () => {
      while (!running.stopped && next < targets.length) {
        if (stopAsked) {
          running.stopped = true;
          running.stopped_by = 'mark';
          break;
        }
        const target = targets[next++];
        writing.set(target.key, target.title);
        report();
        try {
          const { dropped } = await writeTopicAnalysis(target.key, current.actor ?? 'mark', { text: control.instructions, revision: control.revision },
            current.mode === 'one' ? { model: current.model, keepOther: true } : {});
          running.written = (running.written ?? 0) + 1;
          running.written_topics = [...(running.written_topics ?? []), { key: target.key, title: target.title }].slice(-50);
          running.dropped = (running.dropped ?? 0) + dropped.length;
          silentInRow = 0;
        } catch (error) {
          const reason = error instanceof HermesUnavailableError
            ? (failureText(error.failure) || 'The AI did not answer.')
            : error instanceof TopicAnalysisError ? error.message : 'The page could not be written.';
          running.failures = [...(running.failures ?? []), { key: target.key, title: target.title, reason }];
          // Pages already being written finish; no new page starts once the AI has stayed silent twice in a row.
          if (error instanceof HermesUnavailableError) {
            if (++silentInRow >= MAX_SILENT_TOPICS) {
              running.stopped = true;
              running.stopped_by ??= 'silence';
            }
          } else {
            silentInRow = 0;
          }
        } finally {
          writing.delete(target.key);
          done++;
          report();
        }
      }
    };
    await Promise.all(Array.from({ length: width }, worker));
    save({ ...running, status: 'ready', progress: undefined, updated_at: new Date().toISOString() });
    audit(current.actor ?? 'mark', 'topics.analysis', current.mode === 'one' ? `topics.analysis.${current.topic}` : 'topics.analysis',
      { mode: current.mode, ...(current.model ? { model: current.model } : {}), written: running.written, failed: running.failures?.length ?? 0, dropped: running.dropped, stopped: Boolean(running.stopped) });
    return true;
  } catch (error) {
    // Our own messages are safe to show; provider details never are.
    save({ ...running, status: 'failed', progress: undefined, updated_at: new Date().toISOString(),
      error: error instanceof TopicAnalysisError ? error.message : 'Analysis pages could not be written. Pages already written are kept. Check the AI connection in Control Center and retry.' });
    return false;
  } finally { busy = false; }
}

export function startTopicAnalysisWorker(options: { hermesInUse?: () => boolean } = {}) {
  if (timer) return;
  if (options.hermesInUse) hermesInUse = options.hermesInUse;
  const current = job();
  if (current.status === 'running') save({ ...current, status: 'failed', progress: undefined, updated_at: new Date().toISOString(),
    error: 'Writing analysis pages was interrupted by a dashboard restart. Pages already written are kept; run it again to finish the rest.' });
  timer = setInterval(() => void processTopicAnalysisJob(), 5_000);
  timer.unref();
}
