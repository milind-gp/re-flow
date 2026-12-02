/** Isolated database helpers for integration tests. */
import type { DatabaseSync } from 'node:sqlite';
import { openDb, setDb } from '../src/db/index.ts';
import { seedDatabase } from '../src/db/seed.ts';
import { resetServices } from '../src/services/container.ts';
import { setClockOffsetMinutes } from '../src/domain/clock.ts';
import type { Role, SessionUser } from '@workshop/shared';
import { ROLE_PERMISSIONS } from '@workshop/shared';
import { all, one } from '../src/db/index.ts';

export const CENTRE_A = 'ctr_chennai_omr';
export const CENTRE_B = 'ctr_bengaluru_indiranagar';

export function freshDb(): DatabaseSync {
  const db = openDb({ memory: true });
  seedDatabase(db);
  setDb(db);
  resetServices();
  setClockOffsetMinutes(0);
  return db;
}

/** Builds a session for a seeded user by employee code. */
export function sessionFor(db: DatabaseSync, employeeCode: string): SessionUser {
  const row = one<Record<string, any>>(db, 'SELECT * FROM users WHERE employee_code = ?', [employeeCode]);
  if (!row) throw new Error(`No seeded user ${employeeCode}`);
  return {
    userId: String(row.id),
    name: String(row.name),
    role: row.role as Role,
    centreId: String(row.centre_id),
    centreName: 'Test centre',
    permissions: ROLE_PERMISSIONS[row.role as Role],
    employeeCode,
  };
}

export function jobInStage(db: DatabaseSync, stage: string, centreId = CENTRE_A): Record<string, any> {
  const row = one<Record<string, any>>(
    db,
    "SELECT * FROM jobs WHERE stage = ? AND centre_id = ? AND blockers = '[]' ORDER BY rowid LIMIT 1",
    [stage, centreId],
  );
  if (!row) throw new Error(`No job in stage ${stage}`);
  return row;
}

export function jobCount(db: DatabaseSync, sql: string, params: unknown[] = []): number {
  return Number(one<{ c: number }>(db, sql, params)?.c ?? 0);
}

export function rows<T = Record<string, any>>(db: DatabaseSync, sql: string, params: unknown[] = []): T[] {
  return all<T>(db, sql, params);
}

/**
 * A technician with no running timer, so tests of the single-timer rule start
 * from a clean slate rather than fighting seeded in-progress work.
 */
export function idleTechnician(db: DatabaseSync, centreId = CENTRE_A, role: Role = 'TECHNICIAN'): SessionUser {
  const busy = all<{ id: string }>(
    db,
    `SELECT DISTINCT j.assigned_technician_id AS id FROM job_operations o
       JOIN jobs j ON j.id = o.job_id
      WHERE o.status = 'ACTIVE' AND j.assigned_technician_id IS NOT NULL`,
  );
  const busyIds = new Set(busy.map((b) => b.id));
  const candidates = all<Record<string, any>>(
    db,
    "SELECT * FROM users WHERE centre_id = ? AND role = 'TECHNICIAN' AND active = 1 ORDER BY employee_code",
    [centreId],
  ).filter((c) => !busyIds.has(String(c.id)));
  const chosen = candidates[0];
  if (!chosen) throw new Error('No idle technician available');
  return {
    userId: String(chosen.id),
    name: String(chosen.name),
    role,
    centreId: String(chosen.centre_id),
    centreName: 'Test centre',
    permissions: ROLE_PERMISSIONS[role],
    employeeCode: String(chosen.employee_code),
  };
}

/** Clears every running timer so a test can control timer state exactly. */
export function clearRunningTimers(db: DatabaseSync): void {
  db.exec("UPDATE job_operations SET status = 'NOT_STARTED' WHERE status = 'ACTIVE'");
}

/** Moves every job out of a stage so a test creates its own fixture. */
export function emptyStage(db: DatabaseSync, stage: string, centreId = CENTRE_A): void {
  db.prepare("UPDATE jobs SET stage = 'CANCELLED' WHERE stage = ? AND centre_id = ?").run(stage, centreId);
}
