import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Loaded through createRequire so bundlers and test runners never rewrite the
// built-in specifier (node:sqlite ships with Node 22.5+).
const nodeRequire = createRequire(import.meta.url);
interface SqliteModule {
  DatabaseSync: new (path: string) => import('node:sqlite').DatabaseSync;
}
const { DatabaseSync } = nodeRequire('node:sqlite') as SqliteModule;
type DatabaseSync = import('node:sqlite').DatabaseSync;

const HERE = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = resolve(HERE, '../../../data');
export const DB_PATH = process.env.WORKSHOP_DB ?? join(DATA_DIR, 'workshop.db');

let db: DatabaseSync | null = null;

export function openDb(options: { memory?: boolean; path?: string } = {}): DatabaseSync {
  if (db && !options.memory) return db;
  const path = options.memory ? ':memory:' : (options.path ?? DB_PATH);
  if (!options.memory) {
    if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  }
  const conn = new DatabaseSync(path);
  conn.exec('PRAGMA foreign_keys = ON;');
  if (!options.memory) conn.exec('PRAGMA journal_mode = WAL;');
  const schema = readFileSync(join(HERE, 'schema.sql'), 'utf8');
  conn.exec(schema);
  // Demo-friendly forward migration: add columns introduced after a database was
  // first created, so `npm run dev` works without wiping existing data.
  for (const [table, column, type] of ADDED_COLUMNS) {
    const exists = conn
      .prepare(`SELECT COUNT(*) AS c FROM pragma_table_info(?) WHERE name = ?`)
      .get(table, column) as { c: number } | undefined;
    if (!exists || Number(exists.c) === 0) {
      conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }
  if (!options.memory) db = conn;
  backfillDiagnosisOperation(conn);
  return conn;
}

/**
 * Jobs created before the diagnosis operation was part of every bundle would
 * never show the diagnosis clock. Add it once to any open job that is missing it,
 * in the same spirit as the column migration above: no wipe, no lost work.
 */
function backfillDiagnosisOperation(conn: DatabaseSync): void {
  const jobs = conn
    .prepare(
      `SELECT j.id, j.job_type FROM jobs j
        WHERE j.stage NOT IN ('CLOSED','CANCELLED')
          AND NOT EXISTS (
            SELECT 1 FROM job_operations o WHERE o.job_id = j.id AND o.operation_id = 'op-initial-diag'
          )`,
    )
    .all() as { id: string; job_type: string }[];
  if (jobs.length === 0) return;
  const insert = conn.prepare(
    `INSERT INTO job_operations
      (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
       frt_earned_minutes, status, recommendation_source, sequence)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  for (const job of jobs) {
    insert.run(
      `jobop_backfill_${Math.random().toString(36).slice(2, 12)}`,
      job.id,
      'op-initial-diag',
      'DIAG-01',
      'Vehicle diagnosis and digital inspection',
      30,
      'GENERAL',
      'BASIC',
      30,
      'NOT_STARTED',
      'JOB_CARD',
      -1,
    );
  }
}

/** Columns added after the first release; keep in the same order as schema.sql. */
const ADDED_COLUMNS: [string, string, string][] = [
  ['jobs', 'insurance_approved_at', 'TEXT'],
  ['wash_records', 'before_photo_id', 'TEXT'],
  ['media_assets', 'media_kind', "TEXT NOT NULL DEFAULT 'PHOTO'"],
];

export function getDb(): DatabaseSync {
  if (!db) db = openDb();
  return db;
}

export function setDb(conn: DatabaseSync): void {
  db = conn;
}

/**
 * Runs fn inside a transaction. Nested calls use SAVEPOINTs so services can
 * compose (e.g. allocation calls the workflow engine) without aborting the
 * outer unit of work. Rolls back on any throw.
 */
let txDepth = 0;

export function transaction<T>(conn: DatabaseSync, fn: () => T): T {
  if (txDepth > 0) {
    const name = `sp_${txDepth}`;
    txDepth += 1;
    conn.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      conn.exec(`RELEASE ${name}`);
      return result;
    } catch (err) {
      try {
        conn.exec(`ROLLBACK TO ${name}`);
        conn.exec(`RELEASE ${name}`);
      } catch {
        /* savepoint already unwound */
      }
      throw err;
    } finally {
      txDepth -= 1;
    }
  }

  conn.exec('BEGIN IMMEDIATE');
  txDepth = 1;
  try {
    const result = fn();
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw err;
  } finally {
    txDepth = 0;
  }
}

type Row = Record<string, unknown>;

export function all<T = Row>(conn: DatabaseSync, sql: string, params: unknown[] = []): T[] {
  const stmt = conn.prepare(sql);
  return stmt.all(...(params as never[])) as T[];
}

export function one<T = Row>(conn: DatabaseSync, sql: string, params: unknown[] = []): T | null {
  const stmt = conn.prepare(sql);
  const row = stmt.get(...(params as never[]));
  return (row as T) ?? null;
}

export function run(conn: DatabaseSync, sql: string, params: unknown[] = []): void {
  const stmt = conn.prepare(sql);
  stmt.run(...(params as never[]));
}

export function jsonParse<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
