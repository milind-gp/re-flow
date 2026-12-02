/** Typed API client with the demo session header. */

export interface ApiEnvelope<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; detail?: unknown };
}

/** One row in the stage-wise draft pipeline (inspection, services, parts, approval). */
export interface DraftRow {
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
  /** Present on spare lines: the SAP part, its bin and live stock. */
  partNumber?: string | null;
  binLocation?: string | null;
  stockQty?: number | null;
  minStockLevel?: number | null;
  quoted?: boolean;
  kind?: 'PART' | 'SERVICE';
}

/** One employee's attendance for the day. */
export interface AttendanceRow {
  userId: string;
  name: string;
  role: import('@workshop/shared').Role;
  employeeCode: string | null;
  /** True when a shift is genuinely open. Same rule as allocation and PDT. */
  checkedIn: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  onBreak: boolean;
  available: boolean;
  openJobCount: number;
  minutesPresent: number | null;
  staleShift: boolean;
  shiftDateKey: string | null;
  crossedMidnight: boolean;
}

/** What the server did with a technician's live work on checkout. */
export interface QuitForDayResult {
  userId: string;
  pausedJobs: string[];
  releasedJobs: string[];
  reassignedJobs: { jobId: string; registrationNo: string; technicianId: string | null }[];
  queuedJobs: { jobId: string; registrationNo: string }[];
  row?: AttendanceRow | null;
}

let currentUserId: string | null = localStorage.getItem('sw.userId');

export function setCurrentUser(userId: string | null): void {
  currentUserId = userId;
  if (userId) localStorage.setItem('sw.userId', userId);
  else localStorage.removeItem('sw.userId');
}

export function getCurrentUserId(): string | null {
  return currentUserId;
}

export class ApiError extends Error {
  readonly code: string;
  readonly detail: unknown;

  constructor(code: string, message: string, detail?: unknown) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (currentUserId) headers['X-User-Id'] = currentUserId;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload: ApiEnvelope<T> | null = null;
  try {
    payload = (await res.json()) as ApiEnvelope<T>;
  } catch {
    throw new ApiError('BAD_RESPONSE', `Unexpected response (${res.status})`);
  }
  if (!res.ok || !payload.ok) {
    throw new ApiError(payload.error?.code ?? 'ERROR', payload.error?.message ?? `Request failed (${res.status})`, payload.error?.detail);
  }
  return payload.data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
};

export const endpoints = {
  users: () => api.get<import('@workshop/shared').SessionUser[]>('/session/users'),
  /** Shop clock: the server's current instant plus any simulated offset. */
  health: () =>
    api.get<{ status: string; at: string; clockOffsetMinutes: number }>('/health'),
  board: (centreId?: string) =>
    api.get<{
      jobs: any[];
      bays: import('@workshop/shared').Bay[];
      stageCounts: Record<string, number>;
      technicians: import('@workshop/shared').Technician[];
      settings: import('@workshop/shared').CentreSettings;
      pendingSync: number;
      controls: Record<string, never> & {
        msdOutage: boolean;
        msdLatencyMs: number;
        msdRejectWrites: boolean;
        timeoutAfterSuccess: boolean;
      };
    }>(`/board${centreId ? `?centreId=${centreId}` : ''}`),
  appointments: () =>
    api.get<{
      appointments: import('@workshop/shared').Appointment[];
      capacity: { capacity: number; booked: number; arrived: number; noShow: number; walkInAllowance: number };
    }>('/appointments'),
  lookup: (q: string) =>
    api.get<{
      vehicle:
        | {
            registrationNo: string;
            vin: string;
            model: string;
            colour: string;
            customerName: string;
            customerPhone: string;
            lastServiceDate: string | null;
            lastServiceKm: number | null;
          }
        | null;
      appointment:
        | {
            id: string;
            scheduledAt: string;
            source: string;
            serviceCategory: string;
            status: string;
            jobType: string;
            remindersSent: string[];
          }
        | null;
      unsoldRecommendations: import('@workshop/shared').UnsoldRecommendation[];
    }>(`/lookup?q=${encodeURIComponent(q)}`),
  job: (id: string) => api.get<import('@workshop/shared').JobDetail>(`/jobs/${id}`),
  jobs: () => api.get<import('@workshop/shared').Job[]>('/jobs'),
  recommendations: (registrationNo: string, month?: number) =>
    api.get<{
      odometerKm: number | null;
      packages: {
        id: string;
        source: 'MILEAGE' | 'SEASONAL';
        name: string;
        note: string;
        operationIds: string[];
        parts: { partNumber: string; description: string; available: boolean }[];
      }[];
    }>(`/recommendations?registrationNo=${encodeURIComponent(registrationNo)}${month ? `&month=${month}` : ''}`),
  applyRecommendation: (jobId: string, body: { name: string; operationIds: string[] }) =>
    api.post<{ addedOperations: number; addedParts: number }>(`/jobs/${jobId}/recommendations/apply`, body),
  insuranceApproval: (jobId: string) => api.post<{ jobId: string; insuranceApprovedAt: string }>(`/jobs/${jobId}/insurance-approval`),
  inward: (body: unknown) => api.post<{ job: import('@workshop/shared').Job; token: string; fastTrack: boolean; customerCategory: string; vehicleKnown: boolean; unsoldRecommendations: unknown[] }>('/inward', body),
  linkJobCard: (id: string) => api.post<import('@workshop/shared').Job>(`/jobs/${id}/link-job-card`),
  voc: (id: string, body: unknown) => api.post<import('@workshop/shared').Job>(`/jobs/${id}/voc`, body),
  walkaround: (id: string, body: unknown) => api.post<import('@workshop/shared').WalkaroundRecord>(`/jobs/${id}/walkaround`, body),
  command: (id: string, command: string, body: unknown = {}) =>
    api.post<{ job: import('@workshop/shared').Job }>(`/jobs/${id}/command/${command}`, body),
  pdt: (id: string) =>
    api.get<{
      computed: import('@workshop/shared').PdtResult;
      history: import('@workshop/shared').PdtVersionRecord[];
    }>(`/jobs/${id}/pdt`),
  commitPdt: (id: string, body: { valueIso: string; reason?: string }) =>
    api.post<import('@workshop/shared').PdtVersionRecord>(`/jobs/${id}/pdt/commit`, body),
  recalcPdt: (id: string) => api.post<{ result: import('@workshop/shared').PdtResult; pdtChanged: boolean }>(`/jobs/${id}/pdt/recalculate`),
  allocation: (id: string) => api.post<{ decision: import('@workshop/shared').AllocationDecision; job: import('@workshop/shared').Job }>(`/jobs/${id}/allocate`),
  latestAllocation: (id: string) => api.get<import('@workshop/shared').AllocationDecision | null>(`/jobs/${id}/allocation`),
  sweep: () => api.post<any[]>('/allocation/sweep'),
  spareQueue: () => api.get<import('@workshop/shared').SpareItem[]>('/spares/queue'),
  draftPipeline: () =>
    api.get<{
      inspectionRequired: DraftRow[];
      servicesRequired: DraftRow[];
      partsRequired: DraftRow[];
      customerApprovalRequired: DraftRow[];
    }>('/draft-pipeline'),
  requestSpares: (jobId: string, body: unknown) => api.post<{ requestId: string; items: import('@workshop/shared').SpareItem[] }>(`/jobs/${jobId}/spares/request`, body),
  structureSpare: (itemId: string, body: unknown) => api.post<import('@workshop/shared').SpareItem>(`/spares/${itemId}/structure`, body),
  quoteSpare: (itemId: string) => api.post<import('@workshop/shared').SpareItem>(`/spares/${itemId}/quote`),
  approveSpare: (itemId: string, body: unknown) => api.post<import('@workshop/shared').SpareItem>(`/spares/${itemId}/approve`, body),
  customerDecision: (itemId: string, body: { approved: boolean; channel?: string }) =>
    api.post<import('@workshop/shared').SpareItem>(`/customer/spares/${itemId}/decision`, body),
  issueSpare: (itemId: string) =>
    api.post<{ item: import('@workshop/shared').SpareItem; autoPoRaised: boolean; sapDocumentNo: string | null }>(`/spares/${itemId}/issue`),
  pickupSpare: (itemId: string) => api.post<import('@workshop/shared').SpareItem>(`/spares/${itemId}/pickup`),
  returnSpare: (itemId: string, body: unknown) =>
    api.post<{ returned: import('@workshop/shared').SpareItem; replacement: import('@workshop/shared').SpareItem | null; sapDocumentNo: string | null }>(`/spares/${itemId}/return`, body),
  cancelSpare: (itemId: string, body: unknown) => api.post<import('@workshop/shared').SpareItem>(`/spares/${itemId}/cancel`, body),
  additionalWork: (jobId: string, body: unknown) => api.post<any>(`/jobs/${jobId}/additional-work`, body),
  decideAdditionalWork: (workId: string, body: unknown) => api.post<any>(`/additional-work/${workId}/decide`, body),
  priceAdditionalWork: (workId: string, body: { description?: string; labourMinutes: number; estimatedCostPaise: number }) =>
    api.post<any>(`/additional-work/${workId}/price`, body),
  technicalInspection: (jobId: string) =>
    api.get<{ id: string | null; items: import('@workshop/shared').TechnicalInspectionItem[]; completedAt: string | null }>(`/jobs/${jobId}/inspection`),
  saveTechnicalInspection: (jobId: string, body: { items: unknown[]; completed?: boolean }) =>
    api.post<{ ok: boolean }>(`/jobs/${jobId}/inspection`, body),
  fqiQueue: () => api.get<any[]>('/fqi/queue'),
  fqi: (jobId: string) =>
    api.get<{
      checklist: import('@workshop/shared').ChecklistVersion;
      currentCycle: import('@workshop/shared').InspectionCycle | null;
      cycles: import('@workshop/shared').InspectionCycle[];
      testRide: import('@workshop/shared').TestRideRecord | null;
      healthCard: { present: boolean; cardNo: string | null; flagged: boolean };
    }>(`/jobs/${jobId}/fqi`),
  saveFqiAnswers: (jobId: string, body: unknown) => api.post<import('@workshop/shared').InspectionCycle>(`/jobs/${jobId}/fqi/answers`, body),
  recordTestRide: (jobId: string, body: unknown) => api.post<import('@workshop/shared').TestRideRecord>(`/jobs/${jobId}/fqi/test-ride`, body),
  voiceRemark: (jobId: string, body: unknown) => api.post<{ transcript: string; mediaId: string | null }>(`/jobs/${jobId}/fqi/voice-remark`, body),
  healthCardMissing: (jobId: string, body: unknown) => api.post<{ ok: boolean }>(`/jobs/${jobId}/fqi/health-card-missing`, body),
  invoice: (jobId: string) =>
    api.get<{ invoice: import('@workshop/shared').Invoice | null; receipts: Record<string, unknown>[] }>(`/jobs/${jobId}/invoice`),
  startPayment: (jobId: string) =>
    api.post<{ attemptId: string; upiIntent: string; amountPaise: number; invoice: import('@workshop/shared').Invoice }>(`/jobs/${jobId}/payment/start`),
  settlePayment: (attemptId: string, outcome: 'SUCCEEDED' | 'FAILED') =>
    api.post<{ attemptId: string; state: string; receiptNo?: string; gatePass?: import('@workshop/shared').GatePass; msdConfirmed: boolean; closurePending?: boolean }>(`/payments/${attemptId}/settle`, { outcome }),
  gatePass: (jobId: string) => api.get<import('@workshop/shared').GatePass | null>(`/jobs/${jobId}/gate-pass`),
  verifyGatePass: (code: string) => api.post<{ jobId: string; valid: boolean; reason?: string }>('/gate-pass/verify', { code }),
  handover: (jobId: string, gatePassCode?: string) => api.post<{ job: any }>(`/jobs/${jobId}/handover`, { gatePassCode }),
  reports: () => api.get<import('@workshop/shared').ReportResult[]>('/reports'),
  notifications: () => api.get<any[]>('/notifications'),
  ackNotification: (id: string) => api.post<{ ok: boolean }>(`/notifications/${id}/ack`),
  audit: (jobId?: string) => api.get<any[]>(`/audit${jobId ? `?jobId=${jobId}` : ''}`),
  msd: () =>
    api.get<{
      jobCards: any[];
      syncLog: any[];
      outbox: any[];
      controls: { msdOutage: boolean; msdLatencyMs: number; msdRejectWrites: boolean; timeoutAfterSuccess: boolean };
    }>('/sim/msd'),
  sap: () =>
    api.get<{
      parts: import('@workshop/shared').SapPart[];
      movements: import('@workshop/shared').SapGoodsMovement[];
      purchaseOrders: import('@workshop/shared').SapPurchaseOrder[];
    }>('/sim/sap'),
  setControls: (body: Record<string, string>) => api.post<{ msdOutage: boolean }>('/sim/controls', body),
  setClock: (offsetMinutes: number) => api.post<{ offsetMinutes: number }>('/sim/clock', { offsetMinutes }),
  drainOutbox: () => api.post<{ processed: number; confirmed: number }>('/sim/outbox/drain'),
  externalCancel: (jobId: string) => api.post<any>('/sim/msd/external-cancel', { jobId }),
  externalPdt: (jobId: string, valueIso: string) => api.post<{ ok: boolean }>('/sim/msd/external-pdt', { jobId, valueIso }),
  customerThread: (jobId: string) => api.get<any[]>(`/jobs/${jobId}/customer-thread`),
  vocLink: (jobId: string) => api.post<{ token: string; expiresAt: string; path: string }>(`/jobs/${jobId}/voc-link`),
  checkIn: (userId?: string) => api.post<AttendanceRow>('/attendance/check-in', { userId }),
  checkOut: (body: { userId?: string; reason?: string } = {}) => api.post<QuitForDayResult>('/attendance/check-out', body),
  quitForDay: (body: { userId?: string; reason?: string } = {}) =>
    api.post<QuitForDayResult>('/attendance/quit-for-day', body),
  availability: (available: boolean, userId?: string) =>
    api.post<AttendanceRow>('/attendance/availability', { available, userId }),
  attendance: (centreId?: string, role?: string) =>
    api.get<{ roster: AttendanceRow[]; canManage: boolean; scope?: string }>(
      `/attendance${centreId ? `?centreId=${centreId}` : ''}${role ? `${centreId ? '&' : '?'}role=${role}` : ''}`,
    ),
  attendanceMe: () => api.get<AttendanceRow | null>('/attendance/me'),
  bayStatus: (bayId: string, body: { status: string; reason?: string }) => api.post<{ ok: boolean }>(`/bays/${bayId}/status`, body),
  media: (jobId: string, body: unknown) => api.post<{ id: string }>(`/jobs/${jobId}/media`, body),
  centres: () => api.get<{ id: string; name: string; city: string }[]>('/centres'),
};
