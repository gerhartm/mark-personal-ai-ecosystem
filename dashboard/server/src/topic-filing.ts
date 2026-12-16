import { fileNewClaims } from './topic-organization.js';
import { topicRebuildBusy } from './topic-jobs.js';
import { topicWaitingBusy } from './topic-waiting-job.js';
import { topicAnalysisBusy } from './topic-analysis-job.js';
import { topicMergeBusy } from './topic-merge-job.js';
import { reextractHoldsFiling } from './reextraction.js';

/**
 * Files newly processed claims into Topics on its own timer, so source
 * processing never waits for it. Claims committed during a rebuild or before a
 * restart are picked up on a later run. When the AI is unavailable, filing
 * pauses for a while instead of retrying every minute.
 */
const INTERVAL = 60_000;
const BACKOFF = 15 * 60_000;
let busy = false;
let pausedUntil = 0;
let timer: NodeJS.Timeout | undefined;

/** True while a filing run is waiting on the AI, so a long job can start after it. */
export const topicFilingRunning = () => busy;

export async function runTopicFiling(now = Date.now()) {
  if (busy || now < pausedUntil) return null;
  busy = true;
  try {
    // Filing waits while a rebuild, a regrouping of waiting claims or a duplicate search is working on Topics.
    // It also waits while analysis pages are written, so pages are written from topics that are not changing,
    // and after re-extracted claims replace the old ones, until Topics are rebuilt from them.
    return await fileNewClaims({ limit: 20, rebuildBusy: () => topicRebuildBusy() || topicWaitingBusy() || topicAnalysisBusy() || topicMergeBusy() || reextractHoldsFiling() });
  } catch (error) {
    pausedUntil = Date.now() + BACKOFF;
    console.warn('[topics] filing paused', error instanceof Error ? error.message : error);
    return null;
  } finally { busy = false; }
}

export function startTopicFilingWorker() {
  if (timer || !process.env.HERMES_BASE_URL || process.env.SOURCE_PROCESSING_ENABLED === 'false') return;
  timer = setInterval(() => void runTopicFiling(), INTERVAL);
  timer.unref();
}
