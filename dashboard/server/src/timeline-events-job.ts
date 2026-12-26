import { randomUUID } from 'node:crypto';
import { effectiveRoute, estimateCost, taskTotals } from './ai-client.js';
import { all, audit, one, run } from './db.js';
import { dateSpan, gapDays } from './event-timing.js';
import { eventViews, forgetTimelineEvents, isEarly, isShown, readRecords, timelineLive } from './timeline-events.js';
import { comparingLeft, dateEvents, joinEvents, type Joined } from './timeline-joining.js';
import { addImportedDates, choosePassagesAgain, fileFindings, importedDates, instructionMark, readSource, RULES_VERSION, TIMELINE_TASK, unfiledFindings, UnusableAnswerError } from './timeline-reading.js';
import { countByItself, setWebAuto, webAuto, webByItself, webDates, webLeft, WEB_TASK, type Looked, type WebGroup, type WebRequest } from './timeline-web.js';
import { failureText, HermesUnavailableError } from './topic-organization.js';

/**
 * Reads sources for what happened, in the background, several at once, saving
 * each as it is finished. "list" reads the sources it is given; "all" reads
 * every source not read yet, or read before its release date or the instruction
 * changed, newest first, and brings in the dates of the original import. "auto"
 * is the site itself, reading new sources once the Timeline shows these events;
 * it never reads one again because of the instruction. Findings are compared
 * with the events already there as the run goes along. After the reading, and in
 * a "compare" run without any, events the sources do not date are looked up and
 * events told twice are joined (timeline-joining.ts). A "web" run searches the
 * web for the day of events that have none (timeline-web.ts); the site does that
 * itself for new events once Mark has started one.
 *
 * A source without a usable answer is listed with the reason and tried again by
 * the next run. Two sources in a row with no answer from the AI at all end the
 * run, keeping everything already read.
 */
export type TimelineMode = 'list' | 'all' | 'auto' | 'compare' | 'web';
export const READ_LIST_LIMIT = 500;
/** Sources read at once on the direct OpenAI route; through Hermes, one at a time. */
export const READ_CONCURRENCY = { openai: 4, hermes: 1 };
const AUTO_AT_ONCE = 3;
const MAX_SILENT = 2;
const KEY = 'timeline.events.job';
/** What reading and comparing cost per character of text, in dollars: from the first five episodes (24 December 2026), until a run has shown it here. */
const RATE_AT_FIRST = 0.85 / 262_000;
/** What comparing an event with the rest, or looking up its date, costs about, in dollars. */
const COMPARE_COST = 0.001;
/** A run has to read this much text before its cost says anything about the next. */
const RATE_FROM = 60_000;
/** What looking up one event on the web costs about, in dollars, until a run has shown it here: a search or two and the text they bring in. */
const WEB_COST_AT_FIRST = 0.06;
/** A run has to look up this many events before its cost says anything about the next. */
const WEB_COST_FROM = 5;

type Failure = { source_id: string; title: string; reason: string };
type RunStep = 'dating' | 'joining' | 'web';
type TimelineJob = {
  id?: string;
  status: 'idle' | 'queued' | 'running' | 'ready' | 'failed';
  mode?: TimelineMode;
  sources?: string[];
  /** What a web run looks up. */
  web?: WebRequest;
  actor?: string;
  requested_at?: string;
  updated_at?: string;
  /** comparing: how many are left of what the step under way goes through. */
  progress?: { done: number; total: number; reading: string[]; comparing: number; step?: RunStep };
  read?: number;
  found?: number;
  /** Events that got a date from the AI's general knowledge, and entries that became one, in this run. */
  dated?: number;
  joined?: Joined[];
  /** Events looked up on the web in this run, and how many of them the AI gave no answer for, with the reason of the last. */
  looked?: Looked[];
  unanswered?: { count: number; reason: string };
  failures?: Failure[];
  stopped?: boolean;
  stopped_by?: 'silence' | 'mark';
  /** What the run used, at the listed prices. */
  spent?: { calls: number; dollars: number | null };
  /** Dollars per character of text in the last run that read enough to tell, and per event in the last that looked up enough. */
  rate?: number;
  web_cost?: number;
  error?: string;
};

let busy = false;
let stopAsked = false;
let timer: NodeJS.Timeout | undefined;

function job(): TimelineJob {
  const row = one<{ value: string }>('SELECT value FROM app_settings WHERE key=?', KEY);
  return row ? JSON.parse(row.value) : { status: 'idle' };
}
function save(value: TimelineJob) {
  run('INSERT OR REPLACE INTO app_settings(key,value) VALUES (?,?)', KEY, JSON.stringify(value));
  return value;
}
const stamp = () => new Date().toISOString();

export const timelineJobBusy = () => ['queued', 'running'].includes(job().status);

type Target = { source_id: string; title: string };
type Candidate = Target & { released_on: string | null; captured_at: string | null; processing: string | null };
/** Sources that have not been read, those read before their release date changed, and those read with an earlier instruction. An imported item has dates but no text, so it is taken in, not read. */
function toRead(): { fresh: Candidate[]; changed: Candidate[]; older: Candidate[] } {
  const records = readRecords();
  const instruction = instructionMark();
  const imported = importedDates();
  const rows = all<Candidate>(`SELECT s.source_id, COALESCE(NULLIF(s.title,''), 'Stored source') AS title, s.released_on, s.captured_at,
      (SELECT status FROM source_processing p WHERE p.source_id = s.source_id) AS processing FROM sources s
      ORDER BY COALESCE(s.released_on, s.captured_at) DESC, s.source_id`).filter((row) => !row.processing || row.processing === 'ready');
  const read = (row: Candidate) => { const record = records.get(row.source_id); return record?.from === 'ai' ? record : null; };
  return {
    fresh: rows.filter((row) => !records.has(row.source_id) && !imported.has(row.source_id)),
    changed: rows.filter((row) => { const record = read(row); return record && record.released_on !== row.released_on; }),
    older: rows.filter((row) => { const record = read(row); return record && record.released_on === row.released_on && (record.rules !== RULES_VERSION || record.instruction !== instruction); }),
  };
}

/** How much text each source has, counted once: a stored text does not change. */
const lengths = new Map<string, number>();
function textOf(sources: Target[]) {
  if (sources.some((source) => !lengths.has(source.source_id))) {
    for (const row of all<{ id: string; size: number }>("SELECT canonical_id AS id, max(length(body)) AS size FROM search_index WHERE kind = 'source' GROUP BY canonical_id")) lengths.set(row.id, row.size);
    for (const source of sources) if (!lengths.has(source.source_id)) lengths.set(source.source_id, 0);
  }
  return sources.reduce((sum, source) => sum + lengths.get(source.source_id)!, 0);
}

export function queueTimelineRead(actor: string, mode: TimelineMode, sources?: string[], web?: WebRequest) {
  const current = job();
  if (current.status === 'queued' || current.status === 'running') return current;
  audit(actor, 'timeline.events.read', 'timeline.events', { mode, ...(sources ? { sources: sources.length } : {}), ...(web ? { web } : {}) });
  // Once Mark has had a group of events looked up, the site does it for new ones, unless he has said otherwise.
  if (web && 'group' in web && !webAuto()) setWebAuto(actor, true);
  return save({ id: randomUUID(), status: 'queued', mode, sources, ...(web ? { web } : {}), actor, requested_at: stamp(), updated_at: stamp(), rate: current.rate, web_cost: current.web_cost });
}

/** Ends a run once the sources being read are finished; they are kept. */
export function stopTimelineRead(actor: string) {
  const current = job();
  if (current.status === 'queued') return save({ ...current, status: 'ready', read: 0, found: 0, failures: [], stopped: true, stopped_by: 'mark', updated_at: stamp() });
  if (current.status === 'running' && !stopAsked) {
    audit(actor, 'timeline.events.stop', 'timeline.events', { mode: current.mode });
    stopAsked = true;
  }
  return current;
}

const tally = (counts: Array<Record<string, number>>) => counts.reduce<Record<string, number>>((sum, each) => { for (const [name, count] of Object.entries(each)) sum[name] = (sum[name] ?? 0) + count; return sum; }, {});

/** The job, what has been read and found, what is left and what that would cost, and the events that need a look. */
export function timelineEventsStatus() {
  const records = [...readRecords().values()];
  const read = records.filter((record) => record.from === 'ai');
  const { fresh, changed, older } = toRead();
  const every = eventViews();
  const views = every.filter((view) => !view.hidden && !view.imported);
  const shown = views.filter(isShown);
  const undated = views.filter((view) => !view.when);
  // A page on the web can show a date far from what a source says; then one of the two can be about something else.
  const far = ({ when }: (typeof views)[number]) => when!.by === 'web' && Boolean(when!.said) && gapDays(dateSpan(when!.date, when!.precision)!, dateSpan(when!.said!.date, when!.said!.precision)!) > 45;
  const differ = shown.filter((view) => view.when!.by !== 'mark' && (view.when!.known_differs || view.when!.others.length || far(view)));
  const left = comparingLeft();
  const route = effectiveRoute(TIMELINE_TASK);
  const next = [...changed, ...fresh, ...older];
  const { sources: listed, rate, web: _, web_cost, ...current } = job();
  const searching = effectiveRoute(WEB_TASK);
  const brief = (view: (typeof views)[number]) => ({ id: view.id, title: view.title, date: view.when?.date ?? null, precision: view.when?.precision ?? null, sources: view.findings.length });
  return {
    ...current,
    ...(listed ? { listed: listed.length } : {}),
    stopping: stopAsked && current.status === 'running',
    live: timelineLive(),
    model: route.via === 'openai' ? route.model ?? null : 'Hermes',
    sources: { total: records.length + fresh.length, read: read.length, imported: records.length - read.length, waiting: fresh.length, changed: changed.length, older: older.length, partly: read.filter((record) => record.failed_parts).length },
    events: {
      dated: shown.length, undated: undated.length, several: shown.filter((view) => view.findings.length > 1).length,
      known: shown.filter((view) => view.when!.by === 'known').length, web: shown.filter((view) => view.when!.by === 'web').length, unfiled: unfiledFindings().length,
      /** Left off: only the import has them, or they are older than Bitcoin. */
      imported: every.filter((view) => !view.hidden && view.imported).length, early: views.filter(isEarly).length,
    },
    /** Events not compared with the rest yet, and those without a day whose date has not been looked up. */
    left: { ...left, estimate: Math.round((left.compare + left.date) * COMPARE_COST * 100) / 100 },
    /** Events the web has not been searched for, by kind, what one costs about, and whether the site looks up new ones by itself. */
    web: { left: webLeft(), cost: web_cost ?? WEB_COST_AT_FIRST, auto: webAuto(), model: searching.via === 'openai' ? searching.model ?? null : null },
    left_out: tally(records.map((record) => record.left_out)), corrected: tally(records.map((record) => record.corrected ?? {})),
    remaining: next.length, estimate: Math.round(textOf(next) * (rate ?? RATE_AT_FIRST) * 100) / 100,
    undated: undated.sort((a, b) => b.weight - a.weight || b.findings.length - a.findings.length).slice(0, 60).map(brief),
    hidden: every.filter((view) => view.hidden).map(brief),
    check: differ.slice(0, 60).map((view) => ({ ...brief(view), by: view.when!.by, known: view.when!.known_differs, others: [...view.when!.others.map((other) => other.date), ...(far(view) && !view.when!.others.length ? [view.when!.said!.date] : [])] })),
  };
}

export async function processTimelineJob() {
  if (busy) return false;
  const current = job();
  if (current.status !== 'queued') return false;
  busy = true;
  stopAsked = false;
  const before = [taskTotals(TIMELINE_TASK), taskTotals(WEB_TASK)];
  const running: TimelineJob = { ...current, status: 'running', updated_at: stamp(), read: 0, found: 0, failures: [] };
  save(running);
  const reading = new Map<string, string>();
  let done = 0;
  let total = 0;
  let comparing = 0;
  let step: RunStep | undefined;
  const report = () => save({ ...running, progress: { done, total, reading: [...reading.values()], comparing, ...(step ? { step } : {}) }, updated_at: stamp() });
  // Comparing runs one batch at a time, beside the reading.
  let filing: Promise<unknown> | null = null;
  let filingError: unknown = null;
  const compare = () => {
    filing ??= fileFindings((left) => { comparing = left; report(); })
      .catch((error) => { filingError = error; }).finally(() => { filing = null; comparing = 0; });
    return filing;
  };
  try {
    if (current.mode === 'all') addImportedDates();
    const { fresh, changed, older } = toRead();
    const targets: Target[] = current.mode === 'list'
      ? [...new Set(current.sources ?? [])].flatMap((id) => all<Target>("SELECT source_id, COALESCE(NULLIF(title,''), 'Stored source') AS title FROM sources WHERE source_id = ?", id))
      : current.mode === 'auto' ? autoTargets() : current.mode === 'compare' || current.mode === 'web' ? [] : [...changed, ...fresh, ...older];
    total = targets.length;
    const width = Math.max(1, Math.min(READ_CONCURRENCY[effectiveRoute(TIMELINE_TASK).via], targets.length));
    let next = 0;
    let silent = 0;
    let characters = 0;
    const worker = async () => {
      while (!running.stopped && next < targets.length) {
        if (stopAsked) {
          running.stopped = true;
          running.stopped_by = 'mark';
          break;
        }
        const target = targets[next++];
        reading.set(target.source_id, target.title);
        report();
        try {
          const record = await readSource(target.source_id);
          running.read = (running.read ?? 0) + 1;
          running.found = (running.found ?? 0) + record.findings.length;
          characters += textOf([target]);
          silent = 0;
          if (unfiledFindings().length >= 25) void compare();
        } catch (error) {
          const noAnswer = error instanceof HermesUnavailableError;
          const reason = noAnswer ? failureText(error.failure) || 'The AI did not answer.' : error instanceof UnusableAnswerError ? error.message : 'The text of this source could not be read.';
          running.failures = [...(running.failures ?? []), { source_id: target.source_id, title: target.title, reason }];
          silent = noAnswer ? silent + 1 : 0;
          if (silent >= MAX_SILENT) {
            running.stopped = true;
            running.stopped_by ??= 'silence';
          }
        } finally {
          reading.delete(target.source_id);
          done++;
          report();
        }
      }
    };
    await Promise.all(Array.from({ length: width }, worker));
    // Whatever ended the reading, what was found is filed.
    while (filing) await filing;
    filingError = null;
    await compare();
    // Then every event that has not been through it is looked up and compared with the rest, unless the run was ended.
    if (!running.stopped && !filingError) {
      const after = (left: number) => { comparing = left; report(); return !stopAsked; };
      const begin = (name: typeof step) => { step = name; comparing = 0; report(); };
      const actor = current.actor ?? 'site';
      const join = async () => {
        begin('joining');
        const joins = await joinEvents(actor, after);
        running.joined = [...(running.joined ?? []), ...joins.joined];
        return joins.finished;
      };
      /** Searches the web, and compares the events that got another date with the rest. */
      const search = async (request: WebRequest) => {
        begin('web');
        const found = await webDates(request, after);
        running.looked = found.looked;
        if (found.failed) running.unanswered = { count: found.failed, reason: failureText(found.failure) || 'The AI did not answer.' };
        if (found.silent) { running.stopped = true; running.stopped_by = 'silence'; }
        return !stopAsked && await join() && (found.finished || found.silent);
      };
      try {
        let finished = true;
        if (current.mode === 'web') finished = !current.web || await search(current.web);
        else {
          begin('dating');
          const dates = await dateEvents(after);
          running.dated = dates.dated;
          finished = dates.finished && await join();
          const more = finished && current.mode === 'auto' ? webByItself() : null;
          if (more) {
            finished = await search(more);
            countByItself(running.looked?.length ?? 0);
          }
        }
        if (!finished) { running.stopped = true; running.stopped_by ??= 'mark'; }
      } catch (error) { filingError = error; }
      step = undefined;
      comparing = 0;
    }
    if (current.mode === 'auto' && (running.failures?.length || running.unanswered || filingError)) quietUntil = Date.now() + 60 * 60_000;
    // The two jobs can run on different models.
    const spent = ([TIMELINE_TASK, WEB_TASK] as const).map((task, at) => {
      const after = taskTotals(task);
      const model = effectiveRoute(task).model;
      const used = { input: after.input - before[at].input, output: after.output - before[at].output, searches: after.searches - before[at].searches };
      return { calls: after.calls - before[at].calls, dollars: model ? estimateCost(model, used) : null };
    });
    const [dollars, searched] = spent.map((each) => each.dollars);
    const looked = running.looked?.length ?? 0;
    save({ ...running, status: 'ready', progress: undefined, updated_at: stamp(), spent: { calls: spent[0].calls + spent[1].calls, dollars: dollars === null ? null : Math.round((dollars + (searched ?? 0)) * 100) / 100 },
      ...(dollars && characters >= RATE_FROM ? { rate: dollars / characters } : {}), ...(searched && looked >= WEB_COST_FROM ? { web_cost: searched / looked } : {}),
      ...(filingError ? { error: 'The events were read but not all could be compared with each other. Run it again to finish.' } : {}) });
    audit(current.actor ?? 'site', 'timeline.events.read.done', 'timeline.events', { mode: current.mode, read: running.read, found: running.found, dated: running.dated ?? 0, joined: running.joined?.reduce((sum, event) => sum + event.with.length, 0) ?? 0, ...(running.looked ? { looked, on_the_web: running.looked.filter((event) => event.page).length } : {}), failed: running.failures?.length ?? 0, stopped: Boolean(running.stopped) });
    return true;
  } catch {
    // Our own words only; provider details are never shown.
    save({ ...running, status: 'failed', progress: undefined, updated_at: stamp(), error: 'Reading for events stopped. What was read is kept; run it again to go on.' });
    return false;
  } finally { busy = false; }
}

/** New sources the site reads by itself: only once the Timeline shows these events, and only what was added or dated since. */
function autoTargets(): Target[] {
  const { on, at } = timelineLive();
  if (!on || !at) return [];
  const { fresh, changed } = toRead();
  return [...changed, ...fresh.filter((row) => (row.captured_at ?? '') >= at)].slice(0, AUTO_AT_ONCE);
}

/** After a run of its own that failed on a source, the site waits an hour before it tries again. */
let quietUntil = 0;
/** Queues what has come in since the last look. */
export function queueNewSources(now = Date.now()) {
  if (busy || timelineJobBusy() || now < quietUntil || !(autoTargets().length || (timelineLive().on && webByItself()))) return false;
  queueTimelineRead('site', 'auto');
  return true;
}

export function startTimelineEventsWorker() {
  if (timer) return;
  const current = job();
  if (current.status === 'running') save({ ...current, status: 'failed', progress: undefined, updated_at: stamp(), error: 'Reading for events was interrupted by a dashboard restart. What was read is kept; run it again to go on.' });
  forgetTimelineEvents();
  // Once, for sources read by an earlier version; the site starts first.
  setTimeout(() => void choosePassagesAgain().catch((error) => console.error('timeline passages:', error instanceof Error ? error.message : error)), 20_000).unref();
  let ticks = 0;
  timer = setInterval(() => {
    // Every minute, look for new sources.
    if (ticks++ % 12 === 0) queueNewSources();
    void processTimelineJob();
  }, 5_000);
  timer.unref();
}
