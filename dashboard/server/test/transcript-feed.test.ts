import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, verify } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * The transcript feed against stand-ins for Google's token, Sheets and Drive
 * services. The sheet, files and names are invented; the site rows the feed
 * must recognise are added by the test itself.
 */
const SHEET = 'SHEETidSHEETidSHEETid12345';
const EMAIL = 'feed-reader@example-project.iam.gserviceaccount.com';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const folder = mkdtempSync(join(tmpdir(), 'transcript-feed-'));
const google = { tokens: 0, scopes: '', writes: [] as Array<{ range: string; values: unknown }>, calls: [] as string[] };

const doc = (id: string) => `https://docs.google.com/document/d/${id}/edit`;
const header = ['', 'Podcast', 'YT Link', 'PDF', 'Google Docs', 'Status', 'Added to Satoshi?', 'Names'];
const sheet = [
  header,
  ['#1', 'Ready One | Show', 'https://www.youtube.com/watch?v=RRRRRRRRRR1', '', doc('docAAAAAAAAAAAAAAAAAAAAAAA'), 'Done', '', 'No name fixes needed'],
  ['#2', 'Already Added', 'https://www.youtube.com/watch?v=YYYYYYYYYY1', '', doc('docYYYYYYYYYYYYYYYYYYYYYYY'), 'Done', 'YES', ''],
  ['#3', 'Plinth Markets: Lessons from Zorb: The Grind Room', 'https://www.youtube.com/watch?v=ZZZZZZZZZZ1', '', doc('docHHHHHHHHHHHHHHHHHHHHHHH'), 'Done', 'NOT YET', ''],
  ['#4', 'Video Already There', 'https://youtu.be/AAAAAAAAAAA', '', doc('docVVVVVVVVVVVVVVVVVVVVVVV'), 'Done', '', ''],
  ['#5', 'Names Held', 'https://www.youtube.com/watch?v=HHHHHHHHHH1', '', doc('docNNNNNNNNNNNNNNNNNNNNNNN'), 'Done', '', 'Fixed: Branigen → Brannigan. Check: Quill (guest from Orrery)'],
  ['#6', 'Still Transcribing', 'https://www.youtube.com/watch?v=PPPPPPPPPP1', '', '', 'In Progress', '', ''],
  ['#7', 'Word File Episode', 'https://www.youtube.com/watch?v=WWWWWWWWWW1', '', doc('docWWWWWWWWWWWWWWWWWWWWWWW') + '?rtpof=true', 'Done', '', ''],
  ['#8', 'Ready One | Show', 'https://www.youtube.com/watch?v=RRRRRRRRRR1&list=WL', '', doc('docAAAAAAAAAAAAAAAAAAAAAAA'), 'Done', '', ''],
  ['#9', 'Locked Episode', 'https://www.youtube.com/watch?v=LLLLLLLLLL1', 'https://drive.google.com/file/d/pdfLLLLLLLLLLLLLLLLLLLLLLL/view', '', 'Done', '', ''],
  ['#10', 'No File', 'https://www.youtube.com/watch?v=NNNNNNNNNN1', '', '', 'Done', '', ''],
];
const files: Record<string, { mimeType: string; name: string; text?: string; bytes?: Buffer; locked?: boolean }> = {
  docAAAAAAAAAAAAAAAAAAAAAAA: { mimeType: 'application/vnd.google-apps.document', name: 'Ready One', text: '﻿Ready One | Show\nhttps://www.youtube.com/watch?v=RRRRRRRRRR1\n\n[Host]\n\nWelcome to the show about lending markets and how they price risk.' },
  docNNNNNNNNNNNNNNNNNNNNNNN: { mimeType: 'application/vnd.google-apps.document', name: 'Names Held', text: 'Names Held\n\n[Quill]\n\nA guest from Orrery talks about vaults and how they are curated.' },
  docWWWWWWWWWWWWWWWWWWWWWWW: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', name: 'Word File Episode.docx', bytes: Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('word file body')]) },
  pdfLLLLLLLLLLLLLLLLLLLLLLL: { mimeType: 'application/pdf', name: 'Locked.pdf', locked: true },
};

let database: typeof import('../src/db.js');
let feed: typeof import('../src/transcript-feed.js');

beforeAll(async () => {
  copyFileSync(resolve('../data/crypto-intelligence.db'), join(folder, 'test.db'));
  process.env.CRYPTO_DB = join(folder, 'test.db');
  writeFileSync(join(folder, 'key.json'), JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' }));
  process.env.GOOGLE_SERVICE_ACCOUNT_FILE = join(folder, 'key.json');
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    google.calls.push(`${init.method ?? 'GET'} ${url}`);
    if (url === 'https://oauth2.googleapis.com/token') {
      // The service account signs its own assertion; check it against the public key.
      const assertion = new URLSearchParams(String(init.body)).get('assertion')!;
      const [head, claims, signature] = assertion.split('.');
      expect(verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
      const parsed = JSON.parse(Buffer.from(claims, 'base64url').toString());
      expect(parsed.iss).toBe(EMAIL);
      google.scopes = parsed.scope;
      google.tokens++;
      return json({ access_token: 'test-token', expires_in: 3600 });
    }
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer test-token');
    if (url.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET}/values:batchUpdate`)) {
      google.writes.push(...JSON.parse(String(init.body)).data);
      return json({ totalUpdatedCells: 1 });
    }
    if (url.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET}/values/`)) {
      return json({ values: url.includes('A1%3AH1') ? [header] : sheet });
    }
    const id = /drive\/v3\/files\/([^/?]+)/.exec(url)?.[1] ?? '';
    const file = files[id];
    if (!file || file.locked) return json({ error: { message: 'secret detail' } }, 403);
    if (url.includes('/export?')) return new Response(file.text, { status: 200 });
    if (url.includes('alt=media')) return new Response(file.bytes, { status: 200 });
    return json({ id, name: file.name, mimeType: file.mimeType, size: String(file.bytes?.length ?? 100) });
  }));
  database = await import('../src/db.js');
  feed = await import('../src/transcript-feed.js');
  // What the site already holds: one episode under its file name, one with the video link in its text.
  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin)
    VALUES ('feed-test-title', 'test', 'transcript', '2031-08-01T00:00:00Z', 'Plinth Markets_ Lessons from Zorb_ The Grind Room.docx', 'ingested')`);
  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin)
    VALUES ('feed-test-video', 'test', 'transcript', '2031-08-01T00:00:00Z', 'An older copy', 'ingested')`);
  database.run("INSERT INTO search_index (canonical_id, kind, field, origin, title, body) VALUES ('feed-test-video', 'source', 'content', 'ingested', 'An older copy', 'Talk recorded at https://www.youtube.com/watch?v=AAAAAAAAAAA and transcribed.')");  // The source an import creates, for the step that follows an import to the sheet.
  database.run(`INSERT INTO sources (source_id, identity_basis, source_type, captured_at, title, origin)
    VALUES ('feed-imported', 'test', 'transcript', '2031-08-02T00:00:00Z', 'Imported copy', 'ingested')`);
});

afterAll(() => {
  vi.unstubAllGlobals();
  delete process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
  database?.db.close();
  rmSync(folder, { recursive: true, force: true });
});

describe('matching titles', () => {
  it('ignores punctuation, case and file extensions, and finds a shortened file name inside a full title', () => {
    expect(feed.titleKey('Hard Truth About DeFi_ Lessons from USD0_ The Chopping Block.txt')).toBe(feed.titleKey('Hard Truth About DeFi: Lessons from USD0: The Chopping Block'));
    expect(feed.titleKey('7. Breakdown of the journey.docx.txt')).toBe('breakdownofthejourney');
    const index = { titles: new Map([[feed.titleKey('Institutional-Grade Trading Built .docx'), 's1'], [feed.titleKey('The Euler Pitch.docx'), 's2']]), videos: new Map() };
    expect(feed.findOnSite({ video_id: null, title: 'DEFINITIVE: Institutional-Grade Trading Built for Onchain Degens, Whales, and Funds' }, index)).toBe('s1');
    // A short title must match exactly, never as part of a longer one.
    expect(feed.findOnSite({ video_id: null, title: 'The Euler Pitch Deck Reviewed by Three Investors' }, index)).toBeNull();
  });
});

describe('transcript feed', () => {
  it('asks for the sheet before reading anything', async () => {
    const overview = await feed.feedOverview();
    expect(overview).toMatchObject({ connected: true, service_account: EMAIL, sheet: { configured: false }, overview: null });
    expect(JSON.stringify(overview)).not.toContain('PRIVATE KEY');
    expect(() => feed.saveFeedSettings('mark', { sheet: 'not a link' })).toThrow(/Paste the link/);
    feed.saveFeedSettings('mark', { sheet: `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0` });
    expect(feed.feedSettings()).toEqual({ sheet_id: SHEET, tab: 'PODCAST LIST' });
  });

  it('sorts every row and lists the next batch in sheet order', async () => {
    const { overview } = await feed.feedOverview(true);
    expect(google.scopes).toBe('https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.readonly');
    expect(overview).toMatchObject({ rows: 10, ready: 3, held: 1, on_site: 2, added: 1, not_done: 1, repeat: 1, no_file: 1, sent: 0 });
    expect(overview!.next.map((row) => row.title)).toEqual(['Ready One | Show', 'Word File Episode', 'Locked Episode']);
    expect(overview!.held_rows[0]).toMatchObject({ title: 'Names Held', names: expect.stringContaining('Check: Quill') });
    expect(overview!.on_site_rows.map((row) => [row.row, row.source_id])).toEqual([[4, 'feed-test-title'], [5, 'feed-test-video']]);
  });

  it('sends the ready rows through the import queue and notes the one it cannot open', async () => {
    const started = await feed.startSend('mark', {});
    expect(started.count).toBe(3);
    await expect(feed.startSend('mark', {})).rejects.toThrow(/Wait for the episodes being sent now/);
    while (await feed.sendNext()) { /* one row per step */ }
    expect(await feed.sendNext()).toBe(false);
    const overview = await feed.feedOverview();
    expect(overview.job).toMatchObject({ status: 'done' });
    const items = Object.fromEntries(overview.items.map((item) => [item.title, item]));
    expect(items['Ready One | Show']).toMatchObject({ status: 'queued', held: false });
    expect(items['Word File Episode']).toMatchObject({ status: 'queued' });
    expect(items['Locked Episode']).toMatchObject({ status: 'failed', error: `The transcript file could not be opened (403). Share it with ${EMAIL}.` });
    const payload = (batch: string) => JSON.parse(database.one<{ payload_json: string }>('SELECT payload_json FROM import_items WHERE batch_id = ?', batch)!.payload_json);
    const text = payload(items['Ready One | Show'].import_batch!);
    expect(text).toMatchObject({ kind: 'text', title: 'Ready One | Show', source_type: 'transcript' });
    expect(text.value).toContain('watch?v=RRRRRRRRRR1');
    expect(text.value.startsWith('﻿')).toBe(false);
    expect(payload(items['Word File Episode'].import_batch!)).toMatchObject({ kind: 'document', filename: 'transcript.docx', title: 'Word File Episode', source_type: 'transcript' });
    expect(database.one<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'feed.send'")!.n).toBe(1);
    // Google's own error text never reaches the site.
    expect(JSON.stringify(overview)).not.toContain('secret detail');
  });

  it('marks a row YES once its import is ready, and records a failed import', async () => {
    const items = (await feed.feedOverview()).items;
    const ready = items.find((item) => item.title === 'Ready One | Show')!;
    const word = items.find((item) => item.title === 'Word File Episode')!;
    database.run("UPDATE import_items SET status = 'ready', source_id = 'feed-imported' WHERE batch_id = ?", ready.import_batch!);
    database.run("UPDATE import_items SET status = 'failed', last_error = 'This document could not be read.' WHERE batch_id = ?", word.import_batch!);
    expect(await feed.reconcileFeed()).toEqual({ ticked: 1 });
    expect(google.writes).toEqual([{ range: "'PODCAST LIST'!G2", values: [['YES']] }]);
    const after = Object.fromEntries((await feed.feedOverview()).items.map((item) => [item.title, item]));
    expect(after['Ready One | Show']).toMatchObject({ status: 'ticked', source_id: 'feed-imported' });
    expect(after['Word File Episode']).toMatchObject({ status: 'failed', error: 'This document could not be read.' });
  });

  it('sends a held episode only when it is named, and ticks rows the site already has', async () => {
    google.writes = [];
    const started = await feed.startSend('mark', { keys: ['v:HHHHHHHHHH1'] });
    expect(started.count).toBe(1);
    while (await feed.sendNext()) { /* one row per step */ }
    const held = (await feed.feedOverview()).items.find((item) => item.title === 'Names Held')!;
    expect(held).toMatchObject({ status: 'queued', held: true });
    expect(await feed.tickOnSite('mark')).toEqual({ ticked: 2 });
    expect(google.writes).toEqual([{ range: "'PODCAST LIST'!G4", values: [['YES']] }, { range: "'PODCAST LIST'!G5", values: [['YES']] }]);
    expect(google.tokens).toBe(1);
  });

  it('keeps a skipped episode off the site until the skip is undone', async () => {
    // Left waiting from the earlier steps: the Word file (its import failed) and the locked PDF.
    let { overview } = await feed.feedOverview(true);
    expect(overview!.ready_rows.map((row) => row.title)).toEqual(['Word File Episode', 'Locked Episode']);
    expect(await feed.setSkipped('mark', { key: 'v:LLLLLLLLLL1' })).toEqual({ key: 'v:LLLLLLLLLL1', skipped: true });
    ({ overview } = await feed.feedOverview());
    expect(overview).toMatchObject({ ready: 1, skipped: 1 });
    expect(overview!.skipped_rows.map((row) => row.title)).toEqual(['Locked Episode']);
    // Neither the next batch nor a send by name picks it up.
    await expect(feed.startSend('mark', { keys: ['v:LLLLLLLLLL1'] })).rejects.toThrow(/no episodes ready/);
    const started = await feed.startSend('mark', {});
    expect(started.job.keys).toEqual(['v:WWWWWWWWWW1']);
    while (await feed.sendNext()) { /* one row per step */ }
    // The skip is kept when the sheet is read again, and only waiting episodes can be skipped.
    expect((await feed.feedOverview(true)).overview).toMatchObject({ ready: 0, skipped: 1 });
    await expect(feed.setSkipped('mark', { key: 'v:ZZZZZZZZZZ1' })).rejects.toThrow(/Only an episode waiting to be sent/);
    await expect(feed.setSkipped('mark', { key: 'not a key' })).rejects.toThrow(/Choose an episode/);
    expect(await feed.setSkipped('mark', { key: 'v:LLLLLLLLLL1', skip: false })).toEqual({ key: 'v:LLLLLLLLLL1', skipped: false });
    expect((await feed.feedOverview(true)).overview!.ready_rows.map((row) => row.title)).toEqual(['Locked Episode']);
    await expect(feed.setSkipped('mark', { key: 'v:LLLLLLLLLL1', skip: false })).rejects.toThrow(/not skipped/);
    const actions = database.all<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'feed.%skip' ORDER BY id").map((row) => row.action);
    expect(actions).toEqual(['feed.skip', 'feed.unskip']);
  });

  it('refuses to send without a key', async () => {
    const file = process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
    delete process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
    try {
      expect((await feed.feedOverview()).connected).toBe(false);
      await expect(feed.startSend('mark', {})).rejects.toThrow(/No Google service account key/);
    } finally {
      process.env.GOOGLE_SERVICE_ACCOUNT_FILE = file;
    }
  });
});
