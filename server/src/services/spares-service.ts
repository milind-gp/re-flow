/**
 * Spares service (BUILD_SPEC §11, AUD-5).
 * Technician request -> Floor Manager structures -> Parts quotes -> SC approval
 * -> allocation, goods issue (SAP 261) -> pickup -> return (SAP 262 + MSD credit).
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  TERMINAL_SPARE_STATES,
  OPERATION_BY_ID,
  type Job,
  type SessionUser,
  type SpareItem,
  type UnsoldRecommendation,
} from '@workshop/shared';
import { all, jsonParse, one, run, transaction } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { mapJob, mapSpareItem } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import { notify, writeAudit } from '../engines/events.ts';
import { WorkflowError, recalcSpareBlockers, releaseBay } from '../engines/workflow.ts';
import { services } from './container.ts';
import { refreshRecommendedPdt } from './pdt-service.ts';

function jobOrThrow(db: DatabaseSync, jobId: string): Job {
  const row = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!row) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
  return mapJob(row);
}

function guardCentre(job: Job, session: SessionUser | null): void {
  if (!session) return;
  if (session.role === 'PLATFORM_ADMIN') return;
  if (job.centreId !== session.centreId) {
    throw new WorkflowError('CROSS_CENTRE_DENIED', 'This job belongs to another service centre');
  }
}

function syncBlockers(db: DatabaseSync, job: Job): void {
  const blockers = recalcSpareBlockers(db, job);
  run(db, 'UPDATE jobs SET blockers = ?, updated_at = ? WHERE id = ?', [
    JSON.stringify(blockers),
    nowIso(),
    job.id,
  ]);
  advanceIfReadyForFqi(db, job.id);
}

/**
 * A job's work can finish before its parts do: the technician completes every
 * task, then approval or pickup lands later. Nothing was moving those jobs out of
 * In Progress once the last task was already done, so they sat with "0 remaining"
 * forever. This closes that gap from the spares side.
 */
export function advanceIfReadyForFqi(db: DatabaseSync, jobId: string): boolean {
  const row = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!row) return false;
  const stage = String(row.stage);
  if (!['IN_PROGRESS', 'ASSIGNED'].includes(stage)) return false;

  const remainingOps = Number(
    one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM job_operations WHERE job_id = ? AND status != 'COMPLETED'", [
      jobId,
    ])?.c ?? 0,
  );
  // Wait for the work. A job with tasks still open is not ready for inspection.
  if (remainingOps > 0) return false;

  const openParts = Number(
    one<{ c: number }>(
      db,
      `SELECT COUNT(*) AS c FROM spare_items WHERE job_id = ?
        AND state NOT IN ('PICKED_UP','RETURNED','CANCELLED','REJECTED')`,
      [jobId],
    )?.c ?? 0,
  );
  const openWork = Number(
    one<{ c: number }>(
      db,
      `SELECT COUNT(*) AS c FROM additional_work WHERE job_id = ?
        AND state IN ('DRAFT_BY_TECH','PRICED_BY_FM','PENDING_APPROVAL')`,
      [jobId],
    )?.c ?? 0,
  );
  if (openParts > 0 || openWork > 0) return false;

  const blockers = JSON.parse(String(row.blockers ?? '[]')) as string[];
  releaseBay(db, jobId, 'all tasks complete');
  run(
    db,
    `UPDATE jobs SET stage = 'READY_FOR_FQI', blockers = ?, version = version + 1, updated_at = ? WHERE id = ?`,
    [JSON.stringify(blockers.filter((b) => !b.startsWith('WAITING_FOR_SPARE') && b !== 'WAITING_FOR_BAY')), nowIso(), jobId],
  );
  notify(db, {
    centreId: String(row.centre_id),
    jobId,
    recipientRole: 'FQI_INSPECTOR',
    channel: 'IN_APP',
    templateKey: 'READY_FOR_FQI',
    title: 'Job ready for quality check',
    body: `${row.registration_no} has no open task, part or approval left. Start the inspection.`,
  });
  writeAudit(db, {
    centreId: String(row.centre_id),
    jobId,
    actorLabel: 'System',
    action: 'job.readyForFqi',
    entity: 'job',
    entityId: jobId,
    before: { stage },
    after: { stage: 'READY_FOR_FQI' },
  });
  return true;
}

/**
 * Keeps the timed diagnosis billable when the customer walks away from every
 * repair it uncovered (CSV row 56). The labour line is only added once, is
 * marked as diagnosis in its source ref, and is never voided by a rejection.
 */
export function ensureDiagnosisCharge(db: DatabaseSync, job: Job, actorUserId: string | null): boolean {
  const diagnosis = one<Record<string, any>>(
    db,
    "SELECT * FROM job_operations WHERE job_id = ? AND operation_id = 'op-initial-diag' AND status = 'COMPLETED'",
    [job.id],
  );
  if (!diagnosis) return false;

  const existing = one<{ c: number }>(
    db,
    'SELECT COUNT(*) AS c FROM msd_estimate_lines WHERE job_card_no = ? AND source_ref = ?',
    [job.jobCardNo, 'op:op-initial-diag'],
  );
  if (Number(existing?.c ?? 0) > 0) return false;

  const opDef = OPERATION_BY_ID.get('op-initial-diag');
  const minutes = Number(diagnosis.actual_minutes ?? 0);
  services().msd.addLine({
    jobCardNo: job.jobCardNo,
    kind: 'LABOUR',
    description: `Diagnosis and inspection (${minutes} min recorded)`,
    quantity: 1,
    unitPaise: opDef?.labourRate ?? 35000,
    sourceRef: 'op:op-initial-diag',
    state: 'OPEN',
  });
  writeAudit(db, {
    centreId: job.centreId,
    jobId: job.id,
    actorUserId,
    actorLabel: 'System',
    action: 'diagnosis.charge',
    entity: 'job',
    entityId: job.id,
    after: { minutes, amountPaise: opDef?.labourRate ?? 35000 },
  });
  return true;
}

/** True when no repairable work is left: every spare item ended rejected or cancelled. */
function allRepairWorkDeclined(db: DatabaseSync, jobId: string): boolean {
  const items = all<Record<string, any>>(db, 'SELECT state FROM spare_items WHERE job_id = ?', [jobId]);
  if (items.length > 0 && items.some((i) => !['REJECTED', 'CANCELLED', 'RETURNED'].includes(String(i.state)))) {
    return false;
  }
  const work = all<Record<string, any>>(db, 'SELECT state FROM additional_work WHERE job_id = ?', [jobId]);
  if (work.some((w) => String(w.state) !== 'REJECTED')) return false;
  return items.length > 0 || work.length > 0;
}

/**
 * Archives declined work against the vehicle so the next visit surfaces it
 * (CSV row 75). A duplicate description is refreshed rather than added twice.
 */
export function archiveDeclinedWork(
  db: DatabaseSync,
  job: Job,
  entry: { description: string; partNumber?: string; estimatedAmountPaise?: number; declinedReason?: string },
  actorUserId: string | null,
): void {
  const vehicle = one<Record<string, any>>(db, 'SELECT * FROM vehicles WHERE vin = ?', [job.vin]);
  if (!vehicle) return;
  const current = jsonParse<UnsoldRecommendation[]>(vehicle.unsold_recommendations, []);
  const next = current.filter((rec) => rec.description !== entry.description);
  next.push({
    id: `unsold_${Date.now().toString(36)}`,
    raisedOn: nowIso(),
    description: entry.description,
    partNumber: entry.partNumber,
    estimatedAmount: entry.estimatedAmountPaise ?? 0,
    declinedReason: entry.declinedReason ?? 'Declined at approval',
  });
  run(db, 'UPDATE vehicles SET unsold_recommendations = ? WHERE id = ?', [JSON.stringify(next), vehicle.id]);
  writeAudit(db, {
    centreId: job.centreId,
    jobId: job.id,
    actorUserId,
    actorLabel: 'System',
    action: 'recommendation.archive',
    entity: 'vehicle',
    entityId: String(vehicle.id),
    after: { description: entry.description, partNumber: entry.partNumber ?? null },
  });
}

/**
 * Marks the diagnosis chargeable once every quoted repair is declined and
 * archives each decline for the next visit.
 */
export function closeOutDeclinedWork(db: DatabaseSync, job: Job, actorUserId: string | null): void {
  if (!allRepairWorkDeclined(db, job.id)) return;
  ensureDiagnosisCharge(db, job, actorUserId);
}

export function itemsForJob(db: DatabaseSync, jobId: string): SpareItem[] {
  return all(db, 'SELECT * FROM spare_items WHERE job_id = ? ORDER BY updated_at ASC', [jobId]).map(mapSpareItem);
}

/**
 * Best SAP part for a free-text description. Technicians write "front brake pad
 * set" or "rear tail broken"; the material master knows the numbers. A shortlist
 * of shared words is enough to pick the right line without asking the technician
 * to memorise part codes.
 */
export function matchPartForDescription(db: DatabaseSync, description: string): string | undefined {
  const words = description
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  if (words.length === 0) return undefined;
  const parts = all<Record<string, any>>(db, 'SELECT part_number, description, stock_qty FROM sap_parts');
  let best: { partNumber: string; score: number } | null = null;
  for (const part of parts) {
    const haystack = String(part.description).toLowerCase();
    const score = words.filter((w) => haystack.includes(w)).length;
    if (score === 0) continue;
    // Prefer the closest wording; break a tie by the part that is on the shelf.
    if (
      !best ||
      score > best.score ||
      (score === best.score && Number(part.stock_qty) > 0)
    ) {
      best = { partNumber: String(part.part_number), score };
    }
  }
  return best?.partNumber;
}

export interface DraftPipeline {
  /** Technicians still have to finish the inspection sheet on these jobs. */
  inspectionRequired: PipelineRow[];
  /** Technician drafts the Floor Manager has not priced yet. */
  servicesRequired: PipelineRow[];
  /** Structured spare requests waiting for SAP price, stock and ETA. */
  partsRequired: PipelineRow[];
  /** Quoted items waiting for the customer or SC decision. */
  customerApprovalRequired: PipelineRow[];
}

export interface PipelineRow {
  id: string;
  jobId: string;
  jobCardNo: string;
  registrationNo: string;
  model: string;
  stage: string;
  description: string;
  detail: string;
  minutes: number;
  amountPaise: number;
  state: string;
  raisedAt: string;
  photoCount: number;
  /** Part number when the row is a spare line, so it can be quoted. */
  partNumber?: string | null;
  /** SAP bin as Zone/Rack/Bin, so the floor knows where the part lives. */
  binLocation?: string | null;
  /** Free stock on hand from SAP, null when the row is not a part. */
  stockQty?: number | null;
  minStockLevel?: number | null;
  /** True once SAP has given this line a price. */
  quoted?: boolean;
  /** Set when the row is an additional-work recommendation. */
  kind?: 'PART' | 'SERVICE';
}

/** One-line truth about a structured part: quantity, stock and where it lives. */
function structuredDetail(r: Record<string, any>): string {
  const qty = Number(r.quantity ?? 1);
  if (r.stock_qty === null || r.stock_qty === undefined) {
    return `Qty ${qty} · no SAP part matched yet, quote to pull price and stock`;
  }
  const stock = Number(r.stock_qty);
  const status = stock >= qty ? `${stock} in stock` : 'out of stock';
  return `Qty ${qty} · ${status} · bin ${r.zone_code}/${r.rack_code}/${r.bin_code}`;
}

/**
 * The four draft buckets from the source sheet (CSV rows 58-73). Each role works
 * its own bucket, so an SC never sees an unpriced draft and a technician never
 * sees a price the customer has not accepted.
 */
export function draftPipeline(db: DatabaseSync, centreId: string): DraftPipeline {
  const base = `SELECT j.id AS job_id, j.job_card_no, j.registration_no, j.model, j.stage,
                       aw.id, aw.description, aw.labour_minutes, aw.estimated_cost_paise, aw.state,
                       aw.raised_at, aw.linked_photo_ids, aw.is_labour_only
                  FROM additional_work aw JOIN jobs j ON j.id = aw.job_id
                 WHERE j.centre_id = ?`;
  const toRow = (r: Record<string, any>): PipelineRow => ({
    id: String(r.id ?? r.job_id),
    jobId: String(r.job_id),
    jobCardNo: String(r.job_card_no),
    registrationNo: String(r.registration_no),
    model: String(r.model),
    stage: String(r.stage),
    description: String(r.description),
    detail: r.is_labour_only ? 'Labour only' : 'Labour and parts',
    minutes: Number(r.labour_minutes ?? 0),
    amountPaise: Number(r.estimated_cost_paise ?? 0),
    state: String(r.state),
    raisedAt: String(r.raised_at),
    photoCount: jsonParse<string[]>(r.linked_photo_ids, []).length,
    kind: 'SERVICE' as const,
  });

  const servicesRequired = all<Record<string, any>>(db, `${base} AND aw.state = 'DRAFT_BY_TECH' ORDER BY aw.raised_at`, [
    centreId,
  ]).map(toRow);

  const customerApprovalFromWork = all<Record<string, any>>(
    db,
    `${base} AND aw.state IN ('PRICED_BY_FM','PENDING_APPROVAL') ORDER BY aw.raised_at`,
    [centreId],
  ).map(toRow);

  const partsRequired = all<Record<string, any>>(
    db,
    `SELECT si.id, si.job_id, j.job_card_no, j.registration_no, j.model, j.stage, si.description,
            si.part_number, si.price_per_unit_paise, si.quantity, si.state, si.updated_at, si.linked_photo_ids,
            sp.stock_qty, sp.min_stock_level, sp.zone_code, sp.rack_code, sp.bin_code
       FROM spare_items si JOIN jobs j ON j.id = si.job_id
       LEFT JOIN sap_parts sp ON upper(sp.part_number) = upper(si.part_number)
      WHERE j.centre_id = ? AND si.state = 'STRUCTURED' ORDER BY si.updated_at`,
    [centreId],
  ).map((r) => ({
    id: String(r.id),
    jobId: String(r.job_id),
    jobCardNo: String(r.job_card_no),
    registrationNo: String(r.registration_no),
    model: String(r.model),
    stage: String(r.stage),
    description: String(r.description),
    detail: structuredDetail(r),
    minutes: 0,
    amountPaise: Number(r.price_per_unit_paise ?? 0) * Number(r.quantity ?? 1),
    state: String(r.state),
    raisedAt: String(r.updated_at),
    photoCount: jsonParse<string[]>(r.linked_photo_ids, []).length,
    partNumber: r.part_number ? String(r.part_number) : null,
    binLocation: r.bin_code ? `${r.zone_code}/${r.rack_code}/${r.bin_code}` : null,
    stockQty: r.stock_qty === null || r.stock_qty === undefined ? null : Number(r.stock_qty),
    minStockLevel: r.min_stock_level === null || r.min_stock_level === undefined ? null : Number(r.min_stock_level),
    quoted: Number(r.price_per_unit_paise ?? 0) > 0,
    kind: 'PART' as const,
  }));

  const customerApprovalFromParts = all<Record<string, any>>(
    db,
    `SELECT si.id, si.job_id, j.job_card_no, j.registration_no, j.model, j.stage, si.description,
            si.part_number, si.price_per_unit_paise, si.quantity, si.state, si.updated_at, si.linked_photo_ids,
            sp.stock_qty, sp.min_stock_level, sp.zone_code, sp.rack_code, sp.bin_code
       FROM spare_items si JOIN jobs j ON j.id = si.job_id
       LEFT JOIN sap_parts sp ON upper(sp.part_number) = upper(si.part_number)
      WHERE j.centre_id = ? AND si.state = 'QUOTED' ORDER BY si.updated_at`,
    [centreId],
  ).map((r) => ({
    id: String(r.id),
    jobId: String(r.job_id),
    jobCardNo: String(r.job_card_no),
    registrationNo: String(r.registration_no),
    model: String(r.model),
    stage: String(r.stage),
    description: String(r.description),
    detail: `Qty ${Number(r.quantity ?? 1)} · quoted, awaiting the customer`,
    minutes: 0,
    amountPaise: Number(r.price_per_unit_paise ?? 0) * Number(r.quantity ?? 1),
    state: String(r.state),
    raisedAt: String(r.updated_at),
    photoCount: jsonParse<string[]>(r.linked_photo_ids, []).length,
    partNumber: r.part_number ? String(r.part_number) : null,
    binLocation: r.bin_code ? `${r.zone_code}/${r.rack_code}/${r.bin_code}` : null,
    stockQty: r.stock_qty === null || r.stock_qty === undefined ? null : Number(r.stock_qty),
    minStockLevel: r.min_stock_level === null || r.min_stock_level === undefined ? null : Number(r.min_stock_level),
    quoted: Number(r.price_per_unit_paise ?? 0) > 0,
    kind: 'PART' as const,
  }));

  // A job whose technical inspection sheet is still open needs the technician first.
  const inspectionRequired = all<Record<string, any>>(
    db,
    `SELECT j.id AS job_id, j.job_card_no, j.registration_no, j.model, j.stage, j.updated_at
       FROM jobs j
      WHERE j.centre_id = ? AND j.stage IN ('ASSIGNED','IN_PROGRESS')
        AND NOT EXISTS (
          SELECT 1 FROM technical_inspections ti WHERE ti.job_id = j.id AND ti.completed_at IS NOT NULL
        )
      ORDER BY j.updated_at`,
    [centreId],
  ).map((r) => ({
    id: String(r.job_id),
    jobId: String(r.job_id),
    jobCardNo: String(r.job_card_no),
    registrationNo: String(r.registration_no),
    model: String(r.model),
    stage: String(r.stage),
    description: 'Technical inspection not completed',
    detail: 'The technician has to finish the inspection sheet before services or parts can be quoted',
    minutes: 0,
    amountPaise: 0,
    state: 'INSPECTION_OPEN',
    raisedAt: String(r.updated_at),
    photoCount: 0,
  }));

  return {
    inspectionRequired,
    servicesRequired,
    partsRequired,
    customerApprovalRequired: [...customerApprovalFromWork, ...customerApprovalFromParts].sort((a, b) =>
      a.raisedAt.localeCompare(b.raisedAt),
    ),
  };
}

export function listSpareQueue(db: DatabaseSync, centreId: string): SpareItem[] {
  return all(
    db,
    `SELECT si.* FROM spare_items si JOIN jobs j ON j.id = si.job_id
      WHERE j.centre_id = ? AND si.state NOT IN ('PICKED_UP','RETURNED','CANCELLED','REJECTED')
      ORDER BY si.updated_at DESC`,
    [centreId],
  ).map(mapSpareItem);
}

/** Technician raises a request (form or voice note). One placeholder when voice. */
export function createRequest(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  input: {
    items?: { description: string; partNumber?: string; quantity: number; isBlocking: boolean; linkedPhotoIds?: string[] }[];
    voiceTranscript?: string;
    voiceNote?: string;
    linkedPhotoIds?: string[];
  },
): { requestId: string; items: SpareItem[] } {
  return transaction(db, () => {
    const job = jobOrThrow(db, jobId);
    guardCentre(job, session);

    const requestId = newId('spr');
    run(
      db,
      'INSERT INTO spare_requests (id, job_id, raised_by_user_id, voice_note, voice_transcript, created_at) VALUES (?,?,?,?,?,?)',
      [requestId, jobId, session?.userId ?? 'tech', input.voiceNote ?? null, input.voiceTranscript ?? null, nowIso()],
    );

    const created: SpareItem[] = [];
    const sourceItems = input.items && input.items.length > 0
      ? input.items.map((i) => ({
          ...i,
          state: 'STRUCTURED' as const,
          linkedPhotoIds: i.linkedPhotoIds,
        }))
      : [
          {
            description: input.voiceTranscript
              ? `Voice request: ${input.voiceTranscript.slice(0, 80)}`
              : 'Voice request (needs structuring)',
            partNumber: undefined,
            quantity: 1,
            isBlocking: true,
            state: 'REQUESTED' as const,
            linkedPhotoIds: undefined,
          },
        ];

    for (const item of sourceItems) {
      const id = newId('spi');
      // A technician describes the fault; they do not know part numbers. Resolve
      // the part here so the Parts Manager has something to quote instead of a
      // line that can never be priced.
      const partNumber = item.partNumber ?? matchPartForDescription(db, item.description);
      const part = partNumber ? services().sap.getPart(partNumber) : null;
      run(
        db,
        `INSERT INTO spare_items
          (id, request_id, job_id, state, description, part_number, quantity, is_blocking, linked_photo_ids,
           price_per_unit_paise, stock_status, bin_location, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          requestId,
          jobId,
          item.state,
          item.description,
          partNumber ?? null,
          item.quantity,
          item.isBlocking ? 1 : 0,
          JSON.stringify(item.linkedPhotoIds ?? input.linkedPhotoIds ?? []),
          part?.unitPricePaise ?? null,
          part ? (part.stockQty >= item.quantity ? (part.stockQty <= part.minStockLevel ? 'LOW_STOCK' : 'IN_STOCK') : 'OUT_OF_STOCK') : null,
          part ? `${part.zoneCode}/${part.rackCode}/${part.binCode}` : null,
          nowIso(),
        ],
      );
      created.push(mapSpareItem(one(db, 'SELECT * FROM spare_items WHERE id = ?', [id])));
    }
    const blockers = recalcSpareBlockers(db, job);
    run(db, 'UPDATE jobs SET blockers = ?, updated_at = ? WHERE id = ?', [JSON.stringify(blockers), nowIso(), jobId]);

    notify(db, {
      centreId: job.centreId,
      jobId,
      recipientRole: 'FLOOR_MANAGER',
      channel: 'IN_APP',
      templateKey: 'SPARE_REQUESTED',
      title: 'Spare request raised',
      body: `${job.registrationNo}: ${created.length} item(s) need structuring.`,
    });

    writeAudit(db, {
      centreId: job.centreId,
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Technician',
      action: 'spare.request',
      entity: 'spare_request',
      entityId: requestId,
      after: { items: created.map((i) => ({ id: i.id, description: i.description })) },
    });

    return { requestId, items: created };
  });
}

/** Floor Manager structures a request item. */
export function structureItem(
  db: DatabaseSync,
  session: SessionUser | null,
  itemId: string,
  input: { description: string; partNumber?: string; quantity: number; isBlocking: boolean },
): SpareItem {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    guardCentre(job, session);
    if (input.quantity < 1) throw new WorkflowError('VALIDATION', 'Quantity must be at least 1');
    if (!input.description.trim()) throw new WorkflowError('VALIDATION', 'A description or part number is required');
    // If the floor manager does not know the part number, resolve it from the
    // material master so the Parts Manager can quote without a second round trip.
    const partNumber = input.partNumber?.trim() || matchPartForDescription(db, input.description) || null;
    run(
      db,
      `UPDATE spare_items SET state = 'STRUCTURED', description = ?, part_number = ?, quantity = ?, is_blocking = ?, updated_at = ?
       WHERE id = ?`,
      [input.description, partNumber, input.quantity, input.isBlocking ? 1 : 0, nowIso(), itemId],
    );
    syncBlockers(db, job);
    notify(db, {
      centreId: job.centreId,
      jobId: job.id,
      recipientRole: 'PARTS_MANAGER',
      channel: 'IN_APP',
      templateKey: 'SPARE_STRUCTURED',
      title: 'Spare request ready for quoting',
      body: `${job.registrationNo}: ${input.description} x${input.quantity}`,
    });
    return loadItem(db, itemId);
  });
}

/** Parts Manager quotes from SAP (price, stock, ETA). */
export function quoteItem(db: DatabaseSync, session: SessionUser | null, itemId: string): SpareItem {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    guardCentre(job, session);
    if (!item.partNumber) {
      // Last chance to price a line the technician described in words.
      const guess = matchPartForDescription(db, item.description);
      if (guess) {
        run(db, 'UPDATE spare_items SET part_number = ? WHERE id = ?', [guess, itemId]);
      }
    }
    const priced = loadItem(db, itemId);
    if (!priced.partNumber) {
      throw new WorkflowError('VALIDATION', 'No SAP part matches this description yet. Set a part number before quoting.');
    }

    const { sap } = services();
    const part = sap.getPart(priced.partNumber);
    if (!part) throw new WorkflowError('PART_NOT_FOUND', `Part ${priced.partNumber} is not in the SAP material master`);

    const available = part.stockQty >= priced.quantity;
    const stockStatus = available ? (part.stockQty <= part.minStockLevel ? 'LOW_STOCK' : 'IN_STOCK') : 'OUT_OF_STOCK';
    const eta = available ? null : new Date(Date.now() + 2 * 86_400_000).toISOString();

    run(
      db,
      `UPDATE spare_items SET state = 'QUOTED', price_per_unit_paise = ?, stock_status = ?, eta_iso = ?,
         bin_location = ?, quoted_at = ?, updated_at = ? WHERE id = ?`,
      [
        part.unitPricePaise,
        stockStatus,
        eta,
        `${part.zoneCode}/${part.rackCode}/${part.binCode}`,
        nowIso(),
        nowIso(),
        itemId,
      ],
    );
    syncBlockers(db, job);
    notify(db, {
      centreId: job.centreId,
      jobId: job.id,
      recipientRole: 'SC',
      recipientUserId: job.ownerScUserId,
      channel: 'IN_APP',
      templateKey: 'SPARE_QUOTED',
      title: 'Spare cost and availability ready',
      body: `${item.description}: ₹${(part.unitPricePaise / 100).toFixed(0)} each, ${stockStatus.replace('_', ' ').toLowerCase()}.`,
    });
    return loadItem(db, itemId);
  });
}

/** SC records the customer decision per item. */
export function recordApproval(
  db: DatabaseSync,
  session: SessionUser | null,
  itemId: string,
  input: { approved: boolean; channel: 'PHONE' | 'WHATSAPP' | 'IN_PERSON' | 'SMS'; note?: string },
): SpareItem {
  return applyCustomerDecision(db, session, itemId, input, session?.name ?? 'Service Consultant', true);
}

/**
 * Customer-channel decision (WhatsApp link or the phone simulator). This is NOT
 * an SC action: it carries no staff session and is recorded with the channel the
 * customer used, so the audit trail shows who decided and how.
 */
export function recordCustomerDecision(
  db: DatabaseSync,
  itemId: string,
  input: { approved: boolean; channel: 'WHATSAPP' | 'SMS' | 'IN_PERSON'; note?: string },
): SpareItem {
  return applyCustomerDecision(db, null, itemId, input, 'Customer (self-service link)', false);
}

function applyCustomerDecision(
  db: DatabaseSync,
  session: SessionUser | null,
  itemId: string,
  input: { approved: boolean; channel: 'PHONE' | 'WHATSAPP' | 'IN_PERSON' | 'SMS'; note?: string },
  actorLabel: string,
  guard: boolean,
): SpareItem {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    if (guard) guardCentre(job, session);
    if (item.state !== 'QUOTED') {
      throw new WorkflowError('INVALID_STATE', 'Only a quoted item can be approved or rejected');
    }
    run(
      db,
      `UPDATE spare_items SET state = ?, approved_at = ?, approval_channel = ?, approved_by_sc_id = ?, updated_at = ?
       WHERE id = ?`,
      [input.approved ? 'APPROVED' : 'REJECTED', nowIso(), input.channel, session?.userId ?? null, nowIso(), itemId],
    );
    syncBlockers(db, job);
    if (!input.approved) {
      archiveDeclinedWork(
        db,
        job,
        {
          description: item.description,
          partNumber: item.partNumber,
          estimatedAmountPaise: (item.pricePerUnitPaise ?? 0) * item.quantity,
          declinedReason: input.note ?? `Declined via ${input.channel}`,
        },
        session?.userId ?? null,
      );
    }
    notify(db, {
      centreId: job.centreId,
      jobId: job.id,
      recipientRole: 'PARTS_MANAGER',
      channel: 'IN_APP',
      templateKey: input.approved ? 'SPARE_APPROVED' : 'SPARE_REJECTED',
      title: input.approved ? 'Part approved' : 'Part rejected',
      body: `${item.description} was ${input.approved ? 'approved' : 'rejected'} via ${input.channel}.`,
    });
    const refreshed = refreshRecommendedPdt(db, session, job.id);
    void refreshed;
    if (!input.approved) closeOutDeclinedWork(db, job, session?.userId ?? null);
    writeAudit(db, {
      centreId: job.centreId,
      jobId: job.id,
      actorUserId: session?.userId ?? null,
      actorLabel,
      action: input.approved ? 'spare.approve' : 'spare.reject',
      entity: 'spare_item',
      entityId: itemId,
      after: { channel: input.channel, note: input.note },
    });
    advanceIfReadyForFqi(db, job.id);
    return loadItem(db, itemId);
  });
}

/** Parts Manager allocates the bin and issues the part (SAP 261 + MSD line). */
export function allocateAndIssue(
  db: DatabaseSync,
  session: SessionUser | null,
  itemId: string,
  actorLabel: string,
): { item: SpareItem; autoPoRaised: boolean; sapDocumentNo: string | null } {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    guardCentre(job, session);
    if (item.state !== 'APPROVED') {
      throw new WorkflowError('INVALID_STATE', 'Only an approved item can be allocated and issued');
    }
    if (!item.partNumber) throw new WorkflowError('VALIDATION', 'A part number is required to issue');

    const { sap, msd } = services();
    run(db, "UPDATE spare_items SET state = 'ISSUE_PENDING', updated_at = ? WHERE id = ?", [nowIso(), itemId]);

    const result = sap.issueGoods({
      partNumber: item.partNumber,
      quantity: item.quantity,
      jobId: job.id,
      jobCardNo: job.jobCardNo,
      actorLabel,
    });
    if (result.status !== 'confirmed') {
      // A failed issue call never shows ISSUED (BUILD_SPEC §11).
      run(db, "UPDATE spare_items SET state = 'APPROVED', updated_at = ? WHERE id = ?", [nowIso(), itemId]);
      throw new WorkflowError('SAP_REJECTED', result.detail ?? 'SAP rejected the goods issue');
    }

    const line = msd.addLine({
      jobCardNo: job.jobCardNo,
      kind: 'PART',
      description: item.description,
      quantity: item.quantity,
      unitPaise: item.pricePerUnitPaise ?? 0,
      sourceRef: `spare:${itemId}`,
      state: 'OPEN',
    });
    void line;

    run(
      db,
      `UPDATE spare_items SET state = 'ISSUED', issued_at = ?, sap_document_no = ?, updated_at = ? WHERE id = ?`,
      [nowIso(), result.documentNo ?? null, nowIso(), itemId],
    );
    syncBlockers(db, job);

    notify(db, {
      centreId: job.centreId,
      jobId: job.id,
      recipientRole: 'TECHNICIAN',
      recipientUserId: job.assignedTechnicianId,
      channel: 'IN_APP',
      templateKey: 'SPARE_ISSUED',
      title: 'Part ready for pickup',
      body: `${item.description} x${item.quantity} — bin ${item.binLocation ?? sap.binLabel(item.partNumber)}.`,
    });

    // The Floor Manager also needs to know the bike is unblocked (CSV row 82).
    notify(db, {
      centreId: job.centreId,
      jobId: job.id,
      recipientRole: 'FLOOR_MANAGER',
      channel: 'IN_APP',
      templateKey: 'SPARE_ISSUED_FLOOR',
      title: 'Parts issued and ready',
      body: `${job.registrationNo}: ${item.description} is in bin ${item.binLocation ?? sap.binLabel(item.partNumber)}.`,
    });

    writeAudit(db, {
      centreId: job.centreId,
      jobId: job.id,
      actorUserId: session?.userId ?? null,
      actorLabel,
      action: 'spare.issue',
      entity: 'spare_item',
      entityId: itemId,
      after: {
        sapDocumentNo: result.documentNo,
        autoPoRaised: result.autoPoRaised,
        bin: item.binLocation,
      },
    });

    return { item: loadItem(db, itemId), autoPoRaised: Boolean(result.autoPoRaised), sapDocumentNo: result.documentNo ?? null };
  });
}

export function confirmPickup(db: DatabaseSync, session: SessionUser | null, itemId: string): SpareItem {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    guardCentre(job, session);
    if (item.state !== 'ISSUED') throw new WorkflowError('INVALID_STATE', 'Only an issued item can be picked up');
    run(db, "UPDATE spare_items SET state = 'PICKED_UP', picked_up_at = ?, updated_at = ? WHERE id = ?", [
      nowIso(),
      nowIso(),
      itemId,
    ]);
    syncBlockers(db, job);
    return loadItem(db, itemId);
  });
}

/**
 * AUD-5.2: atomic return. SAP goods return (262) AND MSD job-card credit in one
 * transaction, so a returned part can never remain on the customer invoice.
 */
export function returnItem(
  db: DatabaseSync,
  session: SessionUser | null,
  itemId: string,
  input: { reason: string; replacement?: boolean; partNumber?: string; description?: string; quantity?: number },
  actorLabel: string,
): { returned: SpareItem; replacement: SpareItem | null; sapDocumentNo: string | null } {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    guardCentre(job, session);
    if (!['ISSUED', 'PICKED_UP', 'ALLOCATED'].includes(item.state)) {
      throw new WorkflowError('INVALID_STATE', 'Only an issued or picked-up part can be returned');
    }

    const { sap, msd } = services();
    run(db, "UPDATE spare_items SET state = 'RETURN_PENDING', return_reason = ?, updated_at = ? WHERE id = ?", [
      input.reason,
      nowIso(),
      itemId,
    ]);

    const result = item.partNumber
      ? sap.returnGoods({
          partNumber: item.partNumber,
          quantity: item.quantity,
          jobId: job.id,
          jobCardNo: job.jobCardNo,
          actorLabel,
          reason: input.reason,
        })
      : { status: 'confirmed' as const, documentNo: undefined };

    if (result.status !== 'confirmed') {
      run(db, "UPDATE spare_items SET state = 'ISSUED', updated_at = ? WHERE id = ?", [nowIso(), itemId]);
      throw new WorkflowError('SAP_REJECTED', result.detail ?? 'SAP rejected the goods return');
    }

    // Remove the charge from the MSD job card.
    msd.voidLinesBySourceRef(job.jobCardNo, `spare:${itemId}`);

    run(db, "UPDATE spare_items SET state = 'RETURNED', updated_at = ? WHERE id = ?", [nowIso(), itemId]);

    let replacement: SpareItem | null = null;
    if (input.replacement) {
      const requestId = item.requestId;
      const id = newId('spi');
      run(
        db,
        `INSERT INTO spare_items
          (id, request_id, job_id, state, description, part_number, quantity, is_blocking, linked_photo_ids,
           replacement_for_item_id, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          requestId,
          job.id,
          'STRUCTURED',
          input.description ?? item.description,
          input.partNumber ?? null,
          input.quantity ?? item.quantity,
          1,
          '[]',
          itemId,
          nowIso(),
        ],
      );
      replacement = loadItem(db, id);
    }

    syncBlockers(db, job);
    writeAudit(db, {
      centreId: job.centreId,
      jobId: job.id,
      actorUserId: session?.userId ?? null,
      actorLabel,
      action: 'spare.return',
      entity: 'spare_item',
      entityId: itemId,
      after: {
        reason: input.reason,
        sapDocumentNo: result.documentNo,
        msdLineVoided: true,
        replacementItemId: replacement?.id ?? null,
      },
    });

    return { returned: loadItem(db, itemId), replacement, sapDocumentNo: result.documentNo ?? null };
  });
}

export function cancelItem(db: DatabaseSync, session: SessionUser | null, itemId: string, reason: string): SpareItem {
  return transaction(db, () => {
    const item = loadItem(db, itemId);
    const job = jobOrThrow(db, item.jobId);
    guardCentre(job, session);
    if (TERMINAL_SPARE_STATES.includes(item.state)) {
      throw new WorkflowError('INVALID_STATE', 'This item is already terminal');
    }
    run(db, "UPDATE spare_items SET state = 'CANCELLED', return_reason = ?, updated_at = ? WHERE id = ?", [
      reason,
      nowIso(),
      itemId,
    ]);
    syncBlockers(db, job);
    return loadItem(db, itemId);
  });
}

function loadItem(db: DatabaseSync, itemId: string): SpareItem {
  const row = one(db, 'SELECT * FROM spare_items WHERE id = ?', [itemId]);
  if (!row) throw new WorkflowError('ITEM_NOT_FOUND', 'Spare item not found');
  return mapSpareItem(row);
}

// ---------------------------------------------------------------------------
// Additional work (BUILD_SPEC §11)
// ---------------------------------------------------------------------------

export function raiseAdditionalWork(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  input: {
    description: string;
    labourMinutes?: number;
    estimatedCostPaise?: number;
    linkedPhotoIds?: string[];
    isLabourOnly?: boolean;
  },
): Record<string, unknown> {
  return transaction(db, () => {
    const job = jobOrThrow(db, jobId);
    guardCentre(job, session);
    const id = newId('aw');
    // A technician only describes the fault. The Floor Manager prices it, which
    // is the Tech -> FM -> PM -> SC chain from the source sheet (CSV rows 58-73).
    run(
      db,
      `INSERT INTO additional_work
        (id, job_id, description, labour_minutes, estimated_cost_paise, state, raised_by_user_id,
         raised_at, linked_photo_ids, is_labour_only)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        jobId,
        input.description,
        input.labourMinutes ?? 0,
        input.estimatedCostPaise ?? 0,
        'DRAFT_BY_TECH',
        session?.userId ?? 'tech',
        nowIso(),
        JSON.stringify(input.linkedPhotoIds ?? []),
        input.isLabourOnly ? 1 : 0,
      ],
    );
    const refreshed = refreshRecommendedPdt(db, session, jobId);
    void refreshed;
    notify(db, {
      centreId: job.centreId,
      jobId,
      recipientRole: 'FLOOR_MANAGER',
      channel: 'IN_APP',
      templateKey: 'ADDITIONAL_WORK_DRAFT',
      title: 'New service draft needs pricing',
      body: `${job.registrationNo}: ${input.description}`,
    });
    return one(db, 'SELECT * FROM additional_work WHERE id = ?', [id]) as Record<string, unknown>;
  });
}

/** Floor Manager prices a technician's draft, which then needs customer approval. */
export function priceAdditionalWork(
  db: DatabaseSync,
  session: SessionUser | null,
  workId: string,
  input: { description?: string; labourMinutes: number; estimatedCostPaise: number },
): Record<string, unknown> {
  return transaction(db, () => {
    const row = one<Record<string, any>>(db, 'SELECT * FROM additional_work WHERE id = ?', [workId]);
    if (!row) throw new WorkflowError('NOT_FOUND', 'Additional work not found');
    const job = jobOrThrow(db, String(row.job_id));
    guardCentre(job, session);
    if (row.state !== 'DRAFT_BY_TECH') {
      throw new WorkflowError('INVALID_STATE', 'Only a technician draft can be priced');
    }
    if (input.labourMinutes < 0 || input.estimatedCostPaise < 0) {
      throw new WorkflowError('VALIDATION', 'Price and labour minutes cannot be negative');
    }
    run(
      db,
      'UPDATE additional_work SET description = ?, labour_minutes = ?, estimated_cost_paise = ?, state = ? WHERE id = ?',
      [
        input.description ?? String(row.description),
        input.labourMinutes,
        input.estimatedCostPaise,
        'PENDING_APPROVAL',
        workId,
      ],
    );
    notify(db, {
      centreId: job.centreId,
      jobId: job.id,
      recipientRole: 'SC',
      recipientUserId: job.ownerScUserId,
      channel: 'IN_APP',
      templateKey: 'ADDITIONAL_WORK',
      title: 'Additional work needs customer approval',
      body: `${job.registrationNo}: ${input.description ?? row.description} — ₹${Math.round(input.estimatedCostPaise / 100)}`,
    });
    writeAudit(db, {
      centreId: job.centreId,
      jobId: job.id,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Floor Manager',
      action: 'additionalWork.price',
      entity: 'additional_work',
      entityId: workId,
      after: { labourMinutes: input.labourMinutes, estimatedCostPaise: input.estimatedCostPaise },
    });
    return one(db, 'SELECT * FROM additional_work WHERE id = ?', [workId]) as Record<string, unknown>;
  });
}

export function decideAdditionalWork(
  db: DatabaseSync,
  session: SessionUser | null,
  workId: string,
  approved: boolean,
  note?: string,
): Record<string, unknown> {
  return transaction(db, () => {
    const row = one<Record<string, any>>(db, 'SELECT * FROM additional_work WHERE id = ?', [workId]);
    if (!row) throw new WorkflowError('NOT_FOUND', 'Additional work not found');
    const job = jobOrThrow(db, String(row.job_id));
    guardCentre(job, session);
    if (row.state !== 'PENDING_APPROVAL') {
      throw new WorkflowError('INVALID_STATE', 'This recommendation has already been decided');
    }
    run(db, 'UPDATE additional_work SET state = ?, decided_at = ? WHERE id = ?', [
      approved ? 'APPROVED' : 'REJECTED',
      nowIso(),
      workId,
    ]);
    if (approved) {
      // An approved recommendation becomes real work. Previously labour-only
      // services were marked approved and then never appeared as a task, so the
      // technician had nothing to do and the job could not move on.
      const already = one<Record<string, any>>(
        db,
        'SELECT id FROM job_operations WHERE job_id = ? AND description = ? AND recommendation_source = ?',
        [job.id, String(row.description), 'TECHNICIAN'],
      );
      if (!already) {
        run(
          db,
          `INSERT INTO job_operations
            (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
             frt_earned_minutes, status, recommendation_source, sequence)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('jobop'),
            job.id,
            'op-additional',
            'ADD-01',
            String(row.description),
            Number(row.labour_minutes ?? 30),
            'GENERAL',
            'BASIC',
            Number(row.labour_minutes ?? 30),
            'NOT_STARTED',
            'TECHNICIAN',
            98,
          ],
        );
      }
    }
    writeAudit(db, {
      centreId: job.centreId,
      jobId: job.id,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Service Consultant',
      action: approved ? 'additionalWork.approve' : 'additionalWork.reject',
      entity: 'additional_work',
      entityId: workId,
      after: { note },
    });
    if (!approved) {
      archiveDeclinedWork(
        db,
        job,
        {
          description: String(row.description),
          estimatedAmountPaise: Number(row.estimated_cost_paise ?? 0),
          declinedReason: note ?? 'Declined at approval',
        },
        session?.userId ?? null,
      );
      closeOutDeclinedWork(db, job, session?.userId ?? null);
    }
    advanceIfReadyForFqi(db, job.id);
    return one(db, 'SELECT * FROM additional_work WHERE id = ?', [workId]) as Record<string, unknown>;
  });
}
