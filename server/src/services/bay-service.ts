/**
 * Bay availability: one shared answer to "which bay frees up first, and when".
 *
 * Both alloc-v1 and pdt-v1 need this. Allocation wants the bay with the least
 * work left on it; PDT wants the instant the earliest compatible bay is free so
 * the promise includes the wait instead of pretending a bay is always open.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Bay, CentreSettings } from '@workshop/shared';
import { all, one } from '../db/index.ts';
import { mapBay, mapJobOperation } from '../db/repo.ts';
import { now } from '../domain/clock.ts';
import { addWorkingMinutes } from '../domain/calendar.ts';

export interface BayAvailability {
  bay: Bay;
  /** Job holding the bay right now, if any. */
  jobId: string | null;
  registrationNo: string | null;
  /** Working minutes of unfinished work left on the bay. 0 when it is free. */
  remainingMinutes: number;
  /** Instant the bay becomes usable for a new job. */
  freeAtIso: string;
}

/** True when this bay is the wash bay, which never takes a repair job. */
export function isWashBay(bay: Bay): boolean {
  return bay.capability === 'WASH';
}

/**
 * Remaining work on a job, using the same effective-minutes rule as the PDT
 * engine: an unfinished operation costs what is left of its FRT.
 */
export function remainingWorkMinutes(db: DatabaseSync, jobId: string): number {
  const ops = all<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ?', [jobId])
    .map(mapJobOperation)
    .filter((op) => op.status !== 'COMPLETED');
  return ops.reduce((sum, op) => sum + Math.max(1, op.frtMinutes - op.actualMinutes), 0);
}

/**
 * Every bay at a centre with the time it frees up. A bay is busy when it has a
 * live reservation or an assigned job that is still holding it.
 *
 * `excludeJobId` lets a job ignore its own hold when it is asking for a bay.
 */
export function bayAvailability(
  db: DatabaseSync,
  centreId: string,
  settings: CentreSettings,
  excludeJobId?: string | null,
): BayAvailability[] {
  const bays = all<Record<string, any>>(db, 'SELECT * FROM bays WHERE centre_id = ? ORDER BY code', [centreId]).map(
    mapBay,
  );
  const current = now();
  return bays.map((bay) => {
    const reservation = one<Record<string, any>>(
      db,
      'SELECT job_id FROM bay_reservations WHERE bay_id = ? AND released_at IS NULL',
      [bay.id],
    );
    const holdingJob = one<Record<string, any>>(
      db,
      `SELECT id, registration_no FROM jobs
        WHERE assigned_bay_id = ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK','PRE_WASH','POST_WASH')
        ORDER BY updated_at LIMIT 1`,
      [bay.id],
    );
    const reservedBy = reservation ? String(reservation.job_id) : null;
    const heldBy = holdingJob ? String(holdingJob.id) : null;
    // A job asking for a bay must not be blocked by its own hold.
    const jobId =
      reservedBy && reservedBy !== excludeJobId
        ? reservedBy
        : heldBy && heldBy !== excludeJobId
          ? heldBy
          : null;
    const jobRow = jobId
      ? (holdingJob && String(holdingJob.id) === jobId
          ? holdingJob
          : one<Record<string, any>>(db, 'SELECT id, registration_no FROM jobs WHERE id = ?', [jobId]))
      : null;
    const remainingMinutes = jobId ? remainingWorkMinutes(db, jobId) : 0;
    const freeAt = remainingMinutes > 0 ? addWorkingMinutes(current, remainingMinutes, settings) : current;
    return {
      bay,
      jobId,
      registrationNo: jobRow ? String(jobRow.registration_no ?? '') || null : null,
      remainingMinutes,
      freeAtIso: freeAt.toISOString(),
    };
  });
}

/** Service bays only, in the order alloc-v1 should consider them. */
export function serviceBaysByLeastTimeLeft(
  db: DatabaseSync,
  centreId: string,
  settings: CentreSettings,
  excludeJobId?: string | null,
): BayAvailability[] {
  return bayAvailability(db, centreId, settings, excludeJobId)
    .filter((entry) => !isWashBay(entry.bay) && entry.bay.status !== 'BLOCKED')
    .sort((a, b) => {
      if (a.remainingMinutes !== b.remainingMinutes) return a.remainingMinutes - b.remainingMinutes;
      return a.bay.code.localeCompare(b.bay.code);
    });
}

/** Earliest instant a compatible service bay is free, or null when none exist. */
export function earliestServiceBayFreeAt(
  db: DatabaseSync,
  centreId: string,
  settings: CentreSettings,
): { freeAtIso: string | null; bayCode: string | null; waitMinutes: number } {
  const best = serviceBaysByLeastTimeLeft(db, centreId, settings)[0];
  if (!best) return { freeAtIso: null, bayCode: null, waitMinutes: 0 };
  return { freeAtIso: best.freeAtIso, bayCode: best.bay.code, waitMinutes: best.remainingMinutes };
}

/** Wash bays with live occupancy, for the washing screen. */
export function washBaysWithOccupancy(
  db: DatabaseSync,
  centreId: string,
): { bay: Bay; jobId: string | null; registrationNo: string | null; startedAt: string | null }[] {
  const bays = all<Record<string, any>>(db, `SELECT * FROM bays WHERE centre_id = ? AND capability = 'WASH' ORDER BY code`, [
    centreId,
  ]).map(mapBay);
  return bays.map((bay) => {
    const job = one<Record<string, any>>(
      db,
      `SELECT j.id, j.registration_no, w.started_at
         FROM jobs j
         LEFT JOIN wash_records w ON w.job_id = j.id AND w.completed_at IS NULL
        WHERE j.assigned_bay_id = ? AND j.stage IN ('PRE_WASH','POST_WASH')
        ORDER BY j.updated_at DESC LIMIT 1`,
      [bay.id],
    );
    return {
      bay,
      jobId: job ? String(job.id) : null,
      registrationNo: job ? String(job.registration_no) : null,
      startedAt: job?.started_at ? String(job.started_at) : null,
    };
  });
}
