/**
 * PDT service: builds the pdt-v1 snapshot from the database, stores versions,
 * and enforces the committed-PDT rule (D4).
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  INSURANCE_CATEGORIES,
  JOB_TYPE_OPERATIONS,
  OPERATION_BY_ID,
  WASH_RULES,
  type CentreSettings,
  type Job,
  type JobBlocker,
  type PdtResult,
  type PdtVersionRecord,
  type SessionUser,
} from '@workshop/shared';
import { all, jsonParse, one, run, transaction } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { isOnShiftToday, mapJob, mapJobOperation, mapPdtVersion, mapSpareItem } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import {
  historyFactorFor,
  runPdt,
  type PdtDependencyInput,
  type PdtOperationInput,
  type PdtTechnicianInput,
} from '../engines/pdt.ts';
import { requiresTestRide } from '../engines/workflow.ts';
import { notify, writeAudit } from '../engines/events.ts';
import { renderTemplate } from '../adapters/speech-message-adapter.ts';
import { bayAvailability, serviceBaysByLeastTimeLeft } from './bay-service.ts';

function loadSettings(db: DatabaseSync, centreId: string): CentreSettings {
  const row = one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [centreId]);
  const parsed = jsonParse<Partial<CentreSettings>>(row?.payload, {});
  return { ...DEFAULT_SETTINGS, ...parsed };
}

export interface PartAvailability {
  /** True when the free stock on hand covers this line right now. */
  inStock: boolean;
  /** Calendar instant the part can be fitted from. */
  arrivesAtIso: string | null;
  /** Where the ETA came from, so the SC can defend the promise. */
  source: 'IN_STOCK' | 'PART_ETA' | 'PURCHASE_ORDER' | 'PROCUREMENT_LEAD_TIME';
  freeQty: number;
  partNumber: string | null;
}

/**
 * Live availability for one spare line: shelf stock net of reservations first,
 * then an open SAP purchase order, then the quote's own ETA, then the standard
 * procurement lead time. PDT must never promise a time that ignores this.
 */
export function partAvailability(
  db: DatabaseSync,
  partNumber: string | undefined,
  quantity: number,
  quotedEtaIso?: string | null,
): PartAvailability {
  const fallbackLeadDays = 2;
  if (!partNumber) {
    return {
      inStock: false,
      arrivesAtIso: quotedEtaIso ?? new Date(Date.now() + fallbackLeadDays * 86_400_000).toISOString(),
      source: quotedEtaIso ? 'PART_ETA' : 'PROCUREMENT_LEAD_TIME',
      freeQty: 0,
      partNumber: null,
    };
  }
  const part = one<Record<string, any>>(db, 'SELECT * FROM sap_parts WHERE part_number = ?', [partNumber.trim().toUpperCase()]);
  const freeQty = part ? Number(part.stock_qty ?? 0) - Number(part.reserved_qty ?? 0) : 0;
  if (part && freeQty >= quantity) {
    return { inStock: true, arrivesAtIso: null, source: 'IN_STOCK', freeQty: Math.max(0, freeQty), partNumber };
  }
  const po = one<Record<string, any>>(
    db,
    `SELECT expected_delivery_at FROM sap_purchase_orders
      WHERE upper(part_number) = ? AND status NOT IN ('RECEIVED','CANCELLED')
      ORDER BY expected_delivery_at ASC LIMIT 1`,
    [partNumber.trim().toUpperCase()],
  );
  if (po?.expected_delivery_at) {
    return {
      inStock: false,
      arrivesAtIso: String(po.expected_delivery_at),
      source: 'PURCHASE_ORDER',
      freeQty: Math.max(0, freeQty),
      partNumber,
    };
  }
  if (quotedEtaIso) {
    return { inStock: false, arrivesAtIso: quotedEtaIso, source: 'PART_ETA', freeQty: Math.max(0, freeQty), partNumber };
  }
  return {
    inStock: false,
    arrivesAtIso: new Date(Date.now() + fallbackLeadDays * 86_400_000).toISOString(),
    source: 'PROCUREMENT_LEAD_TIME',
    freeQty: Math.max(0, freeQty),
    partNumber,
  };
}

function historyFactor(db: DatabaseSync, centreId: string, operationId: string, frtMinutes: number, minSamples: number): number {
  const rows = all<{ actual_minutes: number }>(
    db,
    'SELECT actual_minutes FROM labour_history WHERE centre_id = ? AND operation_id = ? AND clean_sample = 1',
    [centreId, operationId],
  );
  return historyFactorFor(
    rows.map((r) => Number(r.actual_minutes)),
    frtMinutes,
    minSamples,
  );
}

function technicianQueue(
  db: DatabaseSync,
  centreId: string,
  settings: CentreSettings,
): (PdtTechnicianInput & { available: boolean })[] {
  const techs = all<Record<string, any>>(
    db,
    `SELECT u.id, u.name, t.skills FROM users u JOIN technician_profiles t ON t.user_id = u.id
      WHERE u.centre_id = ? AND u.role = 'TECHNICIAN' AND u.active = 1`,
    [centreId],
  );
  return techs.map((t) => {
    const attendance = one<Record<string, any>>(
      db,
      'SELECT * FROM attendance_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
      [t.id],
    );
    const openJobs = all<Record<string, any>>(
      db,
      "SELECT * FROM jobs WHERE assigned_technician_id = ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK')",
      [t.id],
    );
    let openWork = 0;
    let active = 0;
    for (const job of openJobs) {
      const ops = all<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ?', [job.id]).map(
        mapJobOperation,
      );
      for (const op of ops) {
        if (op.status === 'COMPLETED') continue;
        openWork += op.frtMinutes;
        if (op.status === 'ACTIVE') active += op.frtMinutes;
      }
    }
    const available = isOnShiftToday(attendance) && Number(attendance?.available) === 1;
    void settings;
    return {
      technicianId: String(t.id),
      name: String(t.name),
      skills: jsonParse(t.skills, []),
      availableFromIso: nowIso(),
      openWorkMinutes: openWork,
      openJobCount: openJobs.length,
      activeJobMinutes: active,
      available,
    };
  });
}

function dependenciesFor(db: DatabaseSync, job: Job, settings: CentreSettings): PdtDependencyInput[] {
  const deps: PdtDependencyInput[] = [];

  // Insurance survey holds an accidental repair before any work can start
  // (CSV row 33). The survey turnaround is a centre setting; once the surveyor
  // approves, the dependency disappears and the recommendation tightens.
  if (INSURANCE_CATEGORIES.includes(job.customerCategory) && !job.insuranceApprovedAt) {
    deps.push({
      kind: 'INSURANCE_APPROVAL',
      resolvesAtIso: new Date(Date.now() + settings.insuranceApprovalMinutes * 60_000).toISOString(),
      needsFittingMinutes: 0,
      label: 'Insurance survey approval',
    });
  }

  const items = all<Record<string, any>>(db, 'SELECT * FROM spare_items WHERE job_id = ?', [job.id]).map(mapSpareItem);
  const nowMs = Date.now();

  for (const item of items) {
    if (['REJECTED', 'PICKED_UP', 'CANCELLED', 'RETURNED'].includes(item.state)) continue;

    // Availability is a SAP fact, not a property of the request. A part counted
    // as "in stock" at quoting time can be gone by the time the job is ready, so
    // every open item is re-checked against the live material master.
    const availability = partAvailability(db, item.partNumber, item.quantity, item.etaIso);

    if (!['APPROVED', 'ALLOCATED', 'ISSUE_PENDING'].includes(item.state)) {
      if (item.state === 'QUOTED' || item.state === 'STRUCTURED' || item.state === 'REQUESTED') {
        deps.push({
          kind: 'CUSTOMER_APPROVAL',
          resolvesAtIso: new Date(nowMs + settings.approvalTurnaroundMinutes * 60_000).toISOString(),
          needsFittingMinutes: settings.fittingDefaultMinutes,
          label: `Customer approval: ${item.description}`,
        });
      }
      // Even a part awaiting approval is a wait: if it is not on the shelf the
      // procurement delay runs alongside the approval, not after it.
      if (!availability.inStock) {
        deps.push({
          kind: 'SPARE_ETA',
          resolvesAtIso: availability.arrivesAtIso,
          needsFittingMinutes: settings.fittingDefaultMinutes,
          label: `Part on order: ${item.partNumber ?? item.description}`,
        });
      }
      continue;
    }

    // Approved and beyond: the only real question left is whether it is here.
    deps.push({
      kind: 'SPARE_ETA',
      // An in-stock part resolves now. Leaving this null was marking every
      // healthy approved part as "no confirmed time", which forced the whole
      // recommendation to PROVISIONAL for no reason.
      resolvesAtIso: availability.inStock ? new Date(nowMs).toISOString() : availability.arrivesAtIso,
      needsFittingMinutes: settings.fittingDefaultMinutes,
      label: availability.inStock
        ? `Part in stock: ${item.partNumber ?? item.description}`
        : `Part on order: ${item.partNumber ?? item.description}`,
    });
  }

  const pendingWork = all<Record<string, any>>(
    db,
    "SELECT * FROM additional_work WHERE job_id = ? AND state IN ('DRAFT_BY_TECH','PRICED_BY_FM','PENDING_APPROVAL')",
    [job.id],
  );
  for (const work of pendingWork) {
    deps.push({
      kind: 'CUSTOMER_APPROVAL',
      resolvesAtIso: new Date(Date.now() + settings.approvalTurnaroundMinutes * 60_000).toISOString(),
      needsFittingMinutes: Number(work.labour_minutes ?? 0),
      label: `Additional work approval: ${work.description}`,
    });
  }
  return deps;
}

export function computePdt(db: DatabaseSync, jobId: string): PdtResult & { job: Job } {
  const jobRow = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!jobRow) throw new Error(`Job ${jobId} not found`);
  const job = mapJob(jobRow);
  const settings = loadSettings(db, job.centreId);

  const ops = all<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ? ORDER BY sequence', [jobId]).map(
    mapJobOperation,
  );
  const operationInputs: PdtOperationInput[] = ops.map((op) => ({
    operationId: op.operationId,
    description: op.description,
    frtMinutes: op.frtMinutes,
    specialisation: op.specialisation,
    minimumLevel: op.minimumLevel,
    historyFactor: historyFactor(db, job.centreId, op.operationId, op.frtMinutes, settings.historyMinSamples),
    completed: op.status === 'COMPLETED',
    remainingMinutes: op.status === 'COMPLETED' ? 0 : Math.max(1, op.frtMinutes - op.actualMinutes),
  }));

  const technicians = technicianQueue(db, job.centreId, settings).filter((t) => t.available);

  const voc = one<Record<string, any>>(db, 'SELECT complaints FROM voc_records WHERE job_id = ?', [jobId]);
  const complaints = jsonParse<string[]>(voc?.complaints, []);
  const testRideRequired = requiresTestRide(db, job);
  void complaints;

  const washRule = WASH_RULES[job.jobType];
  const preWashDone = Boolean(job.washCompletedAt) || job.stage !== 'PRE_WASH';

  // Blockers relevant to the simulation.
  const blockers: JobBlocker[] = job.blockers.filter((b) => b !== 'WAITING_FOR_BAY');

  // A bay is a real constraint: when every compatible bay is occupied the bike
  // waits, so the promise has to carry that wait instead of assuming a free bay.
  // This job's own bay, when it already has one, is never a wait for itself.
  const candidateBays = serviceBaysByLeastTimeLeft(db, job.centreId, settings, jobId);
  const ownBay = job.assignedBayId
    ? bayAvailability(db, job.centreId, settings, jobId).find((entry) => entry.bay.id === job.assignedBayId)
    : undefined;
  const bayWait = ownBay ?? candidateBays[0];
  const bayFreeAtIso = bayWait && bayWait.remainingMinutes > 0 ? bayWait.freeAtIso : null;

  const result = runPdt({
    centreId: job.centreId,
    jobId,
    jobType: job.jobType,
    priority: job.priority,
    settings,
    nowIso: nowIso(),
    operations: operationInputs,
    technicians,
    dependencies: dependenciesFor(db, job, settings),
    blockers,
    downstream: {
      preWashQueueMinutes: 0,
      postWashQueueMinutes: 0,
      fqiQueueMinutes: 0,
      testRideRequired,
      postWashRequired: washRule.postWash,
      preWashRequired: false,
    },
    bayFreeAtIso,
    bayLabel: bayWait ? bayWait.bay.code : null,
    missingMapping: job.flags.includes('MANUAL_CONFIRMATION_NEEDED')
      ? 'Required skill mapping needs manual confirmation'
      : null,
  });
  void preWashDone;
  return { ...result, job };
}

export function refreshRecommendedPdt(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
): { result: PdtResult; pdtChanged: boolean } {
  return transaction(db, () => {
    const job = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]));
    const computed = computePdt(db, jobId);
    const previousRecommended = job.recommendedPdtIso;

    run(
      db,
      `INSERT INTO pdt_versions (id, job_id, kind, value_iso, status, created_at, created_by_user_id, factors, breakdown, rule_version)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('pdt'),
        jobId,
        'RECOMMENDATION',
        computed.valueIso,
        computed.status,
        nowIso(),
        session?.userId ?? null,
        JSON.stringify(computed.factors),
        JSON.stringify(computed.breakdown),
        computed.ruleVersion,
      ],
    );

    const changed =
      computed.valueIso !== null &&
      previousRecommended !== null &&
      Math.abs(new Date(computed.valueIso).getTime() - new Date(previousRecommended).getTime()) > 5 * 60_000;

    // A new recommendation never overwrites the committed time (D4).
    const flags = new Set(job.flags);
    if (changed && job.committedPdtIso) flags.add('PDT_CHANGED');
    if (computed.status === 'CANNOT_ESTIMATE') flags.add('REVIEW_REQUIRED');

    run(db, 'UPDATE jobs SET recommended_pdt_iso = ?, recommended_pdt_status = ?, flags = ?, updated_at = ? WHERE id = ?', [
      computed.valueIso,
      computed.status,
      JSON.stringify([...flags]),
      nowIso(),
      jobId,
    ]);

    if (changed && job.committedPdtIso && job.ownerScUserId) {      const settings = loadSettings(db, job.centreId);
      const drift = Math.round(
        (new Date(computed.valueIso as string).getTime() - new Date(job.committedPdtIso).getTime()) / 60_000,
      );
      if (Math.abs(drift) > settings.pdtChangeAlertMinutes) {
        notify(db, {
          centreId: job.centreId,
          jobId,
          recipientRole: 'SC',
          recipientUserId: job.ownerScUserId,
          channel: 'IN_APP',
          templateKey: 'PDT_CHANGED',
          title: 'Recommended PDT moved',
          body: `${job.registrationNo}: recommendation moved ${drift > 0 ? 'later' : 'earlier'} by ${Math.abs(drift)} minutes against the commitment.`,
        });
      }
    }

    return { result: computed, pdtChanged: changed };
  });
}

export function commitPdt(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  valueIso: string | null,
  reason?: string,
): PdtVersionRecord {
  return transaction(db, () => {
    const job = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]));
    if (job.committedPdtIso && !reason) {
      throw new Error('The committed PDT must be re-opened with a reason before changing it');
    }
    const previous = one<Record<string, any>>(
      db,
      "SELECT id FROM pdt_versions WHERE job_id = ? AND kind = 'COMMITMENT' ORDER BY created_at DESC LIMIT 1",
      [jobId],
    );
    const id = newId('pdt');
    run(
      db,
      `INSERT INTO pdt_versions (id, job_id, kind, value_iso, status, created_at, created_by_user_id, reason, rule_version, supersedes_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, jobId, 'COMMITMENT', valueIso, valueIso ? 'OK' : 'CANNOT_ESTIMATE', nowIso(), session?.userId ?? null, reason ?? null, 'pdt-v1', previous?.id ?? null],
    );
    run(
      db,
      `UPDATE jobs SET committed_pdt_iso = ?, committed_pdt_pending = 1, flags = ?, updated_at = ? WHERE id = ?`,
      [
        valueIso,
        JSON.stringify(job.flags.filter((f) => f !== 'PDT_CHANGED')),
        nowIso(),
        jobId,
      ],
    );
    writeAudit(db, {
      centreId: job.centreId,
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Service Consultant',
      action: 'commitPdt',
      entity: 'pdt',
      entityId: jobId,
      before: { committedPdt: job.committedPdtIso },
      after: { committedPdt: valueIso },
      reason,
    });
    if (job.customerPhone) {
      notify(db, {
        centreId: job.centreId,
        jobId,
        recipientRole: 'CUSTOMER',
        recipientPhone: job.customerPhone,
        channel: 'SMS',
        templateKey: 'JOB_CARD_CREATED',
        title: 'Delivery time confirmed',
        body: renderTemplate('JOB_CARD_CREATED', {
          jc: job.jobCardNo,
          reg: job.registrationNo,
          pdt: valueIso ? new Date(valueIso).toLocaleString('en-IN') : 'to be confirmed',
        }),
      });
    }
    return mapPdtVersion(one(db, 'SELECT * FROM pdt_versions WHERE id = ?', [id]));
  });
}

export function pdtHistory(db: DatabaseSync, jobId: string): PdtVersionRecord[] {
  return all(db, 'SELECT * FROM pdt_versions WHERE job_id = ? ORDER BY created_at ASC', [jobId]).map(mapPdtVersion);
}

export function loadPdtForJob(db: DatabaseSync, jobId: string): PdtResult | null {
  const row = one<Record<string, any>>(
    db,
    "SELECT * FROM pdt_versions WHERE job_id = ? AND kind = 'RECOMMENDATION' ORDER BY created_at DESC LIMIT 1",
    [jobId],
  );
  if (!row) return null;
  const mapped = mapPdtVersion(row);
  return {
    status: mapped.status,
    valueIso: mapped.valueIso,
    missingItems: [],
    factors: mapped.factors ?? { workload: 0, sparesOrApprovals: 0, complexity: 0, historyFactor: 1 },
    breakdown: mapped.breakdown ?? [],
    ruleVersion: mapped.ruleVersion,
  };
}

export { JOB_TYPE_OPERATIONS, OPERATION_BY_ID };
