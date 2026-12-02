/**
 * Allocation service: builds snapshots from the database, calls the pure
 * alloc-v1 engine, then applies the result through the workflow engine.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  SKILL_LEVEL_RANK,
  type AllocationDecision,
  type CentreSettings,
  type Job,
  type JobBlocker,
  type SessionUser,
  type Technician,
} from '@workshop/shared';
import { all, jsonParse, one, run, transaction } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { mapBay, mapJob, mapJobOperation, mapTechnician } from '../db/repo.ts';
import { addWorkingMinutes, getClockOffsetMinutes, now, nowIso, shiftMinutes } from '../domain/clock.ts';
import { compareQueue, runAllocation, type QueueJobSnapshot, type TechnicianSnapshot } from '../engines/allocation.ts';
import { loadPdtForJob, refreshRecommendedPdt } from './pdt-service.ts';
import { bayAvailability } from './bay-service.ts';
import { assign, releaseBay } from '../engines/workflow.ts';
import { writeAudit } from '../engines/events.ts';

export function loadSettings(db: DatabaseSync, centreId: string): CentreSettings {
  const row = one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [centreId]);
  const parsed = jsonParse<Partial<CentreSettings>>(row?.payload, {});
  return { ...DEFAULT_SETTINGS, ...parsed };
}

export function listTechnicians(db: DatabaseSync, centreId: string): Technician[] {
  const rows = all<Record<string, any>>(
    db,
    `SELECT u.id, u.name, u.centre_id, u.employee_code, t.skills
       FROM users u JOIN technician_profiles t ON t.user_id = u.id
      WHERE u.centre_id = ? AND u.role = 'TECHNICIAN' AND u.active = 1
      ORDER BY u.name`,
    [centreId],
  );
  return rows.map((r) => {
    const attendance = one<Record<string, any>>(
      db,
      'SELECT * FROM attendance_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
      [r.id],
    );
    return mapTechnician(r, attendance);
  });
}

function technicianSnapshots(db: DatabaseSync, centreId: string, settings: CentreSettings): TechnicianSnapshot[] {
  const techs = listTechnicians(db, centreId);
  const current = now();
  return techs.map((tech) => {
    const openJobs = all<Record<string, any>>(
      db,
      `SELECT * FROM jobs WHERE assigned_technician_id = ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK')`,
      [tech.userId],
    ).map(mapJob);
    let openWork = 0;
    for (const job of openJobs) {
      const ops = all<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ?', [job.id]).map(
        mapJobOperation,
      );
      openWork += ops
        .filter((o) => o.status !== 'COMPLETED')
        .reduce((sum, o) => sum + o.frtMinutes, 0);
    }
    // Available from: now if idle and in shift, else after current committed work.
    const availableFrom = openWork > 0 ? addWorkingMinutes(current, openWork, settings) : current;
    void settings;
    return {
      technician: tech,
      openJobIds: openJobs.map((j) => j.id),
      openWorkMinutes: openWork,
      availableFromIso: availableFrom.toISOString(),
    };
  });
}

export function buildQueueSnapshot(db: DatabaseSync, centreId: string): QueueJobSnapshot[] {
  const rows = all<Record<string, any>>(
    db,
    `SELECT * FROM jobs WHERE centre_id = ? AND stage IN ('WAITING_FOR_ASSIGNMENT','ASSIGNED','IN_PROGRESS','FQI_REWORK')`,
    [centreId],
  );
  return rows.map((row) => {
    const job = mapJob(row);
    const ops = all<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ?', [job.id]).map(
      mapJobOperation,
    );
    const isRework = ops.some((o) => o.recommendationSource === 'FQI_REWORK' && o.status !== 'COMPLETED');
    return {
      jobId: job.id,
      priority: job.priority,
      isRework,
      effectivePdtIso: job.committedPdtIso ?? job.recommendedPdtIso,
      readyAtIso: job.jobCardReadyAt ?? job.inwardAt,
      hasBlockers: job.blockers.length > 0,
      fastTrack: job.fastTrack,
      requiredOperations: ops
        .filter((o) => o.status !== 'COMPLETED')
        .map((o) => ({ specialisation: o.specialisation, minimumLevel: o.minimumLevel, frtMinutes: o.frtMinutes })),
    };
  });
}

export interface AllocationRunResult {
  decision: AllocationDecision;
  job: Job;
  blockerAdded: JobBlocker[];
}

/** Runs alloc-v1 for one job and persists the decision plus any assignment. */
export function runAllocationForJob(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
): AllocationRunResult {
  return transaction(db, () => {
    const jobRow = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!jobRow) throw new Error(`Job ${jobId} not found`);
    const job = mapJob(jobRow);
    const settings = loadSettings(db, job.centreId);

    const technicians = technicianSnapshots(db, job.centreId, settings);
    // The job asking for a bay is excluded from the holds, otherwise its own
    // reservation would make every bay look busy and it could never be given one.
    const availability = bayAvailability(db, job.centreId, settings, jobId);
    const bays = availability.map((entry) => ({
      bay: entry.bay,
      reservedJobId: entry.jobId,
      occupiedByJobId: entry.jobId,
      remainingMinutes: entry.remainingMinutes,
      freeAtIso: entry.freeAtIso,
    }));

    const queue = buildQueueSnapshot(db, job.centreId);
    if (!queue.some((q) => q.jobId === jobId)) {
      queue.push({
        jobId,
        priority: job.priority,
        isRework: false,
        effectivePdtIso: job.committedPdtIso ?? job.recommendedPdtIso,
        readyAtIso: job.jobCardReadyAt ?? job.inwardAt,
        hasBlockers: job.blockers.length > 0,
        fastTrack: job.fastTrack,
        requiredOperations: all<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ?', [jobId])
          .map(mapJobOperation)
          .filter((o) => o.status !== 'COMPLETED')
          .map((o) => ({ specialisation: o.specialisation, minimumLevel: o.minimumLevel, frtMinutes: o.frtMinutes })),
      });
    }

    const outcome = runAllocation({
      centreId: job.centreId,
      jobId,
      settings,
      nowIso: nowIso(),
      technicians,
      bays,
      queue,
      shadow: settings.autoAllocation === 'shadow',
      bayMappingEnabled: settings.bayMappingEnabled,
    });

    const decision = outcome.decision;
    run(
      db,
      `INSERT INTO allocation_decisions
        (id, job_id, centre_id, created_at, rule_version, outcome, chosen_technician_id,
         suggested_technician_id, candidates, reason_text, bay_id, input_snapshot_hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('alcd'),
        jobId,
        job.centreId,
        decision.createdAt,
        decision.ruleVersion,
        decision.outcome,
        decision.chosenTechnicianId,
        decision.suggestedTechnicianId,
        JSON.stringify(decision.candidates),
        decision.reasonText,
        decision.bayId,
        decision.inputSnapshotHash,
      ],
    );

    if (outcome.assignedTechnicianId) {
      assign({
        db,
        jobId,
        session,
        actorLabel: 'alloc-v1',
        payload: { technicianId: outcome.assignedTechnicianId, bayId: outcome.reservedBayId },
        reason: decision.reasonText,
      });
    } else if (outcome.flagsToAdd.length > 0) {
      const flags = [...new Set([...job.flags, ...outcome.flagsToAdd])];
      run(db, 'UPDATE jobs SET flags = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(flags),
        nowIso(),
        jobId,
      ]);
      writeAudit(db, {
        centreId: job.centreId,
        jobId,
        actorLabel: 'alloc-v1',
        action: 'allocation.suggestion',
        entity: 'job',
        entityId: jobId,
        after: { flags: outcome.flagsToAdd, reason: decision.reasonText },
      });
    }

    const refreshed = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]));
    return { decision, job: refreshed, blockerAdded: outcome.blockersToAdd };
  });
}

/** Allocates every unassigned, unblocked job in queue order (one centre at a time). */
export function runAllocationSweep(db: DatabaseSync, session: SessionUser | null, centreId: string): AllocationRunResult[] {
  const jobs = all<Record<string, any>>(
    db,
    "SELECT * FROM jobs WHERE centre_id = ? AND stage = 'WAITING_FOR_ASSIGNMENT'",
    [centreId],
  ).map(mapJob);

  const queue = buildQueueSnapshot(db, centreId);
  const queueById = new Map(queue.map((q) => [q.jobId, q]));
  const ordered = jobs
    .filter((j) => j.blockers.length === 0)
    .sort((a, b) => {
      const qa = queueById.get(a.id);
      const qb = queueById.get(b.id);
      if (!qa || !qb) return 0;
      return compareQueue(qa, qb);
    });

  const results: AllocationRunResult[] = [];
  for (const job of ordered) {
    try {
      results.push(runAllocationForJob(db, session, job.id));
    } catch {
      // A refusal on one job must not block the rest.
    }
  }
  return results;
}

export function latestDecision(db: DatabaseSync, jobId: string): AllocationDecision | null {
  const row = one<Record<string, any>>(
    db,
    'SELECT * FROM allocation_decisions WHERE job_id = ? ORDER BY created_at DESC LIMIT 1',
    [jobId],
  );
  if (!row) return null;
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    centreId: String(row.centre_id),
    createdAt: String(row.created_at),
    ruleVersion: String(row.rule_version),
    outcome: row.outcome,
    chosenTechnicianId: row.chosen_technician_id ?? null,
    suggestedTechnicianId: row.suggested_technician_id ?? null,
    candidates: jsonParse(row.candidates, []),
    reasonText: String(row.reason_text),
    bayId: row.bay_id ?? null,
    inputSnapshotHash: String(row.input_snapshot_hash),
  };
}

export function recalculateForJob(db: DatabaseSync, session: SessionUser | null, jobId: string): void {
  refreshRecommendedPdt(db, session, jobId);
  void loadPdtForJob;
  void releaseBay;
  void newId;
  void SKILL_LEVEL_RANK;
  void getClockOffsetMinutes;
  void shiftMinutes;
}
