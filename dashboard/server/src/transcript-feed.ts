import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { all, audit, one, run } from './db.js';
import type { DocumentRequest } from './documents.js';
import { enqueueImport } from './imports.js';
import { CaptureInputError, type CaptureRequest } from './ingestion.js';

/**
 * Transcript feed: brings finished episodes from Mark's Podcast sheet onto
 * the site. The site reads the sheet and the transcript files with a Google
 * service account that can open only what Mark shares with it, imports each
 * transcript through the Sources page's import queue, and marks the row's
 * "Added to Satoshi?" column YES once the source exists. Nothing is pushed
 * to the site from outside, so no new public route is needed.
 *
 * A row is sent when its Status is Done, it has a Google Doc or PDF link, its
 * Added column is not YES, the site does not already hold it, and its Names
 * column does not ask for a check. Rows whose names need checking are held
 * until Mark sends them one by one.
 */

export const FEED_SETTINGS_KEY = 'feed.settings';
export const FEED_STATE_KEY = 'feed.state';
export const FEED_SKIPPED_KEY = 'feed.skipped';
export const FEED_BATCH = 25;
const MAX_ITEMS = 600;
const SCOPES = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.readonly';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const DEFAULT_TAB = 'PODCAST LIST';
const GOOGLE_DOC = 'application/vnd.google-apps.document';
const FILE_TYPES: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
};

export class FeedError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

/* ------------------------------------------------------------------ *
 * Google access: a service account key mounted as a secret file
 * ------------------------------------------------------------------ */

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };

function serviceAccount(): ServiceAccount | null {
  const file = process.env.GOOGLE_SERVICE_ACCOUNT_FILE?.trim();
  if (!file) return null;
  try {
    const key = JSON.parse(readFileSync(file, 'utf8'));
    return typeof key?.client_email === 'string' && typeof key?.private_key === 'string' ? key : null;
  } catch {
    return null;
  }
}

/** The address Mark shares the sheet and folders with. Never the key itself. */
export const serviceAccountEmail = () => serviceAccount()?.client_email ?? null;

let cachedToken: { value: string; expires: number } | null = null;
export const resetFeedToken = () => { cachedToken = null; };

async function accessToken() {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const key = serviceAccount();
  if (!key) throw new FeedError('not_connected', 'No Google service account key is installed on the server.', 409);
  const now = Math.floor(Date.now() / 1000);
  const audience = key.token_uri || 'https://oauth2.googleapis.com/token';
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: key.client_email, scope: SCOPES, aud: audience, iat: now, exp: now + 3600 })}`;
  let signature: string;
  try {
    signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url');
  } catch {
    throw new FeedError('google_key', 'The installed Google key could not be used. Install the JSON key file again.', 409);
  }
  const response = await fetch(audience, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
  });
  if (!response.ok) throw new FeedError('google_auth', `Google did not accept the service account key (${response.status}).`, 502);
  const body = await response.json() as { access_token?: string; expires_in?: number };
  if (!body.access_token) throw new FeedError('google_auth', 'Google did not return an access token.', 502);
  cachedToken = { value: body.access_token, expires: Date.now() + Number(body.expires_in ?? 3600) * 1000 };
  return cachedToken.value;
}

/** One Google API call. Google's own messages are not passed on, only its status and a fixed explanation. */
async function google(url: string, what: string, init: RequestInit = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string> ?? {}), authorization: `Bearer ${await accessToken()}` } });
    if (response.status === 401 && attempt === 0) { cachedToken = null; continue; }
    if (response.ok) return response;
    if (response.status === 403 || response.status === 404) {
      throw new FeedError('google_access', `${what} could not be opened (${response.status}). Share it with ${serviceAccountEmail() ?? 'the service account'}.`, 502);
    }
    throw new FeedError('google_failed', `${what} could not be read: Google answered ${response.status}.`, 502);
  }
  throw new FeedError('google_auth', 'Google did not accept the access token.', 502);
}

/* ------------------------------------------------------------------ *
 * Settings and state
 * ------------------------------------------------------------------ */

type FeedSettings = { sheet_id: string; tab: string };
export type FeedItem = {
  key: string;
  title: string;
  video_id: string | null;
  held: boolean;
  status: 'fetching' | 'queued' | 'imported' | 'ticked' | 'failed';
  sent_at: string;
  actor: string;
  import_batch?: string;
  source_id?: string;
  duplicate?: boolean;
  ticked_at?: string;
  error?: string;
};
type FeedJob = { id: string; actor: string; keys: string[]; started_at: string; finished_at?: string; status: 'running' | 'done' };
type FeedState = { items: FeedItem[]; job?: FeedJob };

function setting<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(one<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key)?.value ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
const saveSetting = (key: string, value: unknown) => run('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', key, JSON.stringify(value));

export function feedSettings(): FeedSettings | null {
  const value = setting<Partial<FeedSettings> | null>(FEED_SETTINGS_KEY, null);
  return value?.sheet_id ? { sheet_id: value.sheet_id, tab: value.tab || DEFAULT_TAB } : null;
}

function state(): FeedState {
  const value = setting<Partial<FeedState>>(FEED_STATE_KEY, {});
  return { items: Array.isArray(value.items) ? value.items : [], job: value.job };
}
const saveState = (value: FeedState) => saveSetting(FEED_STATE_KEY, { ...value, items: value.items.slice(-MAX_ITEMS) });

/** Episodes Mark chose to keep off the site, by row key. Kept on the site, so the sheet is not changed. */
type Skipped = Record<string, { title: string; at: string; actor: string }>;
const skippedList = (): Skipped => {
  const value = setting<Skipped>(FEED_SKIPPED_KEY, {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
};

/** Accepts the sheet's link or its ID. */
export function saveFeedSettings(actor: string, input: unknown) {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const raw = String(body.sheet ?? '').trim();
  const sheetId = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(raw)?.[1] ?? (/^[A-Za-z0-9_-]{20,}$/.test(raw) ? raw : '');
  if (!sheetId) throw new FeedError('invalid_sheet', 'Paste the link to the Podcast sheet.');
  const tab = String(body.tab ?? DEFAULT_TAB).trim() || DEFAULT_TAB;
  if (tab.length > 100) throw new FeedError('invalid_tab', 'Use the name of the sheet tab, such as PODCAST LIST.');
  saveSetting(FEED_SETTINGS_KEY, { sheet_id: sheetId, tab });
  audit(actor, 'feed.settings', FEED_SETTINGS_KEY, { tab });
  overviewCache = null;
  return { saved: true };
}

/* ------------------------------------------------------------------ *
 * Reading the sheet
 * ------------------------------------------------------------------ */

export type SheetRow = {
  row: number;
  key: string;
  title: string;
  link: string;
  video_id: string | null;
  doc_id: string | null;
  pdf_id: string | null;
  status: string;
  added: string;
  names: string;
};

const VIDEO = /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/;
const videoId = (value: string) => VIDEO.exec(value)?.[1] ?? null;
const fileId = (value: string) => /\/d\/([A-Za-z0-9_-]{20,})/.exec(value)?.[1] ?? /[?&]id=([A-Za-z0-9_-]{20,})/.exec(value)?.[1] ?? null;
const clean = (value: unknown) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Titles compared without punctuation, case or a file extension, so "Lessons from USD0: The Chopping Block" matches "Lessons from USD0 The Chopping Block.docx". */
export function titleKey(value: string) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+-\s+youtube\s*$/, '')
    .replace(/(\.(docx?|txt|pdf|md))+\s*$/g, '')
    .replace(/^\s*\d+\.\s+/, '')
    .replace(/[^a-z0-9]+/g, '');
}

const HEADERS: Record<keyof Omit<SheetRow, 'row' | 'key' | 'video_id' | 'doc_id' | 'pdf_id'> | 'doc' | 'pdf', RegExp> = {
  title: /^podcast$|^title$/i,
  link: /yt link|youtube|^link$/i,
  pdf: /^pdf$/i,
  doc: /google doc/i,
  status: /^status$/i,
  added: /added to satoshi|^added/i,
  names: /^names$/i,
};
const FALLBACK = { title: 1, link: 2, pdf: 3, doc: 4, status: 5, added: 6, names: 7 };

export function parseSheet(values: unknown[][]): SheetRow[] {
  const header = (values[0] ?? []).map(clean);
  const column = Object.fromEntries(Object.entries(HEADERS).map(([name, pattern]) => {
    const found = header.findIndex((cell) => pattern.test(cell));
    return [name, found >= 0 ? found : FALLBACK[name as keyof typeof FALLBACK]];
  })) as Record<keyof typeof FALLBACK, number>;
  return values.slice(1).map((cells, index) => {
    const cell = (name: keyof typeof FALLBACK) => clean(cells?.[column[name]]);
    const title = cell('title');
    const link = cell('link');
    const video = videoId(link);
    return {
      row: index + 2,
      key: video ? `v:${video}` : `t:${titleKey(title)}`,
      title,
      link,
      video_id: video,
      doc_id: fileId(cell('doc')),
      pdf_id: fileId(cell('pdf')),
      status: cell('status'),
      added: cell('added'),
      names: String(cells?.[column.names] ?? '').trim(),
    };
  }).filter((row) => row.title || row.link);
}

async function readSheet(settings: FeedSettings) {
  const range = encodeURIComponent(`'${settings.tab.replace(/'/g, "''")}'!A1:H`);
  const response = await google(`${SHEETS}/${settings.sheet_id}/values/${range}?valueRenderOption=FORMATTED_VALUE`, 'The Podcast sheet');
  const body = await response.json() as { values?: unknown[][] };
  return parseSheet(body.values ?? []);
}

/* ------------------------------------------------------------------ *
 * What the site already holds
 * ------------------------------------------------------------------ */

type SiteIndex = { titles: Map<string, string>; videos: Map<string, string> };

export function siteIndex(): SiteIndex {
  const titles = new Map<string, string>();
  const videos = new Map<string, string>();
  const allIds = (value: string | null) => [...String(value ?? '').matchAll(new RegExp(VIDEO.source, 'g'))].map((match) => match[1]);
  for (const source of all<{ source_id: string; title: string | null; source_url: string | null }>('SELECT source_id, title, source_url FROM sources')) {
    const key = titleKey(source.title ?? '');
    if (key.length >= 8 && !titles.has(key)) titles.set(key, source.source_id);
    for (const id of allIds(source.source_url)) if (!videos.has(id)) videos.set(id, source.source_id);
  }
  for (const entry of all<{ canonical_id: string; body: string | null }>("SELECT canonical_id, substr(body, 1, 400000) AS body FROM search_index WHERE kind = 'source'")) {
    for (const id of allIds(entry.body)) if (!videos.has(id)) videos.set(id, entry.canonical_id);
  }
  return { titles, videos };
}

/** The source the site already has for a row: same video, same title, or one title containing the other (24+ letters). */
export function findOnSite(row: Pick<SheetRow, 'video_id' | 'title'>, index: SiteIndex) {
  if (row.video_id && index.videos.has(row.video_id)) return index.videos.get(row.video_id)!;
  const key = titleKey(row.title);
  if (key.length < 8) return null;
  if (index.titles.has(key)) return index.titles.get(key)!;
  for (const [title, sourceId] of index.titles) {
    const [shorter, longer] = title.length < key.length ? [title, key] : [key, title];
    if (shorter.length >= 24 && longer.includes(shorter)) return sourceId;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Sorting the rows
 * ------------------------------------------------------------------ */

export type RowState = 'ready' | 'held' | 'on_site' | 'sent' | 'added' | 'not_done' | 'no_file' | 'repeat' | 'skipped';
export type ClassifiedRow = SheetRow & { state: RowState; source_id?: string };

const namesNeedCheck = (names: string) => /^names check failed/i.test(names) || /(^|[.;]\s*)Check:/.test(names);

export function classify(rows: SheetRow[], index: SiteIndex, items: FeedItem[], skipped: Set<string> = new Set()): ClassifiedRow[] {
  const sentKeys = new Set(items.filter((item) => item.status !== 'failed').map((item) => item.key));
  const seen = new Set<string>();
  return rows.map((row) => {
    const repeat = seen.has(row.key);
    seen.add(row.key);
    if (/^yes$/i.test(row.added)) return { ...row, state: 'added' as const };
    if (!/^done$/i.test(row.status)) return { ...row, state: 'not_done' as const };
    if (!row.doc_id && !row.pdf_id) return { ...row, state: 'no_file' as const };
    if (repeat) return { ...row, state: 'repeat' as const };
    if (skipped.has(row.key)) return { ...row, state: 'skipped' as const };
    if (sentKeys.has(row.key)) return { ...row, state: 'sent' as const };
    const sourceId = findOnSite(row, index);
    if (sourceId) return { ...row, state: 'on_site' as const, source_id: sourceId };
    return { ...row, state: namesNeedCheck(row.names) ? 'held' as const : 'ready' as const };
  });
}

/* ------------------------------------------------------------------ *
 * The overview the panel shows
 * ------------------------------------------------------------------ */

let overviewCache: { at: number; rows: ClassifiedRow[] } | null = null;

async function classifiedRows(fresh: boolean) {
  const settings = feedSettings();
  if (!settings) throw new FeedError('no_sheet', 'Paste the link to the Podcast sheet first.', 409);
  if (!fresh && overviewCache && Date.now() - overviewCache.at < 60_000) return overviewCache.rows;
  const rows = classify(await readSheet(settings), siteIndex(), state().items, new Set(Object.keys(skippedList())));
  overviewCache = { at: Date.now(), rows };
  return rows;
}

const brief = (row: ClassifiedRow) => ({ key: row.key, row: row.row, title: row.title, names: row.names || null, source_id: row.source_id ?? null });

export async function feedOverview(fresh = false) {
  const current = state();
  const base = {
    connected: Boolean(serviceAccount()),
    service_account: serviceAccountEmail(),
    sheet: feedSettings() ? { configured: true, tab: feedSettings()!.tab } : { configured: false },
    batch: FEED_BATCH,
    job: current.job ?? null,
    items: current.items.slice(-60).reverse(),
  };
  if (!base.connected || !base.sheet.configured) return { ...base, overview: null, error: null };
  try {
    const rows = await classifiedRows(fresh);
    const count = (name: RowState) => rows.filter((row) => row.state === name).length;
    const ready = rows.filter((row) => row.state === 'ready');
    return {
      ...base,
      error: null,
      overview: {
        rows: rows.length,
        ready: ready.length,
        held: count('held'),
        on_site: count('on_site'),
        sent: count('sent'),
        added: count('added'),
        not_done: count('not_done'),
        no_file: count('no_file'),
        repeat: count('repeat'),
        skipped: count('skipped'),
        next: ready.slice(0, FEED_BATCH).map(brief),
        ready_rows: ready.map(brief),
        skipped_rows: rows.filter((row) => row.state === 'skipped').map(brief),
        held_rows: rows.filter((row) => row.state === 'held').map(brief),
        on_site_rows: rows.filter((row) => row.state === 'on_site').map(brief),
      },
    };
  } catch (error) {
    return { ...base, overview: null, error: error instanceof FeedError ? error.message : 'The sheet could not be read.' };
  }
}

/* ------------------------------------------------------------------ *
 * Skipping
 * ------------------------------------------------------------------ */

/** Keeps an episode waiting to be sent off the site, or (skip: false) lets it be sent again. */
export async function setSkipped(actor: string, input: unknown) {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const key = String(body.key ?? '');
  const skip = body.skip !== false;
  if (!/^(v:[A-Za-z0-9_-]{11}|t:[a-z0-9]{1,300})$/.test(key)) throw new FeedError('invalid_key', 'Choose an episode from the list.');
  const list = skippedList();
  let title: string;
  if (skip) {
    const row = (await classifiedRows(false)).find((entry) => entry.key === key);
    if (!row || (row.state !== 'ready' && row.state !== 'held')) throw new FeedError('not_skippable', 'Only an episode waiting to be sent can be skipped.', 409);
    title = row.title;
    list[key] = { title, at: new Date().toISOString(), actor };
  } else {
    if (!list[key]) throw new FeedError('not_skipped', 'That episode is not skipped.', 409);
    title = list[key].title;
    delete list[key];
  }
  saveSetting(FEED_SKIPPED_KEY, list);
  audit(actor, skip ? 'feed.skip' : 'feed.unskip', FEED_SKIPPED_KEY, { key, title });
  if (overviewCache) {
    // Update the cached rows in place rather than reading the sheet again for every click.
    overviewCache.rows = overviewCache.rows.map((row) => row.key !== key ? row
      : skip ? { ...row, state: 'skipped' as const }
      : { ...row, state: namesNeedCheck(row.names) ? 'held' as const : 'ready' as const });
  }
  return { key, skipped: skip };
}

/* ------------------------------------------------------------------ *
 * Sending
 * ------------------------------------------------------------------ */

export const feedBusy = () => state().job?.status === 'running';

/** Starts sending the next batch of ready rows, or the rows named in keys (which may include held ones). */
export async function startSend(actor: string, input: unknown) {
  if (!serviceAccount()) throw new FeedError('not_connected', 'No Google service account key is installed on the server.', 409);
  if (feedBusy()) throw new FeedError('feed_running', 'Wait for the episodes being sent now to finish.', 409);
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const keys = Array.isArray(body.keys) ? body.keys.map(String).slice(0, FEED_BATCH) : [];
  const rows = await classifiedRows(true);
  const chosen = keys.length
    ? rows.filter((row) => keys.includes(row.key) && (row.state === 'ready' || row.state === 'held'))
    : rows.filter((row) => row.state === 'ready').slice(0, Math.min(FEED_BATCH, Math.max(1, Number(body.count) || FEED_BATCH)));
  if (!chosen.length) throw new FeedError('nothing_to_send', 'There are no episodes ready to send.', 409);
  const now = new Date().toISOString();
  const current = state();
  const job: FeedJob = { id: `feed_${Date.now()}`, actor, keys: chosen.map((row) => row.key), started_at: now, status: 'running' };
  const items = chosen.map((row): FeedItem => ({ key: row.key, title: row.title, video_id: row.video_id, held: row.state === 'held', status: 'fetching', sent_at: now, actor }));
  saveState({ items: [...current.items.filter((item) => !job.keys.includes(item.key) || item.status !== 'failed'), ...items], job });
  audit(actor, 'feed.send', FEED_STATE_KEY, { count: chosen.length, held: items.filter((item) => item.held).length });
  overviewCache = null;
  return { job, count: chosen.length };
}

function update(key: string, change: (item: FeedItem) => void) {
  const current = state();
  const item = [...current.items].reverse().find((entry) => entry.key === key);
  if (!item) return;
  change(item);
  saveState(current);
}

/** The transcript for a row: a Google Doc as text, or a Word or PDF file for the document importer. */
export async function fetchTranscript(row: SheetRow): Promise<CaptureRequest | DocumentRequest> {
  const id = row.doc_id ?? row.pdf_id;
  if (!id) throw new FeedError('no_file', 'The row has no Google Doc or PDF link.');
  const meta = await (await google(`${DRIVE}/${id}?fields=id,name,mimeType,size&supportsAllDrives=true`, 'The transcript file')).json() as { name?: string; mimeType?: string; size?: string };
  const title = row.title.slice(0, 200) || String(meta.name ?? 'Transcript').slice(0, 200);
  if (meta.mimeType === GOOGLE_DOC) {
    const text = await (await google(`${DRIVE}/${id}/export?mimeType=text/plain`, 'The transcript')).text();
    return { kind: 'text', value: text.replace(/^﻿/, ''), title, source_type: 'transcript' };
  }
  const extension = FILE_TYPES[String(meta.mimeType)];
  if (!extension) throw new FeedError('unsupported_file', 'The transcript is not a Google Doc, Word document or PDF.');
  if (Number(meta.size ?? 0) > 5_000_000) throw new FeedError('file_too_large', 'The transcript file is over 5 MB.');
  const bytes = Buffer.from(await (await google(`${DRIVE}/${id}?alt=media&supportsAllDrives=true`, 'The transcript')).arrayBuffer());
  return { kind: 'document', value: bytes.toString('base64'), filename: `transcript${extension}`, title, source_type: 'transcript' };
}

let working = false;

/** Fetches and queues one episode of the running job; returns whether it did anything. */
export async function sendNext() {
  if (working) return false;
  const current = state();
  const job = current.job;
  if (job?.status !== 'running') return false;
  const pending = job.keys.map((key) => [...current.items].reverse().find((item) => item.key === key)).find((item) => item?.status === 'fetching');
  if (!pending) {
    saveState({ ...current, job: { ...job, status: 'done', finished_at: new Date().toISOString() } });
    return false;
  }
  working = true;
  try {
    const row = (await classifiedRows(false)).find((entry) => entry.key === pending.key);
    if (!row) throw new FeedError('row_missing', 'The row is no longer in the sheet.');
    const item = await fetchTranscript(row);
    const queued = enqueueImport([item], pending.actor);
    update(pending.key, (entry) => { entry.status = 'queued'; entry.import_batch = queued.id; delete entry.error; });
  } catch (error) {
    const message = error instanceof FeedError || error instanceof CaptureInputError ? error.message : 'The transcript could not be fetched.';
    update(pending.key, (entry) => { entry.status = 'failed'; entry.error = message; });
    if (error instanceof FeedError && (error.code === 'not_connected' || error.code === 'google_auth' || error.code === 'google_key')) {
      // Without access, every other row would fail the same way: stop the job.
      const now = state();
      saveState({ ...now, job: now.job && { ...now.job, status: 'done', finished_at: new Date().toISOString() } });
    }
  } finally {
    working = false;
  }
  return true;
}

/**
 * Follows queued episodes through the import queue, and marks each imported
 * row YES in the sheet. A row is found again by its video or title, so rows
 * added or moved in the meantime do not matter.
 */
export async function reconcileFeed() {
  const current = state();
  let changed = false;
  for (const item of current.items.filter((entry) => entry.status === 'queued' && entry.import_batch)) {
    const imported = one<{ status: string; source_id: string | null; last_error: string | null }>(
      'SELECT status, source_id, last_error FROM import_items WHERE batch_id = ? ORDER BY position LIMIT 1', item.import_batch!,
    );
    if (imported?.status === 'ready') {
      item.status = 'imported';
      item.source_id = imported.source_id ?? undefined;
      changed = true;
    } else if (imported?.status === 'failed') {
      item.status = 'failed';
      item.error = imported.last_error ?? 'The import failed.';
      changed = true;
    }
  }
  if (changed) saveState(current);
  const toTick = current.items.filter((entry) => entry.status === 'imported');
  if (!toTick.length) return { ticked: 0 };
  const settings = feedSettings();
  if (!settings) return { ticked: 0 };
  try {
    const rows = await readSheet(settings);
    const ranges: Array<{ key: string; row: number }> = [];
    for (const item of toTick) {
      const row = rows.find((entry) => entry.key === item.key) ?? rows.find((entry) => titleKey(entry.title) === titleKey(item.title));
      if (row) ranges.push({ key: item.key, row: row.row });
    }
    if (ranges.length) await tickRows(settings, ranges.map((entry) => entry.row));
    const now = new Date().toISOString();
    const latest = state();
    for (const { key } of ranges) {
      const item = [...latest.items].reverse().find((entry) => entry.key === key && entry.status === 'imported');
      if (item) { item.status = 'ticked'; item.ticked_at = now; delete item.error; }
    }
    saveState(latest);
    overviewCache = null;
    return { ticked: ranges.length };
  } catch (error) {
    const message = error instanceof FeedError ? error.message : 'The sheet could not be updated.';
    const latest = state();
    for (const item of latest.items.filter((entry) => entry.status === 'imported')) item.error = `Imported; ${message}`;
    saveState(latest);
    return { ticked: 0, error: message };
  }
}

async function addedColumn(settings: FeedSettings) {
  const header = await (await google(`${SHEETS}/${settings.sheet_id}/values/${encodeURIComponent(`'${settings.tab.replace(/'/g, "''")}'!A1:H1`)}`, 'The Podcast sheet')).json() as { values?: unknown[][] };
  const cells = (header.values?.[0] ?? []).map(clean);
  const found = cells.findIndex((cell) => HEADERS.added.test(cell));
  return String.fromCharCode(65 + (found >= 0 ? found : FALLBACK.added));
}

/** Writes YES in the Added column of the given rows. */
async function tickRows(settings: FeedSettings, rows: number[]) {
  const column = await addedColumn(settings);
  const tab = settings.tab.replace(/'/g, "''");
  await google(`${SHEETS}/${settings.sheet_id}/values:batchUpdate`, 'The Podcast sheet', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: rows.map((row) => ({ range: `'${tab}'!${column}${row}`, values: [['YES']] })) }),
  });
}

/** Marks YES on rows whose episode the site already holds, so they stop showing as waiting. */
export async function tickOnSite(actor: string) {
  const settings = feedSettings();
  if (!settings) throw new FeedError('no_sheet', 'Paste the link to the Podcast sheet first.', 409);
  if (!serviceAccount()) throw new FeedError('not_connected', 'No Google service account key is installed on the server.', 409);
  const rows = (await classifiedRows(true)).filter((row) => row.state === 'on_site');
  if (!rows.length) return { ticked: 0 };
  await tickRows(settings, rows.map((row) => row.row));
  audit(actor, 'feed.tick_on_site', FEED_STATE_KEY, { count: rows.length });
  overviewCache = null;
  return { ticked: rows.length };
}

let timer: NodeJS.Timeout | undefined;
let lastReconcile = 0;

export function startFeedWorker() {
  if (timer) return;
  // A job cut off by a restart carries on: its rows still marked as fetching are fetched again.
  timer = setInterval(() => {
    void (async () => {
      if (await sendNext()) return;
      const pending = state().items.some((item) => item.status === 'queued' || item.status === 'imported');
      if (pending && Date.now() - lastReconcile > 30_000) {
        lastReconcile = Date.now();
        await reconcileFeed().catch(() => undefined);
      }
    })();
  }, 3_000);
  timer.unref();
}
