/**
 * FQI service (BUILD_SPEC §12): checklist, test ride, health card, cycles.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  CHECKLIST_VERSIONS,
  type ChecklistResult,
  type InspectionAnswer,
  type InspectionCycle,
  type SessionUser,
} from '@workshop/shared';
import { all, jsonParse, one, run, transaction } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { mapInspection, mapTestRide } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import { notify, writeAudit } from '../engines/events.ts';
import { WorkflowError, requiresTestRide } from '../engines/workflow.ts';
import { services } from './container.ts';
import { fakeTranscribe } from '../adapters/speech-message-adapter.ts';

export function checklistFor(jobType: string, model: string) {
  const modelMatch = CHECKLIST_VERSIONS.find(
    (c) => c.model === model && (c.jobType === jobType || c.jobType === 'ANY'),
  );
  const typeMatch = CHECKLIST_VERSIONS.find((c) => c.jobType === jobType && c.model === 'ANY');
  return modelMatch ?? typeMatch ?? CHECKLIST_VERSIONS.find((c) => c.jobType === 'ANY' && c.model === 'ANY')!;
}

export function currentCycle(db: DatabaseSync, jobId: string): InspectionCycle | null {
  const row = one(
    db,
    'SELECT * FROM inspection_cycles WHERE job_id = ? ORDER BY cycle_number DESC LIMIT 1',
    [jobId],
  );
  return row ? mapInspection(row) : null;
}

export function cyclesForJob(db: DatabaseSync, jobId: string): InspectionCycle[] {
  return all(db, 'SELECT * FROM inspection_cycles WHERE job_id = ? ORDER BY cycle_number ASC', [jobId]).map(mapInspection);
}

export function saveAnswers(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  cycleId: string,
  answers: InspectionAnswer[],
  generalRemarks: string,
): InspectionCycle {
  return transaction(db, () => {
    const row = one<Record<string, any>>(db, 'SELECT * FROM inspection_cycles WHERE id = ? AND job_id = ?', [cycleId, jobId]);
    if (!row) throw new WorkflowError('NOT_FOUND', 'Inspection cycle not found');
    for (const answer of answers) {
      if (answer.result === 'FAIL' && !answer.remark?.trim()) {
        throw new WorkflowError('REMARK_REQUIRED', 'A remark is required for every failed checklist item');
      }
    }
    run(db, 'UPDATE inspection_cycles SET answers = ?, general_remarks = ? WHERE id = ?', [
      JSON.stringify(answers),
      generalRemarks,
      cycleId,
    ]);
    writeAudit(db, {
      centreId: String(row.job_id ? '' : ''),
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'FQI Inspector',
      action: 'fqi.saveAnswers',
      entity: 'inspection_cycle',
      entityId: cycleId,
      after: { answered: answers.filter((a) => a.result !== 'NA').length, total: answers.length },
    });
    return mapInspection(one(db, 'SELECT * FROM inspection_cycles WHERE id = ?', [cycleId]));
  });
}

export function recordTestRide(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  cycleId: string,
  input: { outKm: number; inKm: number; notes?: string },
): ReturnType<typeof mapTestRide> {
  return transaction(db, () => {
    if (input.inKm < input.outKm) {
      throw new WorkflowError('VALIDATION', 'IN km must be greater than or equal to OUT km');
    }
    const distance = input.inKm - input.outKm;
    const flagged = distance > 20;
    const id = newId('ride');
    run(
      db,
      `INSERT INTO test_rides
        (id, job_id, inspection_cycle_id, out_km, in_km, distance_km, flagged, notes, recorded_at, recorded_by_user_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, jobId, cycleId, input.outKm, input.inKm, distance, flagged ? 1 : 0, input.notes ?? null, nowIso(), session?.userId ?? 'fqi'],
    );
    return mapTestRide(one(db, 'SELECT * FROM test_rides WHERE id = ?', [id]));
  });
}

export function testRideForCycle(db: DatabaseSync, cycleId: string) {
  const row = one(db, 'SELECT * FROM test_rides WHERE inspection_cycle_id = ?', [cycleId]);
  return row ? mapTestRide(row) : null;
}

export function jobRequiresTestRide(db: DatabaseSync, jobId: string): boolean {
  const row = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!row) return false;
  return requiresTestRide(db, {
    id: String(row.id),
    jobType: row.job_type,
  } as never);
}

/** Voice-to-text draft for general remarks. Audio and editable text are both kept. */
export function voiceRemark(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  cycleId: string,
  input: { hint: string; audioDataUrl?: string },
): { transcript: string; mediaId: string | null } {
  const transcript = fakeTranscribe(input.hint);
  let mediaId: string | null = null;
  if (input.audioDataUrl) {
    mediaId = newId('media');
    run(
      db,
      `INSERT INTO media_assets (id, job_id, owner_kind, owner_ref, angle, caption, data_url, created_at, created_by_user_id)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [mediaId, jobId, 'FQI', cycleId, 'DETAIL', 'FQI voice note', input.audioDataUrl, nowIso(), session?.userId ?? 'fqi'],
    );
  }
  run(db, 'UPDATE inspection_cycles SET general_remarks = ? WHERE id = ?', [transcript, cycleId]);
  return { transcript, mediaId };
}

export function healthCard(db: DatabaseSync, jobId: string): { present: boolean; cardNo: string | null; flagged: boolean } {
  const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!job) throw new WorkflowError('NOT_FOUND', 'Job not found');
  const { msd } = services();
  const card = msd.getHealthCard(String(job.job_card_no));
  const flags = jsonParse<string[]>(job.flags, []);
  if (!card.present && !flags.includes('HEALTH_CARD_MISSING')) {
    run(db, 'UPDATE jobs SET flags = ?, updated_at = ? WHERE id = ?', [
      JSON.stringify([...flags, 'HEALTH_CARD_MISSING']),
      nowIso(),
      jobId,
    ]);
  }
  return { ...card, flagged: !card.present };
}

export function reportMissingHealthCard(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  reason: string,
): void {
  const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!job) throw new WorkflowError('NOT_FOUND', 'Job not found');
  writeAudit(db, {
    centreId: String(job.centre_id),
    jobId,
    actorUserId: session?.userId ?? null,
    actorLabel: session?.name ?? 'FQI Inspector',
    action: 'fqi.healthCardMissing',
    entity: 'job',
    entityId: jobId,
    reason,
  });
  notify(db, {
    centreId: String(job.centre_id),
    jobId,
    recipientRole: 'WORKS_MANAGER',
    channel: 'IN_APP',
    templateKey: 'HEALTH_CARD_MISSING',
    title: 'Health card missing at FQI',
    body: `${job.registration_no}: ${reason}`,
  });
}

export function inspectionQueue(db: DatabaseSync, centreId: string): Record<string, unknown>[] {
  return all(
    db,
    `SELECT id, job_card_no, registration_no, model, stage, flags, assigned_technician_id, fqi_passed_at, updated_at
       FROM jobs WHERE centre_id = ? AND stage IN ('READY_FOR_FQI','FQI_IN_PROGRESS','FQI_REWORK')
      ORDER BY CASE stage WHEN 'FQI_IN_PROGRESS' THEN 0 WHEN 'FQI_REWORK' THEN 1 ELSE 2 END, updated_at`,
    [centreId],
  ) as Record<string, unknown>[];
}

export function rejectionsSummary(db: DatabaseSync, centreId: string): { cycle1: number; total: number; rejected: number } {
  const rows = all<Record<string, any>>(
    db,
    `SELECT ic.* FROM inspection_cycles ic JOIN jobs j ON j.id = ic.job_id WHERE j.centre_id = ?`,
    [centreId],
  );
  const cycle1 = rows.filter((r) => Number(r.cycle_number) === 1);
  return {
    cycle1: cycle1.length,
    total: rows.length,
    rejected: cycle1.filter((r) => r.outcome === 'REJECTED').length,
  };
}

export type { ChecklistResult };
