/**
 * Canonical domain types for Royal Enfield Smart Workshop.
 * Sources: agent-pack/docs/BUILD_SPEC.md, PRD.md, AUDIT_ADDENDUM.md
 */

// ---------------------------------------------------------------------------
// Job lifecycle (BUILD_SPEC §2)
// ---------------------------------------------------------------------------

export const JOB_STAGES = [
  'INWARD',
  'PRE_WASH',
  'WAITING_FOR_ASSIGNMENT',
  'ASSIGNED',
  'IN_PROGRESS',
  'READY_FOR_FQI',
  'FQI_IN_PROGRESS',
  'FQI_REWORK',
  'POST_WASH',
  'READY_FOR_DELIVERY',
  'READY_FOR_HANDOVER',
  'CLOSED',
  'CANCELLED',
] as const;
export type JobStage = (typeof JOB_STAGES)[number];

export const OPEN_STAGES: JobStage[] = [
  'INWARD',
  'PRE_WASH',
  'WAITING_FOR_ASSIGNMENT',
  'ASSIGNED',
  'IN_PROGRESS',
  'READY_FOR_FQI',
  'FQI_IN_PROGRESS',
  'FQI_REWORK',
  'POST_WASH',
  'READY_FOR_DELIVERY',
  'READY_FOR_HANDOVER',
];

/** Blockers, in board-display priority order (BUILD_SPEC §2). */
export const JOB_BLOCKERS = [
  'WAITING_FOR_SPARE',
  'WAITING_FOR_SPARE_APPROVAL',
  'WAITING_FOR_SPARE_ALLOCATION',
  'WAITING_FOR_BAY',
  'PAUSED',
] as const;
export type JobBlocker = (typeof JOB_BLOCKERS)[number];

export const JOB_FLAGS = [
  'DELAYED',
  'PDT_CHANGED',
  'MANUAL_CONFIRMATION_NEEDED',
  'HEALTH_CARD_MISSING',
  'SYNC_PENDING',
  'SYNC_FAILED',
  'REVIEW_REQUIRED',
  'TECHNICIAN_UNAVAILABLE',
] as const;
export type JobFlag = (typeof JOB_FLAGS)[number];

/** Commands accepted by the workflow engine (BUILD_SPEC §2 transition table). */
export const WORKFLOW_COMMANDS = [
  'requestInward',
  'jobCardReady',
  'startPreWash',
  'completePreWash',
  'skipWash',
  'assign',
  'reassign',
  'unassign',
  'startTask',
  'pauseTask',
  'resumeTask',
  'completeTask',
  'startFqi',
  'passFqi',
  'rejectFqi',
  'startPostWash',
  'completePostWash',
  'closureConfirmed',
  'handOver',
  'handOverWithoutAppPass',
  'msdCancelled',
] as const;
export type WorkflowCommand = (typeof WORKFLOW_COMMANDS)[number];

// ---------------------------------------------------------------------------
// Roles & permissions (BUILD_SPEC §4)
// ---------------------------------------------------------------------------

export const ROLES = [
  'SECURITY',
  'SC',
  'TECHNICIAN',
  'FLOOR_MANAGER',
  'PARTS_MANAGER',
  'WASHING_SUPERVISOR',
  'FQI_INSPECTOR',
  'WORKS_MANAGER',
  'PLATFORM_ADMIN',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SECURITY: 'Security',
  SC: 'Service Consultant',
  TECHNICIAN: 'Technician',
  FLOOR_MANAGER: 'Floor Manager',
  PARTS_MANAGER: 'Spare Parts Manager',
  WASHING_SUPERVISOR: 'Washing Supervisor',
  FQI_INSPECTOR: 'FQI Inspector',
  WORKS_MANAGER: 'Works Manager',
  PLATFORM_ADMIN: 'Platform Admin',
};

export type Permission =
  | 'inward.create'
  | 'voc.capture'
  | 'job.view.all'
  | 'job.view.own'
  | 'job.view.gate'
  | 'job.view.queue'
  | 'task.run'
  | 'labour.correct'
  | 'recommendation.raise'
  | 'spare.structure'
  | 'spare.quote'
  | 'spare.allocate'
  | 'approval.record'
  | 'insurance.record'
  | 'part.pickup'
  | 'wash.act'
  | 'fqi.act'
  | 'job.assign'
  | 'bay.manage'
  | 'pdt.manage'
  | 'payment.handover'
  | 'gatepass.verify'
  | 'sc.reassign'
  | 'settings.manage'
  | 'dashboard.view'
  | 'reports.view'
  | 'attendance.self';

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  SECURITY: ['inward.create', 'job.view.gate', 'gatepass.verify', 'attendance.self'],
  SC: [
    'voc.capture',
    'job.view.own',
    'job.view.queue',
    'approval.record',
    'insurance.record',
    'pdt.manage',
    'payment.handover',
    'dashboard.view',
    'attendance.self',
  ],
  TECHNICIAN: [
    'job.view.own',
    'task.run',
    'recommendation.raise',
    'part.pickup',
    'attendance.self',
  ],
  FLOOR_MANAGER: [
    'job.view.all',
    'labour.correct',
    'spare.structure',
    'job.assign',
    'bay.manage',
    'attendance.self',
  ],
  PARTS_MANAGER: [
    'job.view.queue',
    'spare.quote',
    'spare.allocate',
    'attendance.self',
  ],
  WASHING_SUPERVISOR: ['job.view.queue', 'wash.act', 'attendance.self'],
  FQI_INSPECTOR: ['job.view.queue', 'fqi.act', 'attendance.self'],
  WORKS_MANAGER: [
    'job.view.all',
    'labour.correct',
    'job.assign',
    'bay.manage',
    'sc.reassign',
    'settings.manage',
    'dashboard.view',
    'reports.view',
    'insurance.record',
    'attendance.self',
  ],
  PLATFORM_ADMIN: ['settings.manage', 'attendance.self'],
};

// ---------------------------------------------------------------------------
// Centre settings (BUILD_SPEC §6) — all values [SAMPLE]
// ---------------------------------------------------------------------------

export interface ShiftDefinition {
  name: string;
  start: string; // HH:MM local
  end: string;
  breakStart?: string;
  breakEnd?: string;
}

export interface CentreSettings {
  timezone: string;
  workingDays: number[]; // 0=Sun .. 6=Sat
  openTime: string;
  closeTime: string;
  shifts: ShiftDefinition[];
  appPayments: boolean;
  autoAllocation: 'off' | 'shadow' | 'on';
  pdtMode: 'off' | 'shadow' | 'visible';
  bayMappingEnabled: boolean;
  releaseBayOnSpareRequest: boolean;
  preWashSkipCount: number;
  /** Skip the wash bay whenever a compatible service bay stands empty (CSV row 47). */
  skipWashWhenBayFree: boolean;
  maxOpenJobsPerTechnician: number;
  maxJobsPerShift: number;
  pdtChangeAlertMinutes: number;
  stageDelayThresholdMinutes: number;
  queueWaitThresholdMinutes: number;
  overrideDeviationFlagMinutes: number;
  approvalTurnaroundMinutes: number;
  insuranceApprovalMinutes: number;
  reworkEstimateMinutes: number;
  fittingDefaultMinutes: number;
  preWashMinutes: number;
  postWashMinutes: number;
  fqiMinutes: number;
  testRideMinutes: number;
  billingMinutes: number;
  bufferMinutes: { SCHEDULED: number; REPAIR: number; BREAKDOWN: number };
  historyMinSamples: number;
  escalationEnabled: boolean;
  escalationTimeoutMinutes: number;
  vocLinkExpiryHours: number;
  photoMaxMB: number;
  videoMaxMB: number;
  voiceMaxSeconds: number;
  healthCardBlocking: boolean;
}

export const DEFAULT_SETTINGS: CentreSettings = {
  timezone: 'Asia/Kolkata',
  workingDays: [1, 2, 3, 4, 5, 6],
  openTime: '09:00',
  closeTime: '18:00',
  shifts: [{ name: 'General', start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '13:30' }],
  appPayments: false,
  autoAllocation: 'on',
  pdtMode: 'visible',
  bayMappingEnabled: true,
  releaseBayOnSpareRequest: false,
  preWashSkipCount: 0,
  skipWashWhenBayFree: true,
  maxOpenJobsPerTechnician: 5,
  maxJobsPerShift: 0,
  pdtChangeAlertMinutes: 30,
  stageDelayThresholdMinutes: 60,
  queueWaitThresholdMinutes: 120,
  overrideDeviationFlagMinutes: 120,
  approvalTurnaroundMinutes: 60,
  insuranceApprovalMinutes: 240,
  reworkEstimateMinutes: 45,
  fittingDefaultMinutes: 30,
  preWashMinutes: 20,
  postWashMinutes: 30,
  fqiMinutes: 20,
  testRideMinutes: 20,
  billingMinutes: 15,
  bufferMinutes: { SCHEDULED: 30, REPAIR: 60, BREAKDOWN: 90 },
  historyMinSamples: 30,
  escalationEnabled: false,
  escalationTimeoutMinutes: 30,
  vocLinkExpiryHours: 48,
  photoMaxMB: 10,
  videoMaxMB: 100,
  voiceMaxSeconds: 180,
  healthCardBlocking: false,
};

// ---------------------------------------------------------------------------
// Master / reference data
// ---------------------------------------------------------------------------

export type JobType = 'SCHEDULED' | 'REPAIR' | 'BREAKDOWN';
export type Priority = 'HIGH' | 'MEDIUM' | 'LOW';
export type SkillLevel = 'BASIC' | 'EXPERT' | 'MASTER';
export const SKILL_LEVEL_RANK: Record<SkillLevel, number> = { BASIC: 1, EXPERT: 2, MASTER: 3 };

export type CustomerCategory =
  | 'APPOINTMENT_FREE'
  | 'WALK_IN_FREE'
  | 'APPOINTMENT_PAID'
  | 'WALK_IN_PAID'
  | 'ACCIDENTAL_REPAIR';

export const CUSTOMER_CATEGORY_LABELS: Record<CustomerCategory, string> = {
  APPOINTMENT_FREE: 'Appointment · Free service',
  WALK_IN_FREE: 'Walk-in · Free service',
  APPOINTMENT_PAID: 'Appointment · Paid service',
  WALK_IN_PAID: 'Walk-in · Paid service',
  ACCIDENTAL_REPAIR: 'Accidental repair · Insurance',
};

/** Customer categories that need an insurance survey before work can start. */
export const INSURANCE_CATEGORIES: CustomerCategory[] = ['ACCIDENTAL_REPAIR'];

export type AppointmentStatus = 'BOOKED' | 'CONFIRMED' | 'ARRIVED' | 'NO_SHOW' | 'CANCELLED';
export type ReminderCadence = 'D5' | 'D3' | 'D1';

export interface Appointment {
  id: string;
  centreId: string;
  customerName: string;
  phone: string;
  registrationNo: string;
  model: string;
  scheduledAt: string; // ISO
  source: 'RE_APP' | 'CRM';
  serviceCategory: CustomerCategory;
  status: AppointmentStatus;
  remindersSent: ReminderCadence[];
  jobType: JobType;
  notes?: string;
}

export interface Vehicle {
  id: string;
  registrationNo: string;
  vin: string;
  model: string;
  colour: string;
  customerName: string;
  customerPhone: string;
  purchaseDate: string;
  lastServiceDate?: string;
  lastServiceKm?: number;
  /** AUD-3.3: previously recommended work the customer deferred */
  unsoldRecommendations: UnsoldRecommendation[];
}

export interface UnsoldRecommendation {
  id: string;
  raisedOn: string; // ISO date
  description: string;
  partNumber?: string;
  estimatedAmount: number;
  declinedReason?: string;
}

export interface Bay {
  id: string;
  centreId: string;
  code: string;
  capability: 'GENERAL' | 'HEAVY' | 'EXPRESS' | 'ELECTRICAL' | 'WASH';
  status: 'FREE' | 'RESERVED' | 'OCCUPIED' | 'BLOCKED';
  blockedReason?: string;
}

export interface Technician {
  userId: string;
  name: string;
  centreId: string;
  employeeCode: string;
  skills: { specialisation: Specialisation; level: SkillLevel }[];
  checkedIn: boolean;
  available: boolean;
  onBreak: boolean;
  shiftStart?: string;
  shiftEnd?: string;
}

export type Specialisation =
  | 'ENGINE'
  | 'ELECTRICAL'
  | 'BRAKES'
  | 'SUSPENSION'
  | 'TRANSMISSION'
  | 'GENERAL';

export const SPECIALISATION_LABELS: Record<Specialisation, string> = {
  ENGINE: 'Engine & Drivetrain',
  ELECTRICAL: 'Electrical & Electronics',
  BRAKES: 'Brakes & ABS',
  SUSPENSION: 'Suspension & Steering',
  TRANSMISSION: 'Transmission & Clutch',
  GENERAL: 'General Service',
};

export interface Operation {
  id: string;
  code: string;
  description: string;
  specialisation: Specialisation;
  minimumLevel: SkillLevel;
  frtMinutes: number;
  bayCapability?: Bay['capability'];
  labourRate: number;
}

export interface JobOperation {
  id: string;
  jobId: string;
  operationId: string;
  code: string;
  description: string;
  frtMinutes: number;
  specialisation: Specialisation;
  minimumLevel: SkillLevel;
  /** FRT earned value used for efficiency reporting */
  frtEarnedMinutes: number;
  status: 'NOT_STARTED' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  actualMinutes: number;
  startedAt?: string;
  completedAt?: string;
  recommendationSource?: 'JOB_CARD' | 'TECHNICIAN' | 'FQI_REWORK' | 'UNSOLD' | 'RECOMMENDATION';
}

// ---------------------------------------------------------------------------
// Spares (BUILD_SPEC §11)
// ---------------------------------------------------------------------------

export type SpareItemState =
  | 'REQUESTED'
  | 'STRUCTURED'
  | 'QUOTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'ALLOCATED'
  | 'ISSUE_PENDING'
  | 'ISSUED'
  | 'PICKED_UP'
  | 'CANCELLED'
  | 'RETURN_PENDING'
  | 'RETURNED';

export const TERMINAL_SPARE_STATES: SpareItemState[] = [
  'REJECTED',
  'PICKED_UP',
  'CANCELLED',
  'RETURNED',
];

export interface SpareItem {
  id: string;
  requestId: string;
  jobId: string;
  state: SpareItemState;
  description: string;
  partNumber?: string;
  quantity: number;
  isBlocking: boolean;
  pricePerUnitPaise?: number;
  stockStatus?: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'UNKNOWN';
  etaIso?: string;
  binLocation?: string;
  quotedAt?: string;
  approvedAt?: string;
  approvalChannel?: 'PHONE' | 'WHATSAPP' | 'IN_PERSON' | 'SMS';
  approvedByScId?: string;
  issuedAt?: string;
  pickedUpAt?: string;
  returnReason?: string;
  linkedPhotoIds: string[];
  sapDocumentNo?: string;
  replacementForItemId?: string;
}

export type AdditionalWorkState =
  | 'DRAFT_BY_TECH'
  | 'PRICED_BY_FM'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED';

/** States in which additional work still holds the job open. */
export const OPEN_ADDITIONAL_WORK_STATES: AdditionalWorkState[] = [
  'DRAFT_BY_TECH',
  'PRICED_BY_FM',
  'PENDING_APPROVAL',
];

export interface AdditionalWork {
  id: string;
  jobId: string;
  description: string;
  labourMinutes: number;
  estimatedCost: number;
  state: AdditionalWorkState;
  raisedByUserId: string;
  raisedAt: string;
  decidedAt?: string;
  linkedPhotoIds: string[];
  isLabourOnly: boolean;
}

// ---------------------------------------------------------------------------
// PDT (BUILD_SPEC §10)
// ---------------------------------------------------------------------------

export type PdtStatus = 'OK' | 'PROVISIONAL' | 'CANNOT_ESTIMATE';

export interface PdtFactors {
  workload: number;
  sparesOrApprovals: number;
  complexity: number;
  historyFactor: number;
}

export interface PdtBreakdownLine {
  label: string;
  minutes: number;
  detail?: string;
}

export interface PdtResult {
  status: PdtStatus;
  valueIso: string | null;
  missingItems: string[];
  factors: PdtFactors;
  breakdown: PdtBreakdownLine[];
  provisionalTechnicianId?: string | null;
  ruleVersion: string;
}

export interface PdtVersionRecord {
  id: string;
  jobId: string;
  kind: 'RECOMMENDATION' | 'COMMITMENT';
  valueIso: string | null;
  status: PdtStatus;
  createdAt: string;
  createdByUserId: string | null;
  reason?: string;
  factors?: PdtFactors;
  breakdown?: PdtBreakdownLine[];
  ruleVersion: string;
  supersedesId?: string;
}

// ---------------------------------------------------------------------------
// Allocation (BUILD_SPEC §9)
// ---------------------------------------------------------------------------

export interface AllocationCandidateScore {
  technicianId: string;
  technicianName: string;
  eligible: boolean;
  ineligibleReasons: string[];
  meetsPdt: boolean;
  earliestStartIso: string;
  openWorkMinutes: number;
  openJobCount: number;
  excessSkillLevel: number;
  missingSpecialisations: number;
  levelShortfall: number;
  rank: number | null;
}

export interface AllocationDecision {
  id: string;
  jobId: string;
  centreId: string;
  createdAt: string;
  ruleVersion: string;
  outcome: 'ASSIGNED' | 'SUGGESTION' | 'NO_TECHNICIAN' | 'SHADOW';
  chosenTechnicianId: string | null;
  suggestedTechnicianId: string | null;
  candidates: AllocationCandidateScore[];
  reasonText: string;
  bayId: string | null;
  inputSnapshotHash: string;
}

// ---------------------------------------------------------------------------
// Quality (BUILD_SPEC §12)
// ---------------------------------------------------------------------------

export type ChecklistResult = 'PASS' | 'FAIL' | 'NA';

export interface ChecklistItemDef {
  id: string;
  label: string;
  group: string;
  requiresRemarkOnFail: boolean;
}

export interface ChecklistVersion {
  id: string;
  name: string;
  jobType: JobType | 'ANY';
  model: string | 'ANY';
  version: number;
  items: ChecklistItemDef[];
}

export interface InspectionAnswer {
  itemId: string;
  result: ChecklistResult;
  remark?: string;
  photoIds: string[];
}

export interface InspectionCycle {
  id: string;
  jobId: string;
  cycleNumber: number;
  checklistVersionId: string;
  checklistName: string;
  answers: InspectionAnswer[];
  generalRemarks: string;
  startedAt: string;
  completedAt?: string;
  outcome?: 'PASSED' | 'REJECTED';
  rejectedReason?: string;
  inspectorUserId: string;
}

export interface TestRideRecord {
  id: string;
  jobId: string;
  inspectionCycleId: string;
  outKm: number;
  inKm: number;
  distanceKm: number;
  flagged: boolean;
  notes?: string;
  recordedAt: string;
  recordedByUserId: string;
}

// ---------------------------------------------------------------------------
// Payment & gate pass (BUILD_SPEC §14)
// ---------------------------------------------------------------------------

export type PaymentAttemptState =
  | 'CREATED'
  | 'PENDING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'EXPIRED';

export interface PaymentAttempt {
  id: string;
  jobId: string;
  invoiceRef: string;
  amountPaise: number;
  currency: 'INR';
  state: PaymentAttemptState;
  gatewayRef?: string;
  createdAt: string;
  updatedAt: string;
  failureReason?: string;
  msdConfirmed: boolean;
  duplicateFlagged: boolean;
}

export interface GatePass {
  id: string;
  jobId: string;
  code: string;
  issuedAt: string;
  usedAt?: string;
  revokedAt?: string;
  revokeReason?: string;
}

export interface Invoice {
  ref: string;
  jobId: string;
  labourTotalPaise: number;
  partsTotalPaise: number;
  taxPaise: number;
  totalPaise: number;
  lines: InvoiceLine[];
}

export interface InvoiceLine {
  kind: 'LABOUR' | 'PART' | 'OTHER';
  description: string;
  quantity: number;
  unitPaise: number;
  amountPaise: number;
  sourceRef?: string;
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export interface Job {
  id: string;
  centreId: string;
  jobCardNo: string; // MSD job card number
  inwardToken: string;
  vin: string;
  registrationNo: string;
  model: string;
  customerName: string;
  customerPhone: string;
  customerCategory: CustomerCategory;
  jobType: JobType;
  priority: Priority;
  priorityOverrideReason?: string;
  stage: JobStage;
  blockers: JobBlocker[];
  flags: JobFlag[];
  version: number;
  assignedTechnicianId: string | null;
  assignedBayId: string | null;
  ownerScUserId: string | null;
  committedPdtIso: string | null;
  committedPdtPending: boolean;
  recommendedPdtIso: string | null;
  recommendedPdtStatus: PdtStatus;
  /** Set when an insurance surveyor approves an accidental repair (CSV row 33). */
  insuranceApprovedAt?: string | null;
  inwardAt: string;
  jobCardReadyAt?: string;
  washCompletedAt?: string;
  assignedAt?: string;
  workStartedAt?: string;
  fqiPassedAt?: string;
  readyForDeliveryAt?: string;
  closedAt?: string;
  cancelledAt?: string;
  delayEpisodeOpen: boolean;
  /** AUD-1.4 fast-track reception for appointment arrivals */
  fastTrack: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface JobDetail extends Job {
  vehicle: Vehicle | null;
  operations: JobOperation[];
  spareItems: SpareItem[];
  additionalWork: AdditionalWork[];
  inspections: InspectionCycle[];
  testRides: TestRideRecord[];
  pdtHistory: PdtVersionRecord[];
  payments: PaymentAttempt[];
  gatePass: GatePass | null;
  invoice: Invoice | null;
  walkaround: WalkaroundRecord | null;
  technicalInspection: TechnicalInspectionRecord | null;
  wash: WashRecord | null;
  voc: VocRecord | null;
  events: StageEvent[];
  photos: MediaAsset[];
  notifications: NotificationRecord[];
}

export interface StageEvent {
  id: string;
  jobId: string;
  command: string;
  fromStage: JobStage | null;
  toStage: JobStage;
  actorUserId: string | null;
  actorLabel: string;
  reason?: string;
  at: string;
}

// ---------------------------------------------------------------------------
// Audit addendum features (AUDIT_ADDENDUM.md)
// ---------------------------------------------------------------------------

export type PhotoAngle = 'FRONT' | 'REAR' | 'LEFT' | 'RIGHT' | 'DETAIL' | 'WASH_BEFORE' | 'WASH_AFTER' | 'INSPECTION';

export interface MediaAsset {
  id: string;
  jobId: string;
  ownerKind: 'WALKAROUND' | 'INSPECTION' | 'WASH' | 'FQI' | 'SPARE' | 'GATE';
  ownerRef: string;
  angle: PhotoAngle;
  caption?: string;
  dataUrl: string;
  /** INSPECTION and SPARE media may be a short video clip of the faulty part. */
  mediaKind?: 'PHOTO' | 'VIDEO';
  createdAt: string;
  createdByUserId: string;
}

export interface WalkaroundObservation {
  id: string;
  label: string;
  severity: 'MINOR' | 'MAJOR' | 'CRITICAL';
  photoId?: string;
  note?: string;
}

export interface WalkaroundRecord {
  id: string;
  jobId: string;
  odometer: number;
  fuelLevel: number; // percent
  photos: { angle: PhotoAngle; mediaId: string }[];
  observations: WalkaroundObservation[];
  completedAt: string;
  completedByUserId: string;
}

export interface TechnicalInspectionItem {
  id: string;
  group: string;
  label: string;
  result: 'OK' | 'NEEDS_ATTENTION' | 'NOT_CHECKED';
  note?: string;
  photoId?: string;
  lmsLink?: string;
}

export interface TechnicalInspectionRecord {
  id: string;
  jobId: string;
  items: TechnicalInspectionItem[];
  completedAt?: string;
  completedByUserId?: string;
}

export interface WashRecord {
  id: string;
  jobId: string;
  kind: 'PRE_WASH' | 'POST_WASH';
  startedAt?: string;
  completedAt?: string;
  /** Condition before the wash, so damage is never blamed on the washer (CSV row 48). */
  beforePhotoId?: string;
  afterPhotoId?: string;
  skipped: boolean;
  skipReason?: string;
  supervisorUserId?: string;
}

export interface VocRecord {
  id: string;
  jobId: string;
  mode: 'ASSISTED' | 'SELF_INPUT';
  complaints: string[];
  testRideFindings?: string;
  audioMediaId?: string;
  voiceTranscript?: string;
  submittedAt: string;
  submittedByUserId?: string;
  reviewedByScUserId?: string;
}

// ---------------------------------------------------------------------------
// Notifications (PRD §10)
// ---------------------------------------------------------------------------

export type NotificationChannel = 'IN_APP' | 'SMS' | 'WHATSAPP' | 'EMAIL';
export type NotificationStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'ACKED';

export interface NotificationRecord {
  id: string;
  jobId: string | null;
  centreId: string;
  recipientRole: Role | 'CUSTOMER';
  recipientUserId?: string | null;
  recipientPhone?: string;
  channel: NotificationChannel;
  templateKey: string;
  title: string;
  body: string;
  status: NotificationStatus;
  createdAt: string;
  acknowledgedAt?: string;
  attachmentKind?: 'HEALTH_CARD' | 'INVOICE' | 'RECEIPT' | 'GATEPASS' | 'WALKAROUND';
  attachmentRef?: string;
}

// ---------------------------------------------------------------------------
// SAP (AUDIT_ADDENDUM §2.3)
// ---------------------------------------------------------------------------

export interface SapPart {
  partNumber: string;
  description: string;
  compatibility: string[];
  unitPricePaise: number;
  stockQty: number;
  reservedQty: number;
  minStockLevel: number;
  reorderQty: number;
  zoneCode: string;
  rackCode: string;
  binCode: string;
  supplier: string;
}

export interface SapGoodsMovement {
  documentNo: string;
  type: '261' | '262';
  partNumber: string;
  quantity: number;
  jobId: string;
  jobCardNo: string;
  binCode: string;
  at: string;
  actorLabel: string;
}

export interface SapPurchaseOrder {
  poNumber: string;
  partNumber: string;
  description: string;
  quantity: number;
  vendor: string;
  status: 'AUTO_TRIGGERED' | 'ACKNOWLEDGED' | 'RECEIVED';
  createdAt: string;
  expectedDeliveryIso: string;
}

// ---------------------------------------------------------------------------
// Reports (BUILD_SPEC §18)
// ---------------------------------------------------------------------------

export interface ReportRow {
  label: string;
  values: (string | number | null)[];
}

export interface ReportResult {
  key: string;
  title: string;
  provisional: boolean;
  columns: string[];
  rows: ReportRow[];
  footnote?: string;
}

// ---------------------------------------------------------------------------
// API envelope
// ---------------------------------------------------------------------------

export interface ApiError {
  code: string;
  message: string;
  detail?: unknown;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export interface SessionUser {
  userId: string;
  name: string;
  role: Role;
  centreId: string;
  centreName: string;
  permissions: Permission[];
  employeeCode?: string;
}

export interface DashboardSnapshot {
  centre: { id: string; name: string; bays: number; settings: CentreSettings };
  stageCounts: Record<JobStage, number>;
  blockerCounts: Record<JobBlocker, number>;
  flagCounts: Record<JobFlag, number>;
  delayedJobs: number;
  jobs: Job[];
  bays: Bay[];
  technicians: Technician[];
  appointments: Appointment[];
  openSpareApprovals: number;
  pendingSync: number;
  pdtAdherenceToday: { onTime: number; late: number };
}
