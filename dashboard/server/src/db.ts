import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export const DB_PATH = resolve(
  process.env.CRYPTO_DB ?? join(HERE, '..', '..', 'data', 'crypto-intelligence.db'),
);

if (!existsSync(DB_PATH)) {
  throw new Error(
    `active database not found at ${DB_PATH}. Run "npm run build:db" in dashboard/server first.`,
  );
}

/**
 * One database. Nothing is attached, there are no temp views, and there is one
 * full-text index. Foreign keys are real and enforced by SQLite.
 */
export const db = new Database(DB_PATH, { readonly: false, timeout: 5_000 });
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

/**
 * Runtime migration 006: durable handoff from Satoshi's native OpenViking
 * ingestion into the existing dashboard corpus. The queue stores references
 * and safe metadata only; complete source bodies remain in OpenViking.
 */
const hasMigration = (id: string) => Boolean(db.prepare('SELECT 1 FROM schema_migrations WHERE id=?').get(id));

if (!hasMigration('006')) db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS source_sync_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_id TEXT NOT NULL UNIQUE,
      submitted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      actor TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('queued','processing','ready','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      not_before TEXT NOT NULL,
      title TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_url TEXT,
      openviking_uri TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      canonical_id TEXT,
      last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_source_sync_jobs_queue
      ON source_sync_jobs(status, not_before, id);
  `);
  db.prepare(
    `INSERT OR IGNORE INTO schema_migrations (id, name, applied_at)
     VALUES ('006', 'telegram_source_sync', ?)`,
  ).run(new Date().toISOString());
})();
if (process.env.NODE_ENV !== 'test') db.prepare(
  `UPDATE source_sync_jobs
      SET status='queued', updated_at=?, not_before=?, last_error='recovered_after_restart'
    WHERE status='processing'`,
).run(new Date().toISOString(), new Date().toISOString());

/** Runtime migration 007: searchable, durable Ask history. */
if (!hasMigration('007')) db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ask_history (
      id TEXT PRIMARY KEY,
      asked_at TEXT NOT NULL,
      actor TEXT NOT NULL,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      source_ids_json TEXT NOT NULL DEFAULT '[]',
      evidence_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_ask_history_asked_at
      ON ask_history(asked_at DESC);
  `);
  db.prepare(
    `INSERT OR IGNORE INTO schema_migrations (id, name, applied_at)
     VALUES ('007', 'ask_history', ?)`,
  ).run(new Date().toISOString());
})();

/** Runtime migration 008: Mark-owned page instructions with append-only revision history. */
if (!hasMigration('008')) db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS prompt_settings (
      page_id TEXT PRIMARY KEY,
      instructions TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision >= 1),
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS prompt_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      instructions TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('save','restore')),
      created_at TEXT NOT NULL,
      UNIQUE(page_id, revision)
    );
    CREATE INDEX IF NOT EXISTS idx_prompt_revisions_page
      ON prompt_revisions(page_id, revision DESC);
  `);
  db.prepare(
    `INSERT OR IGNORE INTO schema_migrations (id, name, applied_at)
     VALUES ('008', 'prompt_controls', ?)`,
  ).run(new Date().toISOString());
})();

if (!hasMigration('009')) db.transaction(() => {
  db.exec(`
    CREATE TABLE source_processing (
      source_id TEXT PRIMARY KEY REFERENCES sources(source_id),
      status TEXT NOT NULL CHECK(status IN ('queued','processing','ready','failed')),
      stage TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
      not_before TEXT NOT NULL, updated_at TEXT NOT NULL,
      content_hash TEXT, chunks_total INTEGER NOT NULL DEFAULT 0,
      chunks_done INTEGER NOT NULL DEFAULT 0, event_count INTEGER NOT NULL DEFAULT 0,
      dated_count INTEGER NOT NULL DEFAULT 0, last_error TEXT
    );
    CREATE TABLE source_processing_chunks (
      source_id TEXT NOT NULL REFERENCES sources(source_id), position INTEGER NOT NULL,
      content TEXT NOT NULL, content_hash TEXT NOT NULL, result_json TEXT,
      PRIMARY KEY(source_id, position)
    );
    CREATE TABLE event_evidence (
      event_id TEXT PRIMARY KEY REFERENCES events(id), source_id TEXT NOT NULL REFERENCES sources(source_id),
      fingerprint TEXT NOT NULL UNIQUE, quote TEXT NOT NULL, date_evidence_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE event_topics (
      event_id TEXT NOT NULL REFERENCES events(id), topic_key TEXT NOT NULL, title TEXT NOT NULL,
      PRIMARY KEY(event_id, topic_key)
    );
    CREATE INDEX event_topics_key ON event_topics(topic_key);
    CREATE TABLE workflow_results (
      draft_id TEXT NOT NULL REFERENCES content_drafts(id), revision INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('prep','creator')), response_json TEXT NOT NULL,
      input_json TEXT NOT NULL, created_at TEXT NOT NULL,
      PRIMARY KEY(draft_id, revision)
    );
    CREATE TABLE import_batches (id TEXT PRIMARY KEY, actor TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE import_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT NOT NULL REFERENCES import_batches(id),
      position INTEGER NOT NULL, title TEXT NOT NULL, payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued','processing','ready','failed')),
      attempts INTEGER NOT NULL DEFAULT 0, not_before TEXT NOT NULL, updated_at TEXT NOT NULL,
      source_id TEXT REFERENCES sources(source_id), last_error TEXT,
      UNIQUE(batch_id, position)
    );
    CREATE INDEX import_items_queue ON import_items(status, not_before);
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO source_processing(source_id,status,not_before,updated_at)
              SELECT source_id,'queued',?,? FROM sources WHERE origin='ingested'`).run(now, now);
  db.prepare('INSERT INTO schema_migrations(id,name,applied_at) VALUES (?,?,?)')
    .run('009', 'source_processing_and_saved_work', now);
})();

if (!hasMigration('010')) db.transaction(() => {
  db.exec(`CREATE TABLE event_editorial (
    event_id TEXT PRIMARY KEY REFERENCES events(id),
    kind TEXT NOT NULL CHECK(kind IN ('research','source_metadata','duplicate')),
    headline TEXT NOT NULL, content_json TEXT NOT NULL,
    updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
  )`);
  db.prepare('INSERT INTO schema_migrations(id,name,applied_at) VALUES (?,?,?)')
    .run('010', 'research_editorial_quality', new Date().toISOString());
})();

/**
 * Runtime migration 011: a claim replaced when its source is re-extracted
 * keeps its row as kind 'replaced'. Like source metadata and duplicates it is
 * left out of the research, but links to it still open and the switch can be
 * undone. SQLite cannot widen a CHECK constraint in place, so the table is
 * rebuilt with the same columns and rows. Older code reads a 'replaced' row as
 * not research, so a code restore stays compatible.
 */
if (!hasMigration('011')) db.transaction(() => {
  db.exec(`
    CREATE TABLE event_editorial_next (
      event_id TEXT PRIMARY KEY REFERENCES events(id),
      kind TEXT NOT NULL CHECK(kind IN ('research','source_metadata','duplicate','replaced')),
      headline TEXT NOT NULL, content_json TEXT NOT NULL,
      updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    INSERT INTO event_editorial_next (event_id, kind, headline, content_json, updated_at, updated_by)
      SELECT event_id, kind, headline, content_json, updated_at, updated_by FROM event_editorial;
    DROP TABLE event_editorial;
    ALTER TABLE event_editorial_next RENAME TO event_editorial;
  `);
  db.prepare('INSERT INTO schema_migrations(id,name,applied_at) VALUES (?,?,?)')
    .run('011', 'replaced_claims', new Date().toISOString());
})();

/**
 * Runtime migration 012: when a source came out (see release-dates.ts), apart
 * from captured_at, the day it was added here. The columns only add to the
 * table, so a code restore stays compatible: earlier releases ignore them.
 */
if (!hasMigration('012')) db.transaction(() => {
  db.exec(`
    ALTER TABLE sources ADD COLUMN released_on TEXT;
    ALTER TABLE sources ADD COLUMN released_via TEXT;
    ALTER TABLE sources ADD COLUMN released_url TEXT;
  `);
  db.prepare('INSERT INTO schema_migrations(id,name,applied_at) VALUES (?,?,?)')
    .run('012', 'source_release_dates', new Date().toISOString());
})();

/** The private media archive. Unset means media is unavailable in this environment. */
export const MEDIA_ROOT = process.env.CRYPTO_MEDIA_ROOT ?? null;

export type Origin = 'migrated' | 'ingested';

export const one = <T = any>(sql: string, ...params: any[]): T | undefined =>
  db.prepare(sql).get(...params) as T | undefined;

export const all = <T = any>(sql: string, ...params: any[]): T[] =>
  db.prepare(sql).all(...params) as T[];

export const run = (sql: string, ...params: any[]) => db.prepare(sql).run(...params);

export function audit(actor: string, action: string, target?: string, detail?: unknown) {
  run(
    'INSERT INTO audit_log (created_at, actor, action, target, detail_json) VALUES (?, ?, ?, ?, ?)',
    new Date().toISOString(),
    actor,
    action,
    target ?? null,
    detail ? JSON.stringify(detail) : null,
  );
}
