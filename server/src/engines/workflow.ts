/**
 * Workflow engine (BUILD_SPEC §2). Only this module changes job stage, blockers
 * and flags. Every accepted command writes state + audit + outbox atomically.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  CHECKLIST_VERSIONS,
  DEFAULT_SETTINGS,
  JOB_BLOCKERS,
  MANDATORY_TEST_RIDE_COMPLAINTS,
  MANDATORY_TEST_RIDE_JOB_TYPES,
  OPERATION_BY_ID,
  TERMINAL_SPARE_STATES,
  WASH_RULES,
  type CentreSettings,
  type ChecklistItemDef,
  type Job,
  type JobBlocker,
  type JobFlag,
  type JobStage,
  type SessionUser,
} from '@workshop/shared';
import { MsdAdapter } from '../adapters/msd-adapter.ts';
import { all, jsonParse, one, run, transaction } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { loadInvoice, mapJob, mapSpareItem } from '../db/repo.ts';
import { isOnShiftToday } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import { enqueueOutbox, lookupIdempotent, notify, storeIdempotent, writeAudit, writeStageEvent } from './events.ts';

export class WorkflowError extends Error {
  readonly code: string;
  readonly detail?: unknown;

  constructor(code: string, message: string, detail?: unknown) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export interface CommandContext {
  db: DatabaseSync;
  jobId: string;
  session: SessionUser | null;
  actorLabel: string;
  expectedVersion?: number;
  idempotencyKey?: string;
  reason?: string;
  payload?: Record<string, unknown>;
}

export function loadJob(db: DatabaseSync, jobId: string): Job {
  const row = one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!row) throw new WorkflowError('JOB_NOT_FOUND', `Job ${jobId} not found`);
  return mapJob(row);
}

function guardCentre(job: Job, session: SessionUser | null): void {
  if (!session) return; // customer token flows validate separately
  if (session.role === 'PLATFORM_ADMIN') return;
  if (job.centreId !== session.centreId) {
    throw new WorkflowError('CROSS_CENTRE_DENIED', 'This job belongs to another service centre');
  }
}

/**
 * Labour belongs to the technician doing the work. A consultant, security guard
 * or parts manager must never start or stop a technician's clock, because the
 * recorded minutes feed the PDT history factor and the pay report.
 */
function guardOwnTaskWork(ctx: CommandContext, job: Job): void {
  const session = ctx.session;
  if (!session) return;
  if (session.role === 'PLATFORM_ADMIN') return;
  if (session.role !== 'TECHNICIAN') {
    throw new WorkflowError('FORBIDDEN', 'Only the assigned technician runs the task timer');
  }
  if (job.assignedTechnicianId !== session.userId) {
    throw new WorkflowError('FORBIDDEN', 'This job is assigned to another technician');
  }
}

function guardVersion(job: Job, expected?: number): void {  if (expected !== undefined && expected !== job.version) {
    throw new WorkflowError('STALE_VERSION', 'The job changed since this screen was loaded. Refresh and try again.', {
      currentVersion: job.version,
      expectedVersion: expected,
    });
  }
}

function saveJob(
  db: DatabaseSync,
  job: Job,
  patch: Partial<{
    stage: JobStage;
    blockers: JobBlocker[];
    flags: JobFlag[];
    assignedTechnicianId: string | null;
    assignedBayId: string | null;
    ownerScUserId: string | null;
    committedPdtIso: string | null;
    committedPdtPending: boolean;
    recommendedPdtIso: string | null;
    recommendedPdtStatus: string;
    jobCardReadyAt: string | null;
    washCompletedAt: string | null;
    assignedAt: string | null;
    workStartedAt: string | null;
    fqiPassedAt: string | null;
    readyForDeliveryAt: string | null;
    closedAt: string | null;
    cancelledAt: string | null;
    delayEpisodeOpen: boolean;
    priority: string;
    priorityOverrideReason: string | null;
  }>,
): Job {
  const next: Job = {
    ...job,
    ...patch,
    version: job.version + 1,
    updatedAt: nowIso(),
  } as Job;
  run(
    db,
    `UPDATE jobs SET
      stage=?, blockers=?, flags=?, version=?, assigned_technician_id=?, assigned_bay_id=?,
      owner_sc_user_id=?, committed_pdt_iso=?, committed_pdt_pending=?, recommended_pdt_iso=?,
      recommended_pdt_status=?, job_card_ready_at=?, wash_completed_at=?, assigned_at=?,
      work_started_at=?, fqi_passed_at=?, ready_for_delivery_at=?, closed_at=?, cancelled_at=?,
      delay_episode_open=?, priority=?, priority_override_reason=?, updated_at=?
     WHERE id=?`,
    [
      next.stage,
      JSON.stringify(next.blockers),
      JSON.stringify(next.flags),
      next.version,
      next.assignedTechnicianId,
      next.assignedBayId,
      next.ownerScUserId,
      next.committedPdtIso,
      next.committedPdtPending ? 1 : 0,
      next.recommendedPdtIso,
      next.recommendedPdtStatus,
      next.jobCardReadyAt ?? null,
      next.washCompletedAt ?? null,
      next.assignedAt ?? null,
      next.workStartedAt ?? null,
      next.fqiPassedAt ?? null,
      next.readyForDeliveryAt ?? null,
      next.closedAt ?? null,
      next.cancelledAt ?? null,
      next.delayEpisodeOpen ? 1 : 0,
      next.priority,
      next.priorityOverrideReason ?? null,
      next.updatedAt,
      next.id,
    ],
  );
  return next;
}

function addFlag(job: Job, flag: JobFlag): JobFlag[] {
  return job.flags.includes(flag) ? job.flags : [...job.flags, flag];
}

function addFlags(job: Job, ...flags: JobFlag[]): JobFlag[] {
  let next = job.flags;
  for (const flag of flags) if (!next.includes(flag)) next = [...next, flag];
  return next;
}

function removeFlag(job: Job, ...flags: JobFlag[]): JobFlag[] {
  return job.flags.filter((f) => !flags.includes(f));
}

export interface TransitionResult {
  job: Job;
  replayed?: boolean;
}

// ---------------------------------------------------------------------------
// Blocker recalculation (BUILD_SPEC §2, §11)
// ---------------------------------------------------------------------------

export function recalcSpareBlockers(db: DatabaseSync, job: Job): JobBlocker[] {
  const items = all(db, 'SELECT * FROM spare_items WHERE job_id = ?', [job.id]).map(mapSpareItem);
  const relevant = items.filter((i) => i.isBlocking && !TERMINAL_SPARE_STATES.includes(i.state));
  const blockers: JobBlocker[] = [];
  for (const item of relevant) {
    if (item.state === 'REQUESTED' || item.state === 'STRUCTURED' || item.state === 'QUOTED') {
      if (!blockers.includes('WAITING_FOR_SPARE_APPROVAL')) blockers.push('WAITING_FOR_SPARE_APPROVAL');
    } else if (item.state === 'APPROVED') {
      const unavailable = !item.etaIso || (item.stockStatus && item.stockStatus !== 'IN_STOCK');
      const desired: JobBlocker = unavailable ? 'WAITING_FOR_SPARE' : 'WAITING_FOR_SPARE_ALLOCATION';
      if (!blockers.includes(desired)) blockers.push(desired);
    } else if (item.state === 'ALLOCATED' || item.state === 'ISSUE_PENDING' || item.state === 'ISSUED') {
      if (!blockers.includes('WAITING_FOR_SPARE_ALLOCATION')) blockers.push('WAITING_FOR_SPARE_ALLOCATION');
    }
  }
  // Preserve non-spare blockers.
  for (const existing of job.blockers) {
    if (!existing.startsWith('WAITING_FOR_SPARE') && !blockers.includes(existing)) blockers.push(existing);
  }
  return blockers.sort((a, b) => JOB_BLOCKERS.indexOf(a) - JOB_BLOCKERS.indexOf(b));
}

/** Board display: first active blocker in priority order, else the stage. */
export function boardStatus(job: Job): { kind: 'STAGE' | 'BLOCKER'; label: string } {
  const sorted = [...job.blockers].sort((a, b) => JOB_BLOCKERS.indexOf(a) - JOB_BLOCKERS.indexOf(b));
  const first = sorted[0];
  return first ? { kind: 'BLOCKER', label: first } : { kind: 'STAGE', label: job.stage };
}

// ---------------------------------------------------------------------------
// Wash routing (BUILD_SPEC §7)
// ---------------------------------------------------------------------------

export function countPreWashSkipsUsed(db: DatabaseSync, centreId: string): number {
  const row = one<{ c: number }>(
    db,
    "SELECT COUNT(*) AS c FROM wash_records w JOIN jobs j ON j.id = w.job_id WHERE w.kind = 'PRE_WASH' AND w.skipped = 1 AND j.centre_id = ?",
    [centreId],
  );
  return Number(row?.c ?? 0);
}

export function shouldSkipPreWash(
  db: DatabaseSync,
  job: Job,
  settings: CentreSettings,
): { skip: boolean; reason?: string } {
  const rule = WASH_RULES[job.jobType];
  if (!rule.preWash) return { skip: true, reason: `Pre-wash not required for ${job.jobType} jobs` };

  // CSV row 47: skip the wash bay when a service bay is standing empty. Sending
  // a bike through a wash queue while a technician is idle wastes the day, so an
  // idle compatible bay outranks the daily skip counter.
  if (settings.skipWashWhenBayFree && hasFreeServiceBay(db, job.centreId)) {
    return { skip: true, reason: 'A service bay is free, so the bike goes straight to a technician' };
  }

  if (settings.preWashSkipCount <= 0) return { skip: false };
  const used = countPreWashSkipsUsed(db, job.centreId);
  if (used < settings.preWashSkipCount) {
    return { skip: true, reason: `Arrival ${used + 1} of ${settings.preWashSkipCount} today skips pre-wash` };
  }
  return { skip: false };
}

/** True when a non-wash, non-blocked bay has no live reservation and no active job. */
export function hasFreeServiceBay(db: DatabaseSync, centreId: string): boolean {
  const row = one<{ c: number }>(
    db,
    `SELECT COUNT(*) AS c FROM bays b
      WHERE b.centre_id = ? AND b.capability != 'WASH' AND b.status != 'BLOCKED'
        AND NOT EXISTS (SELECT 1 FROM bay_reservations r WHERE r.bay_id = b.id AND r.released_at IS NULL)
        AND NOT EXISTS (
          SELECT 1 FROM jobs j WHERE j.assigned_bay_id = b.id AND j.stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK')
        )`,
    [centreId],
  );
  return Number(row?.c ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

interface Ctx extends CommandContext {
  job: Job;
  replay?: boolean;
}

function begin(ctx: CommandContext): Ctx {
  // A repeated idempotency key returns the first result instead of re-applying.
  if (ctx.idempotencyKey) {
    const prior = lookupIdempotent<{ jobId: string; command: string }>(ctx.db, ctx.idempotencyKey, 'workflow');
    if (prior) {
      const existing = loadJob(ctx.db, prior.jobId);
      return { ...ctx, job: existing, replay: true } as Ctx & { replay: boolean };
    }
  }
  const job = loadJob(ctx.db, ctx.jobId);
  guardCentre(job, ctx.session);
  guardVersion(job, ctx.expectedVersion);
  return { ...ctx, job };
}

function finish(
  ctx: Ctx,
  command: string,
  next: Job,
  opts: {
    audit?: Record<string, unknown>;
    outbox?: { operation: string; payload: Record<string, unknown> }[];
    skipEffects?: boolean;
  } = {},
): TransitionResult {
  if (ctx.replay || opts.skipEffects) {
    return { job: next, replayed: Boolean(ctx.replay) };
  }
  writeStageEvent(ctx.db, {
    jobId: next.id,
    command,
    fromStage: ctx.job.stage,
    toStage: next.stage,
    actorUserId: ctx.session?.userId ?? null,
    actorLabel: ctx.actorLabel,
    reason: ctx.reason,
  });
  writeAudit(ctx.db, {
    centreId: next.centreId,
    jobId: next.id,
    actorUserId: ctx.session?.userId ?? null,
    actorLabel: ctx.actorLabel,
    action: command,
    entity: 'job',
    entityId: next.id,
    before: { stage: ctx.job.stage, blockers: ctx.job.blockers, flags: ctx.job.flags },
    after: { stage: next.stage, blockers: next.blockers, flags: next.flags, ...opts.audit },
    reason: ctx.reason,
  });
  for (const msg of opts.outbox ?? []) {
    enqueueOutbox(ctx.db, {
      centreId: next.centreId,
      jobId: next.id,
      target: 'MSD',
      operation: msg.operation,
      payload: msg.payload,
      idempotencyKey: ctx.idempotencyKey ? `${ctx.idempotencyKey}:${msg.operation}` : undefined,
    });
  }
  if (ctx.idempotencyKey) {
    storeIdempotent(ctx.db, ctx.idempotencyKey, 'workflow', { jobId: next.id, command, stage: next.stage });
  }
  return { job: next };
}

/** requestInward is handled by the intake service (creates the job first). */

export function jobCardReady(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'INWARD') {
      throw new WorkflowError('INVALID_TRANSITION', `jobCardReady is not allowed from ${c.job.stage}`);
    }
    const settings = loadSettingsFor(ctx.db, c.job.centreId);
    const wash = shouldSkipPreWash(ctx.db, c.job, settings);

    let stage: JobStage = 'WAITING_FOR_ASSIGNMENT';
    if (!wash.skip && WASH_RULES[c.job.jobType].preWash) {
      stage = 'PRE_WASH';
    } else {
      // Record the skip so the daily counter is accurate.
      run(
        ctx.db,
        `INSERT INTO wash_records (id, job_id, kind, skipped, skip_reason)
         VALUES (?,?,?,?,?)`,
        [newId('wash'), c.job.id, 'PRE_WASH', 1, wash.reason ?? 'Pre-wash not required'],
      );
    }

    const next = saveJob(ctx.db, c.job, {
      stage,
      blockers: [],
      flags: removeFlag(c.job, 'SYNC_PENDING'),
      jobCardReadyAt: nowIso(),
      washCompletedAt: wash.skip ? nowIso() : null,
    });
    // The next role in the chain is told, so nobody has to refresh a board to
    // discover that a bike is waiting on them.
    if (stage === 'PRE_WASH') {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'WASHING_SUPERVISOR',
        channel: 'IN_APP',
        templateKey: 'WASH_ARRIVAL',
        title: 'Bike waiting for pre-wash',
        body: `${next.registrationNo} (${next.model}) needs a pre-wash before a technician can start.`,
      });
    } else {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'FLOOR_MANAGER',
        channel: 'IN_APP',
        templateKey: 'READY_FOR_ALLOCATION',
        title: 'Job ready for allocation',
        body: `${next.registrationNo} skipped the wash (${wash.reason ?? 'wash not required'}) and needs a bay and technician.`,
      });
    }
    return finish(c, 'jobCardReady', next, {
      audit: { washSkipped: wash.skip, washReason: wash.reason },
      outbox: [{ operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: stage } }],
    });
  });
}

/** Claims a WASH bay for a job, or reuses the one it already holds. */
function claimWashBay(ctx: CommandContext, job: Job): string | null {
  if (job.assignedBayId) {
    const held = one<Record<string, any>>(ctx.db, 'SELECT * FROM bays WHERE id = ?', [job.assignedBayId]);
    if (held && held.capability === 'WASH') return String(held.id);
  }
  const requested = ctx.payload?.bayId as string | undefined;
  const bay = requested
    ? one<Record<string, any>>(ctx.db, "SELECT * FROM bays WHERE id = ? AND centre_id = ? AND capability = 'WASH'", [
        requested,
        job.centreId,
      ])
    : one<Record<string, any>>(
        ctx.db,
        `SELECT * FROM bays b WHERE b.centre_id = ? AND b.capability = 'WASH' AND b.status != 'BLOCKED'
           AND NOT EXISTS (SELECT 1 FROM bay_reservations r WHERE r.bay_id = b.id AND r.released_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.assigned_bay_id = b.id AND j.stage IN ('PRE_WASH','POST_WASH'))
         ORDER BY b.code LIMIT 1`,
        [job.centreId],
      );
  if (!bay) return null;
  const live = one<Record<string, any>>(
    ctx.db,
    'SELECT * FROM bay_reservations WHERE bay_id = ? AND released_at IS NULL AND job_id != ?',
    [bay.id, job.id],
  );
  if (live) return null;
  const mine = one<Record<string, any>>(ctx.db, 'SELECT * FROM bay_reservations WHERE job_id = ? AND released_at IS NULL', [
    job.id,
  ]);
  if (!mine) {
    run(ctx.db, 'INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at) VALUES (?,?,?,?,?)', [
      newId('bayres'),
      bay.id,
      job.id,
      job.centreId,
      nowIso(),
    ]);
  } else {
    run(ctx.db, 'UPDATE bay_reservations SET bay_id = ? WHERE id = ?', [bay.id, mine.id]);
  }
  run(ctx.db, "UPDATE bays SET status = 'OCCUPIED' WHERE id = ?", [bay.id]);
  return String(bay.id);
}

export function startPreWash(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'PRE_WASH') {
      throw new WorkflowError('INVALID_TRANSITION', `startPreWash is not allowed from ${c.job.stage}`);
    }
    // A wash that is already running is not restarted: the screen polls, so a
    // second click must not wipe the timer the supervisor is watching.
    const running = one<Record<string, any>>(
      ctx.db,
      "SELECT * FROM wash_records WHERE job_id = ? AND kind = 'PRE_WASH' AND started_at IS NOT NULL AND completed_at IS NULL ORDER BY rowid DESC LIMIT 1",
      [c.job.id],
    );
    if (running) {
      return { job: c.job };
    }
    const washBayId = claimWashBay(ctx, c.job);
    if (!washBayId) {
      throw new WorkflowError('WASH_BAY_BUSY', 'Every wash bay is occupied. Free one or skip the wash.');
    }
    const existing = one(ctx.db, "SELECT id FROM wash_records WHERE job_id = ? AND kind = 'PRE_WASH'", [c.job.id]);
    const beforePhotoId = (ctx.payload?.beforePhotoId as string | undefined) ?? null;
    if (!existing) {
      run(
        ctx.db,
        'INSERT INTO wash_records (id, job_id, kind, started_at, before_photo_id, supervisor_user_id) VALUES (?,?,?,?,?,?)',
        [newId('wash'), c.job.id, 'PRE_WASH', nowIso(), beforePhotoId, ctx.session?.userId ?? null],
      );
    } else {
      run(ctx.db, 'UPDATE wash_records SET started_at = ?, before_photo_id = COALESCE(?, before_photo_id), supervisor_user_id = ? WHERE id = ?', [
        nowIso(),
        beforePhotoId,
        ctx.session?.userId ?? null,
        String((existing as Record<string, any>).id),
      ]);
    }
    const next = saveJob(ctx.db, c.job, { stage: 'PRE_WASH', assignedBayId: washBayId });
    const bay = one<Record<string, any>>(ctx.db, 'SELECT code FROM bays WHERE id = ?', [washBayId]);
    return finish(c, 'startPreWash', next, {
      audit: { washBayId, bayCode: bay ? String(bay.code) : null },
      outbox: [{ operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: 'PRE_WASH_STARTED' } }],
    });
  });
}

export function completePreWash(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'PRE_WASH') {
      throw new WorkflowError('INVALID_TRANSITION', `completePreWash is not allowed from ${c.job.stage}`);
    }
    const record = one<Record<string, any>>(
      ctx.db,
      "SELECT * FROM wash_records WHERE job_id = ? AND kind = 'PRE_WASH' ORDER BY rowid DESC LIMIT 1",
      [c.job.id],
    );
    if (!record?.started_at) {
      throw new WorkflowError('WASH_NOT_STARTED', 'Start the wash before completing it');
    }
    const photoId = (ctx.payload?.afterPhotoId as string | undefined) ?? null;
    if (!photoId && !record.after_photo_id) {
      throw new WorkflowError('PHOTO_REQUIRED', 'An after-wash photo is required before completing the wash');
    }
    run(ctx.db, 'UPDATE wash_records SET completed_at = ?, after_photo_id = ? WHERE id = ?', [
      nowIso(),
      photoId ?? record.after_photo_id,
      record.id,
    ]);
    releaseBay(ctx.db, c.job.id, 'pre-wash complete');
    const next = saveJob(ctx.db, c.job, {
      stage: 'WAITING_FOR_ASSIGNMENT',
      assignedBayId: null,
      washCompletedAt: nowIso(),
      blockers: c.job.blockers.filter((x) => x !== 'WAITING_FOR_BAY'),
    });
    notify(ctx.db, {
      centreId: next.centreId,
      jobId: next.id,
      recipientRole: 'FLOOR_MANAGER',
      channel: 'IN_APP',
      templateKey: 'WASH_COMPLETED',
      title: 'Pre-wash complete',
      body: `${next.registrationNo} is clean and needs a bay and technician.`,
    });
    return finish(c, 'completePreWash', next, {
      outbox: [{ operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: 'READY_FOR_TECHNICIAN' } }],
    });
  });
}

/**
 * Skip wash. A bike that does not need water should not hold a wash bay or sit
 * in a queue, so the skip records why, frees the bay and moves the job on.
 */
export function skipWash(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (!['PRE_WASH', 'POST_WASH'].includes(c.job.stage)) {
      throw new WorkflowError('INVALID_TRANSITION', `skipWash is not allowed from ${c.job.stage}`);
    }
    const kind = c.job.stage === 'PRE_WASH' ? 'PRE_WASH' : 'POST_WASH';
    const reason = ctx.reason ?? (ctx.payload?.reason as string | undefined) ?? 'Vehicle does not need a wash';
    const existing = one<Record<string, any>>(
      ctx.db,
      'SELECT * FROM wash_records WHERE job_id = ? AND kind = ? ORDER BY rowid DESC LIMIT 1',
      [c.job.id, kind],
    );
    if (existing) {
      run(ctx.db, 'UPDATE wash_records SET skipped = 1, skip_reason = ?, completed_at = ? WHERE id = ?', [
        reason,
        nowIso(),
        existing.id,
      ]);
    } else {
      run(ctx.db, 'INSERT INTO wash_records (id, job_id, kind, skipped, skip_reason, completed_at) VALUES (?,?,?,?,?,?)', [
        newId('wash'),
        c.job.id,
        kind,
        reason,
        nowIso(),
        nowIso(),
      ]);
    }
    releaseBay(ctx.db, c.job.id, `wash skipped: ${reason}`);
    const preWash = kind === 'PRE_WASH';
    const next = saveJob(ctx.db, c.job, {
      stage: preWash ? 'WAITING_FOR_ASSIGNMENT' : 'READY_FOR_DELIVERY',
      assignedBayId: null,
      washCompletedAt: nowIso(),
      readyForDeliveryAt: preWash ? c.job.readyForDeliveryAt ?? null : nowIso(),
      blockers: c.job.blockers.filter((x) => x !== 'WAITING_FOR_BAY'),
    });
    if (preWash) {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'FLOOR_MANAGER',
        channel: 'IN_APP',
        templateKey: 'WASH_SKIPPED',
        title: 'Wash skipped',
        body: `${next.registrationNo}: ${reason}. It needs a bay and technician.`,
      });
    } else {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'SC',
        recipientUserId: next.ownerScUserId,
        channel: 'IN_APP',
        templateKey: 'READY_FOR_DELIVERY',
        title: 'Post-wash skipped, ready for delivery',
        body: `${next.registrationNo}: ${reason}. The customer can be called for delivery.`,
      });
    }
    return finish(c, 'skipWash', next, {
      audit: { kind, reason },
      outbox: [
        {
          operation: 'saveStatus',
          payload: { jobCardNo: next.jobCardNo, status: preWash ? 'READY_FOR_TECHNICIAN' : 'READY_FOR_DELIVERY' },
        },
      ],
    });
  });
}

export function assign(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (!['WAITING_FOR_ASSIGNMENT', 'ASSIGNED'].includes(c.job.stage)) {
      throw new WorkflowError('INVALID_TRANSITION', `assign is not allowed from ${c.job.stage}`);
    }
    const technicianId = ctx.payload?.technicianId as string | undefined;
    if (!technicianId) throw new WorkflowError('VALIDATION', 'technicianId is required');
    if (c.job.assignedTechnicianId && c.job.assignedTechnicianId !== technicianId && !ctx.reason) {
      throw new WorkflowError('REASON_REQUIRED', 'A reason is required to change an existing assignment');
    }
    // A requested bay must genuinely be free. Allocation only passes a bay it has
    // already found free, and a person choosing one by hand gets a clear refusal
    // rather than a silent reassignment to somewhere they did not pick.
    const bayId = (ctx.payload?.bayId as string | undefined) ?? c.job.assignedBayId ?? null;

    if (bayId) {
      if (!isBayFreeFor(ctx.db, bayId, c.job.id)) {
        throw new WorkflowError('BAY_BUSY', 'That bay already has a live reservation or another job in it');
      }
      const mine = one<Record<string, any>>(
        ctx.db,
        'SELECT * FROM bay_reservations WHERE job_id = ? AND released_at IS NULL',
        [c.job.id],
      );
      if (!mine) {
        run(ctx.db, 'INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at) VALUES (?,?,?,?,?)', [
          newId('bayres'),
          bayId,
          c.job.id,
          c.job.centreId,
          nowIso(),
        ]);
        run(ctx.db, "UPDATE bays SET status = 'RESERVED' WHERE id = ?", [bayId]);
      }
    }

    const techName =
      one<{ name: string }>(ctx.db, 'SELECT name FROM users WHERE id = ?', [technicianId])?.name ?? 'Technician';

    const next = saveJob(ctx.db, c.job, {
      stage: 'ASSIGNED',
      assignedTechnicianId: technicianId,
      assignedBayId: bayId,
      assignedAt: nowIso(),
      flags: removeFlag(c.job, 'MANUAL_CONFIRMATION_NEEDED', 'TECHNICIAN_UNAVAILABLE'),
      blockers: c.job.blockers.filter((x) => x !== 'WAITING_FOR_BAY'),
    });

    notify(ctx.db, {
      centreId: next.centreId,
      jobId: next.id,
      recipientRole: 'TECHNICIAN',
      recipientUserId: technicianId,
      channel: 'IN_APP',
      templateKey: 'ASSIGNMENT',
      title: 'New job assigned',
      body: `${next.registrationNo} (${next.model}) — ${next.jobType} — priority ${next.priority}${bayId ? ' — bay reserved' : ''}`,
    });

    return finish(c, 'assign', next, {
      audit: { technicianId, bayId },
      outbox: [
        { operation: 'saveAssignment', payload: { jobCardNo: next.jobCardNo, technicianName: techName, bayCode: null } },
        { operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: 'ASSIGNED' } },
      ],
    });
  });
}

/** True when a bay has no live reservation and no other job holding it. */
function isBayFreeFor(db: DatabaseSync, bayId: string, jobId: string): boolean {
  const bay = one<Record<string, any>>(db, 'SELECT * FROM bays WHERE id = ?', [bayId]);
  if (!bay || bay.status === 'BLOCKED') return false;
  const live = one<Record<string, any>>(
    db,
    'SELECT * FROM bay_reservations WHERE bay_id = ? AND released_at IS NULL AND job_id != ?',
    [bayId, jobId],
  );
  if (live) return false;
  const holding = one<Record<string, any>>(
    db,
    `SELECT id FROM jobs WHERE assigned_bay_id = ? AND id != ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK','PRE_WASH','POST_WASH')`,
    [bayId, jobId],
  );
  return !holding;
}

export function reassign(ctx: CommandContext): TransitionResult {
  if (!ctx.reason) throw new WorkflowError('REASON_REQUIRED', 'A reason is required to reassign a job');
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    const technicianId = ctx.payload?.technicianId as string | undefined;
    if (!technicianId) throw new WorkflowError('VALIDATION', 'technicianId is required');
    const allowed = ['ASSIGNED', 'IN_PROGRESS', 'FQI_REWORK'];
    if (!allowed.includes(c.job.stage)) {
      throw new WorkflowError('INVALID_TRANSITION', `reassign is not allowed from ${c.job.stage}`);
    }
    // Stop the running timer, keep completed work.
    run(
      ctx.db,
      "UPDATE job_operations SET status = 'PAUSED' WHERE job_id = ? AND status = 'ACTIVE'",
      [c.job.id],
    );
    const rework = c.job.stage === 'FQI_REWORK';
    const next = saveJob(ctx.db, c.job, {
      stage: rework ? 'FQI_REWORK' : 'ASSIGNED',
      assignedTechnicianId: technicianId,
      assignedAt: nowIso(),
      blockers: c.job.blockers.filter((x) => x !== 'PAUSED'),
    });
    // The new technician owns the job now, so they are told. The one who lost it
    // is told too, or they keep believing it is still theirs.
    notify(ctx.db, {
      centreId: next.centreId,
      jobId: next.id,
      recipientRole: 'TECHNICIAN',
      recipientUserId: technicianId,
      channel: 'IN_APP',
      templateKey: 'REASSIGNMENT',
      title: 'Job moved to you',
      body: `${next.registrationNo} was reassigned to you. ${ctx.reason}`,
    });
    if (c.job.assignedTechnicianId && c.job.assignedTechnicianId !== technicianId) {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'TECHNICIAN',
        recipientUserId: c.job.assignedTechnicianId,
        channel: 'IN_APP',
        templateKey: 'REASSIGNED_AWAY',
        title: 'Job taken off your queue',
        body: `${next.registrationNo} moved to another technician. ${ctx.reason}`,
      });
    }
    return finish(c, 'reassign', next, {
      audit: { from: c.job.assignedTechnicianId, to: technicianId },
      outbox: [{ operation: 'saveAssignment', payload: { jobCardNo: next.jobCardNo, technicianName: technicianId, bayCode: null } }],
    });
  });
}

export function unassign(ctx: CommandContext): TransitionResult {
  if (!ctx.reason) throw new WorkflowError('REASON_REQUIRED', 'A reason is required to unassign a job');
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'ASSIGNED') {
      throw new WorkflowError('INVALID_TRANSITION', `unassign is not allowed from ${c.job.stage}`);
    }
    releaseBay(ctx.db, c.job.id, ctx.reason ?? 'unassigned');
    const next = saveJob(ctx.db, c.job, {
      stage: 'WAITING_FOR_ASSIGNMENT',
      assignedTechnicianId: null,
      assignedBayId: null,
    });
    return finish(c, 'unassign', next);
  });
}

export function startTask(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    const operationId = ctx.payload?.operationId as string | undefined;
    if (!operationId) throw new WorkflowError('VALIDATION', 'operationId is required');
    if (!['ASSIGNED', 'IN_PROGRESS', 'FQI_REWORK'].includes(c.job.stage)) {
      throw new WorkflowError('INVALID_TRANSITION', `startTask is not allowed from ${c.job.stage}`);
    }
    guardOwnTaskWork(ctx, c.job);
    // One running timer per technician (BUILD_SPEC §2). A task already ACTIVE on
    // this same job is resumable rather than a conflict.
    const running = one<Record<string, any>>(
      ctx.db,
      `SELECT o.id FROM job_operations o JOIN jobs j ON j.id = o.job_id
       WHERE o.status = 'ACTIVE' AND j.assigned_technician_id = ?`,
      [c.job.assignedTechnicianId],
    );
    if (running && running.id !== operationId) {
      throw new WorkflowError('TIMER_RUNNING', 'Pause the running task before starting another');
    }
    const blocking = c.job.blockers.filter((b) => b !== 'PAUSED');
    if (blocking.length > 0) {
      throw new WorkflowError('JOB_BLOCKED', `Cannot start work while blocked: ${blocking.join(', ')}`);
    }
    const op = one<Record<string, any>>(ctx.db, 'SELECT * FROM job_operations WHERE id = ? AND job_id = ?', [
      operationId,
      c.job.id,
    ]);
    if (!op) throw new WorkflowError('OPERATION_NOT_FOUND', 'That operation does not belong to this job');

    // Only the assigned technician may run their own tasks (BUILD_SPEC §4).
    if (
      ctx.session &&
      ctx.session.role === 'TECHNICIAN' &&
      c.job.assignedTechnicianId !== ctx.session.userId
    ) {
      throw new WorkflowError('FORBIDDEN', 'This job is assigned to another technician');
    }

    run(ctx.db, "UPDATE job_operations SET status = 'ACTIVE', started_at = COALESCE(started_at, ?) WHERE id = ?", [
      nowIso(),
      operationId,
    ]);
    run(
      ctx.db,
      'INSERT INTO labour_events (id, job_id, operation_id, technician_id, kind, at, actor_user_id) VALUES (?,?,?,?,?,?,?)',
      [newId('lab'), c.job.id, operationId, c.job.assignedTechnicianId ?? '', 'START', nowIso(), ctx.session?.userId ?? null],
    );

    const bayStatusNeeded = c.job.assignedBayId;
    if (bayStatusNeeded) {
      run(ctx.db, "UPDATE bays SET status = 'OCCUPIED' WHERE id = ?", [bayStatusNeeded]);
    }

    const next = saveJob(ctx.db, c.job, {
      stage: 'IN_PROGRESS',
      blockers: c.job.blockers.filter((b) => b !== 'PAUSED'),
      workStartedAt: c.job.workStartedAt ?? nowIso(),
    });
    return finish(c, 'startTask', next, {
      audit: { operationId },
      outbox: [{ operation: 'saveLabourEvent', payload: { jobCardNo: next.jobCardNo, operationId, event: 'START' } }],
    });
  });
}

export function pauseTask(ctx: CommandContext): TransitionResult {
  if (!ctx.reason) throw new WorkflowError('REASON_REQUIRED', 'A reason is required to pause');
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    guardOwnTaskWork(ctx, c.job);
    const operationId = (ctx.payload?.operationId as string | undefined) ?? null;
    const active = operationId
      ? one<Record<string, any>>(ctx.db, "SELECT * FROM job_operations WHERE id = ? AND job_id = ?", [operationId, c.job.id])
      : one<Record<string, any>>(ctx.db, "SELECT * FROM job_operations WHERE job_id = ? AND status = 'ACTIVE'", [c.job.id]);
    if (!active) throw new WorkflowError('NO_ACTIVE_TASK', 'No active task to pause');

    const startedAt = active.started_at ? new Date(String(active.started_at)) : new Date();
    const elapsed = Math.max(0, Math.round((Date.now() - startedAt.getTime()) / 60000));
    run(
      ctx.db,
      "UPDATE job_operations SET status = 'PAUSED', actual_minutes = actual_minutes + ? WHERE id = ?",
      [elapsed, active.id],
    );
    run(
      ctx.db,
      'INSERT INTO labour_events (id, job_id, operation_id, technician_id, kind, at, minutes, reason, actor_user_id) VALUES (?,?,?,?,?,?,?,?,?)',
      [newId('lab'), c.job.id, active.id, c.job.assignedTechnicianId ?? '', 'PAUSE', nowIso(), elapsed, ctx.reason, ctx.session?.userId ?? null],
    );

    const next = saveJob(ctx.db, c.job, {
      blockers: [...new Set([...c.job.blockers, 'PAUSED' as JobBlocker])].sort(
        (a, b) => JOB_BLOCKERS.indexOf(a) - JOB_BLOCKERS.indexOf(b),
      ),
    });
    return finish(c, 'pauseTask', next, { audit: { operationId: active.id, elapsed } });
  });
}

export function resumeTask(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    guardOwnTaskWork(ctx, c.job);
    const operationId = ctx.payload?.operationId as string | undefined;
    const paused = operationId
      ? one<Record<string, any>>(ctx.db, "SELECT * FROM job_operations WHERE id = ? AND job_id = ?", [operationId, c.job.id])
      : one<Record<string, any>>(ctx.db, "SELECT * FROM job_operations WHERE job_id = ? AND status = 'PAUSED'", [c.job.id]);
    if (!paused) throw new WorkflowError('NO_PAUSED_TASK', 'No paused task to resume');
    run(ctx.db, "UPDATE job_operations SET status = 'ACTIVE', started_at = ? WHERE id = ?", [nowIso(), paused.id]);
    run(
      ctx.db,
      'INSERT INTO labour_events (id, job_id, operation_id, technician_id, kind, at, actor_user_id) VALUES (?,?,?,?,?,?,?)',
      [newId('lab'), c.job.id, paused.id, c.job.assignedTechnicianId ?? '', 'RESUME', nowIso(), ctx.session?.userId ?? null],
    );
    const next = saveJob(ctx.db, c.job, {
      blockers: c.job.blockers.filter((b) => b !== 'PAUSED'),
    });
    return finish(c, 'resumeTask', next);
  });
}

export function completeTask(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    guardOwnTaskWork(ctx, c.job);
    const operationId = ctx.payload?.operationId as string | undefined;
    if (!operationId) throw new WorkflowError('VALIDATION', 'operationId is required');
    const op = one<Record<string, any>>(ctx.db, 'SELECT * FROM job_operations WHERE id = ? AND job_id = ?', [
      operationId,
      c.job.id,
    ]);
    if (!op) throw new WorkflowError('OPERATION_NOT_FOUND', 'That operation does not belong to this job');
    if (op.status === 'COMPLETED') return finish(c, 'completeTask', c.job);

    const baseMinutes = Number(op.actual_minutes ?? 0);
    const startedAt = op.started_at ? new Date(String(op.started_at)) : new Date();
    const totalMinutes =
      op.status === 'ACTIVE' ? baseMinutes + Math.max(1, Math.round((Date.now() - startedAt.getTime()) / 60000)) : baseMinutes;
    run(
      ctx.db,
      "UPDATE job_operations SET status = 'COMPLETED', completed_at = ?, actual_minutes = ? WHERE id = ?",
      [nowIso(), totalMinutes, operationId],
    );
    run(
      ctx.db,
      'INSERT INTO labour_events (id, job_id, operation_id, technician_id, kind, at, minutes, actor_user_id) VALUES (?,?,?,?,?,?,?,?)',
      [newId('lab'), c.job.id, operationId, c.job.assignedTechnicianId ?? '', 'COMPLETE', nowIso(), totalMinutes, ctx.session?.userId ?? null],
    );

    // History sample for the PDT engine (clean samples only).
    run(
      ctx.db,
      `INSERT INTO labour_history (id, centre_id, job_type, operation_id, frt_minutes, actual_minutes, clean_sample, completed_at)
       VALUES (?,?,?,?,?,?,?,?)`,
      [newId('hist'), c.job.centreId, c.job.jobType, String(op.operation_id), Number(op.frt_minutes), totalMinutes, 1, nowIso()],
    );

    // Every completed operation becomes a labour line in MSD so the invoice is
    // complete without a separate seeding step (BUILD_SPEC §14, PRD §7.3).
    const priced = one<{ rates: number }>(
      ctx.db,
      'SELECT COUNT(*) AS rates FROM msd_estimate_lines WHERE job_card_no = ? AND source_ref = ?',
      [c.job.jobCardNo, `op:${op.operation_id}`],
    );
    if (Number(priced?.rates ?? 0) === 0) {
      const opDef = OPERATION_BY_ID.get(String(op.operation_id));
      msdAdapterFor(ctx.db).addLine({
        jobCardNo: c.job.jobCardNo,
        kind: 'LABOUR',
        description: String(op.description),
        quantity: 1,
        unitPaise: opDef?.labourRate ?? 50000,
        sourceRef: `op:${op.operation_id}`,
      });
    }

    const remaining = Number(
      one<{ c: number }>(ctx.db, "SELECT COUNT(*) AS c FROM job_operations WHERE job_id = ? AND status != 'COMPLETED'", [
        c.job.id,
      ])?.c ?? 0,
    );    const sparesOpen = all(ctx.db, 'SELECT * FROM spare_items WHERE job_id = ?', [c.job.id])
      .map(mapSpareItem)
      .filter((i) => i.isBlocking && !TERMINAL_SPARE_STATES.includes(i.state));
    const approvalsOpen = Number(
      one<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) AS c FROM additional_work WHERE job_id = ? AND state IN ('DRAFT_BY_TECH','PRICED_BY_FM','PENDING_APPROVAL')",
        [c.job.id],
      )?.c ?? 0,
    );

    let stage: JobStage = c.job.stage;
    let blockers = recalcSpareBlockers(ctx.db, c.job);
    if (remaining === 0) {
      releaseBay(ctx.db, c.job.id, 'all tasks complete');
      if (sparesOpen.length === 0 && approvalsOpen === 0) {
        stage = 'READY_FOR_FQI';
        blockers = blockers.filter((b) => !b.startsWith('WAITING_FOR_SPARE'));
      }
    }

    const next = saveJob(ctx.db, c.job, { stage, blockers });
    if (stage === 'READY_FOR_FQI') {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'FQI_INSPECTOR',
        channel: 'IN_APP',
        templateKey: 'READY_FOR_FQI',
        title: 'Job ready for quality check',
        body: `${next.registrationNo} finished every task. Start the inspection when it reaches the QC bay.`,
      });
    }
    return finish(c, 'completeTask', next, {
      audit: { operationId, actualMinutes: totalMinutes, stage },
      outbox: [{ operation: 'saveLabourEvent', payload: { jobCardNo: next.jobCardNo, operationId, event: 'COMPLETE', minutes: totalMinutes } }],
    });
  });
}

export function startFqi(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'READY_FOR_FQI') {
      throw new WorkflowError('INVALID_TRANSITION', `startFqi is not allowed from ${c.job.stage}`);
    }
    const cycles = Number(
      one<{ c: number }>(ctx.db, 'SELECT COUNT(*) AS c FROM inspection_cycles WHERE job_id = ?', [c.job.id])?.c ?? 0,
    );
    const checklist = chooseChecklist(ctx.db, c.job.jobType, c.job.model);
    run(
      ctx.db,
      `INSERT INTO inspection_cycles
        (id, job_id, cycle_number, checklist_version_id, checklist_name, answers, general_remarks, started_at, inspector_user_id)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        newId('insp'),
        c.job.id,
        cycles + 1,
        checklist.id,
        checklist.name,
        JSON.stringify(checklist.items.map((i) => ({ itemId: i.id, result: 'NA', photoIds: [] }))),
        '',
        nowIso(),
        ctx.session?.userId ?? 'system',
      ],
    );
    const next = saveJob(ctx.db, c.job, { stage: 'FQI_IN_PROGRESS' });
    return finish(c, 'startFqi', next, {
      outbox: [{ operation: 'saveQcResult', payload: { jobCardNo: next.jobCardNo, status: 'FQI_STARTED' } }],
    });
  });
}

export function passFqi(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'FQI_IN_PROGRESS') {
      throw new WorkflowError('INVALID_TRANSITION', `passFqi is not allowed from ${c.job.stage}`);
    }
    const cycle = latestCycle(ctx.db, c.job.id);
    if (!cycle) throw new WorkflowError('NO_INSPECTION', 'Start an inspection before passing it');
    const answers = jsonParse<any[]>(cycle.answers, []);
    const unresolved = answers.filter((a) => a.result === 'NA');
    if (unresolved.length > 0) {
      throw new WorkflowError('CHECKLIST_INCOMPLETE', `${unresolved.length} checklist item(s) still need a result`);
    }
    const failed = answers.filter((a) => a.result === 'FAIL');
    if (failed.length > 0) {
      throw new WorkflowError('CHECKLIST_FAILED', 'Reject the job instead of passing it while items fail');
    }
    // A tick with no evidence is not a check. Every item the inspector actually
    // inspected has to carry the photo they took of it.
    const unevidenced = answers.filter((a) => {
      const photoIds = Array.isArray(a.photoIds) ? a.photoIds.filter(Boolean) : [];
      return photoIds.length === 0;
    });
    if (unevidenced.length > 0) {
      throw new WorkflowError(
        'CHECK_PHOTO_REQUIRED',
        `${unevidenced.length} checked item(s) have no photo. Capture a photo of each thing you checked.`,
        { itemIds: unevidenced.map((a) => a.itemId) },
      );
    }
    const settings = loadSettingsFor(ctx.db, c.job.centreId);
    if (requiresTestRide(ctx.db, c.job)) {
      const ride = one(ctx.db, 'SELECT id FROM test_rides WHERE job_id = ? AND inspection_cycle_id = ?', [
        c.job.id,
        cycle.id,
      ]);
      if (!ride) throw new WorkflowError('TEST_RIDE_REQUIRED', 'A test ride with OUT and IN km is required');
    }

    run(ctx.db, "UPDATE inspection_cycles SET completed_at = ?, outcome = 'PASSED' WHERE id = ?", [nowIso(), cycle.id]);

    const needsPostWash = WASH_RULES[c.job.jobType].postWash;
    const stage: JobStage = needsPostWash ? 'POST_WASH' : 'READY_FOR_DELIVERY';
    if (needsPostWash) {
      run(ctx.db, 'INSERT INTO wash_records (id, job_id, kind) VALUES (?,?,?)', [newId('wash'), c.job.id, 'POST_WASH']);
    }
    const next = saveJob(ctx.db, c.job, {
      stage,
      fqiPassedAt: nowIso(),
      readyForDeliveryAt: needsPostWash ? null : nowIso(),
      flags: removeFlag(c.job, 'HEALTH_CARD_MISSING'),
    });
    void settings;
    if (needsPostWash) {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'WASHING_SUPERVISOR',
        channel: 'IN_APP',
        templateKey: 'POST_WASH_ARRIVAL',
        title: 'Passed QC, needs post-wash',
        body: `${next.registrationNo} passed inspection. Give it a post-wash before delivery.`,
      });
    } else {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'SC',
        recipientUserId: next.ownerScUserId,
        channel: 'IN_APP',
        templateKey: 'READY_FOR_DELIVERY',
        title: 'Passed QC, ready for delivery',
        body: `${next.registrationNo} passed inspection. Call the customer for delivery.`,
      });
    }
    return finish(c, 'passFqi', next, {
      outbox: [{ operation: 'saveQcResult', payload: { jobCardNo: next.jobCardNo, status: 'FQI_PASSED' } }],
    });
  });
}

export function rejectFqi(ctx: CommandContext): TransitionResult {
  if (!ctx.reason) throw new WorkflowError('REASON_REQUIRED', 'A rejection reason is required');
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'FQI_IN_PROGRESS') {
      throw new WorkflowError('INVALID_TRANSITION', `rejectFqi is not allowed from ${c.job.stage}`);
    }
    const cycle = latestCycle(ctx.db, c.job.id);
    if (!cycle) throw new WorkflowError('NO_INSPECTION', 'Start an inspection before rejecting it');
    run(
      ctx.db,
      "UPDATE inspection_cycles SET completed_at = ?, outcome = 'REJECTED', rejected_reason = ? WHERE id = ?",
      [nowIso(), ctx.reason, cycle.id],
    );

    // Add a rework operation for the original technician (BUILD_SPEC §2).
    const opId = newId('jobop');
    run(
      ctx.db,
      `INSERT INTO job_operations
        (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
         frt_earned_minutes, status, recommendation_source, sequence, rework)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        opId,
        c.job.id,
        'op-fqi-rework',
        'QC-REW',
        `FQI rework: ${ctx.reason}`,
        loadSettingsFor(ctx.db, c.job.centreId).reworkEstimateMinutes,
        'GENERAL',
        'BASIC',
        0,
        'NOT_STARTED',
        'FQI_REWORK',
        99,
        1,
      ],
    );

    const techAvailable = c.job.assignedTechnicianId
      ? one<Record<string, any>>(
          ctx.db,
          `SELECT a.* FROM attendance_logs a WHERE a.user_id = ? ORDER BY a.check_in_at DESC LIMIT 1`,
          [c.job.assignedTechnicianId],
        )
      : null;
    const unavailable = !isOnShiftToday(techAvailable);

    // Failing QC hands the bike to somebody who can actually fix it. The
    // requested technician wins; otherwise the original one keeps it; otherwise
    // the best available match is picked here rather than leaving the bike parked
    // until a manager notices.
    const requestedTech = (ctx.payload?.technicianId as string | undefined) ?? null;
    const reworkTech = requestedTech ?? (unavailable ? bestAvailableTechnician(ctx, c.job) : c.job.assignedTechnicianId);
    const reassigned = Boolean(reworkTech && reworkTech !== c.job.assignedTechnicianId);
    // A rework needs a bay to be worked in, so one is reserved up front.
    const reworkBayId = reworkTech ? claimServiceBayFor(ctx, c.job, c.job.assignedBayId) : null;

    const flags: JobFlag[] = reworkTech
      ? removeFlag(c.job, 'TECHNICIAN_UNAVAILABLE', 'MANUAL_CONFIRMATION_NEEDED')
      : addFlags(c.job, 'TECHNICIAN_UNAVAILABLE', 'MANUAL_CONFIRMATION_NEEDED');

    const next = saveJob(ctx.db, c.job, {
      stage: 'FQI_REWORK',
      assignedTechnicianId: reworkTech ?? c.job.assignedTechnicianId,
      assignedBayId: reworkBayId ?? (reworkTech ? c.job.assignedBayId : null),
      flags,
    });

    // The floor manager always hears about a QC failure, and so does the person
    // who now has to do the rework.
    notify(ctx.db, {
      centreId: next.centreId,
      jobId: next.id,
      recipientRole: 'FLOOR_MANAGER',
      channel: 'IN_APP',
      templateKey: 'REWORK_RAISED',
      title: 'QC failed, rework raised',
      body: reworkTech
        ? `${next.registrationNo} failed QC: ${ctx.reason}. Rework ${reassigned ? 'reassigned' : 'queued'}${reworkBayId ? ' with a bay reserved' : ''}.`
        : `${next.registrationNo} failed QC: ${ctx.reason}. No technician is available, assign the rework manually.`,
    });
    if (reworkTech) {
      notify(ctx.db, {
        centreId: next.centreId,
        jobId: next.id,
        recipientRole: 'TECHNICIAN',
        recipientUserId: reworkTech,
        channel: 'IN_APP',
        templateKey: 'REWORK_ASSIGNED',
        title: 'Rework assigned',
        body: `${next.registrationNo} failed quality check: ${ctx.reason}. Fix it and finish the tasks again.`,
      });
    }

    return finish(c, 'rejectFqi', next, {
      audit: {
        cycleId: cycle.id,
        reworkOperationId: opId,
        technicianUnavailable: unavailable,
        reworkTechnicianId: reworkTech,
        reassigned,
        reworkBayId,
      },
      outbox: [{ operation: 'saveQcResult', payload: { jobCardNo: next.jobCardNo, status: 'FQI_REJECTED', reason: ctx.reason } }],
    });
  });
}

/** Closest checked-in technician who can take a GENERAL rework. */
function bestAvailableTechnician(ctx: CommandContext, job: Job): string | null {
  const rows = all<Record<string, any>>(
    ctx.db,
    `SELECT u.id, u.name, t.skills, a.check_in_at, a.check_out_at, a.available
       FROM users u
       JOIN technician_profiles t ON t.user_id = u.id
       LEFT JOIN attendance_logs a ON a.id = (
         SELECT id FROM attendance_logs WHERE user_id = u.id ORDER BY created_at DESC LIMIT 1
       )
      WHERE u.centre_id = ? AND u.role = 'TECHNICIAN' AND u.active = 1
        AND u.id != ?`,
    [job.centreId, job.assignedTechnicianId ?? ''],
  );
  const present = rows.filter((r) => isOnShiftToday(r) && Number(r.available) === 1);
  if (present.length === 0) return null;
  const load = (userId: string) =>
    Number(
      one<{ c: number }>(
        ctx.db,
        "SELECT COUNT(*) AS c FROM jobs WHERE assigned_technician_id = ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK')",
        [userId],
      )?.c ?? 0,
    );
  present.sort((a, b) => {
    const la = load(String(a.id));
    const lb = load(String(b.id));
    if (la !== lb) return la - lb;
    return String(a.name).localeCompare(String(b.name));
  });
  return String(present[0]!.id);
}

/** Reserves a service bay for a rework, preferring the bay the job already has. */
function claimServiceBayFor(ctx: CommandContext, job: Job, existingBayId: string | null): string | null {
  if (existingBayId) {
    const live = one<Record<string, any>>(
      ctx.db,
      'SELECT * FROM bay_reservations WHERE bay_id = ? AND released_at IS NULL AND job_id != ?',
      [existingBayId, job.id],
    );
    if (!live) {
      const mine = one<Record<string, any>>(
        ctx.db,
        'SELECT * FROM bay_reservations WHERE job_id = ? AND released_at IS NULL',
        [job.id],
      );
      if (!mine) {
        run(ctx.db, 'INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at) VALUES (?,?,?,?,?)', [
          newId('bayres'),
          existingBayId,
          job.id,
          job.centreId,
          nowIso(),
        ]);
      }
      run(ctx.db, "UPDATE bays SET status = 'RESERVED' WHERE id = ?", [existingBayId]);
      return existingBayId;
    }
  }
  const free = one<Record<string, any>>(
    ctx.db,
    `SELECT * FROM bays b WHERE b.centre_id = ? AND b.capability != 'WASH' AND b.status != 'BLOCKED'
       AND NOT EXISTS (SELECT 1 FROM bay_reservations r WHERE r.bay_id = b.id AND r.released_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.assigned_bay_id = b.id AND j.stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK'))
     ORDER BY b.code LIMIT 1`,
    [job.centreId],
  );
  if (!free) return null;
  run(ctx.db, 'INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at) VALUES (?,?,?,?,?)', [
    newId('bayres'),
    free.id,
    job.id,
    job.centreId,
    nowIso(),
  ]);
  run(ctx.db, "UPDATE bays SET status = 'RESERVED' WHERE id = ?", [free.id]);
  return String(free.id);
}

export function startPostWash(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'POST_WASH') {
      throw new WorkflowError('INVALID_TRANSITION', `startPostWash is not allowed from ${c.job.stage}`);
    }
    const running = one<Record<string, any>>(
      ctx.db,
      "SELECT * FROM wash_records WHERE job_id = ? AND kind = 'POST_WASH' AND started_at IS NOT NULL AND completed_at IS NULL ORDER BY rowid DESC LIMIT 1",
      [c.job.id],
    );
    if (running) return { job: c.job };
    const washBayId = claimWashBay(ctx, c.job);
    if (!washBayId) {
      throw new WorkflowError('WASH_BAY_BUSY', 'Every wash bay is occupied. Free one or skip the wash.');
    }
    run(
      ctx.db,
      "UPDATE wash_records SET started_at = ?, before_photo_id = COALESCE(?, before_photo_id), supervisor_user_id = ? WHERE job_id = ? AND kind = 'POST_WASH' AND completed_at IS NULL",
      [nowIso(), (ctx.payload?.beforePhotoId as string | undefined) ?? null, ctx.session?.userId ?? null, c.job.id],
    );
    const next = saveJob(ctx.db, c.job, { stage: 'POST_WASH', assignedBayId: washBayId });
    return finish(c, 'startPostWash', next, {
      audit: { washBayId },
    });
  });
}

export function completePostWash(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'POST_WASH') {
      throw new WorkflowError('INVALID_TRANSITION', `completePostWash is not allowed from ${c.job.stage}`);
    }
    const record = one<Record<string, any>>(
      ctx.db,
      "SELECT * FROM wash_records WHERE job_id = ? AND kind = 'POST_WASH' ORDER BY rowid DESC LIMIT 1",
      [c.job.id],
    );
    if (!record?.started_at) throw new WorkflowError('WASH_NOT_STARTED', 'Start the post-wash before completing it');
    const photoId = (ctx.payload?.afterPhotoId as string | undefined) ?? null;
    if (!photoId && !record.after_photo_id) {
      throw new WorkflowError('PHOTO_REQUIRED', 'An after-wash photo is required');
    }
    run(ctx.db, 'UPDATE wash_records SET completed_at = ?, after_photo_id = ? WHERE id = ?', [
      nowIso(),
      photoId ?? record.after_photo_id,
      record.id,
    ]);
    releaseBay(ctx.db, c.job.id, 'post-wash complete');
    const next = saveJob(ctx.db, c.job, {
      stage: 'READY_FOR_DELIVERY',
      assignedBayId: null,
      readyForDeliveryAt: nowIso(),
    });
    notify(ctx.db, {
      centreId: next.centreId,
      jobId: next.id,
      recipientRole: 'SC',
      recipientUserId: next.ownerScUserId,
      channel: 'IN_APP',
      templateKey: 'READY_FOR_DELIVERY',
      title: 'Ready for delivery',
      body: `${next.registrationNo} finished post-wash. Call the customer for delivery.`,
    });
    return finish(c, 'completePostWash', next, {
      outbox: [{ operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: 'READY_FOR_DELIVERY' } }],
    });
  });
}

export function closureConfirmed(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'READY_FOR_DELIVERY') {
      throw new WorkflowError('INVALID_TRANSITION', `closureConfirmed is not allowed from ${c.job.stage}`);
    }
    const pass = one<Record<string, any>>(
      ctx.db,
      'SELECT * FROM gate_passes WHERE job_id = ? AND used_at IS NULL AND revoked_at IS NULL ORDER BY issued_at DESC LIMIT 1',
      [c.job.id],
    );
    if (!pass) throw new WorkflowError('GATEPASS_REQUIRED', 'Issue a gate pass before moving to handover');
    const next = saveJob(ctx.db, c.job, { stage: 'READY_FOR_HANDOVER' });
    return finish(c, 'closureConfirmed', next);
  });
}

export function handOver(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'READY_FOR_HANDOVER') {
      throw new WorkflowError('INVALID_TRANSITION', `handOver is not allowed from ${c.job.stage}`);
    }
    const pass = one<Record<string, any>>(
      ctx.db,
      'SELECT * FROM gate_passes WHERE job_id = ? AND used_at IS NULL AND revoked_at IS NULL ORDER BY issued_at DESC LIMIT 1',
      [c.job.id],
    );
    if (!pass) throw new WorkflowError('GATEPASS_REQUIRED', 'No active gate pass for this job');
    if (ctx.payload?.gatePassCode && String(ctx.payload.gatePassCode) !== String(pass.code)) {
      throw new WorkflowError('GATEPASS_MISMATCH', 'The scanned gate pass does not match this job');
    }
    run(ctx.db, 'UPDATE gate_passes SET used_at = ? WHERE id = ?', [nowIso(), pass.id]);
    const next = saveJob(ctx.db, c.job, {
      stage: 'CLOSED',
      closedAt: nowIso(),
      blockers: [],
      flags: c.job.flags.filter((f) => !['DELAYED', 'SYNC_PENDING', 'SYNC_FAILED'].includes(f)),
    });
    return finish(c, 'handOver', next, {
      outbox: [
        { operation: 'closeJobCard', payload: { jobCardNo: next.jobCardNo } },
        { operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: 'DELIVERED' } },
      ],
    });
  });
}

/** M1-M6 path: appPayments OFF (BUILD_SPEC §2). */
export function handOverWithoutAppPass(ctx: CommandContext): TransitionResult {
  if (!ctx.reason) throw new WorkflowError('REASON_REQUIRED', 'Record how the settlement was confirmed');
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (c.job.stage !== 'READY_FOR_DELIVERY') {
      throw new WorkflowError('INVALID_TRANSITION', `handOverWithoutAppPass is not allowed from ${c.job.stage}`);
    }
    const next = saveJob(ctx.db, c.job, {
      stage: 'CLOSED',
      closedAt: nowIso(),
      blockers: [],
    });
    return finish(c, 'handOverWithoutAppPass', next, {
      audit: { settlementNote: ctx.reason },
      outbox: [{ operation: 'closeJobCard', payload: { jobCardNo: next.jobCardNo } }],
    });
  });
}

export function msdCancelled(ctx: CommandContext): TransitionResult {
  return transaction(ctx.db, () => {
    const c = begin(ctx);
    if (['CLOSED', 'CANCELLED'].includes(c.job.stage)) {
      throw new WorkflowError('INVALID_TRANSITION', 'Job is already final');
    }
    releaseBay(ctx.db, c.job.id, 'MSD cancelled');
    run(
      ctx.db,
      "UPDATE job_operations SET status = 'PAUSED' WHERE job_id = ? AND status = 'ACTIVE'",
      [c.job.id],
    );
    const next = saveJob(ctx.db, c.job, {
      stage: 'CANCELLED',
      cancelledAt: nowIso(),
      blockers: [],
      flags: addFlag(c.job, 'REVIEW_REQUIRED'),
    });
    return finish(c, 'msdCancelled', next, {
      outbox: [{ operation: 'saveStatus', payload: { jobCardNo: next.jobCardNo, status: 'CANCELLED' } }],
    });
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function releaseBay(db: DatabaseSync, jobId: string, reason: string): void {
  const live = one<Record<string, any>>(
    db,
    'SELECT * FROM bay_reservations WHERE job_id = ? AND released_at IS NULL',
    [jobId],
  );
  if (!live) return;
  run(db, 'UPDATE bay_reservations SET released_at = ?, release_reason = ? WHERE id = ?', [
    nowIso(),
    reason,
    live.id,
  ]);
  const others = one<Record<string, any>>(
    db,
    'SELECT id FROM bay_reservations WHERE bay_id = ? AND released_at IS NULL',
    [live.bay_id],
  );
  if (!others) run(db, "UPDATE bays SET status = 'FREE' WHERE id = ?", [live.bay_id]);
  run(db, 'UPDATE jobs SET assigned_bay_id = NULL WHERE id = ?', [jobId]);
}

function latestCycle(db: DatabaseSync, jobId: string): Record<string, any> | null {
  return one(db, 'SELECT * FROM inspection_cycles WHERE job_id = ? ORDER BY cycle_number DESC LIMIT 1', [jobId]);
}

export function requiresTestRide(db: DatabaseSync, job: Job): boolean {
  if (MANDATORY_TEST_RIDE_JOB_TYPES.includes(job.jobType)) return true;
  const voc = one<Record<string, any>>(db, 'SELECT complaints FROM voc_records WHERE job_id = ?', [job.id]);
  const complaints = jsonParse<string[]>(voc?.complaints, []);
  return complaints.some((c) =>
    MANDATORY_TEST_RIDE_COMPLAINTS.some((m) => c.toLowerCase().includes(m.toLowerCase())),
  );
}

function chooseChecklist(
  _db: DatabaseSync,
  jobType: string,
  model: string,
): { id: string; name: string; items: ChecklistItemDef[] } {
  const modelMatch = CHECKLIST_VERSIONS.find(
    (c) => c.model === model && (c.jobType === jobType || c.jobType === 'ANY'),
  );
  const typeMatch = CHECKLIST_VERSIONS.find((c) => c.jobType === jobType && c.model === 'ANY');
  const fallback = CHECKLIST_VERSIONS.find((c) => c.jobType === 'ANY' && c.model === 'ANY');
  const chosen = modelMatch ?? typeMatch ?? fallback;
  if (!chosen) throw new WorkflowError('NO_CHECKLIST', 'No FQI checklist is configured');
  return { id: chosen.id, name: chosen.name, items: chosen.items };
}

function loadSettingsFor(db: DatabaseSync, centreId: string): CentreSettings {
  const row = one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [centreId]);
  const parsed = jsonParse<Partial<CentreSettings>>(row?.payload, {});
  return { ...DEFAULT_SETTINGS, ...parsed };
}

let msdInstance: MsdAdapter | null = null;
let msdInstanceDb: DatabaseSync | null = null;

/** The workflow engine writes invoice lines through the MSD adapter. */
function msdAdapterFor(db: DatabaseSync): MsdAdapter {
  if (!msdInstance || msdInstanceDb !== db) {
    msdInstance = new MsdAdapter(db);
    msdInstanceDb = db;
  }
  return msdInstance;
}

export { loadInvoice };
