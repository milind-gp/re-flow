import { Router, type Response } from 'express';
import { WORKFLOW_COMMANDS, JOB_STAGES, localDateKey, type Role, type SessionUser, type WorkflowCommand } from '@workshop/shared';
import { all, getDb, one } from '../db/index.ts';
import { mapBay } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import {
  WorkflowError,
  assign,
  completePostWash,
  completePreWash,
  completeTask,
  handOver,
  handOverWithoutAppPass,
  jobCardReady,
  msdCancelled,
  passFqi,
  pauseTask,
  reassign,
  rejectFqi,
  resumeTask,
  skipWash,
  startFqi,
  startPostWash,
  startPreWash,
  startTask,
  unassign,
} from '../engines/workflow.ts';
import { drainOutbox, outboxFeed, pendingCount, readControls, setControl } from '../engines/outbox-worker.ts';
import { assertSameCentre, requirePermission, requireSession, type AuthedRequest } from './auth.ts';
import { addMedia, getJobDetail, listJobsForRole } from './job-view.ts';
import {
  applyRecommendation,
  capacityLedSlots,
  createInward,
  linkJobCard,
  lookupVehicle,
  recommendationsForVehicle,
  saveVoc,
  saveWalkaround,
} from '../services/intake-service.ts';
import { latestDecision, listTechnicians, loadSettings, runAllocationForJob, runAllocationSweep } from '../services/allocation-service.ts';
import { commitPdt, computePdt, pdtHistory, refreshRecommendedPdt } from '../services/pdt-service.ts';
import { runPdt } from '../engines/pdt.ts';
import {
  allocateAndIssue,
  cancelItem,
  confirmPickup,
  createRequest,
  decideAdditionalWork,
  draftPipeline,
  itemsForJob,
  listSpareQueue,
  priceAdditionalWork,
  quoteItem,
  raiseAdditionalWork,
  recordApproval,
  recordCustomerDecision,
  returnItem,
  structureItem,
} from '../services/spares-service.ts';
import {
  checklistFor,
  currentCycle,
  cyclesForJob,
  healthCard,
  inspectionQueue,
  recordTestRide,
  reportMissingHealthCard,
  saveAnswers,
  testRideForCycle,
  voiceRemark,
} from '../services/fqi-service.ts';
import {
  activeGatePass,
  completeHandover,
  invoiceForJob,
  listPayments,
  receiptsForJob,
  revokeGatePass,
  settlePayment,
  startPayment,
  verifyGatePass,
} from '../services/payment-service.ts';
import { allReports, toCsv } from '../services/report-service.ts';
import {
  attendanceForUser,
  attendanceRoster,
  canViewRoster,
  checkIn,
  quitForDay,
  setAvailability,
} from '../services/attendance-service.ts';
import { services } from '../services/container.ts';
import { setClockOffsetMinutes, getClockOffsetMinutes } from '../domain/clock.ts';
import { newToken, sha256Hex } from '../db/ids.ts';
import { run } from '../db/index.ts';

export const api = Router();

function ok(res: Response, data: unknown, status = 200): void {
  res.status(status).json({ ok: true, data });
}

function fail(res: Response, err: unknown): void {
  if (err instanceof WorkflowError) {
    const status = err.code === 'CROSS_CENTRE_DENIED' ? 403 : err.code === 'JOB_NOT_FOUND' ? 404 : 400;
    res.status(status).json({ ok: false, error: { code: err.code, message: err.message, detail: err.detail } });
    return;
  }
  const e = err as Error & { code?: string };
  const status = e.code === 'CROSS_CENTRE_DENIED' ? 403 : 400;
  res.status(status).json({ ok: false, error: { code: e.code ?? 'ERROR', message: e.message } });
}

function wrap(handler: (req: AuthedRequest, res: Response) => unknown) {
  return (req: AuthedRequest, res: Response): void => {
    try {
      const result = handler(req, res);
      if (result instanceof Promise) {
        result.catch((err) => fail(res, err));
        return;
      }
      if (!res.headersSent && result !== undefined) ok(res, result);
    } catch (err) {
      fail(res, err);
    }
  };
}

// ---------------------------------------------------------------------------
// Session & reference data
// ---------------------------------------------------------------------------

api.get('/health', (_req, res) => {
  ok(res, { status: 'up', at: nowIso(), clockOffsetMinutes: getClockOffsetMinutes() });
});

api.get('/jobs', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const centreId = (req.query.centreId as string | undefined) ?? session.centreId;
  if (session.role !== 'PLATFORM_ADMIN') assertSameCentre(session, centreId);
  const stage = req.query.stage as string | undefined;
  let jobs = listJobsForRole(db, centreId, session.role, session.userId);
  if (stage) jobs = jobs.filter((j) => j.stage === stage);
  return jobs;
}));

api.get('/jobs/:id', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  return detail;
}));

api.get('/board', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const centreId = (req.query.centreId as string | undefined) ?? session.centreId;
  if (session.role !== 'PLATFORM_ADMIN') assertSameCentre(session, centreId);
  const jobs = all<Record<string, any>>(
    db,
    "SELECT * FROM jobs WHERE centre_id = ? AND stage NOT IN ('CLOSED','CANCELLED') ORDER BY updated_at DESC",
    [centreId],
  );
  const bays = all<Record<string, any>>(db, 'SELECT * FROM bays WHERE centre_id = ? ORDER BY code', [centreId]).map(mapBay);
  const stageCounts: Record<string, number> = {};
  for (const stage of JOB_STAGES) stageCounts[stage] = 0;
  for (const job of jobs) stageCounts[String(job.stage)] = (stageCounts[String(job.stage)] ?? 0) + 1;

  // The washing screen needs to know a wash is running and since when. Without
  // this it cannot show a timer or change the button, which is exactly how the
  // demo looked frozen.
  const runningWash = new Map<string, Record<string, any>>();
  for (const row of all<Record<string, any>>(
    db,
    `SELECT w.job_id, w.kind, w.started_at
       FROM wash_records w JOIN jobs j ON j.id = w.job_id
      WHERE j.centre_id = ? AND w.started_at IS NOT NULL AND w.completed_at IS NULL`,
    [centreId],
  )) {
    runningWash.set(String(row.job_id), row);
  }

  return {
    jobs: jobs.map((j) => ({
      id: j.id,
      jobCardNo: j.job_card_no,
      registrationNo: j.registration_no,
      model: j.model,
      customerName: j.customer_name,
      customerCategory: j.customer_category,
      jobType: j.job_type,
      priority: j.priority,
      stage: j.stage,
      blockers: JSON.parse(String(j.blockers ?? '[]')),
      flags: JSON.parse(String(j.flags ?? '[]')),
      assignedTechnicianId: j.assigned_technician_id,
      assignedBayId: j.assigned_bay_id,
      committedPdtIso: j.committed_pdt_iso,
      recommendedPdtIso: j.recommended_pdt_iso,
      inwardAt: j.inward_at,
      updatedAt: j.updated_at,
      fastTrack: Number(j.fast_track ?? 0) === 1,
      washStartedAt: runningWash.get(String(j.id))?.started_at ?? null,
      washKind: runningWash.get(String(j.id))?.kind ?? null,
    })),
    bays,
    stageCounts,
    technicians: listTechnicians(db, centreId),
    settings: loadSettings(db, centreId),
    pendingSync: pendingCount(db),
    controls: readControls(db),
  };
}));

api.get('/centres', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const rows = all<Record<string, any>>(db, 'SELECT * FROM centres ORDER BY name');
  if (session.role !== 'PLATFORM_ADMIN') assertSameCentre(session, session.centreId);
  return rows.map((r) => ({ id: r.id, name: r.name, city: r.city }));
}));

api.get('/technicians', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  return listTechnicians(db, (req.query.centreId as string) ?? session.centreId);
}));

api.get('/bays', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const centreId = (req.query.centreId as string | undefined) ?? session.centreId;
  if (session.role !== 'PLATFORM_ADMIN') assertSameCentre(session, centreId);
  return all<Record<string, any>>(db, 'SELECT * FROM bays WHERE centre_id = ? ORDER BY code', [centreId]).map(mapBay);
}));

api.post('/bays/:id/status', requirePermission('bay.manage'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const bay = one<Record<string, any>>(db, 'SELECT * FROM bays WHERE id = ?', [req.params.id]);
  if (!bay) throw new WorkflowError('NOT_FOUND', 'Bay not found');
  assertSameCentre(session, String(bay.centre_id));
  const { status, reason } = req.body as { status: string; reason?: string };
  run(db, 'UPDATE bays SET status = ?, blocked_reason = ? WHERE id = ?', [status, reason ?? null, req.params.id]);
  return { ok: true };
}));

// ---------------------------------------------------------------------------
// Appointments (AUD-1)
// ---------------------------------------------------------------------------

api.get('/appointments', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const centreId = (req.query.centreId as string | undefined) ?? session.centreId;
  if (session.role !== 'PLATFORM_ADMIN') assertSameCentre(session, centreId);
  const rows = all<Record<string, any>>(
    db,
    'SELECT * FROM appointments WHERE centre_id = ? ORDER BY scheduled_at',
    [centreId],
  );
  const dateKey = localDateKey(new Date());
  return {
    appointments: rows.map((r) => ({
      id: r.id,
      customerName: r.customer_name,
      phone: r.phone,
      registrationNo: r.registration_no,
      model: r.model,
      scheduledAt: r.scheduled_at,
      source: r.source,
      serviceCategory: r.service_category,
      status: r.status,
      remindersSent: JSON.parse(String(r.reminders_sent ?? '[]')),
      jobType: r.job_type,
      notes: r.notes,
    })),
    capacity: capacityLedSlots(db, centreId, dateKey),
  };
}));

// ---------------------------------------------------------------------------
// Intake (AUD-2, AUD-3)
// ---------------------------------------------------------------------------

api.get('/lookup', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const query = String(req.query.q ?? '').trim();
  if (!query) throw new WorkflowError('VALIDATION', 'Provide a registration number or VIN');
  const found = lookupVehicle(db, session.centreId, query);
  const v = found.vehicle;
  return {
    vehicle: v
      ? {
          registrationNo: String(v.registration_no),
          vin: String(v.vin),
          model: String(v.model),
          colour: String(v.colour ?? ''),
          customerName: String(v.customer_name),
          customerPhone: String(v.customer_phone),
          lastServiceDate: v.last_service_at ?? null,
          lastServiceKm: v.last_service_km ?? null,
        }
      : null,
    appointment: found.appointment
      ? {
          id: found.appointment.id,
          scheduledAt: found.appointment.scheduled_at,
          source: found.appointment.source,
          serviceCategory: found.appointment.service_category,
          status: found.appointment.status,
          jobType: found.appointment.job_type,
          remindersSent: JSON.parse(String(found.appointment.reminders_sent ?? '[]')),
        }
      : null,
    unsoldRecommendations: found.unsoldRecommendations,
  };
}));

api.post('/inward', requirePermission('inward.create'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  return createInward(db, session, session.centreId, req.body);
}));

api.post('/jobs/:id/link-job-card', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  return linkJobCard(db, session, req.params.id!);
}));

api.get('/recommendations', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const registrationNo = String(req.query.registrationNo ?? '').trim();
  if (!registrationNo) throw new WorkflowError('VALIDATION', 'registrationNo is required');
  const month = req.query.month ? Number(req.query.month) : undefined;
  return recommendationsForVehicle(db, session.centreId, registrationNo, month);
}));

api.post('/jobs/:id/recommendations/apply', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  const body = req.body as { name?: string; operationIds?: string[] };
  if (!Array.isArray(body.operationIds) || body.operationIds.length === 0) {
    throw new WorkflowError('VALIDATION', 'operationIds is required');
  }
  return applyRecommendation(db, session, req.params.id!, {
    name: body.name ?? 'Recommendation',
    operationIds: body.operationIds,
  });
}));

api.post('/jobs/:id/insurance-approval', requirePermission('insurance.record'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  run(db, 'UPDATE jobs SET insurance_approved_at = ?, updated_at = ? WHERE id = ?', [nowIso(), nowIso(), req.params.id]);
  return { jobId: req.params.id, insuranceApprovedAt: nowIso() };
}));

api.post('/jobs/:id/voc', requireSession, wrap((req) => {
  const db = getDb();
  return saveVoc(db, req.session!, req.params.id!, req.body);
}));

api.post('/jobs/:id/walkaround', requireSession, wrap((req) => {
  const db = getDb();
  return saveWalkaround(db, req.session!, req.params.id!, req.body);
}));

api.post('/jobs/:id/media', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  const body = req.body as {
    ownerKind: string;
    ownerRef?: string;
    angle: string;
    dataUrl: string;
    caption?: string;
    mediaKind?: 'PHOTO' | 'VIDEO';
  };
  return addMedia(db, {
    jobId: req.params.id!,
    ownerKind: body.ownerKind,
    ownerRef: body.ownerRef ?? req.params.id!,
    angle: body.angle,
    dataUrl: body.dataUrl,
    caption: body.caption,
    mediaKind: body.mediaKind,
    userId: session.userId,
  });
}));

// ---------------------------------------------------------------------------
// Workflow commands
// ---------------------------------------------------------------------------

const COMMAND_HANDLERS: Record<string, (ctx: any) => unknown> = {
  jobCardReady,
  startPreWash,
  completePreWash,
  skipWash,
  assign,
  reassign,
  unassign,
  startTask,
  pauseTask,
  resumeTask,
  completeTask,
  startFqi,
  passFqi,
  rejectFqi,
  startPostWash,
  completePostWash,
  handOver,
  handOverWithoutAppPass,
  msdCancelled,
};

api.post('/jobs/:id/command/:command', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const command = req.params.command as WorkflowCommand;
  if (!WORKFLOW_COMMANDS.includes(command) || !COMMAND_HANDLERS[command]) {
    throw new WorkflowError('UNKNOWN_COMMAND', `Unknown command ${command}`);
  }
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);

  const guard = commandGuards(command, session.role, detail.stage);
  if (guard) throw new WorkflowError('FORBIDDEN', guard);

  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = COMMAND_HANDLERS[command]!({
    db,
    jobId: req.params.id,
    session,
    actorLabel: session.name,
    expectedVersion: body.expectedVersion as number | undefined,
    idempotencyKey: body.idempotencyKey as string | undefined,
    reason: body.reason as string | undefined,
    payload: body,
  });
  return result;
}));

function resolveAttendanceTarget(session: SessionUser, requested?: string): string {
  const wanted = (requested ?? '').trim();
  if (!wanted || wanted === session.userId) return session.userId;
  const mayManage = session.role === 'PLATFORM_ADMIN' || session.role === 'FLOOR_MANAGER' || session.role === 'WORKS_MANAGER';
  if (!mayManage) {
    throw new WorkflowError('FORBIDDEN', 'Only the floor manager or works manager can record attendance for someone else');
  }
  const target = one<Record<string, any>>(getDb(), 'SELECT * FROM users WHERE id = ?', [wanted]);
  if (!target) throw new WorkflowError('NOT_FOUND', 'Employee not found');
  assertSameCentre(session, String(target.centre_id));
  return wanted;
}

function commandGuards(command: string, role: string, _stage: string): string | null {
  const map: Record<string, string[]> = {
    jobCardReady: ['SC', 'FLOOR_MANAGER', 'WORKS_MANAGER'],
    startPreWash: ['WASHING_SUPERVISOR', 'FLOOR_MANAGER', 'WORKS_MANAGER'],
    completePreWash: ['WASHING_SUPERVISOR', 'FLOOR_MANAGER', 'WORKS_MANAGER'],
    skipWash: ['WASHING_SUPERVISOR', 'FLOOR_MANAGER', 'WORKS_MANAGER', 'SC'],
    assign: ['FLOOR_MANAGER', 'WORKS_MANAGER'],
    reassign: ['FLOOR_MANAGER', 'WORKS_MANAGER'],
    unassign: ['FLOOR_MANAGER', 'WORKS_MANAGER'],
    startTask: ['TECHNICIAN'],
    pauseTask: ['TECHNICIAN'],
    resumeTask: ['TECHNICIAN'],
    completeTask: ['TECHNICIAN'],
    startFqi: ['FQI_INSPECTOR', 'WORKS_MANAGER'],
    passFqi: ['FQI_INSPECTOR', 'WORKS_MANAGER'],
    rejectFqi: ['FQI_INSPECTOR', 'WORKS_MANAGER'],
    startPostWash: ['WASHING_SUPERVISOR', 'FLOOR_MANAGER', 'WORKS_MANAGER'],
    completePostWash: ['WASHING_SUPERVISOR', 'FLOOR_MANAGER', 'WORKS_MANAGER'],
    handOver: ['SC', 'SECURITY', 'WORKS_MANAGER'],
    handOverWithoutAppPass: ['SC', 'WORKS_MANAGER'],
    msdCancelled: ['WORKS_MANAGER', 'PLATFORM_ADMIN'],
  };
  const allowed = map[command];
  if (!allowed) return null;
  if (role === 'PLATFORM_ADMIN') return null;
  if (!allowed.includes(role)) return `Role ${role} cannot run ${command}`;
  return null;
}

// ---------------------------------------------------------------------------
// Allocation (alloc-v1)
// ---------------------------------------------------------------------------

api.post('/jobs/:id/allocate', requirePermission('job.assign'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  return runAllocationForJob(db, session, req.params.id!);
}));

api.post('/allocation/sweep', requirePermission('job.assign'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const centreId = session.centreId;
  return runAllocationSweep(db, session, centreId);
}));

api.get('/jobs/:id/allocation', requireSession, wrap((req) => {
  const db = getDb();
  return latestDecision(db, req.params.id!);
}));

// ---------------------------------------------------------------------------
// PDT (pdt-v1)
// ---------------------------------------------------------------------------

api.get('/jobs/:id/pdt', requireSession, wrap((req) => {
  const db = getDb();
  return { computed: computePdt(db, req.params.id!), history: pdtHistory(db, req.params.id!) };
}));

api.post('/jobs/:id/pdt/recalculate', requireSession, wrap((req) => {
  const db = getDb();
  return refreshRecommendedPdt(db, req.session!, req.params.id!);
}));

api.post('/jobs/:id/pdt/commit', requirePermission('pdt.manage'), wrap((req) => {
  const db = getDb();
  const body = req.body as { valueIso?: string; reason?: string };
  return commitPdt(db, req.session!, req.params.id!, body.valueIso ?? null, body.reason);
}));

// ---------------------------------------------------------------------------
// Spares (AUD-5)
// ---------------------------------------------------------------------------

api.get('/spares/queue', requireSession, wrap((req) => {
  const db = getDb();
  return listSpareQueue(db, req.session!.centreId);
}));

/** Four draft buckets: inspection, services, parts, customer approval (CSV rows 58-73). */
api.get('/draft-pipeline', requireSession, wrap((req) => {
  const db = getDb();
  return draftPipeline(db, req.session!.centreId);
}));

api.get('/jobs/:id/spares', requireSession, wrap((req) => itemsForJob(getDb(), req.params.id!)));

api.post('/jobs/:id/spares/request', requireSession, wrap((req) => {
  const db = getDb();
  return createRequest(db, req.session!, req.params.id!, req.body);
}));

api.post('/spares/:itemId/structure', requirePermission('spare.structure'), wrap((req) => {
  const db = getDb();
  return structureItem(db, req.session!, req.params.itemId!, req.body);
}));

api.post('/spares/:itemId/quote', requirePermission('spare.quote'), wrap((req) => {
  const db = getDb();
  return quoteItem(db, req.session!, req.params.itemId!);
}));

api.post('/spares/:itemId/approve', requirePermission('approval.record'), wrap((req) => {
  const db = getDb();
  return recordApproval(db, req.session!, req.params.itemId!, req.body);
}));

/**
 * Customer-channel approval used by the WhatsApp link and the phone simulator.
 * Any signed-in demo user may click it because they are acting as the customer.
 */
api.post('/customer/spares/:itemId/decision', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { approved: boolean; channel?: 'WHATSAPP' | 'SMS' | 'IN_PERSON'; note?: string };
  return recordCustomerDecision(db, req.params.itemId!, {
    approved: Boolean(body.approved),
    channel: body.channel ?? 'WHATSAPP',
    note: body.note,
  });
}));

api.post('/spares/:itemId/issue', requirePermission('spare.allocate'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  return allocateAndIssue(db, session, req.params.itemId!, session.name);
}));

api.post('/spares/:itemId/pickup', requirePermission('part.pickup'), wrap((req) => {
  const db = getDb();
  return confirmPickup(db, req.session!, req.params.itemId!);
}));

api.post('/spares/:itemId/return', requirePermission('spare.allocate'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  return returnItem(db, session, req.params.itemId!, req.body, session.name);
}));

api.post('/spares/:itemId/cancel', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { reason?: string };
  return cancelItem(db, req.session!, req.params.itemId!, body.reason ?? 'cancelled');
}));

api.post('/jobs/:id/additional-work', requirePermission('recommendation.raise'), wrap((req) => {
  const db = getDb();
  return raiseAdditionalWork(db, req.session!, req.params.id!, req.body);
}));

api.post('/additional-work/:workId/decide', requirePermission('approval.record'), wrap((req) => {
  const db = getDb();
  const body = req.body as { approved: boolean; note?: string };
  return decideAdditionalWork(db, req.session!, req.params.workId!, Boolean(body.approved), body.note);
}));

/** Floor Manager prices a technician draft before it goes to the customer. */
api.post('/additional-work/:workId/price', requirePermission('spare.structure'), wrap((req) => {
  const db = getDb();
  const body = req.body as { description?: string; labourMinutes: number; estimatedCostPaise: number };
  return priceAdditionalWork(db, req.session!, req.params.workId!, {
    description: body.description,
    labourMinutes: Number(body.labourMinutes ?? 0),
    estimatedCostPaise: Number(body.estimatedCostPaise ?? 0),
  });
}));

// ---------------------------------------------------------------------------
// Technical inspection (AUD-4)
// ---------------------------------------------------------------------------

api.get('/jobs/:id/inspection', requireSession, wrap((req) => {
  const db = getDb();
  const row = one<Record<string, any>>(db, 'SELECT * FROM technical_inspections WHERE job_id = ?', [req.params.id]);
  return row
    ? { id: row.id, items: JSON.parse(String(row.items ?? '[]')), completedAt: row.completed_at }
    : { id: null, items: [], completedAt: null };
}));

api.post('/jobs/:id/inspection', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  const body = req.body as { items: unknown[]; completed?: boolean };
  const existing = one<Record<string, any>>(db, 'SELECT id FROM technical_inspections WHERE job_id = ?', [req.params.id]);
  if (existing) {
    run(db, 'UPDATE technical_inspections SET items = ?, completed_at = ?, completed_by_user_id = ? WHERE id = ?', [
      JSON.stringify(body.items),
      body.completed ? nowIso() : null,
      session.userId,
      existing.id,
    ]);
  } else {
    run(
      db,
      'INSERT INTO technical_inspections (id, job_id, items, completed_at, completed_by_user_id) VALUES (?,?,?,?,?)',
      [`ti_${Math.random().toString(36).slice(2, 12)}`, req.params.id, JSON.stringify(body.items), body.completed ? nowIso() : null, session.userId],
    );
  }
  return { ok: true };
}));

// ---------------------------------------------------------------------------
// FQI (BUILD_SPEC §12)
// ---------------------------------------------------------------------------

api.get('/fqi/queue', requireSession, wrap((req) => inspectionQueue(getDb(), req.session!.centreId)));

api.get('/jobs/:id/fqi', requireSession, wrap((req) => {
  const db = getDb();
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  const cycle = currentCycle(db, req.params.id!);
  return {
    checklist: checklistFor(detail.jobType, detail.model),
    currentCycle: cycle,
    cycles: cyclesForJob(db, req.params.id!),
    testRide: cycle ? testRideForCycle(db, cycle.id) : null,
    healthCard: healthCard(db, req.params.id!),
  };
}));

api.post('/jobs/:id/fqi/answers', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { cycleId: string; answers: unknown[]; generalRemarks?: string };
  return saveAnswers(db, req.session!, req.params.id!, body.cycleId, body.answers as never, body.generalRemarks ?? '');
}));

api.post('/jobs/:id/fqi/test-ride', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { cycleId: string; outKm: number; inKm: number; notes?: string };
  return recordTestRide(db, req.session!, req.params.id!, body.cycleId, body);
}));

api.post('/jobs/:id/fqi/voice-remark', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { cycleId: string; hint: string; audioDataUrl?: string };
  return voiceRemark(db, req.session!, req.params.id!, body.cycleId, body);
}));

api.post('/jobs/:id/fqi/health-card-missing', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { reason: string };
  reportMissingHealthCard(db, req.session!, req.params.id!, body.reason);
  return { ok: true };
}));

// ---------------------------------------------------------------------------
// Payment, invoice, gate pass (BUILD_SPEC §14)
// ---------------------------------------------------------------------------

api.get('/jobs/:id/invoice', requireSession, wrap((req) => {
  const db = getDb();
  return { invoice: invoiceForJob(db, req.params.id!), receipts: receiptsForJob(db, req.params.id!) };
}));

api.post('/jobs/:id/payment/start', requireSession, wrap((req) => {
  const db = getDb();
  return startPayment(db, req.session!, req.params.id!);
}));

api.post('/payments/:attemptId/settle', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { outcome: 'SUCCEEDED' | 'FAILED' };
  return settlePayment(db, req.session!, req.params.attemptId!, body.outcome);
}));

api.get('/jobs/:id/gate-pass', requireSession, wrap((req) => activeGatePass(getDb(), req.params.id!)));

api.post('/gate-pass/verify', requirePermission('gatepass.verify'), wrap((req) => {
  const db = getDb();
  const body = req.body as { code: string };
  return verifyGatePass(db, req.session!, body.code);
}));

api.post('/gate-pass/:passId/revoke', requirePermission('payment.handover'), wrap((req) => {
  const db = getDb();
  const body = req.body as { reason: string };
  revokeGatePass(db, req.session!, req.params.passId!, body.reason);
  return { ok: true };
}));

api.post('/jobs/:id/handover', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { gatePassCode?: string };
  return completeHandover(db, req.session!, req.params.id!, body.gatePassCode);
}));

// ---------------------------------------------------------------------------
// Appointments / attendance / notifications
// ---------------------------------------------------------------------------

/** Whole-centre attendance roster. Managers and consultants can see everyone. */
api.get('/attendance', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const centreId = (req.query.centreId as string | undefined) ?? session.centreId;
  if (session.role !== 'PLATFORM_ADMIN') assertSameCentre(session, centreId);
  if (!canViewRoster(session.role)) {
    const own = attendanceForUser(db, session.userId);
    return { roster: own ? [own] : [], canManage: false };
  }
  const roleFilter = (req.query.role as Role | undefined) ?? null;
  return {
    roster: attendanceRoster(db, centreId, roleFilter),
    canManage: true,
    scope: session.role === 'SC' ? 'CENTRE' : 'CENTRE',
  };
}));

/** Who am I right now: drives the attendance control in the app header. */
api.get('/attendance/me', requireSession, wrap((req) => {
  const row = attendanceForUser(getDb(), req.session!.userId);
  return row ?? null;
}));

api.post('/attendance/check-in', requireSession, wrap((req) => {
  const body = (req.body ?? {}) as { userId?: string };
  const session = req.session!;
  const target = resolveAttendanceTarget(session, body.userId);
  return checkIn(getDb(), session, target);
}));

api.post('/attendance/check-out', requireSession, wrap((req) => {
  const body = (req.body ?? {}) as { userId?: string; reason?: string };
  const session = req.session!;
  const target = resolveAttendanceTarget(session, body.userId);
  // Leaving is the same act for everyone, but only a technician carries work.
  // Routing every checkout through quitForDay keeps bays, timers and the queue
  // consistent instead of stamping a time on a technician who still holds jobs.
  const result = quitForDay(getDb(), session, target, body.reason ?? 'End of working day');
  return { ...result, row: attendanceForUser(getDb(), target) };
}));

api.post('/attendance/availability', requireSession, wrap((req) => {
  const body = req.body as { available: boolean; userId?: string };
  const session = req.session!;
  const target = resolveAttendanceTarget(session, body.userId);
  return setAvailability(getDb(), target, Boolean(body.available));
}));

/** Dedicated quit-for-day so the UI can say what it is doing. */
api.post('/attendance/quit-for-day', requireSession, wrap((req) => {
  const body = (req.body ?? {}) as { userId?: string; reason?: string };
  const session = req.session!;
  const target = resolveAttendanceTarget(session, body.userId);
  return quitForDay(getDb(), session, target, body.reason);
}));

api.get('/notifications', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  // A role-wide alert (no recipient) reaches everyone in that role. A targeted
  // alert reaches only that person. Customer messages are deliberately excluded:
  // they are outbound SMS, visible in the customer thread, not work for a role.
  const seesAll = session.role === 'PLATFORM_ADMIN';
  const rows = all<Record<string, any>>(
    db,
    `SELECT * FROM notifications
      WHERE centre_id = ?
        AND recipient_role != 'CUSTOMER'
        AND (
          ? = 1
          OR (recipient_role = ? AND (recipient_user_id IS NULL OR recipient_user_id = ?))
        )
      ORDER BY created_at DESC LIMIT 120`,
    [session.centreId, seesAll ? 1 : 0, session.role, session.userId],
  );
  return rows.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    recipientRole: r.recipient_role,
    recipientUserId: r.recipient_user_id ?? null,
    recipientPhone: r.recipient_phone,
    channel: r.channel,
    templateKey: r.template_key,
    title: r.title,
    body: r.body,
    status: r.status,
    createdAt: r.created_at,
    acknowledgedAt: r.acknowledged_at,
    attachmentKind: r.attachment_kind,
    attachmentRef: r.attachment_ref,
  }));
}));

api.post('/notifications/:id/ack', requireSession, wrap((req) => {
  const db = getDb();
  run(db, 'UPDATE notifications SET status = ?, acknowledged_at = ? WHERE id = ?', [
    'ACKED',
    nowIso(),
    req.params.id,
  ]);
  return { ok: true };
}));

/** Customer message thread (AUD-6) for the phone simulator. */
api.get('/jobs/:id/customer-thread', requireSession, wrap((req) => {
  const db = getDb();
  const rows = all<Record<string, any>>(
    db,
    `SELECT * FROM notifications WHERE job_id = ? AND (recipient_role = 'CUSTOMER' OR channel IN ('SMS','WHATSAPP'))
      ORDER BY created_at ASC`,
    [req.params.id],
  );
  return rows.map((r) => ({
    id: r.id,
    channel: r.channel,
    templateKey: r.template_key,
    title: r.title,
    body: r.body,
    createdAt: r.created_at,
    attachmentKind: r.attachment_kind,
    attachmentRef: r.attachment_ref,
    to: r.recipient_phone,
  }));
}));

// ---------------------------------------------------------------------------
// Reports (BUILD_SPEC §18)
// ---------------------------------------------------------------------------

api.get('/reports', requirePermission('reports.view'), wrap((req) => {
  const db = getDb();
  const session = req.session!;
  return allReports(db, session.centreId);
}));

api.get('/reports/:key.csv', requirePermission('reports.view'), wrap((req, res) => {
  const db = getDb();
  const session = req.session!;
  const report = allReports(db, session.centreId).find((r) => r.key === req.params.key);
  if (!report) throw new WorkflowError('NOT_FOUND', 'Report not found');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${report.key}.csv"`);
  res.send(toCsv(report));
  return undefined;
}));

api.get('/audit', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const jobId = req.query.jobId as string | undefined;
  const rows = jobId
    ? all<Record<string, any>>(db, 'SELECT * FROM audit_events WHERE job_id = ? ORDER BY at DESC LIMIT 200', [jobId])
    : all<Record<string, any>>(db, 'SELECT * FROM audit_events WHERE centre_id = ? ORDER BY at DESC LIMIT 200', [
        session.centreId,
      ]);
  return rows.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    actorLabel: r.actor_label,
    action: r.action,
    entity: r.entity,
    entityId: r.entity_id,
    before: r.before ? JSON.parse(String(r.before)) : null,
    after: r.after ? JSON.parse(String(r.after)) : null,
    reason: r.reason,
    at: r.at,
  }));
}));

// ---------------------------------------------------------------------------
// Simulators: MSD 365, SAP, chaos controls
// ---------------------------------------------------------------------------

api.get('/sim/msd', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const { msd } = services();
  return {
    jobCards: msd.listJobCards(session.centreId),
    syncLog: msd.listSyncLog(undefined, 80),
    outbox: outboxFeed(db, 60),
    controls: readControls(db),
  };
}));

api.get('/sim/msd/:jobCardNo', requireSession, wrap((req) => {
  const { msd } = services();
  return {
    jobCard: msd.getJobCard(req.params.jobCardNo!),
    estimateLines: msd.listEstimateLines(req.params.jobCardNo!),
    syncLog: msd.listSyncLog(req.params.jobCardNo!, 40),
  };
}));

api.get('/sim/sap', requireSession, wrap(() => {
  const { sap } = services();
  return {
    parts: sap.listParts(),
    movements: sap.listMovements(80),
    purchaseOrders: sap.listPurchaseOrders(),
  };
}));

api.get('/sim/sap/parts', requireSession, wrap((req) => {
  const { sap } = services();
  const query = String(req.query.q ?? '');
  return query ? sap.searchParts(query, 30) : sap.listParts();
}));

api.post('/sim/controls', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as Record<string, string>;
  for (const [key, value] of Object.entries(body)) setControl(db, key, String(value));
  return readControls(db);
}));

api.post('/sim/clock', requireSession, wrap((req) => {
  const body = req.body as { offsetMinutes: number };
  setClockOffsetMinutes(Number(body.offsetMinutes ?? 0));
  return { offsetMinutes: getClockOffsetMinutes() };
}));

api.post('/sim/outbox/drain', requireSession, wrap(() => {
  const db = getDb();
  return drainOutbox(db, 100);
}));

api.post('/sim/msd/external-cancel', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { jobId: string };
  const detail = getJobDetail(db, body.jobId);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  services().msd.externalCancel(detail.jobCardNo);
  return msdCancelled({ db, jobId: body.jobId, session: req.session!, actorLabel: 'MSD (external)', reason: 'Cancelled in MSD' });
}));

api.post('/sim/msd/external-pdt', requireSession, wrap((req) => {
  const db = getDb();
  const body = req.body as { jobId: string; valueIso: string };
  const detail = getJobDetail(db, body.jobId);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  services().msd.externalEditCommittedPdt(detail.jobCardNo, body.valueIso);
  const flags = [...new Set([...detail.flags, 'REVIEW_REQUIRED' as const])];
  run(db, 'UPDATE jobs SET committed_pdt_iso = ?, flags = ?, updated_at = ? WHERE id = ?', [
    body.valueIso,
    JSON.stringify(flags),
    nowIso(),
    body.jobId,
  ]);
  return { ok: true };
}));

api.post('/sim/reseed', requireSession, wrap(() => {
  const { seedDatabase, resetDatabase } = require('../db/seed.ts');
  const db = getDb();
  resetDatabase(db);
  seedDatabase(db);
  return { ok: true };
}));

// ---------------------------------------------------------------------------
// Customer secure link (self-input VoC, approvals, payment)
// ---------------------------------------------------------------------------

api.post('/jobs/:id/voc-link', requireSession, wrap((req) => {
  const db = getDb();
  const session = req.session!;
  const detail = getJobDetail(db, req.params.id!);
  if (!detail) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  assertSameCentre(session, detail.centreId);
  const token = newToken(24);
  const expiresAt = new Date(Date.now() + 48 * 3_600_000).toISOString();
  run(
    db,
    'INSERT INTO voc_links (id, job_id, token_hash, expires_at, created_at) VALUES (?,?,?,?,?)',
    [`vl_${Math.random().toString(36).slice(2, 12)}`, req.params.id, sha256Hex(token), expiresAt, nowIso()],
  );
  return { token, expiresAt, path: `/customer/voc/${token}` };
}));

/** Public: no session. Token only, one job, expiring. */
api.get('/public/job/:token', wrap((req, res) => {
  const db = getDb();
  const hash = sha256Hex(req.params.token!);
  const link = one<Record<string, any>>(db, 'SELECT * FROM voc_links WHERE token_hash = ?', [hash]);
  if (!link) {
    res.status(404).json({ ok: false, error: { code: 'LINK_INVALID', message: 'This link is not valid' } });
    return undefined;
  }
  if (link.used_at) {
    res.status(410).json({ ok: false, error: { code: 'LINK_USED', message: 'This link has already been used' } });
    return undefined;
  }
  if (new Date(String(link.expires_at)) < new Date()) {
    res.status(410).json({ ok: false, error: { code: 'LINK_EXPIRED', message: 'This link has expired' } });
    return undefined;
  }
  const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [link.job_id]);
  if (!job) {
    res.status(404).json({ ok: false, error: { code: 'JOB_NOT_FOUND', message: 'Job not found' } });
    return undefined;
  }
  return {
    jobId: job.id,
    registrationNo: `${String(job.registration_no).slice(0, 4)}••••${String(job.registration_no).slice(-3)}`,
    centreName: one<Record<string, any>>(db, 'SELECT name FROM centres WHERE id = ?', [job.centre_id])?.name,
    model: job.model,
    stage: job.stage,
    spareItems: itemsForJob(db, String(job.id)),
    invoice: invoiceForJob(db, String(job.id)),
    requiresVoc: !one(db, 'SELECT id FROM voc_records WHERE job_id = ?', [job.id]),
  };
}));

api.post('/public/job/:token/voc', wrap((req, res) => {
  const db = getDb();
  const hash = sha256Hex(req.params.token!);
  const link = one<Record<string, any>>(db, 'SELECT * FROM voc_links WHERE token_hash = ?', [hash]);
  if (!link || link.used_at || new Date(String(link.expires_at)) < new Date()) {
    res.status(410).json({ ok: false, error: { code: 'LINK_INVALID', message: 'This link is no longer valid' } });
    return undefined;
  }
  const body = req.body as { complaints: string[]; voiceTranscript?: string };
  const job = saveVoc(db, null, String(link.job_id), {
    complaints: body.complaints,
    voiceTranscript: body.voiceTranscript,
    mode: 'SELF_INPUT',
  });
  run(db, 'UPDATE voc_links SET used_at = ? WHERE id = ?', [nowIso(), link.id]);
  return { jobId: job.id, submitted: true };
}));
