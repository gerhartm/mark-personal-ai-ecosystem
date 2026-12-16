import { createHash, randomUUID } from 'node:crypto';
import {
  AiConfigurationError, aiRoutes, classifyHermesFailure, estimateCost, failureLabel, failureText, openAIConfigured, type AiRoute, type AiUsage,
} from './ai-client.js';
import { all, audit, db, one, run } from './db.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import { TRIAL_KEY } from './extraction-trial.js';
import { sourceContent } from './ingestion.js';
import {
  claimKey, evidenceFingerprint, extractChunk, insertClaims, sourceEvidenceCounts, splitSource, type ExtractedClaim,
} from './source-processor.js';
import { activeOrganizationV2 } from './topic-organization.js';

/**
 * Re-extract claims: reads sources again with the model set for Claim
 * extraction now and replaces their claims, so the whole research comes from
 * one model and one set of instructions.
 *
 * A run reads every ingested source whose claims were extracted before claim
 * extraction moved to the route it is on now (the time comes from the audit
 * log; if the route never moved, every ingested source). The archive migrated
 * from the old dashboard is never read or changed. Each source goes part by
 * part through the source processor's own parts, passages, instructions and
 * checks, on the route the run started with. The new claims wait in
 * app_settings, and nothing in the research changes until Mark switches.
 *
 * The switch, in one transaction, writes the new claims as research events
 * and marks the claims they replace as kind 'replaced'. A replaced claim keeps
 * its row, passage and explanation, so a link to it still opens, but it leaves
 * the research, Topics, the timeline, search and counts. A source that failed,
 * came back without claims, changed after it was read, or that Mark keeps, is
 * left as it is. Undo hides the new claims the same way and brings the old
 * ones back.
 *
 * After a switch, filing new claims into the current Topics waits for the next
 * Topics rebuild, which replaces those topics anyway.
 */
export const REEXTRACT_KEY = 'claims.reextract';
const MAX_BODY = 1_000_000;
const MAX_ATTEMPTS = 3;
/** Waits before a failed part is tried again, per attempt; a rate limit waits longer. Tests set them to 0. */
export const reextractTiming = { retryMs: 30_000, rateLimitMs: 120_000 };
/** Claims that open with an unnamed speaker ("A speaker", "The guest", "An Aave participant"). */
export const UNNAMED_SPEAKER = /^(?:a|an|the|one|another)\s+(?:\S+\s+)?(?:speaker|participant|guest|host|panel(?:ist)?|interviewee|commentator|interview|discussion|conversation|podcast|episode)s?\b/i;

type RunStatus = 'running' | 'paused' | 'ready' | 'switched' | 'undone' | 'discarded';
type SourceStatus = 'queued' | 'reading' | 'ready' | 'failed' | 'empty' | 'switched' | 'kept' | 'changed' | 'undone';

export type ReextractSource = {
  source_id: string;
  title: string;
  status: SourceStatus;
  /** Research claims the source had when the run started. */
  old_claims: number;
  /** New claims read so far, without repeats. */
  new_claims: number;
  parts: number;
  done: number;
  error?: string;
};

export type ReextractRun = {
  id: string;
  status: RunStatus;
  route: AiRoute;
  /** When claim extraction moved to the route the run reads with, or null when it never moved. */
  since: string | null;
  started_at: string;
  started_by: string;
  finished_at?: string;
  /** Why the run paused, in fixed wording. */
  message?: string;
  /** After a failed call the run waits until then before trying again. */
  not_before?: string;
  calls: number;
  usage: AiUsage;
  seconds: number;
  sources: ReextractSource[];
  switched?: { at: string; by: string; sources: number; replaced: number; added: number; organization: string | null };
  undone?: { at: string; by: string; sources: number };
  /** Filing into Topics waits while the Topics organization is still this one. */
  hold?: { organization: string | null } | null;
};

type Replaced = { event_id: string; editorial: { kind: string; updated_at: string; updated_by: string } | null; fingerprint: string | null };
type Detail = {
  /** The source's research event IDs when the run started. */
  old: string[];
  hash?: string;
  parts: number;
  done: number;
  results: ExtractedClaim[][];
  attempts: number;
  failures: Array<{ part: number; error: string }>;
  /** What the switch changed, for undo. */
  snapshot?: { added: string[]; replaced: Replaced[]; processing: { event_count: number; dated_count: number; updated_at: string } | null };
};

export class ReextractError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

const now = () => new Date().toISOString();
const ACTIVE: RunStatus[] = ['running', 'paused', 'ready'];
let busy = false;
let timer: NodeJS.Timeout | undefined;
/** The parts of the source being read, so its text is read once rather than once per part. */
let cache: { sourceId: string; hash: string; parts: string[] } | null = null;

/* ------------------------------------------------------------------ *
 * Stored state
 * ------------------------------------------------------------------ */

function readSetting<T>(key: string): T | null {
  const row = one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key);
  if (!row?.value) return null;
  try { return JSON.parse(row.value) as T; } catch { return null; }
}
const writeSetting = (key: string, value: unknown) => run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', key, JSON.stringify(value));
const detailKey = (runId: string, sourceId: string) => `${REEXTRACT_KEY}.${runId}.${sourceId}`;

export const readRun = () => readSetting<ReextractRun>(REEXTRACT_KEY);
const saveRun = (value: ReextractRun) => writeSetting(REEXTRACT_KEY, value);
const readDetail = (runId: string, sourceId: string) => readSetting<Detail>(detailKey(runId, sourceId));
const writeDetail = (runId: string, sourceId: string, value: Detail) => writeSetting(detailKey(runId, sourceId), value);
function deleteDetails(runId: string) {
  const prefix = `${REEXTRACT_KEY}.${runId}.`;
  run('DELETE FROM app_settings WHERE substr(key, 1, ?) = ?', prefix.length, prefix);
}

/** The research event IDs of a source now. */
const researchEvents = (sourceId: string) =>
  all<{ id: string }>(`SELECT e.id FROM events e WHERE e.source_id = ? AND ${RESEARCH_EVENT} ORDER BY e.id`, sourceId).map((row) => row.id);
const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((id, index) => id === [...b].sort()[index]);

/** A source's new claims without repeats, the way the switch writes them. */
function uniqueClaims(sourceId: string, claims: ExtractedClaim[]) {
  const words = new Set<string>();
  const passages = new Set<string>();
  return claims.filter((claim) => {
    const key = claimKey(claim.claim);
    const passage = evidenceFingerprint(sourceId, claim.quote);
    if (words.has(key) || passages.has(passage)) return false;
    words.add(key);
    passages.add(passage);
    return true;
  });
}

/* ------------------------------------------------------------------ *
 * Which sources a run reads
 * ------------------------------------------------------------------ */

const sameRoute = (a: any, b: any) => a?.via === b?.via && a?.model === b?.model && a?.reasoning === b?.reasoning;

/** When claim extraction last moved to the route it is on now, from the audit log; null when it never moved. */
export function claimsRouteSince(): string | null {
  const current = aiRoutes().crypto_claims;
  for (const row of all<{ created_at: string; detail_json: string | null }>("SELECT created_at, detail_json FROM audit_log WHERE action = 'ai.routes' ORDER BY id DESC")) {
    let detail: any = null;
    try { detail = JSON.parse(row.detail_json ?? 'null'); } catch { continue; }
    const before = detail?.before?.crypto_claims;
    const after = detail?.after?.crypto_claims;
    if (!after || sameRoute(before, after)) continue;
    // The latest change of the claims route. If it is not the route in use, read every source.
    return sameRoute(after, current) ? row.created_at : null;
  }
  return null;
}

type ScopeRow = { source_id: string; title: string; parts: number; claims: number };

/** Ingested sources whose claims were extracted before claim extraction moved to the route it is on now. */
export function reextractScope(): { since: string | null; sources: ScopeRow[] } {
  const since = claimsRouteSince();
  const sources = all<ScopeRow>(
    `SELECT p.source_id, s.title, p.chunks_total AS parts,
            (SELECT count(*) FROM events e WHERE e.source_id = p.source_id AND ${RESEARCH_EVENT}) AS claims
       FROM source_processing p JOIN sources s ON s.source_id = p.source_id
      WHERE s.origin = 'ingested' AND p.status = 'ready' AND (? IS NULL OR p.updated_at < ?)
      ORDER BY s.captured_at, p.source_id`,
    since, since,
  );
  return { since, sources };
}

/** Cost and time per part on a model, from the Try extraction runs on it; null when there are none. */
function trialRate(model: string) {
  const runs = (readSetting<{ runs?: any[] }>(TRIAL_KEY)?.runs ?? [])
    .filter((trial) => trial?.status === 'ready' && trial.route?.via === 'openai' && trial.route?.model === model && Number(trial.parts) > 0);
  const parts = runs.reduce((sum, trial) => sum + Number(trial.parts), 0);
  if (!parts) return null;
  const usage = runs.reduce((sum, trial) => ({ input: sum.input + Number(trial.usage?.input ?? 0), output: sum.output + Number(trial.usage?.output ?? 0) }), { input: 0, output: 0 });
  const cost = estimateCost(model, usage);
  return { cost: cost == null ? null : cost / parts, seconds: runs.reduce((sum, trial) => sum + Number(trial.seconds ?? 0), 0) / parts, trials: runs.length };
}

/* ------------------------------------------------------------------ *
 * Starting, pausing, retrying, discarding
 * ------------------------------------------------------------------ */

export function startReextraction(actor: string) {
  const current = readRun();
  if (current && ACTIVE.includes(current.status)) {
    throw new ReextractError('run_active', 'A re-extraction is already under way. Switch to its claims or discard it first.', 409);
  }
  const route = aiRoutes().crypto_claims;
  if (route.via === 'openai' && !openAIConfigured()) {
    throw new ReextractError('no_key', 'Claim extraction is set to OpenAI direct, and no OpenAI key is set on the server.', 409);
  }
  const scope = reextractScope();
  if (!scope.sources.length) {
    throw new ReextractError('nothing_to_read', 'Every source on the site was already read with the model set for Claim extraction now.', 409);
  }
  const id = `reextract_${randomUUID()}`;
  db.transaction(() => {
    // An undone or discarded run leaves nothing to keep. A switched run keeps its record; its undo ends here.
    if (current && (current.status === 'undone' || current.status === 'discarded')) deleteDetails(current.id);
    const sources: ReextractSource[] = scope.sources.map((source) => {
      const old = researchEvents(source.source_id);
      writeDetail(id, source.source_id, { old, parts: 0, done: 0, results: [], attempts: 0, failures: [] });
      return { source_id: source.source_id, title: source.title, status: 'queued', old_claims: old.length, new_claims: 0, parts: Number(source.parts) || 0, done: 0 };
    });
    saveRun({
      id, status: 'running', route, since: scope.since, started_at: now(), started_by: actor,
      calls: 0, usage: { input: 0, output: 0, reasoning: 0 }, seconds: 0, sources, hold: current?.hold ?? null,
    });
    audit(actor, 'claims.reextract.start', id, {
      sources: sources.length, claims: sources.reduce((sum, source) => sum + source.old_claims, 0), route, since: scope.since,
    });
  })();
  return reextractStatus();
}

function changeRun(actor: string, action: string, allowed: RunStatus[], refusal: string, change: (value: ReextractRun) => void) {
  return db.transaction(() => {
    const value = readRun();
    if (!value || !allowed.includes(value.status)) throw new ReextractError('not_allowed', refusal, 409);
    change(value);
    saveRun(value);
    audit(actor, action, value.id, { status: value.status });
    return reextractStatus();
  })();
}

export const pauseReextraction = (actor: string) => changeRun(actor, 'claims.reextract.pause', ['running'], 'There is no re-extraction running to pause.', (value) => {
  value.status = 'paused';
  value.message = `Paused by ${actor}. The part being read now is kept.`;
});

export function resumeReextraction(actor: string) {
  const value = readRun();
  if (value?.status === 'paused' && value.route.via === 'openai' && !openAIConfigured()) {
    throw new ReextractError('no_key', 'No OpenAI key is set on the server, so the re-extraction cannot go on.', 409);
  }
  return changeRun(actor, 'claims.reextract.resume', ['paused'], 'There is no paused re-extraction to resume.', (item) => {
    item.status = 'running';
    delete item.message;
    delete item.not_before;
  });
}

/** Reads the sources that failed again, from the part that failed. */
export const retryReextraction = (actor: string) => changeRun(actor, 'claims.reextract.retry', ['running', 'paused', 'ready'], 'There is no re-extraction with failed sources to retry.', (value) => {
  const failed = value.sources.filter((source) => source.status === 'failed');
  if (!failed.length) throw new ReextractError('nothing_failed', 'No source failed.', 409);
  for (const source of failed) {
    const detail = readDetail(value.id, source.source_id);
    if (detail) writeDetail(value.id, source.source_id, { ...detail, attempts: 0, failures: [] });
    source.status = 'queued';
    delete source.error;
  }
  if (value.status === 'ready') {
    value.status = 'running';
    delete value.finished_at;
  }
});

export const discardReextraction = (actor: string) => changeRun(actor, 'claims.reextract.discard', ACTIVE, 'There is no re-extraction to discard.', (value) => {
  value.status = 'discarded';
  value.finished_at = now();
  delete value.message;
  delete value.not_before;
  deleteDetails(value.id);
});

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

async function sourceParts(sourceId: string) {
  if (cache?.sourceId === sourceId) return cache;
  const body = await sourceContent(sourceId, MAX_BODY + 1);
  if (body.length > MAX_BODY) throw new ReextractError('too_large', 'This source is over the one-million-character limit.');
  if (body.trim().length < 80) throw new ReextractError('no_text', 'The text of this source could not be read.');
  cache = { sourceId, hash: createHash('sha256').update(body).digest('hex'), parts: splitSource(body) };
  return cache;
}

/** Errors that no retry can fix: the run pauses until the key, credits or connection are put right. */
const stopsRun = (error: unknown) => error instanceof AiConfigurationError || ['auth', 'quota'].includes(classifyHermesFailure(error));
const partError = (error: unknown) => {
  if (error instanceof ReextractError) return error.message;
  const message = error instanceof Error ? error.message : String(error);
  return /unsupported_claim|unsupported_date|invalid_extraction|editorial_|JSON/i.test(message) ? 'its claims failed the evidence checks' : failureLabel(error);
};

/** Reads the next part of the run's current source. One part per call, so a pause or restart loses at most the part being read. */
export async function processReextraction(): Promise<boolean> {
  if (busy) return false;
  const value = readRun();
  if (!value || value.status !== 'running') return false;
  if (value.not_before && value.not_before > now()) return false;
  const source = value.sources.find((item) => item.status === 'reading') ?? value.sources.find((item) => item.status === 'queued');
  if (!source) {
    db.transaction(() => {
      const live = readRun();
      if (!live || live.id !== value.id || live.status !== 'running') return;
      live.status = 'ready';
      live.finished_at = now();
      saveRun(live);
      audit('re-extraction', 'claims.reextract.ready', live.id, {
        ready: live.sources.filter((item) => item.status === 'ready').length,
        failed: live.sources.filter((item) => item.status === 'failed').length,
        new_claims: live.sources.reduce((sum, item) => sum + item.new_claims, 0),
      });
    })();
    return false;
  }
  busy = true;
  try {
    await readPart(value, source);
    return true;
  } finally {
    busy = false;
  }
}

async function readPart(value: ReextractRun, source: ReextractSource) {
  const runId = value.id;
  const sourceId = source.source_id;
  const began = Date.now();
  let index = -1;
  let calls = 0;
  let usage: AiUsage = { input: 0, output: 0, reasoning: 0 };
  let detail: Detail | null = null;
  try {
    detail = readDetail(runId, sourceId);
    if (!detail) throw new ReextractError('lost', 'Its progress was lost. Discard this run and start again.');
    const text = await sourceParts(sourceId);
    if (detail.hash !== text.hash) {
      // The first part, or the source's text changed since an earlier part was read: read it from the start.
      Object.assign(detail, { hash: text.hash, parts: text.parts.length, done: 0, results: [], attempts: 0, failures: [] });
    }
    index = detail.done;
    let claims: ExtractedClaim[] = [];
    if (index < detail.parts) {
      // Like the source processor, each part sees the claims of the three parts before it.
      const prior = detail.results.slice(Math.max(0, index - 3), index).flat().map((claim) => claim.claim);
      claims = await extractChunk(text.parts[index], source.title, prior, {
        route: value.route,
        spent: (spent) => {
          calls++;
          usage = { input: usage.input + spent.input, output: usage.output + spent.output, reasoning: usage.reasoning + spent.reasoning };
        },
      });
    }
    const read = detail;
    db.transaction(() => {
      const live = readRun();
      // A part read while the run was paused is kept; one read for a discarded run is not.
      if (!live || live.id !== runId || !['running', 'paused'].includes(live.status)) return;
      if (index < read.parts) read.results[index] = claims;
      read.done = Math.min(read.parts, index + 1);
      read.attempts = 0;
      writeDetail(runId, sourceId, read);
      tally(live, calls, usage, began);
      const item = live.sources.find((entry) => entry.source_id === sourceId)!;
      item.parts = read.parts;
      item.done = read.done;
      item.new_claims = uniqueClaims(sourceId, read.results.flat()).length;
      item.status = read.done < read.parts ? 'reading' : item.new_claims ? 'ready' : 'empty';
      delete item.error;
      saveRun(live);
    })();
    // The next source's text is read fresh.
    if (detail.done >= detail.parts && cache?.sourceId === sourceId) cache = null;
  } catch (error) {
    db.transaction(() => {
      const live = readRun();
      // Nothing is kept for a run that was discarded while the part was read.
      if (!live || live.id !== runId || !['running', 'paused'].includes(live.status)) return;
      tally(live, Math.max(calls, error instanceof ReextractError ? 0 : 1), usage, began);
      if (stopsRun(error)) {
        if (live.status === 'running') {
          live.status = 'paused';
          live.message = `Paused: ${error instanceof AiConfigurationError ? error.message : failureText(classifyHermesFailure(error))} Resume once that is fixed.`;
        }
        saveRun(live);
        return;
      }
      const item = live.sources.find((entry) => entry.source_id === sourceId)!;
      // The progress as this call left it, with the parts of a text read for the first time.
      const kept = detail;
      const attempts = (kept?.attempts ?? 0) + 1;
      const where = index >= 0 && kept?.parts ? `Part ${index + 1} of ${kept.parts}` : 'Reading its text';
      if (kept?.parts) item.parts = kept.parts;
      if (!kept || attempts >= MAX_ATTEMPTS || error instanceof ReextractError) {
        if (kept) writeDetail(runId, sourceId, { ...kept, attempts, failures: [...kept.failures, { part: Math.max(0, index + 1), error: partError(error) }] });
        item.status = 'failed';
        item.error = `${where} failed${attempts > 1 ? ` ${attempts} times` : ''}: ${partError(error)}. This source keeps its current claims.`;
        if (cache?.sourceId === sourceId) cache = null;
      } else {
        writeDetail(runId, sourceId, { ...kept, attempts });
        // Try again after a pause; a rate limit waits longer.
        const wait = (classifyHermesFailure(error) === 'rate_limit' ? reextractTiming.rateLimitMs : reextractTiming.retryMs) * attempts;
        live.not_before = new Date(Date.now() + wait).toISOString();
      }
      saveRun(live);
    })();
  }
}

function tally(value: ReextractRun, calls: number, usage: AiUsage, began: number) {
  value.calls += calls;
  value.usage = { input: value.usage.input + usage.input, output: value.usage.output + usage.output, reasoning: value.usage.reasoning + usage.reasoning };
  value.seconds += Math.round((Date.now() - began) / 1000);
}

/* ------------------------------------------------------------------ *
 * Switching and undoing
 * ------------------------------------------------------------------ */

/** Takes a claim out of the research: kind 'replaced', and its passage under another fingerprint so a new claim can quote it. */
function retire(eventId: string, tag: string, at: string, actor: string): Replaced {
  const editorial = one<{ kind: string; updated_at: string; updated_by: string }>('SELECT kind, updated_at, updated_by FROM event_editorial WHERE event_id = ?', eventId) ?? null;
  if (editorial) run("UPDATE event_editorial SET kind = 'replaced', updated_at = ?, updated_by = ? WHERE event_id = ?", at, actor, eventId);
  else run("INSERT INTO event_editorial (event_id, kind, headline, content_json, updated_at, updated_by) VALUES (?, 'replaced', '', '{}', ?, ?)", eventId, at, actor);
  const evidence = one<{ fingerprint: string }>('SELECT fingerprint FROM event_evidence WHERE event_id = ?', eventId);
  if (evidence) run('UPDATE event_evidence SET fingerprint = ? WHERE event_id = ?', `${tag}:${evidence.fingerprint}`, eventId);
  return { event_id: eventId, editorial, fingerprint: evidence?.fingerprint ?? null };
}

/** Puts a replaced claim back as it was. */
function restore(entry: Replaced) {
  if (entry.editorial) {
    run("UPDATE event_editorial SET kind = ?, updated_at = ?, updated_by = ? WHERE event_id = ? AND kind = 'replaced'",
      entry.editorial.kind, entry.editorial.updated_at, entry.editorial.updated_by, entry.event_id);
  } else {
    run("DELETE FROM event_editorial WHERE event_id = ? AND kind = 'replaced'", entry.event_id);
  }
  if (entry.fingerprint && !one('SELECT 1 FROM event_evidence WHERE fingerprint = ? AND event_id <> ?', entry.fingerprint, entry.event_id)) {
    run('UPDATE event_evidence SET fingerprint = ? WHERE event_id = ?', entry.fingerprint, entry.event_id);
  }
}

/** Replaces the claims of every finished source, except those Mark keeps, in one transaction. */
export function switchReextraction(actor: string, input: unknown) {
  const body = (input && typeof input === 'object' ? input : {}) as { keep?: unknown };
  const keep = new Set(Array.isArray(body.keep) ? body.keep.map(String) : []);
  return db.transaction(() => {
    const value = readRun();
    if (!value || value.status !== 'ready') {
      throw new ReextractError('not_ready', value?.status === 'running' || value?.status === 'paused'
        ? 'The re-extraction is still reading sources. Switch once it has finished.'
        : 'There is no finished re-extraction to switch to.', 409);
    }
    const at = now();
    const organization = activeOrganizationV2()?.generated_at ?? null;
    let sources = 0;
    let replaced = 0;
    let added = 0;
    for (const item of value.sources) {
      if (item.status !== 'ready') continue;
      if (keep.has(item.source_id)) {
        item.status = 'kept';
        continue;
      }
      const detail = readDetail(value.id, item.source_id);
      const claims = detail ? uniqueClaims(item.source_id, detail.results.flat()) : [];
      if (!detail || !claims.length) {
        item.status = 'empty';
        continue;
      }
      if (!sameIds(researchEvents(item.source_id), detail.old)) {
        item.status = 'changed';
        item.error = 'Its claims changed after it was read, so it keeps them. A new run reads it again.';
        continue;
      }
      const processing = one<{ event_count: number; dated_count: number; updated_at: string }>(
        'SELECT event_count, dated_count, updated_at FROM source_processing WHERE source_id = ?', item.source_id) ?? null;
      const retired = detail.old.map((eventId) => retire(eventId, `${value.id}:replaced`, at, actor));
      const written = insertClaims(item.source_id, claims);
      const counts = sourceEvidenceCounts(item.source_id);
      run('UPDATE source_processing SET event_count = ?, dated_count = ?, updated_at = ? WHERE source_id = ?', counts.events, counts.dates, at, item.source_id);
      // The new claims are in the research now; only what undo needs is kept.
      writeDetail(value.id, item.source_id, { ...detail, results: [], snapshot: { added: written, replaced: retired, processing } });
      item.status = 'switched';
      item.new_claims = written.length;
      sources++;
      replaced += retired.length;
      added += written.length;
    }
    if (!sources) {
      throw new ReextractError('nothing_to_switch', 'No source was switched: every finished source was kept, came back without claims, or changed after it was read.', 409);
    }
    value.status = 'switched';
    value.switched = { at, by: actor, sources, replaced, added, organization };
    // The current topics are rebuilt next; until then new claims are not filed into them.
    value.hold = { organization };
    saveRun(value);
    audit(actor, 'claims.reextract.switch', value.id, {
      sources, replaced, added,
      kept: value.sources.filter((item) => item.status === 'kept').length,
      changed: value.sources.filter((item) => item.status === 'changed').length,
    });
    return { sources, replaced, added };
  })();
}

/** Puts back the claims the last switch replaced, and takes its new claims out of the research the same way. */
export function undoReextraction(actor: string) {
  return db.transaction(() => {
    const value = readRun();
    if (!value || value.status !== 'switched') throw new ReextractError('nothing_to_undo', 'There is no switch to undo.', 409);
    const at = now();
    let sources = 0;
    for (const item of [...value.sources].reverse()) {
      if (item.status !== 'switched') continue;
      const snapshot = readDetail(value.id, item.source_id)?.snapshot;
      if (!snapshot) continue;
      for (const eventId of snapshot.added) retire(eventId, `${value.id}:undone`, at, actor);
      for (const entry of snapshot.replaced) restore(entry);
      const counts = sourceEvidenceCounts(item.source_id);
      run('UPDATE source_processing SET event_count = ?, dated_count = ?, updated_at = ? WHERE source_id = ?',
        counts.events, counts.dates, snapshot.processing?.updated_at ?? at, item.source_id);
      item.status = 'undone';
      sources++;
    }
    const organization = activeOrganizationV2()?.generated_at ?? null;
    // Topics rebuilt from the new claims lose them now. The old claims are not filed into those topics; the next rebuild places them.
    value.hold = organization !== (value.switched?.organization ?? null) ? { organization } : null;
    value.status = 'undone';
    value.undone = { at, by: actor, sources };
    saveRun(value);
    audit(actor, 'claims.reextract.undo', value.id, { sources });
    return { sources };
  })();
}

/** True while filing new claims into Topics waits for a Topics rebuild after a switch. */
export function reextractHoldsFiling() {
  const hold = readRun()?.hold;
  return Boolean(hold) && (activeOrganizationV2()?.generated_at ?? null) === hold!.organization;
}

/** Files new claims into the current Topics again without waiting for a rebuild. */
export function resumeFiling(actor: string) {
  return db.transaction(() => {
    const value = readRun();
    if (!value?.hold) throw new ReextractError('not_held', 'Filing into Topics is not waiting.', 409);
    value.hold = null;
    saveRun(value);
    audit(actor, 'claims.reextract.filing', value.id, { resumed: true });
    return reextractStatus();
  })();
}

/* ------------------------------------------------------------------ *
 * What the panel shows
 * ------------------------------------------------------------------ */

type ClaimView = { claim: string; headline: string | null; quote: string | null; category: string | null; significance: number | null; part?: number; event_id?: string };

function storedClaims(ids: string[]): ClaimView[] {
  if (!ids.length) return [];
  const views: ClaimView[] = [];
  for (let start = 0; start < ids.length; start += 400) {
    const batch = ids.slice(start, start + 400);
    views.push(...all<ClaimView>(
      `SELECT e.id AS event_id, COALESCE((SELECT i.text FROM event_insights i WHERE i.event_id = e.id ORDER BY i.position LIMIT 1), e.summary) AS claim,
              (SELECT ed.headline FROM event_editorial ed WHERE ed.event_id = e.id AND ed.headline <> '') AS headline,
              COALESCE((SELECT ev.quote FROM event_evidence ev WHERE ev.event_id = e.id), e.raw_text) AS quote,
              e.primary_category AS category, e.significance
         FROM events e WHERE e.id IN (${batch.map(() => '?').join(',')}) ORDER BY e.id`, ...batch));
  }
  return views;
}

/** Before and after, for the sources that finished: claims, claims opening with an unnamed speaker, and claims by category. */
function preview(value: ReextractRun) {
  const ready = value.sources.filter((source) => source.status === 'ready');
  const before = new Map<string, number>();
  const after = new Map<string, number>();
  let oldClaims = 0;
  let newClaims = 0;
  let oldUnnamed = 0;
  let newUnnamed = 0;
  for (const source of ready) {
    const detail = readDetail(value.id, source.source_id);
    if (!detail) continue;
    for (const claim of storedClaims(detail.old)) {
      oldClaims++;
      if (UNNAMED_SPEAKER.test(String(claim.claim ?? '').trim())) oldUnnamed++;
      before.set(claim.category ?? 'unsorted', (before.get(claim.category ?? 'unsorted') ?? 0) + 1);
    }
    for (const claim of uniqueClaims(source.source_id, detail.results.flat())) {
      newClaims++;
      if (UNNAMED_SPEAKER.test(claim.claim.trim())) newUnnamed++;
      after.set(claim.category, (after.get(claim.category) ?? 0) + 1);
    }
  }
  const categories = [...new Set([...before.keys(), ...after.keys()])]
    .map((category) => ({ category, before: before.get(category) ?? 0, after: after.get(category) ?? 0 }))
    .sort((a, b) => b.after - a.after || b.before - a.before);
  return { sources: ready.length, old_claims: oldClaims, new_claims: newClaims, old_unnamed: oldUnnamed, new_unnamed: newUnnamed, categories };
}

export function reextractStatus() {
  const route = aiRoutes().crypto_claims;
  const value = readRun();
  const active = Boolean(value && ACTIVE.includes(value.status));
  const scope = active ? null : reextractScope();
  const reading = active ? value!.route : route;
  const rate = reading.via === 'openai' ? trialRate(reading.model) : null;
  const scopeParts = scope?.sources.reduce((sum, source) => sum + (Number(source.parts) || 1), 0) ?? 0;

  let progress: null | {
    sources: number; finished: number; failed: number; parts: number; done: number; new_claims: number; old_claims: number;
    cost: number | null; projected_cost: number | null; minutes_left: number | null;
  } = null;
  if (value) {
    const parts = value.sources.reduce((sum, source) => sum + source.parts, 0);
    const done = value.sources.reduce((sum, source) => sum + (source.status === 'failed' ? source.parts : source.done), 0);
    const cost = value.route.via === 'openai' ? estimateCost(value.route.model, value.usage) : null;
    const perPart = done > 0 ? value.seconds / done : rate?.seconds ?? null;
    progress = {
      sources: value.sources.length,
      finished: value.sources.filter((source) => !['queued', 'reading'].includes(source.status)).length,
      failed: value.sources.filter((source) => source.status === 'failed').length,
      parts, done,
      new_claims: value.sources.reduce((sum, source) => sum + source.new_claims, 0),
      old_claims: value.sources.reduce((sum, source) => sum + source.old_claims, 0),
      cost,
      // After a few parts the run's own pace and spend are the best guide.
      projected_cost: cost != null && done >= 5 ? (cost / done) * parts : rate?.cost != null ? rate.cost * parts : null,
      minutes_left: value.status === 'running' || value.status === 'paused' ? (perPart == null ? null : Math.round((perPart * Math.max(0, parts - done)) / 60)) : 0,
    };
  }
  const organization = activeOrganizationV2()?.generated_at ?? null;
  return {
    key: openAIConfigured(),
    route,
    since: scope ? scope.since : value?.since ?? null,
    scope: scope ? {
      since: scope.since,
      sources: scope.sources.length,
      claims: scope.sources.reduce((sum, source) => sum + Number(source.claims), 0),
      parts: scopeParts,
      cost: rate?.cost != null ? rate.cost * scopeParts : null,
      minutes: rate ? Math.round((rate.seconds * scopeParts) / 60) : null,
      trials: rate?.trials ?? 0,
    } : null,
    run: value ? { ...value, sources: undefined } : null,
    progress,
    sources: value?.sources ?? [],
    preview: value?.status === 'ready' ? preview(value) : null,
    topics: {
      filing_held: reextractHoldsFiling(),
      rebuilt_since_switch: value?.status === 'switched' ? organization !== (value.switched?.organization ?? null) : false,
    },
  };
}

/** One source's claims before and after, for comparing them in the panel. */
export function reextractSource(sourceId: string) {
  const value = readRun();
  const source = value?.sources.find((item) => item.source_id === sourceId);
  if (!value || !source) throw new ReextractError('unknown_source', 'That source is not in the re-extraction.', 404);
  const detail = readDetail(value.id, sourceId);
  let fresh: ClaimView[] = [];
  if (detail?.snapshot) fresh = storedClaims(detail.snapshot.added);
  else if (detail) {
    const partOf = new Map(detail.results.flatMap((claims, part) => claims.map((claim) => [claim, part + 1] as const)));
    fresh = uniqueClaims(sourceId, detail.results.flat()).map((claim) => ({
      claim: claim.claim, headline: claim.editorial?.headline ?? null, quote: claim.quote, category: claim.category, significance: claim.significance, part: partOf.get(claim),
    }));
  }
  return {
    source_id: source.source_id, title: source.title, status: source.status, error: source.error ?? null,
    old: storedClaims(detail?.old ?? []),
    new: fresh,
    failures: detail?.failures ?? [],
  };
}

export function startReextractionWorker() {
  if (timer) return;
  timer = setInterval(() => void processReextraction(), 5_000);
  timer.unref();
}
