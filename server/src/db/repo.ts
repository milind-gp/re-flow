/** Row <-> domain mapping for the Smart Workshop tables. */
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  type AdditionalWork,
  type Bay,
  type CentreSettings,
  type GatePass,
  type InspectionCycle,
  type Invoice,
  type InvoiceLine,
  type Job,
  type JobBlocker,
  type JobFlag,
  type JobOperation,
  type MediaAsset,
  type NotificationRecord,
  type PdtBreakdownLine,
  type PdtFactors,
  type PdtStatus,
  type PdtVersionRecord,
  type PaymentAttempt,
  type SpareItem,
  type StageEvent,
  type Technician,
  type TestRideRecord,
  type VocRecord,
  type WalkaroundRecord,
  type WashRecord,
  type TechnicalInspectionRecord,
} from '@workshop/shared';
import { all, jsonParse, one } from './index.ts';

type R = Record<string, any>;

export const s = (v: unknown): string => (v == null ? '' : String(v));

function row(r: R | null): R {
  if (!r) throw new Error('Row not found');
  return r;
}
export const n = (v: unknown): number => (v == null ? 0 : Number(v));
export const b = (v: unknown): boolean => Number(v ?? 0) === 1;

function jsonArr<T>(v: unknown): T[] {
  return jsonParse<T[]>(v, []);
}

export function mapJob(_r: R | null): Job {
  const r = row(_r);
  return {
    id: s(r.id),
    centreId: s(r.centre_id),
    jobCardNo: s(r.job_card_no),
    inwardToken: s(r.inward_token),
    vin: s(r.vin),
    registrationNo: s(r.registration_no),
    model: s(r.model),
    customerName: s(r.customer_name),
    customerPhone: s(r.customer_phone),
    customerCategory: r.customer_category,
    jobType: r.job_type,
    priority: r.priority,
    priorityOverrideReason: r.priority_override_reason ?? undefined,
    stage: r.stage,
    blockers: jsonArr<JobBlocker>(r.blockers),
    flags: jsonArr<JobFlag>(r.flags),
    version: n(r.version),
    assignedTechnicianId: r.assigned_technician_id ?? null,
    assignedBayId: r.assigned_bay_id ?? null,
    ownerScUserId: r.owner_sc_user_id ?? null,
    committedPdtIso: r.committed_pdt_iso ?? null,
    committedPdtPending: b(r.committed_pdt_pending),
    recommendedPdtIso: r.recommended_pdt_iso ?? null,
    recommendedPdtStatus: r.recommended_pdt_status as PdtStatus,
    insuranceApprovedAt: r.insurance_approved_at ?? null,
    inwardAt: s(r.inward_at),
    jobCardReadyAt: r.job_card_ready_at ?? undefined,
    washCompletedAt: r.wash_completed_at ?? undefined,
    assignedAt: r.assigned_at ?? undefined,
    workStartedAt: r.work_started_at ?? undefined,
    fqiPassedAt: r.fqi_passed_at ?? undefined,
    readyForDeliveryAt: r.ready_for_delivery_at ?? undefined,
    closedAt: r.closed_at ?? undefined,
    cancelledAt: r.cancelled_at ?? undefined,
    delayEpisodeOpen: b(r.delay_episode_open),
    fastTrack: b(r.fast_track),
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
  };
}

export function mapBay(_r: R | null): Bay {
  const r = row(_r);
  return {
    id: s(r.id),
    centreId: s(r.centre_id),
    code: s(r.code),
    capability: r.capability,
    status: r.status,
    blockedReason: r.blocked_reason ?? undefined,
  };
}

export function mapTechnician(r: R, attendance: R | null): Technician {
  return {
    userId: s(r.id),
    name: s(r.name),
    centreId: s(r.centre_id),
    employeeCode: s(r.employee_code),
    skills: jsonArr(r.skills),
    checkedIn: isOnShiftToday(attendance),
    available: isOnShiftToday(attendance) && b(attendance?.available),
    onBreak: isOnShiftToday(attendance) && Boolean(attendance?.break_start_at && !attendance?.break_end_at),
    shiftStart: attendance?.check_in_at ?? undefined,
    shiftEnd: attendance?.check_out_at ?? undefined,
  };
}

/**
 * Attendance is a live fact, not a calendar one.
 *
 * A shift counts as current while it is open and started recently. Cutting at
 * midnight was wrong twice over: a technician who checked in at 9 AM and has not
 * left by 11 PM is still on shift, and at 2 AM a shift that began 3.5 hours ago
 * belongs to "yesterday" but the person is plainly still here. A shift left open
 * for days is a shift nobody closed, not a person standing on the floor.
 */
export const OPEN_SHIFT_MAX_HOURS = 16;

export function isOnShiftToday(attendance: R | null | undefined): boolean {
  if (!attendance?.check_in_at || attendance?.check_out_at) return false;
  const startedMs = new Date(String(attendance.check_in_at)).getTime();
  if (!Number.isFinite(startedMs)) return false;
  const ageHours = (Date.now() - startedMs) / 3_600_000;
  // Allow for a small clock difference before a seeded or just-made check-in.
  return ageHours >= -1 && ageHours <= OPEN_SHIFT_MAX_HOURS;
}

export function mapJobOperation(_r: R | null): JobOperation {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    operationId: s(r.operation_id),
    code: s(r.code),
    description: s(r.description),
    frtMinutes: n(r.frt_minutes),
    specialisation: r.specialisation,
    minimumLevel: r.minimum_level,
    frtEarnedMinutes: n(r.frt_earned_minutes),
    status: r.status,
    actualMinutes: n(r.actual_minutes),
    startedAt: r.started_at ?? undefined,
    completedAt: r.completed_at ?? undefined,
    recommendationSource: r.recommendation_source ?? undefined,
  };
}

export function mapSpareItem(_r: R | null): SpareItem {
  const r = row(_r);
  return {
    id: s(r.id),
    requestId: s(r.request_id),
    jobId: s(r.job_id),
    state: r.state,
    description: s(r.description),
    partNumber: r.part_number ?? undefined,
    quantity: n(r.quantity),
    isBlocking: b(r.is_blocking),
    pricePerUnitPaise: r.price_per_unit_paise ?? undefined,
    stockStatus: r.stock_status ?? undefined,
    etaIso: r.eta_iso ?? undefined,
    binLocation: r.bin_location ?? undefined,
    quotedAt: r.quoted_at ?? undefined,
    approvedAt: r.approved_at ?? undefined,
    approvalChannel: r.approval_channel ?? undefined,
    approvedByScId: r.approved_by_sc_id ?? undefined,
    issuedAt: r.issued_at ?? undefined,
    pickedUpAt: r.picked_up_at ?? undefined,
    returnReason: r.return_reason ?? undefined,
    linkedPhotoIds: jsonArr<string>(r.linked_photo_ids),
    sapDocumentNo: r.sap_document_no ?? undefined,
    replacementForItemId: r.replacement_for_item_id ?? undefined,
  };
}

export function mapAdditionalWork(_r: R | null): AdditionalWork {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    description: s(r.description),
    labourMinutes: n(r.labour_minutes),
    estimatedCost: n(r.estimated_cost_paise),
    state: r.state,
    raisedByUserId: s(r.raised_by_user_id),
    raisedAt: s(r.raised_at),
    decidedAt: r.decided_at ?? undefined,
    linkedPhotoIds: jsonArr<string>(r.linked_photo_ids),
    isLabourOnly: b(r.is_labour_only),
  };
}

export function mapInspection(_r: R | null): InspectionCycle {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    cycleNumber: n(r.cycle_number),
    checklistVersionId: s(r.checklist_version_id),
    checklistName: s(r.checklist_name),
    answers: jsonArr(r.answers),
    generalRemarks: s(r.general_remarks),
    startedAt: s(r.started_at),
    completedAt: r.completed_at ?? undefined,
    outcome: r.outcome ?? undefined,
    rejectedReason: r.rejected_reason ?? undefined,
    inspectorUserId: s(r.inspector_user_id),
  };
}

export function mapTestRide(_r: R | null): TestRideRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    inspectionCycleId: s(r.inspection_cycle_id),
    outKm: n(r.out_km),
    inKm: n(r.in_km),
    distanceKm: n(r.distance_km),
    flagged: b(r.flagged),
    notes: r.notes ?? undefined,
    recordedAt: s(r.recorded_at),
    recordedByUserId: s(r.recorded_by_user_id),
  };
}

export function mapPayment(_r: R | null): PaymentAttempt {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    invoiceRef: s(r.invoice_ref),
    amountPaise: n(r.amount_paise),
    currency: 'INR',
    state: r.state,
    gatewayRef: r.gateway_ref ?? undefined,
    createdAt: s(r.created_at),
    updatedAt: s(r.updated_at),
    failureReason: r.failure_reason ?? undefined,
    msdConfirmed: b(r.msd_confirmed),
    duplicateFlagged: b(r.duplicate_flagged),
  };
}

export function mapGatePass(_r: R | null): GatePass {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    code: s(r.code),
    issuedAt: s(r.issued_at),
    usedAt: r.used_at ?? undefined,
    revokedAt: r.revoked_at ?? undefined,
    revokeReason: r.revoke_reason ?? undefined,
  };
}

export function mapPdtVersion(_r: R | null): PdtVersionRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    kind: r.kind,
    valueIso: r.value_iso ?? null,
    status: r.status,
    createdAt: s(r.created_at),
    createdByUserId: r.created_by_user_id ?? null,
    reason: r.reason ?? undefined,
    factors: jsonParse<PdtFactors | undefined>(r.factors, undefined),
    breakdown: jsonParse<PdtBreakdownLine[] | undefined>(r.breakdown, undefined),
    ruleVersion: s(r.rule_version),
    supersedesId: r.supersedes_id ?? undefined,
  };
}

export function mapMedia(_r: R | null): MediaAsset {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    ownerKind: r.owner_kind,
    ownerRef: s(r.owner_ref),
    angle: r.angle,
    caption: r.caption ?? undefined,
    dataUrl: s(r.data_url),
    mediaKind: (r.media_kind ?? 'PHOTO') as MediaAsset['mediaKind'],
    createdAt: s(r.created_at),
    createdByUserId: s(r.created_by_user_id),
  };
}

export function mapStageEvent(_r: R | null): StageEvent {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    command: s(r.command),
    fromStage: r.from_stage ?? null,
    toStage: r.to_stage,
    actorUserId: r.actor_user_id ?? null,
    actorLabel: s(r.actor_label),
    reason: r.reason ?? undefined,
    at: s(r.at),
  };
}

export function mapNotification(_r: R | null): NotificationRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: r.job_id ?? null,
    centreId: s(r.centre_id),
    recipientRole: r.recipient_role,
    recipientUserId: r.recipient_user_id ?? null,
    recipientPhone: r.recipient_phone ?? undefined,
    channel: r.channel,
    templateKey: s(r.template_key),
    title: s(r.title),
    body: s(r.body),
    status: r.status,
    createdAt: s(r.created_at),
    acknowledgedAt: r.acknowledged_at ?? undefined,
    attachmentKind: r.attachment_kind ?? undefined,
    attachmentRef: r.attachment_ref ?? undefined,
  };
}

export function mapWalkaround(_r: R | null): WalkaroundRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    odometer: n(r.odometer),
    fuelLevel: n(r.fuel_level),
    photos: [],
    observations: jsonArr(r.observations),
    completedAt: s(r.completed_at),
    completedByUserId: s(r.completed_by_user_id),
  };
}

export function mapTechnicalInspection(_r: R | null): TechnicalInspectionRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    items: jsonArr(r.items),
    completedAt: r.completed_at ?? undefined,
    completedByUserId: r.completed_by_user_id ?? undefined,
  };
}

export function mapWash(_r: R | null): WashRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    kind: r.kind,
    startedAt: r.started_at ?? undefined,
    completedAt: r.completed_at ?? undefined,
    beforePhotoId: r.before_photo_id ?? undefined,
    afterPhotoId: r.after_photo_id ?? undefined,
    skipped: b(r.skipped),
    skipReason: r.skip_reason ?? undefined,
    supervisorUserId: r.supervisor_user_id ?? undefined,
  };
}

export function mapVoc(_r: R | null): VocRecord {
  const r = row(_r);
  return {
    id: s(r.id),
    jobId: s(r.job_id),
    mode: r.mode,
    complaints: jsonArr<string>(r.complaints),
    testRideFindings: r.test_ride_findings ?? undefined,
    audioMediaId: r.audio_media_id ?? undefined,
    voiceTranscript: r.voice_transcript ?? undefined,
    submittedAt: s(r.submitted_at),
    submittedByUserId: r.submitted_by_user_id ?? undefined,
    reviewedByScUserId: r.reviewed_by_sc_user_id ?? undefined,
  };
}

export function loadSettings(db: DatabaseSync, centreId: string): CentreSettings {
  const row = one<R>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [centreId]);
  const parsed = jsonParse<Partial<CentreSettings>>(row?.payload, {});
  return { ...DEFAULT_SETTINGS, ...parsed };
}

/** Builds an invoice view from MSD estimate lines (labour + parts + 18% GST). */
export function loadInvoice(db: DatabaseSync, jobCardNo: string, jobId: string): Invoice | null {
  const lines = all<R>(
    db,
    `SELECT kind, description, quantity, unit_paise, amount_paise, source_ref
       FROM msd_estimate_lines WHERE job_card_no = ? AND state != 'VOID'`,
    [jobCardNo],
  );
  if (lines.length === 0) return null;
  const mapped: InvoiceLine[] = lines.map((r) => ({
    kind: r.kind,
    description: s(r.description),
    quantity: n(r.quantity),
    unitPaise: n(r.unit_paise),
    amountPaise: n(r.amount_paise),
    sourceRef: r.source_ref ?? undefined,
  }));
  const labourTotalPaise = mapped.filter((l) => l.kind === 'LABOUR').reduce((a, l) => a + l.amountPaise, 0);
  const partsTotalPaise = mapped.filter((l) => l.kind === 'PART').reduce((a, l) => a + l.amountPaise, 0);
  const otherTotal = mapped.filter((l) => l.kind === 'OTHER').reduce((a, l) => a + l.amountPaise, 0);
  const subtotal = labourTotalPaise + partsTotalPaise + otherTotal;
  const taxPaise = Math.round(subtotal * 0.18);
  return {
    ref: `INV-${jobCardNo}`,
    jobId,
    labourTotalPaise,
    partsTotalPaise,
    taxPaise,
    totalPaise: subtotal + taxPaise,
    lines: mapped,
  };
}
