import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEDIA_ROOT, audit, all, one, run } from './db.js';
import { buildAskContext, buildTopicAskContext, answerQuestion, askConnected } from './ask-context.js';
import { cleanHermesError } from './hermes-client.js';
import {
  CaptureInputError,
  captureSource,
  ingestionConfigured,
  ingestionStatus,
  recentIngestionReceipts,
} from './ingestion.js';
import {
  accessHeaderRequired,
  authActor,
  authMode,
  authUsername,
  issueSession,
  requestActor,
  sessionCookieName,
  sharedAuthConfigurationValid,
  turnstileConfigured,
  turnstileSiteKey,
  verifyPassword,
  verifyTurnstile,
} from './request-auth.js';
import {
  StudioInputError,
  appendStudioRevision,
  createStudioDraft,
  draftCitations,
  studioStatus,
} from './studio.js';
import { generateCreatorDraft, PAIR_KEY } from './workflows.js';
import { PairAllowance } from './pair-allowance.js';
import {
  PromptControlError,
  getPromptControl,
  listPromptControls,
  promptHistory,
  restorePromptControl,
  savePromptControl,
} from './prompt-controls.js';
import {
  TelegramSyncError,
  enqueueTelegramSource,
  recentTelegramSyncJobs,
  startTelegramSyncWorker,
  telegramSyncAuthorized,
  telegramSyncConfigured,
  telegramSyncJob,
} from './telegram-sync.js';
import * as t from './tools.js';
import { processingSummary, sourceProcessingRows, retrySource } from './source-queue.js';
import { startSourceProcessor } from './source-processor.js';
import { enqueueImport, listImports, retryImport, startImportWorker } from './imports.js';
import { queueTopicRebuild, resetTopicRebuildStatus, topicRebuildStatus, startTopicRebuildWorker } from './topic-jobs.js';
import { startTopicFilingWorker, topicFilingRunning } from './topic-filing.js';
import { queueTopicPreview, startTopicPreviewWorker, topicPreviewStatus } from './topic-preview-job.js';
import { queueTopicWaiting, resetTopicWaitingStatus, startTopicWaitingWorker, topicWaitingBusy, topicWaitingStatus } from './topic-waiting-job.js';
import { queueTopicMerge, startTopicMergeWorker, topicMergeBusy, topicMergeStatus } from './topic-merge-job.js';
import { applyMerges, discardMergeProposal, forwardedTopicKey, undoMerge } from './topic-merge.js';
import { queueTitleRefresh, startTitleRefreshWorker, titleRefreshBusy, titleRefreshStatus } from './topic-titles-job.js';
import { applyTitleChanges, discardTitleProposal, undoTitleChanges } from './topic-titles.js';
import {
  applyNameCorrections, discardNameProposal, namesStatus, previewNameCorrections, saveNamesList, spellingFor, undoNameCorrections, withSpellingNotes,
} from './name-corrections.js';
import { applyRepairs, repairsStatus, undoRepairs } from './text-repairs.js';
import { discardTrial, queueTrial, startTrialWorker, TrialError, trialStatus } from './extraction-trial.js';
import {
  discardReextraction, pauseReextraction, ReextractError, reextractSource, reextractStatus, resumeFiling, resumeReextraction,
  retryReextraction, startReextraction, startReextractionWorker, switchReextraction, undoReextraction,
} from './reextraction.js';
import { FeedError, feedOverview, reconcileFeed, saveFeedSettings, setSkipped, startFeedWorker, startSend, tickOnSite } from './transcript-feed.js';
import { queueTimelineRead, READ_LIST_LIMIT, startTimelineEventsWorker, stopTimelineRead, timelineEventsStatus, timelineJobBusy } from './timeline-events-job.js';
import { dropWebDate, editEvent, joinWith, nameAfter, setTimelineLive, takeApart, TimelineEventError } from './timeline-events.js';
import { lookAlikes } from './timeline-joining.js';
import { canLookUp, setWebAuto, webReady, WEB_GROUPS } from './timeline-web.js';
import { LIST_LIMIT, queueTopicAnalysis, startTopicAnalysisWorker, stopTopicAnalysis, topicAnalysisBusy, topicAnalysisStatus } from './topic-analysis-job.js';
import { pageModels, TopicAnalysisError, useKeptAnalysis } from './topic-analysis.js';
import { ReleaseDateError, setReleaseDate, setReleaseDates } from './release-dates.js';
import { AiConfigurationError, aiConnection, effectiveRoute, OPENAI_CODE, routeLabel, saveAiConnection, sideBySideModels, testAiRoute } from './ai-client.js';
import { CREATORS, creatorMaterialSummary, type CreatorName } from './creator-material.js';
import { arrangeBlog, blogText, editSection } from './prep-blog.js';
import { nameCounts } from './prep-evidence.js';
import { begin, exploreJob, exploreStart, goOn, showTrail, startExploreJob } from './explore-jobs.js';
import { ExploreError } from './explore-settings.js';
import { riverView, stopView } from './explore-sources.js';
import { changeTrail, loadTrail, removeTrail } from './explore-trail.js';
import { forPrep } from './explore-write.js';
import { prepJob, startPrepJob } from './prep-jobs.js';
import { BATCH, dropEntry, keepIdea, openCount, planPiece, planView, suggestTopics } from './prep-plan.js';
import { coverageLine, RESEARCH_TASK } from './prep-research.js';
import {
  BLOG_TITLES, deletePreset, PREP_AUDIENCES, PREP_FORMATS, PREP_GOALS, PREP_LENGTHS, PREP_LIMITS, PREP_TONES, PrepError, prepPresets, savePreset, TONE_CLASH, voiceLine,
} from './prep-settings.js';
import { editDraft, PREP_TASK, useOpening } from './prep-write.js';
import { TopicOrganizationError, activeOrganizationV2, classifyHermesFailure, failureText, canUndoRebuild, estimateRebuildCalls, listRounds, liveClaimRefs, tidySummary, tidyTopics, undoTidy, undoTopicRebuild } from './topic-organization.js';
import { TopicReadingError, updateReading } from './topic-reading.js';
import { RESEARCH_EVENT } from './editorial-store.js';
import {
  GUEST_SESSION_MS,
  GUEST_USERNAME,
  RateLimit,
  chooseForGuests,
  countGuestVisit,
  currentIdentity,
  guestDossier,
  guestMayUse,
  guestOverview,
  guestRounds,
  guestSource,
  guestSourceState,
  guestTimeline,
  guestTopicList,
  guestTopicPage,
  guestView,
  guestsAllowed,
  readableByGuests,
  setGuestsAllowed, forgetGuestView,
} from './guest-access.js';


const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_DIST = resolve(HERE, '..', '..', 'web', 'dist');
const PORT = Number(process.env.PORT ?? 5183);
const HOST = process.env.HOST ?? '127.0.0.1';

const app = Fastify({ logger: false, bodyLimit: 1_000_000 });

/**
 * Whether a request is for an API, and whether that API is open without
 * signing in. Both go by the route Fastify matched. Only the routes named here
 * are open.
 */
const OPEN_ROUTES = new Set(['/api/health', '/api/internal/telegram-sync', '/api/internal/telegram-sync/:externalId']);
const isApi = (req: { url: string; routeOptions: { url?: string } }) => req.url.startsWith('/api/') || Boolean(req.routeOptions.url?.startsWith('/api/'));
const isOpenRoute = (route: string | undefined) => route !== undefined && (OPEN_ROUTES.has(route) || route.startsWith('/api/auth/'));

app.addHook('onSend', async (req, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Frame-Options', 'DENY');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  reply.header(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com; worker-src 'self' blob:",
  );
  if (isApi(req)) reply.header('Cache-Control', 'private, no-store');
});

const visitorAddress = (req: { headers: Record<string, unknown>; ip: string }) => String(req.headers['cf-connecting-ip'] ?? req.ip);
const guestReads = new RateLimit(240, 60_000);
const guestEntries = new RateLimit(20, 10 * 60_000);

/**
 * What a guest gets from each API in GUEST_ROUTES. The gate below answers a
 * guest from here and never runs the site's own handlers, so nothing Mark's
 * pages send can reach a guest. Answers come from guestView, which keeps them
 * for a minute.
 */
const guestAnswers: Record<string, (req: { params: unknown; query: unknown }) => string | null> = {
  'GET /api/topics': (req) => {
    const tag = (req.query as { tag?: unknown }).tag;
    if (!tag) return guestView('topics', () => guestTopicList(t.topicsPayload(readableByGuests())));
    const key = String(tag);
    const movedTo = forwardedTopicKey(key);
    if (movedTo) return JSON.stringify({ moved_to: movedTo });
    return guestView(`topic:${key}`, () => guestTopicPage(withSpellingNotes(t.listTopics(undefined, key, readableByGuests()))));
  },
  'GET /api/timeline': () => guestView('timeline', () => guestTimeline(t.timeline(undefined, undefined, readableByGuests()))),
  'GET /api/timeline/:id/dossier': (req) => {
    const id = (req.params as { id: string }).id;
    return guestView(`dossier:${id}`, () => {
      const dossier = t.timelineDossier(id, readableByGuests());
      return dossier && guestDossier({ ...dossier, spelling: spellingFor(dossier.event?.id ?? id) });
    });
  },
  'GET /api/venture/rounds': () => guestView('rounds', () => guestRounds(listRounds(readableByGuests()))),
  'GET /api/sources/:id': (req) => {
    const id = (req.params as { id: string }).id;
    const readable = readableByGuests();
    return readable.sources.has(id) ? guestView(`source:${id}`, () => guestSource(t.getSource(id), readable)) : null;
  },
};

app.addHook('preHandler', async (req, reply) => {
  if (authMode === 'development' || !isApi(req) || isOpenRoute(req.routeOptions.url)) return;
  const identity = currentIdentity(req);
  if (!identity.authorized) {
    return reply.code(401).send({ error: 'unauthorized', message: 'Authentication is required.' });
  }
  if (identity.role !== 'guest') return;
  const route = `${req.method.toUpperCase()} ${req.routeOptions.url}`;
  if (!guestMayUse(req.method, req.routeOptions.url) || !Object.hasOwn(guestAnswers, route)) {
    return reply.code(403).send({ error: 'guest_not_allowed', message: 'Guests can read Topics and the Timeline.' });
  }
  if (guestReads.over(visitorAddress(req))) {
    return reply.code(429).header('Retry-After', '60').send({ error: 'rate_limited', message: 'Too many pages at once. Please wait a minute.' });
  }
  const answer = guestAnswers[route](req);
  if (answer === null) return reply.code(404).send({ error: 'not_found', message: 'This page is not open to guests, or no longer exists.' });
  return reply.type('application/json; charset=utf-8').send(answer);
});

const loginAttempts = new Map<string, { failures: number; windowStarted: number; blockedUntil: number }>();
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_BLOCK_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

const loginAttempt = (key: string, now = Date.now()) => {
  const current = loginAttempts.get(key);
  if (!current || now - current.windowStarted >= LOGIN_WINDOW_MS) {
    const next = { failures: 0, windowStarted: now, blockedUntil: 0 };
    loginAttempts.set(key, next);
    return next;
  }
  return current;
};

const recordLoginFailure = (key: string, now = Date.now()) => {
  const attempt = loginAttempt(key, now);
  attempt.failures += 1;
  if (attempt.failures >= LOGIN_MAX_FAILURES) attempt.blockedUntil = now + LOGIN_BLOCK_MS;
};

const clearLoginFailures = (key: string) => loginAttempts.delete(key);

app.get('/api/auth/config', async () => ({
  mode: authMode,
  turnstile: turnstileConfigured(),
  turnstileSiteKey: turnstileConfigured() ? turnstileSiteKey() : '',
  guests: authMode === 'shared-password' && guestsAllowed(),
}));

app.get('/api/auth/session', async (req) => {
  const identity = currentIdentity(req);
  return { authenticated: identity.authorized, actor: identity.authorized ? identity.email : '', role: identity.authorized ? identity.role : null };
});

/** Anyone may open a guest's visit: the human check, then 24 hours of reading. */
app.post('/api/auth/guest', async (req, reply) => {
  if (authMode !== 'shared-password' || !sharedAuthConfigurationValid() || !guestsAllowed()) {
    return reply.code(403).send({ error: 'guests_off', message: 'Guest access is closed at the moment.' });
  }
  const remote = visitorAddress(req);
  if (guestEntries.over(remote)) {
    return reply.code(429).header('Retry-After', '600').send({ error: 'rate_limited', message: 'Too many attempts. Please wait 10 minutes before trying again.' });
  }
  const token = String((req.body as { turnstileToken?: unknown } | undefined)?.turnstileToken ?? '');
  if (token.length > 4_096 || !(await verifyTurnstile(token, remote))) {
    return reply.code(400).send({ error: 'verification_failed', message: 'Human verification did not complete. Please try again.' });
  }
  countGuestVisit();
  const session = issueSession(GUEST_USERNAME, GUEST_USERNAME, undefined, undefined, GUEST_SESSION_MS, 'guest');
  const secureAttribute = process.env.AUTH_COOKIE_SECURE === 'false' ? '' : '; Secure';
  reply.header('Set-Cookie', `${sessionCookieName}=${encodeURIComponent(session)}; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=${GUEST_SESSION_MS / 1000}`);
  return { authenticated: true, role: 'guest' };
});

app.post('/api/auth/login', async (req, reply) => {
  if (authMode !== 'shared-password' || !sharedAuthConfigurationValid()) {
    return reply.code(503).send({
      error: 'login_unavailable',
      message: 'Workspace login is not available. Please contact the workspace administrator.',
    });
  }
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  const attempt = loginAttempt(remote);
  if (attempt.blockedUntil > Date.now()) {
    const retryAfter = Math.ceil((attempt.blockedUntil - Date.now()) / 1000);
    reply.header('Retry-After', String(retryAfter));
    return reply.code(429).send({
      error: 'rate_limited',
      message: 'Too many attempts. Please wait 15 minutes before trying again.',
    });
  }

  const body = (req.body ?? {}) as { username?: unknown; password?: unknown; turnstileToken?: unknown };
  const username = String(body.username ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const turnstileToken = String(body.turnstileToken ?? '');
  if (username.length > 128 || password.length > 256 || turnstileToken.length > 4_096) {
    return reply.code(400).send({
      error: 'invalid_login_request',
      message: 'The login request is not valid. Please refresh and try again.',
    });
  }
  if (!(await verifyTurnstile(turnstileToken, remote))) {
    return reply.code(400).send({
      error: 'verification_failed',
      message: 'Human verification did not complete. Please try again.',
    });
  }

  const passwordAccepted = await verifyPassword(password);
  if (username !== authUsername() || !passwordAccepted) {
    recordLoginFailure(remote);
    return reply.code(401).send({
      error: 'invalid_credentials',
      message: 'The username or password is incorrect.',
    });
  }

  clearLoginFailures(remote);
  const token = issueSession(username, authActor());
  const secureAttribute = process.env.AUTH_COOKIE_SECURE === 'false' ? '' : '; Secure';
  reply.header(
    'Set-Cookie',
    `${sessionCookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=43200`,
  );
  return { authenticated: true, actor: authActor() };
});

app.post('/api/auth/logout', async (_req, reply) => {
  const secureAttribute = process.env.AUTH_COOKIE_SECURE === 'false' ? '' : '; Secure';
  reply.header(
    'Set-Cookie',
    `${sessionCookieName}=; Path=/; HttpOnly${secureAttribute}; SameSite=Lax; Max-Age=0`,
  );
  return { authenticated: false };
});

const list = (v: unknown): string[] | undefined => {
  if (v == null) return undefined;
  const arr = Array.isArray(v) ? v : String(v).split(',');
  const clean = arr.map((s) => String(s).trim()).filter(Boolean);
  return clean.length ? clean : undefined;
};
const num = (v: unknown) => (v == null || v === '' ? undefined : Number(v));

/* ------------------------------------------------------------------ */
/* read routes                                                         */
/* ------------------------------------------------------------------ */

app.get('/api/health', async () => ({ ok: true, mediaAvailable: Boolean(MEDIA_ROOT) }));

app.post('/api/internal/telegram-sync', async (req, reply) => {
  if (!telegramSyncConfigured()) {
    return reply.code(503).send({ error: 'sync_not_configured' });
  }
  if (!telegramSyncAuthorized(req.headers.authorization)) {
    return reply.code(401).send({ error: 'unauthorized' });
  }
  try {
    const job = enqueueTelegramSource(req.body as any, 'satoshi');
    return reply.code(job.status === 'ready' ? 200 : 202).send(job);
  } catch (error) {
    if (error instanceof TelegramSyncError) {
      return reply.code(400).send({ error: error.code, message: error.message });
    }
    return reply.code(503).send({ error: 'sync_unavailable' });
  }
});

app.get('/api/internal/telegram-sync/:externalId', async (req, reply) => {
  if (!telegramSyncAuthorized(req.headers.authorization)) {
    return reply.code(401).send({ error: 'unauthorized' });
  }
  const externalId = (req.params as { externalId: string }).externalId;
  const job = telegramSyncJob(externalId);
  return job ?? reply.code(404).send({ error: 'not_found' });
});

app.get('/api/brief', async () => {
  const brief = t.brief();
  return {
    ...brief,
    evidence_processing: processingSummary(),
    telegram_sync: {
      ...brief.telegram_sync,
      configured: telegramSyncConfigured(),
    },
  };
});

/** What the sidebar shows. Every open page asks for it every five seconds, so it only counts, and leaves out the 100 KB of overview above that no page shows. */
app.get('/api/sidebar', async () => ({ evidence_processing: processingSummary(), telegram_sync: { ...t.telegramSync(), configured: telegramSyncConfigured() } }));

app.get('/api/facets', async () => t.facetOptions());

app.get('/api/events', async (req) => {
  const q = req.query as Record<string, string>;
  return t.findEvents({
    q: q.q,
    category: list(q.category),
    sourceType: list(q.sourceType),
    significanceMin: num(q.significanceMin),
    significanceMax: num(q.significanceMax),
    entity: q.entity,
    tag: q.tag,
    from: q.from,
    to: q.to,
    axis: q.axis === 'capture' ? 'capture' : 'subject',
    hasNotes: q.hasNotes == null ? undefined : q.hasNotes === 'true',
    sort: (q.sort as any) ?? 'subject',
    limit: num(q.limit),
    offset: num(q.offset),
  });
});

app.get('/api/events/:id', async (req, reply) => {
  const { id } = req.params as { id: string };
  const event = t.getEvent(id);
  if (!event) return reply.code(404).send({ error: 'not_found' });
  run(
    'INSERT INTO read_state (canonical_id, last_read_at) VALUES (?, ?) ON CONFLICT(canonical_id) DO UPDATE SET last_read_at = excluded.last_read_at',
    id,
    new Date().toISOString(),
  );
  return event;
});

app.get('/api/processing', async () => ({ summary: processingSummary(), sources: sourceProcessingRows(), imports: listImports() }));
app.post('/api/processing/:id/retry', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  if (!one('SELECT 1 FROM sources WHERE source_id=?', id)) return reply.code(404).send({ error: 'not_found' });
  return { retried: retrySource(id) };
});
app.post('/api/imports', { bodyLimit: 8_000_000 }, async (req, reply) => {
  try { return reply.code(202).send(enqueueImport((req.body as any)?.items, requestActor(req))); }
  catch (error) {
    if (error instanceof CaptureInputError) return reply.code(400).send({ error: error.code, message: error.message });
    throw error;
  }
});
app.post('/api/imports/:id/retry', async (req) => ({ retried: retryImport(Number((req.params as any).id)) }));
app.get('/api/workflows', async () => ({ results: all(`SELECT d.id,d.focus,d.template_type,d.updated_at,
  w.kind,w.revision,json_extract(w.response_json,'$.creator') AS creator,json_extract(w.response_json,'$.format') AS format,
  json_extract(w.response_json,'$.model') AS model,json_extract(w.input_json,'$.side') AS side,json_extract(w.input_json,'$.pair') AS pair
  FROM content_drafts d LEFT JOIN workflow_results w ON w.draft_id=d.id
  AND w.revision=(SELECT max(revision) FROM workflow_results WHERE draft_id=d.id) ORDER BY d.updated_at DESC`) }));
app.get('/api/workflows/:id', async (req, reply) => {
  const id = (req.params as any).id;
  const draft = t.getDraft(id);
  if (!draft) return reply.code(404).send({ error: 'not_found' });
  const revisions = all<any>('SELECT * FROM workflow_results WHERE draft_id=? ORDER BY revision DESC', id)
    .map(row => ({ revision: row.revision, kind: row.kind, input: JSON.parse(row.input_json), result: JSON.parse(row.response_json) }));
  return { draft, revisions };
});
app.get('/api/sources', async () => ({ sources: t.listSources() }));
app.get('/api/sources/:id', async (req, reply) => {
  const source = t.getSource((req.params as { id: string }).id);
  if (!source) return reply.code(404).send({ error: 'not_found' });
  let content = '';
  try {
    const { sourceContent } = await import('./ingestion.js');
    content = await sourceContent((source as any).source_id, 1_000_001);
  } catch {}
  return { ...source, content: content.slice(0, 1_000_000), content_truncated: content.length > 1_000_000, processing: one('SELECT * FROM source_processing WHERE source_id=?', (source as any).source_id), guests: guestSourceState(source as any) };
});

const releaseDateProblem = (error: unknown) => (error instanceof ReleaseDateError
  ? { status: error.status, body: { error: error.code, message: error.message } }
  : { status: 500, body: { error: 'release_date_failed', message: 'The date was not saved. Try again.' } });
/** When a source came out (see release-dates.ts). An empty date clears it. */
app.put('/api/sources/:id/release-date', async (req, reply) => {
  try {
    const saved = setReleaseDate(requestActor(req), (req.params as { id: string }).id, (req.body ?? {}) as Record<string, unknown>);
    forgetGuestView();
    return saved;
  } catch (error) {
    const { status, body } = releaseDateProblem(error);
    return reply.code(status).send(body);
  }
});
/** Many at once: all of them are saved, or none. */
app.put('/api/sources/release-dates', async (req, reply) => {
  try {
    const saved = setReleaseDates(requestActor(req), (req.body as { sources?: unknown } | undefined)?.sources);
    forgetGuestView();
    return saved;
  } catch (error) {
    const { status, body } = releaseDateProblem(error);
    return reply.code(status).send(body);
  }
});

app.get('/api/topics', async (req) => {
  const q = req.query as Record<string, string>;
  if (!q.tag) return t.topicsPayload();
  // A topic merged into another opens the topic it now lives in.
  const movedTo = forwardedTopicKey(q.tag);
  return movedTo ? { moved_to: movedTo } : withSpellingNotes(t.listTopics(undefined, q.tag));
});

app.post('/api/topics/:tag/reading', async (req, reply) => {
  const organization = activeOrganizationV2();
  if (!organization) return reply.code(409).send({ error: 'no_topics', message: 'Topics are not organized yet.' });
  const live = liveClaimRefs();
  try {
    return updateReading(organization, (req.params as { tag: string }).tag, (req.body ?? {}) as Record<string, unknown>,
      (topic) => topic.claims.filter((ref) => live.has(ref)));
  } catch (error) {
    if (error instanceof TopicReadingError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'reading_failed', message: 'That change could not be saved. Try again.' });
  }
});

app.get('/api/venture/rounds', async () => ({ rounds: listRounds() }));

app.get('/api/prompt-controls', async () => ({ controls: listPromptControls() }));

app.get('/api/prompt-controls/:page', async (req, reply) => {
  try {
    return getPromptControl((req.params as { page: string }).page);
  } catch (error) {
    if (error instanceof PromptControlError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    throw error;
  }
});

app.get('/api/prompt-controls/:page/history', async (req, reply) => {
  try {
    return { history: promptHistory((req.params as { page: string }).page) };
  } catch (error) {
    if (error instanceof PromptControlError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    throw error;
  }
});

app.put('/api/prompt-controls/:page', async (req, reply) => {
  try {
    return savePromptControl(
      (req.params as { page: string }).page,
      (req.body as { instructions?: unknown })?.instructions,
      requestActor(req),
    );
  } catch (error) {
    if (error instanceof PromptControlError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    return reply.code(500).send({ error: 'prompt_save_failed', message: 'The page instruction could not be saved.' });
  }
});

app.post('/api/prompt-controls/:page/restore', async (req, reply) => {
  try {
    return restorePromptControl((req.params as { page: string }).page, requestActor(req));
  } catch (error) {
    if (error instanceof PromptControlError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    return reply.code(500).send({ error: 'prompt_restore_failed', message: 'The default instruction could not be restored.' });
  }
});

app.get('/api/prompt-controls/topics/rebuild/status', async () => {
  const claims = one<{ n: number }>(`SELECT count(*) AS n FROM event_insights i JOIN events e ON e.id = i.event_id WHERE ${RESEARCH_EVENT}`)?.n ?? 0;
  return { ...topicRebuildStatus(), can_undo: canUndoRebuild(), estimate: { claims, calls: estimateRebuildCalls(claims) } };
});
app.get('/api/prompt-controls/topics/preview', async () => topicPreviewStatus());
app.post('/api/prompt-controls/topics/preview', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before starting another preview.' });
  }
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  return reply.code(202).send(queueTopicPreview(actor));
});
app.get('/api/prompt-controls/topics/waiting', async () => topicWaitingStatus());
app.post('/api/prompt-controls/topics/waiting', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before grouping waiting claims again.' });
  }
  if (['queued', 'running'].includes(topicRebuildStatus().status)) {
    return reply.code(409).send({ error: 'rebuild_running', message: 'Wait for the current rebuild to finish first.' });
  }
  if (topicMergeBusy()) return reply.code(409).send(MERGE_RUNNING);
  if (titleRefreshBusy()) return reply.code(409).send(TITLES_RUNNING);
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  if (!activeOrganizationV2()) {
    return reply.code(409).send({ error: 'no_topics', message: 'Rebuild Topics first. There are no waiting claims to group yet.' });
  }
  return reply.code(202).send(queueTopicWaiting(actor));
});
const ANALYSIS_RUNNING = { error: 'analysis_running', message: 'Wait for the analysis pages being written to finish first. Topics jobs and analysis pages run one at a time, so pages are written from topics that are not changing.' };
const MERGE_RUNNING = { error: 'merge_running', message: 'Wait for the duplicate-topic search to finish first.' };
const TITLES_RUNNING = { error: 'titles_running', message: 'Wait for the title refresh to finish first.' };
const topicJobsBusy = () => ['queued', 'running'].includes(topicRebuildStatus().status) || topicWaitingBusy() || topicMergeBusy() || titleRefreshBusy()
  || ['queued', 'running'].includes(String(topicPreviewStatus().status));

// Duplicate topics: a background search that saves a preview, then applying the merges Mark ticks.
app.get('/api/prompt-controls/topics/merge', async () => topicMergeStatus());
app.post('/api/prompt-controls/topics/merge', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before searching for duplicates again.' });
  if (topicJobsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current rebuild, preview or regrouping to finish first.' });
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  if (!activeOrganizationV2()) return reply.code(409).send({ error: 'no_topics', message: 'Rebuild Topics first. There are no topics to compare yet.' });
  return reply.code(202).send(queueTopicMerge(actor));
});
const mergeStep = (step: (actor: string, body: any) => unknown, fallback: string) => async (req: any, reply: any) => {
  if (topicJobsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current Topics job to finish first.' });
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  try {
    const result = step(requestActor(req), req.body ?? {});
    resetTopicWaitingStatus();
    return result;
  } catch (error) {
    if (error instanceof TopicOrganizationError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'merge_failed', message: fallback });
  }
};
app.post('/api/prompt-controls/topics/merge/apply', mergeStep((actor, body) => applyMerges(actor, Array.isArray(body.accept) ? body.accept.map(String) : []),
  'The merges could not be applied. Nothing was changed.'));
app.post('/api/prompt-controls/topics/merge/undo', mergeStep((actor) => undoMerge(actor), 'The merged topics could not be restored.'));
app.post('/api/prompt-controls/topics/merge/discard', mergeStep((actor) => discardMergeProposal(actor), 'The preview could not be discarded.'));

// Title refresh: a background job that proposes new titles and context lines, then applying the ones Mark ticks.
app.get('/api/prompt-controls/topics/titles', async () => titleRefreshStatus());
app.post('/api/prompt-controls/topics/titles', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before refreshing titles again.' });
  if (topicJobsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current Topics job to finish first.' });
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  if (!activeOrganizationV2()) return reply.code(409).send({ error: 'no_topics', message: 'Rebuild Topics first. There are no topics to retitle yet.' });
  return reply.code(202).send(queueTitleRefresh(actor));
});
app.post('/api/prompt-controls/topics/titles/apply', mergeStep((actor, body) => applyTitleChanges(actor, Array.isArray(body.accept) ? body.accept.map(String) : []),
  'The new titles could not be applied. Nothing was changed.'));
app.post('/api/prompt-controls/topics/titles/undo', mergeStep((actor) => undoTitleChanges(actor), 'The previous titles could not be restored.'));
app.post('/api/prompt-controls/topics/titles/discard', mergeStep((actor) => discardTitleProposal(actor), 'The preview could not be discarded.'));

// Name spellings and stored text repairs: previews, applying what Mark chooses, and undo. They wait while a Topics job or analysis page runs.
const textStep = (step: (actor: string, body: any) => unknown, fallback: string) => async (req: any, reply: any) => {
  if (topicJobsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current Topics job to finish first.' });
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  try {
    return step(requestActor(req), req.body ?? {});
  } catch (error) {
    if (error instanceof TopicOrganizationError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'names_failed', message: fallback });
  }
};
app.get('/api/prompt-controls/names', async () => namesStatus());
app.put('/api/prompt-controls/names', async (req, reply) => {
  try {
    return saveNamesList((req.body as { text?: unknown })?.text, requestActor(req));
  } catch (error) {
    if (error instanceof TopicOrganizationError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'names_save_failed', message: 'The list could not be saved.' });
  }
});
app.post('/api/prompt-controls/names/preview', textStep((actor) => previewNameCorrections(actor), 'The wrong spellings could not be found. Nothing was changed.'));
app.post('/api/prompt-controls/names/apply', textStep((actor, body) => applyNameCorrections(actor, Array.isArray(body.accept) ? body.accept.map(String) : []),
  'The spellings could not be corrected. Nothing was changed.'));
app.post('/api/prompt-controls/names/undo', textStep((actor) => undoNameCorrections(actor), 'The previous spellings could not be restored.'));
app.post('/api/prompt-controls/names/discard', textStep((actor) => discardNameProposal(actor), 'The preview could not be discarded.'));
app.get('/api/prompt-controls/repairs', async () => repairsStatus());
app.post('/api/prompt-controls/repairs/apply', textStep((actor, body) => applyRepairs(actor, Array.isArray(body.accept) ? body.accept.map(String) : []),
  'The repairs could not be made. Nothing was changed.'));
app.post('/api/prompt-controls/repairs/undo', textStep((actor) => undoRepairs(actor), 'The repaired text could not be put back.'));
app.get('/api/prompt-controls/analysis/status', async () => topicAnalysisStatus());

// Public guest access: the switch, what guests can read, and Mark's choice on a single source.
app.get('/api/guest-access', async () => {
  const organization = activeOrganizationV2();
  return {
    available: authMode === 'shared-password', ...guestOverview(),
    topics: organization ? { shown: t.topicsPayload(readableByGuests()).topics.length, total: t.topicsPayload().topics.length } : null,
  };
});
app.put('/api/guest-access', async (req, reply) => {
  const on = (req.body as { on?: unknown } | undefined)?.on;
  if (typeof on !== 'boolean') return reply.code(400).send({ error: 'invalid_choice', message: 'Say whether guest access is on.' });
  setGuestsAllowed(requestActor(req), on);
  return { on: guestsAllowed() };
});
app.put('/api/guest-access/sources/:id', async (req, reply) => {
  const show = (req.body as { show?: unknown } | undefined)?.show;
  if (typeof show !== 'boolean') return reply.code(400).send({ error: 'invalid_choice', message: 'Say whether guests can read this source.' });
  return chooseForGuests(requestActor(req), (req.params as { id: string }).id, show) ?? reply.code(404).send({ error: 'not_found' });
});

// Where the long AI jobs run: OpenAI directly or Hermes. The key itself is never sent to the browser.
app.get('/api/ai/connection', async () => aiConnection());
app.put('/api/ai/connection', async (req, reply) => {
  if (topicJobsBusy() || topicAnalysisBusy() || timelineJobBusy()) {
    return reply.code(409).send({ error: 'jobs_running', message: 'Wait for the running Topics, analysis or Timeline job to finish before changing the AI connection.' });
  }
  try {
    saveAiConnection(requestActor(req), req.body as { jobs?: unknown; second?: unknown } | undefined);
    return aiConnection();
  } catch (error) {
    if (error instanceof AiConfigurationError) return reply.code(400).send({ error: 'invalid_route', message: error.message });
    throw error;
  }
});
// Try extraction: re-runs claim extraction on a source already on the site with a chosen model; nothing is saved to the research.
app.get('/api/prompt-controls/extraction/trial', async () => trialStatus());
app.post('/api/prompt-controls/extraction/trial', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait a minute before starting another trial.' });
  try {
    return reply.code(202).send(queueTrial(actor, req.body));
  } catch (error) {
    if (error instanceof TrialError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'trial_failed', message: 'The trial could not be started.' });
  }
});
app.post('/api/prompt-controls/extraction/trial/discard', async (req, reply) => {
  try {
    return discardTrial(requestActor(req), (req.body as { id?: unknown } | undefined)?.id);
  } catch (error) {
    if (error instanceof TrialError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'trial_failed', message: 'The trial could not be removed.' });
  }
});

// Re-extract claims: reads sources again with the model set for Claim extraction now. Their claims are
// replaced only when Mark switches, in one transaction, and the switch can be undone.
const reextractFailure = (reply: any, error: unknown, fallback: string) => {
  if (error instanceof ReextractError) return reply.code(error.status).send({ error: error.code, message: error.message });
  return reply.code(500).send({ error: 'reextract_failed', message: fallback });
};
/** Switching and undoing change claims, so they wait for Topics jobs, filing and analysis pages, which read claims. */
const reextractStep = (step: (actor: string, body: any) => unknown, fallback: string, changesClaims = false) => async (req: any, reply: any) => {
  if (changesClaims && (topicJobsBusy() || topicAnalysisBusy() || topicFilingRunning())) {
    return reply.code(409).send({ error: 'topics_busy', message: 'Wait a minute: a Topics job, filing or analysis pages are reading the claims now. Try again when it has finished.' });
  }
  try {
    return step(requestActor(req), req.body ?? {});
  } catch (error) {
    return reextractFailure(reply, error, fallback);
  }
};
app.get('/api/prompt-controls/extraction/reextract', async () => reextractStatus());
app.get('/api/prompt-controls/extraction/reextract/source/:id', async (req, reply) => {
  try {
    return reextractSource((req.params as { id: string }).id);
  } catch (error) {
    return reextractFailure(reply, error, 'The claims of that source could not be read.');
  }
});
app.post('/api/prompt-controls/extraction/reextract', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait a minute before starting again.' });
  try {
    return reply.code(202).send(startReextraction(actor));
  } catch (error) {
    return reextractFailure(reply, error, 'The re-extraction could not be started.');
  }
});
app.post('/api/prompt-controls/extraction/reextract/pause', reextractStep((actor) => pauseReextraction(actor), 'The re-extraction could not be paused.'));
app.post('/api/prompt-controls/extraction/reextract/resume', reextractStep((actor) => resumeReextraction(actor), 'The re-extraction could not be resumed.'));
app.post('/api/prompt-controls/extraction/reextract/retry', reextractStep((actor) => retryReextraction(actor), 'The failed sources could not be queued again.'));
app.post('/api/prompt-controls/extraction/reextract/discard', reextractStep((actor) => discardReextraction(actor), 'The re-extraction could not be discarded.'));
app.post('/api/prompt-controls/extraction/reextract/switch', reextractStep((actor, body) => switchReextraction(actor, body),
  'The claims could not be switched. Nothing was changed.', true));
app.post('/api/prompt-controls/extraction/reextract/undo', reextractStep((actor) => undoReextraction(actor), 'The switch could not be undone. Nothing was changed.', true));
app.post('/api/prompt-controls/extraction/reextract/filing', reextractStep((actor) => resumeFiling(actor), 'Filing into Topics could not be resumed.'));

// Transcript feed: reads Mark's Podcast sheet with a Google service account and imports finished episodes.
const feedFailure = (reply: any, error: unknown, fallback: string) => {
  if (error instanceof FeedError) return reply.code(error.status).send({ error: error.code, message: error.message });
  return reply.code(500).send({ error: 'feed_failed', message: fallback });
};
app.get('/api/feed', async (req) => {
  const fresh = (req.query as { refresh?: string } | undefined)?.refresh === '1';
  if (fresh) await reconcileFeed().catch(() => undefined);
  return feedOverview(fresh);
});
app.put('/api/feed/settings', async (req, reply) => {
  try {
    return saveFeedSettings(requestActor(req), req.body);
  } catch (error) {
    return feedFailure(reply, error, 'The sheet could not be saved.');
  }
});
app.post('/api/feed/send', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait a minute before sending more.' });
  try {
    return reply.code(202).send(await startSend(actor, req.body));
  } catch (error) {
    return feedFailure(reply, error, 'The episodes could not be sent.');
  }
});
app.post('/api/feed/skip', async (req, reply) => {
  try {
    return await setSkipped(requestActor(req), req.body);
  } catch (error) {
    return feedFailure(reply, error, 'The episode could not be skipped.');
  }
});
app.post('/api/feed/tick-on-site', async (req, reply) => {
  try {
    return await tickOnSite(requestActor(req));
  } catch (error) {
    return feedFailure(reply, error, 'The sheet could not be updated.');
  }
});

app.post('/api/ai/connection/test', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait a minute before testing again.' });
  const task = (req.body as { task?: unknown } | undefined)?.task;
  try {
    return await testAiRoute(String(task ?? ''));
  } catch (error) {
    if (error instanceof AiConfigurationError) return reply.code(400).send({ error: 'invalid_route', message: error.message });
    // Only the fixed wording and the provider's status code are shown, never the provider's own message.
    const text = error instanceof Error ? error.message : String(error);
    const code = OPENAI_CODE.exec(text)?.[1];
    return reply.code(502).send({ error: 'test_failed', message: `${failureText(classifyHermesFailure(error))}${code ? ` (OpenAI ${code})` : ''}` });
  }
});
app.post('/api/prompt-controls/analysis/write', async (req, reply) => {
  const actor = requestActor(req);
  const body = (req.body ?? {}) as { mode?: unknown; topics?: unknown };
  const mode = body.mode;
  if (mode !== 'sample' && mode !== 'all' && mode !== 'list') return reply.code(400).send({ error: 'invalid_mode', message: 'Choose sample, all or list.' });
  const named = mode === 'list' && Array.isArray(body.topics) ? [...new Set(body.topics.map(String))] : [];
  if (mode === 'list' && (!named.length || named.length > LIST_LIMIT)) return reply.code(400).send({ error: 'invalid_topics', message: `Name 1 to ${LIST_LIMIT} topics to write.` });
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before starting analysis pages again.' });
  }
  if (topicJobsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current rebuild, preview or regrouping to finish first.' });
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  const organization = activeOrganizationV2();
  if (!organization) return reply.code(409).send({ error: 'no_topics', message: 'Rebuild Topics first. There are no topics to analyse yet.' });
  const known = new Set(organization.topics.map((topic) => topic.key));
  const missing = named.filter((key) => !known.has(key));
  if (missing.length) return reply.code(400).send({ error: 'invalid_topics', message: `${missing.length} of those topics no longer exist. Refresh Topics and try again.` });
  return reply.code(202).send(queueTopicAnalysis(actor, mode, undefined, mode === 'list' ? { topics: named } : {}));
});
app.post('/api/prompt-controls/analysis/stop', async (req) => {
  stopTopicAnalysis(requestActor(req));
  return topicAnalysisStatus();
});
app.post('/api/topics/:tag/analysis', async (req, reply) => {
  const tag = (req.params as { tag: string }).tag;
  const organization = activeOrganizationV2();
  if (!organization?.topics.some((topic) => topic.key === tag)) return reply.code(404).send({ error: 'not_found', message: 'That topic no longer exists. Refresh Topics and try again.' });
  if (topicJobsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current rebuild, preview or regrouping to finish first.' });
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  const model = (req.body as { model?: unknown } | undefined)?.model;
  if (model !== undefined && !pageModels().includes(String(model))) return reply.code(400).send({ error: 'invalid_model', message: 'That model is not available for analysis pages.' });
  return reply.code(202).send(queueTopicAnalysis(requestActor(req), 'one', tag, model === undefined ? {} : { model: String(model) }));
});
/** Puts the version another model wrote on the topic page, keeping the one it replaces. */
app.post('/api/topics/:tag/analysis/use-kept', async (req, reply) => {
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  try {
    const result = useKeptAnalysis(requestActor(req), (req.params as { tag: string }).tag);
    forgetGuestView();
    return result;
  } catch (error) {
    if (error instanceof TopicAnalysisError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'version_failed', message: 'The other version could not be used. Nothing was changed.' });
  }
});
/* What happened, found in the sources (timeline-events.ts): reading, putting it on the Timeline, and Mark's changes to an event. */
app.get('/api/prompt-controls/timeline/events', async () => timelineEventsStatus());
const NO_WEB = { error: 'web_unavailable', message: 'Searching the web needs the OpenAI key on the server. See AI connection in Control center.' };
app.post('/api/prompt-controls/timeline/read', async (req, reply) => {
  const actor = requestActor(req);
  const body = (req.body ?? {}) as { mode?: unknown; sources?: unknown; group?: unknown; limit?: unknown };
  if (body.mode !== 'all' && body.mode !== 'list' && body.mode !== 'compare' && body.mode !== 'web') return reply.code(400).send({ error: 'invalid_mode', message: 'Choose all, list, compare or web.' });
  const group = WEB_GROUPS.find((name) => name === body.group);
  const limit = body.limit === undefined ? undefined : Number(body.limit);
  if (body.mode === 'web') {
    if (!group || (limit !== undefined && !(Number.isInteger(limit) && limit > 0))) return reply.code(400).send({ error: 'invalid_group', message: `Say which events to look up: ${WEB_GROUPS.join(', ')}.` });
    if (!webReady()) return reply.code(409).send(NO_WEB);
  }
  const named = body.mode === 'list' && Array.isArray(body.sources) ? [...new Set(body.sources.map(String))] : [];
  if (body.mode === 'list') {
    if (!named.length || named.length > READ_LIST_LIMIT) return reply.code(400).send({ error: 'invalid_sources', message: `Name 1 to ${READ_LIST_LIMIT} sources to read.` });
    const missing = named.filter((id) => !t.getSource(id));
    if (missing.length) return reply.code(400).send({ error: 'invalid_sources', message: `${missing.length} of those sources are not on the site.` });
  }
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before starting again.' });
  if (timelineJobBusy()) return reply.code(409).send({ error: 'timeline_running', message: 'Sources are being read already. Wait for that to finish, or stop it.' });
  queueTimelineRead(actor, body.mode, body.mode === 'list' ? named : undefined, body.mode === 'web' ? { group: group!, ...(limit ? { limit } : {}) } : undefined);
  return reply.code(202).send(timelineEventsStatus());
});
app.post('/api/prompt-controls/timeline/stop', async (req) => {
  stopTimelineRead(requestActor(req));
  return timelineEventsStatus();
});
// Whether the site looks up the events of new sources on the web by itself.
app.post('/api/prompt-controls/timeline/web', async (req, reply) => {
  const on = (req.body as { on?: unknown } | undefined)?.on;
  if (typeof on !== 'boolean') return reply.code(400).send({ error: 'invalid_choice', message: 'Say whether new events should be looked up on the web.' });
  setWebAuto(requestActor(req), on);
  return timelineEventsStatus();
});
app.post('/api/prompt-controls/timeline/live', async (req, reply) => {
  const on = (req.body as { on?: unknown } | undefined)?.on;
  if (typeof on !== 'boolean') return reply.code(400).send({ error: 'invalid_choice', message: 'Say whether the Timeline should show these events.' });
  if (on && !timelineEventsStatus().events.dated) return reply.code(409).send({ error: 'no_events', message: 'No events have been found yet. Read some sources first.' });
  setTimelineLive(requestActor(req), on);
  forgetGuestView();
  return timelineEventsStatus();
});
// Searches the web for the day of one event.
app.post('/api/timeline/:id/lookup', async (req, reply) => {
  const [actor, id] = [requestActor(req), (req.params as { id: string }).id];
  if (!canLookUp(id)) return reply.code(404).send({ error: 'not_found', message: 'Only your own material tells of this event, or it is no longer on the Timeline, so it is not searched for.' });
  if (!webReady()) return reply.code(409).send(NO_WEB);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before starting again.' });
  if (timelineJobBusy()) return reply.code(409).send({ error: 'timeline_running', message: 'The Timeline is being worked on already. Try again when that is finished.' });
  queueTimelineRead(actor, 'web', undefined, { id });
  return reply.code(202).send({ queued: true });
});
app.get('/api/timeline/:id/alike', async (req) => ({ events: lookAlikes((req.params as { id: string }).id) }));
app.patch('/api/timeline/:id', async (req, reply) => {
  const [actor, id] = [requestActor(req), (req.params as { id: string }).id];
  const body = (req.body ?? {}) as { date?: unknown; hidden?: unknown; apart?: unknown; same_as?: unknown; lead?: unknown; web?: unknown };
  try {
    // One of: take an account out, make another entry part of this one, name it after one of its accounts, leave out its date from the web, or set its date or whether it shows.
    const event = body.apart !== undefined ? takeApart(actor, id, String(body.apart)) : body.same_as !== undefined ? joinWith(actor, id, String(body.same_as))
      : body.lead !== undefined ? nameAfter(actor, id, String(body.lead)) : body.web === null ? dropWebDate(actor, id) : editEvent(actor, id, body);
    forgetGuestView();
    return event;
  } catch (error) {
    if (error instanceof TimelineEventError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'event_failed', message: 'The event could not be changed.' });
  }
});
const topicsBusy = () => ['queued', 'running'].includes(topicRebuildStatus().status) || topicWaitingBusy() || topicMergeBusy() || titleRefreshBusy();
app.get('/api/prompt-controls/topics/tidy', async () => tidySummary());
app.post('/api/prompt-controls/topics/tidy', async (req, reply) => {
  if (topicsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current rebuild or regrouping to finish before tidying.' });
  try {
    const result = tidyTopics(requestActor(req));
    resetTopicWaitingStatus();
    return result;
  } catch (error) {
    if (error instanceof TopicOrganizationError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'tidy_failed', message: 'Topics could not be tidied. Nothing was changed.' });
  }
});
app.post('/api/prompt-controls/topics/tidy/undo', async (req, reply) => {
  if (topicsBusy()) return reply.code(409).send({ error: 'topics_busy', message: 'Wait for the current rebuild or regrouping to finish before undoing.' });
  try {
    const result = undoTidy(requestActor(req));
    resetTopicWaitingStatus();
    return result;
  } catch (error) {
    if (error instanceof TopicOrganizationError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'undo_failed', message: 'The tidied topics could not be restored.' });
  }
});
app.post('/api/prompt-controls/topics/rebuild/undo', async (req, reply) => {
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  if (topicMergeBusy()) return reply.code(409).send(MERGE_RUNNING);
  if (titleRefreshBusy()) return reply.code(409).send(TITLES_RUNNING);
  if (['queued', 'running'].includes(topicRebuildStatus().status) || topicWaitingBusy()) {
    return reply.code(409).send({ error: 'rebuild_running', message: 'Wait for the current rebuild or regrouping to finish before undoing.' });
  }
  try {
    const result = undoTopicRebuild(requestActor(req));
    resetTopicRebuildStatus();
    resetTopicWaitingStatus();
    return result;
  } catch (error) {
    if (error instanceof TopicOrganizationError) return reply.code(error.status).send({ error: error.code, message: error.message });
    return reply.code(500).send({ error: 'undo_failed', message: 'The previous Topics could not be restored.' });
  }
});
app.post('/api/prompt-controls/topics/rebuild', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before rebuilding Topics again.' });
  }
  if (topicWaitingBusy()) {
    return reply.code(409).send({ error: 'waiting_running', message: 'Wait for the waiting claims to finish grouping before rebuilding.' });
  }
  if (topicMergeBusy()) return reply.code(409).send(MERGE_RUNNING);
  if (titleRefreshBusy()) return reply.code(409).send(TITLES_RUNNING);
  if (topicAnalysisBusy()) return reply.code(409).send(ANALYSIS_RUNNING);
  try {
    return reply.code(202).send(queueTopicRebuild(actor));
  } catch (error) {
    if (error instanceof PromptControlError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    return reply.code(503).send({
      error: 'hermes_unavailable',
      message: cleanHermesError(error instanceof Error ? error.message : error),
    });
  }
});

app.get('/api/ask/history', async (req) => {
  const q = req.query as Record<string, string>;
  return { history: t.listAskHistory(q.q ?? '', num(q.limit) ?? 40) };
});

app.get('/api/timeline', async (req) => {
  const q = req.query as Record<string, string>;
  return t.timeline(q.from, q.to, undefined, q.preview === '1');
});

app.get('/api/timeline/:id/dossier', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  const dossier = t.timelineDossier(id);
  // A duplicate opens the event it repeats, so the note follows the event shown.
  return dossier ? { ...dossier, spelling: spellingFor(dossier.event?.id ?? id), ...(dossier.found ? { can_search: webReady() && canLookUp(id) } : {}) } : reply.code(404).send({ error: 'not_found' });
});

app.get('/api/graph', async (req) => {
  const q = req.query as Record<string, string>;
  return t.graph({
    focus: q.focus,
    minShared: num(q.minShared),
    entityTypes: list(q.entityTypes),
    limit: num(q.limit),
  });
});

app.get('/api/themes', async () => ({ themes: t.listThemes() }));
app.get('/api/themes/:id', async (req, reply) => {
  const theme = t.getTheme((req.params as { id: string }).id);
  return theme ?? reply.code(404).send({ error: 'not_found' });
});

app.get('/api/search', async (req) => {
  const q = req.query as Record<string, string>;
  return t.search(q.q ?? '', num(q.limit) ?? 40);
});

app.get('/api/drafts', async () => ({ drafts: t.listDrafts() }));
app.get('/api/drafts/:id', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  const draft = t.getDraft(id);
  return draft ? { ...draft, citations: draftCitations(id) } : reply.code(404).send({ error: 'not_found' });
});

app.get('/api/studio/status', async () => studioStatus());

app.get('/api/conversations', async () => ({ sessions: t.listConversations() }));
app.get('/api/conversations/:id', async (req, reply) => {
  const session = t.getConversation((req.params as { id: string }).id);
  return session ?? reply.code(404).send({ error: 'not_found' });
});

app.get('/api/media', async () => ({ assets: t.listMedia(), available: Boolean(MEDIA_ROOT) }));

app.get('/api/reconciliation', async () => t.reconciliation());

app.get('/api/views', async () => ({ views: all('SELECT * FROM saved_views ORDER BY created_at DESC') }));

/* ------------------------------------------------------------------ */
/* writes: browser session only, append only, audited                  */
/* ------------------------------------------------------------------ */

app.put('/api/events/:id/notes', async (req, reply) => {
  const { id } = req.params as { id: string };
  const body = req.body as { text?: string };
  if (typeof body?.text !== 'string' || !body.text.trim()) {
    return reply.code(400).send({ error: 'invalid_note', message: 'Note text is required.' });
  }
  if (body.text.length > 20_000) {
    return reply.code(400).send({ error: 'note_too_long', message: 'Notes are limited to 20,000 characters.' });
  }
  if (!one('SELECT 1 FROM events WHERE id = ?', id)) {
    return reply.code(404).send({ error: 'not_found' });
  }
  const next =
    (one<{ r: number }>('SELECT COALESCE(MAX(revision), -1) + 1 AS r FROM note_revisions WHERE event_id = ?', id)!.r);
  run(
    'INSERT INTO note_revisions (event_id, revision, text, author, created_at, memory_state) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    next,
    body.text.trim(),
    requestActor(req),
    new Date().toISOString(),
    'local_only',
  );
  audit(requestActor(req), 'note.append', id, { revision: next });
  return { event_id: id, revision: next, memory_state: 'local_only' };
});

app.post('/api/views', async (req, reply) => {
  const body = req.body as { name?: string; screen?: string; query?: unknown };
  if (!body?.name?.trim() || !body?.screen) {
    return reply.code(400).send({ error: 'invalid_view', message: 'Name and screen are required.' });
  }
  const id = `view_${Date.now().toString(36)}`;
  run(
    'INSERT INTO saved_views (id, name, screen, query_json, created_at) VALUES (?, ?, ?, ?, ?)',
    id,
    body.name.trim(),
    body.screen,
    JSON.stringify(body.query ?? {}),
    new Date().toISOString(),
  );
  audit(requestActor(req), 'view.create', id);
  return { id };
});

app.delete('/api/views/:id', async (req) => {
  const { id } = req.params as { id: string };
  run('DELETE FROM saved_views WHERE id = ?', id);
  audit(requestActor(req), 'view.delete', id);
  return { ok: true };
});

/* ------------------------------------------------------------------ */
/* the intelligence plane                                              */
/* ------------------------------------------------------------------ */

/**
 * Hermes is the brain. This backend does no reasoning: when the intelligence
 * plane is not connected it says so and offers deterministic lexical search
 * instead, clearly labelled as search rather than an answer.
 */
const askAttempts = new Map<string, number[]>();
const captureAttempts = new Map<string, number[]>();
const studioAttempts = new Map<string, number[]>();

function isAskRateLimited(key: string) {
  const now = Date.now();
  const recent = (askAttempts.get(key) ?? []).filter((time) => time > now - 60_000);
  if (recent.length >= 12) return true;
  recent.push(now);
  askAttempts.set(key, recent);
  return false;
}

function isCaptureRateLimited(key: string) {
  const now = Date.now();
  const recent = (captureAttempts.get(key) ?? []).filter((time) => time > now - 60_000);
  if (recent.length >= 6) return true;
  recent.push(now);
  captureAttempts.set(key, recent);
  return false;
}

function isStudioRateLimited(key: string) {
  const now = Date.now();
  const recent = (studioAttempts.get(key) ?? []).filter((time) => time > now - 60_000);
  if (recent.length >= 4) return true;
  recent.push(now);
  studioAttempts.set(key, recent);
  return false;
}

app.post('/api/studio/drafts', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isStudioRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before generating another draft.' });
  }
  try {
    return await createStudioDraft(req.body as any, actor);
  } catch (error) {
    if (error instanceof StudioInputError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    return reply.code(503).send({
      error: 'hermes_unavailable',
      message: cleanHermesError(error instanceof Error ? error.message : error),
    });
  }
});

/** Runs one Prep request and answers a refusal in its own words. */
const prepStep = (step: (actor: string, req: any) => unknown) => async (req: any, reply: any) => {
  try {
    return step(requestActor(req), req);
  } catch (error) {
    if (error instanceof PrepError || error instanceof StudioInputError) return reply.code(error.status).send({ error: error.code, message: error.message });
    console.error('[prep]', error instanceof Error ? error.stack ?? error.message : 'unknown error');
    return reply.code(500).send({ error: 'prep_failed', message: 'That did not work. Nothing was changed.' });
  }
};
/** Everything the Prep page can offer, Mark's presets and voice, and a few topics to start from: his bookmarks first, then the newest. */
app.get('/api/prep/setup', async () => {
  const topics = ((t.topicsPayload().topics ?? []) as any[])
    .sort((a, b) => Number(Boolean(b.reading?.bookmarked)) - Number(Boolean(a.reading?.bookmarked)) || String(b.latest_added_at ?? '').localeCompare(String(a.latest_added_at ?? '')) || b.claim_count - a.claim_count)
    .slice(0, 3).map((topic) => ({ key: topic.tag, title: topic.title }));
  return {
    formats: PREP_FORMATS, audiences: PREP_AUDIENCES, tones: PREP_TONES, clash: TONE_CLASH, goals: PREP_GOALS, lengths: PREP_LENGTHS, titles: BLOG_TITLES, limits: PREP_LIMITS,
    presets: prepPresets(), voice: voiceLine(getPromptControl('prep').instructions), topics,
    models: { write: routeLabel(effectiveRoute(PREP_TASK)), research: routeLabel(effectiveRoute(RESEARCH_TASK)) }, web: effectiveRoute(RESEARCH_TASK).via === 'openai',
  };
});
/** How often the research mentions the names in a question: at once, before an AI has looked. */
app.get('/api/prep/names', async (req) => {
  const names = nameCounts(String((req.query as { q?: string }).q ?? '').slice(0, PREP_LIMITS.question));
  return { names, text: coverageLine(names) };
});
const prepStarts = new RateLimit(20, 60_000);
app.post('/api/prep/jobs', prepStep((actor, req) => {
  if (prepStarts.over(actor)) throw new PrepError('rate_limited', 'That was a lot at once. Wait a minute, then go on.', 429);
  return startPrepJob(actor, req.body?.kind, req.body ?? {});
}));
app.get('/api/prep/jobs/:id', prepStep((_actor, req) => prepJob(String(req.params.id))));
app.put('/api/prep/text', prepStep((actor, req) => editDraft(actor, req.body ?? {})));
app.put('/api/prep/opening', prepStep((actor, req) => useOpening(actor, req.body ?? {})));
app.put('/api/prep/outline', prepStep((actor, req) => arrangeBlog(actor, req.body ?? {})));
app.put('/api/prep/section', prepStep((actor, req) => editSection(actor, req.body ?? {})));
app.get('/api/prep/blog/:id/copy', prepStep((_actor, req) => blogText(String(req.params.id), req.query?.revision)));
app.get('/api/prep/plan', prepStep((_actor, req) => planView(req.query ?? {})));
app.get('/api/prep/plan/open', prepStep((_actor, req) => openCount(req.query?.from)));
app.put('/api/prep/plan', prepStep((actor, req) => planPiece(actor, req.body ?? {})));
app.post('/api/prep/plan/ideas', prepStep((actor, req) => keepIdea(actor, req.body ?? {})));
app.delete('/api/prep/plan/:id', prepStep((actor, req) => dropEntry(actor, String(req.params.id))));
/** What there could be a post on, the strongest first, and how the posts of one batch differ. */
app.get('/api/prep/suggest', prepStep(() => ({ topics: suggestTopics(), batch: BATCH })));
app.post('/api/prep/presets', prepStep((actor, req) => ({ presets: savePreset(actor, req.body ?? {}) })));
app.delete('/api/prep/presets/:id', prepStep((actor, req) => ({ presets: deletePreset(actor, String(req.params.id)) })));

/** Runs one request of the Explore page and answers a refusal in its own words. */
const exploreStep = (step: (actor: string, req: any) => unknown) => async (req: any, reply: any) => {
  try {
    return step(requestActor(req), req);
  } catch (error) {
    if (error instanceof ExploreError || error instanceof PrepError || error instanceof StudioInputError) return reply.code(error.status).send({ error: error.code, message: error.message });
    console.error('[explore]', error instanceof Error ? error.stack ?? error.message : 'unknown error');
    return reply.code(500).send({ error: 'explore_failed', message: 'That did not work. Nothing was changed.' });
  }
};
const exploreStarts = new RateLimit(20, 60_000);
/** The same for what asks an AI. */
const exploreAsk = (step: (actor: string, req: any) => unknown) => exploreStep((actor, req) => {
  if (exploreStarts.over(actor)) throw new ExploreError('rate_limited', 'That was a lot at once. Wait a minute, then go on.', 429);
  return step(actor, req);
});
app.get('/api/explore', exploreStep(() => exploreStart()));
app.post('/api/explore/trails', exploreAsk((actor, req) => begin(actor, req.body ?? {})));
app.get('/api/explore/trails/:id', exploreStep((_actor, req) => ({ trail: showTrail(loadTrail(req.params.id)) })));
app.patch('/api/explore/trails/:id', exploreStep((actor, req) => ({ trail: showTrail(changeTrail(actor, req.params.id, req.body ?? {})) })));
app.delete('/api/explore/trails/:id', exploreStep((actor, req) => removeTrail(actor, req.params.id)));
/** A question typed at a stop, a door opened, or an answer asked for again: { question, from } or { stop }. */
app.post('/api/explore/trails/:id/stops', exploreAsk((actor, req) => goOn(actor, req.params.id, req.body ?? {})));
app.get('/api/explore/trails/:id/stops/:stop', exploreStep((_actor, req) => ({ answer: stopView(req.params.id, req.params.stop) })));
app.get('/api/explore/trails/:id/stops/:stop/sources', exploreStep((_actor, req) => riverView(req.params.id, req.params.stop)));
app.get('/api/explore/trails/:id/prep', exploreStep((_actor, req) => forPrep(req.params.id, req.query?.stops)));
app.post('/api/explore/jobs', exploreAsk((actor, req) => startExploreJob(actor, req.body ?? {})));
app.get('/api/explore/jobs/:id', exploreStep((_actor, req) => exploreJob(String(req.params.id))));

/** How many episodes have the creator's own words, and the models the bot page writes on, for the bot page. */
app.get('/api/creator/material', async (req, reply) => {
  const creator = String((req.query as { creator?: string }).creator ?? '') as CreatorName;
  if (!(creator in CREATORS)) return reply.code(400).send({ error: 'invalid_creator', message: 'Choose Haseeb or Tarun.' });
  return { ...(await creatorMaterialSummary(creator)), models: sideBySideModels('crypto_creators') };
});

// The two halves of a side-by-side draft count once against the draft limit.
const creatorPairs = new PairAllowance();
app.post('/api/creator', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  const pair = String((req.body as { pair?: unknown } | undefined)?.pair ?? '');
  if (!creatorPairs.isSecond(PAIR_KEY.test(pair) ? pair : '')) {
    if (isStudioRateLimited(`${actor}:${remote}`)) {
      return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before generating another draft.' });
    }
    creatorPairs.counted(PAIR_KEY.test(pair) ? pair : '');
  }
  try {
    return await generateCreatorDraft(req.body as any, actor);
  } catch (error) {
    if (error instanceof StudioInputError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    // The bots call the AI job on its route (OpenAI direct by default); only fixed descriptions are shown.
    return reply.code(503).send({ error: 'ai_unavailable', message: failureText(classifyHermesFailure(error)) });
  }
});

app.put('/api/drafts/:id', async (req, reply) => {
  const id = (req.params as { id: string }).id;
  const body = req.body as { body?: string };
  try {
    return appendStudioRevision(id, body?.body, requestActor(req));
  } catch (error) {
    if (error instanceof StudioInputError) {
      return reply.code(error.status).send({ error: error.code, message: error.message });
    }
    return reply.code(500).send({ error: 'revision_failed', message: 'The draft revision could not be saved.' });
  }
});

app.get('/api/ingestion', async () => ({
  ...(await ingestionStatus()),
  receipts: recentIngestionReceipts(),
  telegram_sync: recentTelegramSyncJobs(),
}));

app.post('/api/ingestion', async (req, reply) => {
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isCaptureRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before adding another source.' });
  }
  try {
    return await captureSource(req.body as any, actor);
  } catch (error) {
    if (error instanceof CaptureInputError) {
      const status = error.code.startsWith('invalid_') || error.code === 'text_too_long'
        ? 400
        : error.code === 'unsupported_social_url'
          ? 422
          : 503;
      return reply.code(status).send({ error: error.code, message: error.message });
    }
    return reply.code(503).send({
      error: 'memory_unavailable',
      message: 'The source could not be added to private memory. Nothing was recorded as ready.',
    });
  }
});

app.post('/api/ask', async (req, reply) => {
  const body = req.body as { question?: string; source_ids?: unknown };
  const question = (body?.question ?? '').trim();
  if (question.length < 3 || question.length > 2_000) {
    return reply.code(400).send({
      error: 'invalid_question',
      message: 'Enter a question between 3 and 2,000 characters.',
    });
  }
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isAskRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before asking again.' });
  }
  const sourceIds = Array.isArray(body.source_ids)
    ? [...new Set(body.source_ids.map(String).filter((id) => Boolean(t.getSource(id))))].slice(0, 12)
    : [];
  audit(actor, 'ask', undefined, { length: question.length, source_count: sourceIds.length });

  if (!askConnected()) {
    const results = question ? t.search(question, 12).results : [];
    return {
      mode: 'degraded',
      state: 'intelligence_plane_not_connected',
      message:
        'No AI is connected in this environment, so no answer is generated. These are exact lexical matches from the corpus, not an answer.',
      question,
      results,
    };
  }
  const context = await buildAskContext(question, sourceIds);
  try {
    const answer = await answerQuestion(context);
    const askedAt = new Date().toISOString();
    const id = randomUUID();
    run(
      `INSERT INTO ask_history (id, asked_at, actor, question, answer, source_ids_json, evidence_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, askedAt, actor, question, answer, JSON.stringify(sourceIds), JSON.stringify(context.hits),
    );
    return {
      mode: 'answered',
      state: 'connected',
      answer,
      message: answer,
      question,
      results: context.hits,
      evidence_count: context.records,
      history_id: id,
      asked_at: askedAt,
      source_ids: sourceIds,
    };
  } catch (error) {
    return reply.code(503).send({
      mode: 'error',
      state: 'ai_unavailable',
      message: failureText(classifyHermesFailure(error)),
      question,
      results: context.hits,
    });
  }
});

/** Squeezes whitespace and caps a field from the browser. */
const oneLine = (value: unknown, limit: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);

/**
 * A question asked from a topic page, usually about a highlighted passage.
 * Hermes answers it with the topic's own events as evidence, and the answer is
 * saved to Ask history like any other.
 */
app.post('/api/topics/:tag/ask', async (req, reply) => {
  const key = (req.params as { tag: string }).tag;
  const body = (req.body ?? {}) as { question?: unknown; highlight?: unknown; surrounding?: unknown; history?: unknown };
  const question = String(body.question ?? '').trim();
  if (question.length < 3 || question.length > 2_000) {
    return reply.code(400).send({ error: 'invalid_question', message: 'Enter a question between 3 and 2,000 characters.' });
  }
  const highlight = oneLine(body.highlight, 2_001);
  if (highlight.length > 2_000) {
    return reply.code(400).send({ error: 'invalid_highlight', message: 'Highlight at most 2,000 characters.' });
  }
  const detail = t.listTopics(undefined, key) as any;
  const claims: any[] = Array.isArray(detail?.claims) ? detail.claims : [];
  const title = oneLine(detail?.topic_title, 200);
  if (!claims.length || !title) return reply.code(404).send({ error: 'unknown_topic', message: 'That topic no longer exists.' });
  const history = (Array.isArray(body.history) ? body.history : []).slice(-4)
    .map((turn: any) => ({ question: String(turn?.question ?? '').trim().slice(0, 2_000), answer: String(turn?.answer ?? '').trim().slice(0, 6_000) }))
    .filter((turn) => turn.question && turn.answer);
  const actor = requestActor(req);
  const remote = String(req.headers['cf-connecting-ip'] ?? req.ip);
  if (isAskRateLimited(`${actor}:${remote}`)) {
    return reply.code(429).send({ error: 'rate_limited', message: 'Please wait before asking again.' });
  }
  audit(actor, 'ask', key, { length: question.length, highlight_length: highlight.length, follow_up: history.length });

  // The topic's events, most significant first, each shown by its first claim.
  const events = new Map<string, { id: string; title: string; snippet: string; significance: number }>();
  for (const claim of claims) {
    const current = events.get(claim.event_id);
    const significance = Number(claim.significance) || 0;
    if (!current) events.set(claim.event_id, { id: claim.event_id, title: claim.source_title ?? claim.source_label ?? claim.event_id, snippet: claim.text ?? '', significance });
    else current.significance = Math.max(current.significance, significance);
  }
  const ranked = [...events.values()].sort((a, b) => b.significance - a.significance);
  const context = await buildTopicAskContext({
    question, highlight, history, surrounding: oneLine(body.surrounding, 3_000),
    topic: { title, dek: oneLine(detail?.topic_dek, 400), events: ranked },
  });
  if (!askConnected()) {
    return {
      mode: 'degraded',
      state: 'intelligence_plane_not_connected',
      message: 'No AI is connected in this environment, so no answer is generated. These are the topic\'s records and the closest related research, not an answer.',
      question,
      results: context.hits,
    };
  }
  try {
    const answer = await answerQuestion(context);
    const askedAt = new Date().toISOString();
    const id = randomUUID();
    // Saved with its topic and passage, so Ask history reads on its own.
    const stored = highlight
      ? `About "${highlight.length > 160 ? `${highlight.slice(0, 157)}...` : highlight}" in ${title}: ${question}`
      : `About ${title}: ${question}`;
    run(
      `INSERT INTO ask_history (id, asked_at, actor, question, answer, source_ids_json, evidence_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, askedAt, actor, stored, answer, JSON.stringify([]), JSON.stringify(context.hits),
    );
    return {
      mode: 'answered',
      state: 'connected',
      answer,
      message: answer,
      question,
      results: context.hits,
      evidence_count: context.records + context.related,
      history_id: id,
      asked_at: askedAt,
    };
  } catch (error) {
    return reply.code(503).send({
      mode: 'error',
      state: 'ai_unavailable',
      message: failureText(classifyHermesFailure(error)),
      question,
      results: context.hits,
    });
  }
});

/* ------------------------------------------------------------------ */
/* media: authorized, never a static directory                         */
/* ------------------------------------------------------------------ */

app.get('/api/media/:ref', async (req, reply) => {
  const ref = decodeURIComponent((req.params as { ref: string }).ref);
  const asset = one<any>('SELECT * FROM media_assets WHERE archive_ref = ?', ref);
  if (!asset) return reply.code(404).send({ error: 'not_found' });

  if (!MEDIA_ROOT) {
    return reply.code(409).send({
      error: 'archive_unavailable',
      message: 'The private media archive is not mounted in this environment.',
      archive_ref: asset.archive_ref,
      bytes: asset.bytes,
      sha256: asset.sha256,
    });
  }

  const root = resolve(MEDIA_ROOT);
  const target = resolve(join(root, normalize(asset.relative_path)));
  if (!target.startsWith(root + '/')) {
    audit(requestActor(req), 'media.traversal_blocked', ref);
    return reply.code(404).send();
  }
  if (!existsSync(target)) {
    return reply.code(404).send({
      error: 'file_missing',
      message: 'This asset is recorded in the manifest but is not present in this environment.',
      archive_ref: asset.archive_ref,
      sha256: asset.sha256,
    });
  }

  audit(requestActor(req), 'media.read', ref);
  const size = statSync(target).size;
  const type =
    { json: 'application/json', txt: 'text/plain', pdf: 'application/pdf', mp4: 'video/mp4', mp3: 'audio/mpeg' }[
      asset.kind as string
    ] ?? 'application/octet-stream';

  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Number(m[2]) : size - 1;
      if (start >= size || end >= size || start > end) {
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      }
      return reply
        .code(206)
        .header('content-type', type)
        .header('content-range', `bytes ${start}-${end}/${size}`)
        .header('accept-ranges', 'bytes')
        .header('content-length', String(end - start + 1))
        .send(createReadStream(target, { start, end }));
    }
  }
  return reply
    .header('content-type', type)
    .header('accept-ranges', 'bytes')
    .header('content-length', String(size))
    .send(createReadStream(target));
});

/* ------------------------------------------------------------------ */
/* static web app                                                      */
/* ------------------------------------------------------------------ */

if (existsSync(WEB_DIST)) {
  await app.register(fastifyStatic, { root: WEB_DIST, index: ['index.html'] });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not_found' });
    return reply.sendFile('index.html');
  });
}

if (process.env.NODE_ENV !== 'test') {
  await app.listen({ port: PORT, host: HOST });
  startTelegramSyncWorker();
  startSourceProcessor();
  startImportWorker();
  startTopicRebuildWorker();
  startTopicPreviewWorker();
  startTopicWaitingWorker();
  startTopicMergeWorker();
  startTitleRefreshWorker();
  startTrialWorker();
  startReextractionWorker();
  startFeedWorker();
  startTopicAnalysisWorker({ hermesInUse: topicFilingRunning });
  startTimelineEventsWorker();
  startTopicFilingWorker();
  console.log(`Crypto Intelligence backend on http://${HOST}:${PORT}`);
  console.log(`  media archive: ${MEDIA_ROOT ? 'mounted' : 'not mounted (degraded, documented)'}`);
  console.log(`  intelligence plane: ${process.env.HERMES_BASE_URL ? 'configured' : 'not connected (degraded)'}`);
  console.log(`  ingestion plane: ${ingestionConfigured() ? 'configured' : 'not connected (degraded)'}`);
  console.log(`  Satoshi source sync: ${telegramSyncConfigured() ? 'configured' : 'not connected (degraded)'}`);
  console.log(`  authentication: ${authMode}`);
  if (authMode === 'shared-password') {
    console.log(`  human verification: ${turnstileConfigured() ? 'configured' : 'not configured'}`);
  } else {
    console.log(`  access header: ${accessHeaderRequired ? 'required' : 'local development mode'}`);
  }
}

export { app };
