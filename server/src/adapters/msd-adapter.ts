/**
 * MSD 365 adapter (AUDIT_ADDENDUM §2.2). Only this module talks to MSD.
 * Backed by simulated tables so the prototype is self-contained.
 */
import type { DatabaseSync } from 'node:sqlite';
import { all, jsonParse, one, run } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { nowIso } from '../domain/clock.ts';

export interface MsdResult {
  status: 'confirmed' | 'retryable_error' | 'rejected';
  detail?: string;
  data?: Record<string, unknown>;
}

export interface MsdJobCard {
  jobCardNo: string;
  inwardToken: string;
  centreId: string;
  vin: string;
  registrationNo: string;
  model: string;
  customerName: string;
  customerPhone: string;
  customerCategory: string;
  jobType: string;
  status: string;
  assignedTechnician: string | null;
  bayCode: string | null;
  recommendedPdt: string | null;
  committedPdt: string | null;
  ownerSc: string | null;
  estimatePaise: number;
  invoicePaise: number;
  healthCardPresent: boolean;
  createdAt: string;
  updatedAt: string;
}

function mapCard(r: Record<string, any>): MsdJobCard {
  return {
    jobCardNo: String(r.job_card_no),
    inwardToken: String(r.inward_token),
    centreId: String(r.centre_id),
    vin: String(r.vin),
    registrationNo: String(r.registration_no),
    model: String(r.model),
    customerName: String(r.customer_name),
    customerPhone: String(r.customer_phone),
    customerCategory: String(r.customer_category),
    jobType: String(r.job_type),
    status: String(r.status),
    assignedTechnician: r.assigned_technician ?? null,
    bayCode: r.bay_code ?? null,
    recommendedPdt: r.recommended_pdt ?? null,
    committedPdt: r.committed_pdt ?? null,
    ownerSc: r.owner_sc ?? null,
    estimatePaise: Number(r.estimate_paise ?? 0),
    invoicePaise: Number(r.invoice_paise ?? 0),
    healthCardPresent: Number(r.health_card_present ?? 1) === 1,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export class MsdAdapter {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  // --- reads -------------------------------------------------------------

  getJobCard(jobCardNo: string): MsdJobCard | null {
    const row = one(this.db, 'SELECT * FROM msd_job_cards WHERE job_card_no = ?', [jobCardNo]);
    return row ? mapCard(row) : null;
  }

  listJobCards(centreId: string): MsdJobCard[] {
    return all(this.db, 'SELECT * FROM msd_job_cards WHERE centre_id = ? ORDER BY created_at DESC', [
      centreId,
    ]).map(mapCard);
  }

  listEstimateLines(jobCardNo: string): Record<string, unknown>[] {
    return all(this.db, 'SELECT * FROM msd_estimate_lines WHERE job_card_no = ? ORDER BY rowid', [
      jobCardNo,
    ]) as Record<string, unknown>[];
  }

  getHealthCard(jobCardNo: string): { present: boolean; cardNo: string | null } {
    const card = this.getJobCard(jobCardNo);
    if (!card) return { present: false, cardNo: null };
    return {
      present: card.healthCardPresent,
      cardNo: card.healthCardPresent ? `HC-${card.vin.slice(-6)}` : null,
    };
  }

  /** Previously recommended work the customer declined (AUD-3.3). */
  getUnsoldRecommendations(vin: string): Record<string, unknown>[] {
    const row = one(this.db, 'SELECT unsold_recommendations FROM vehicles WHERE vin = ?', [vin]);
    return jsonParse<Record<string, unknown>[]>(row?.unsold_recommendations, []);
  }

  listSyncLog(jobCardNo?: string, limit = 100): Record<string, unknown>[] {
    if (jobCardNo) {
      return all(
        this.db,
        'SELECT * FROM msd_sync_log WHERE job_card_no = ? ORDER BY at DESC LIMIT ?',
        [jobCardNo, limit],
      ) as Record<string, unknown>[];
    }
    return all(this.db, 'SELECT * FROM msd_sync_log ORDER BY at DESC LIMIT ?', [limit]) as Record<
      string,
      unknown
    >[];
  }

  // --- writes ------------------------------------------------------------

  createInward(input: {
    centreId: string;
    vin: string;
    registrationNo: string;
    model: string;
    customerName: string;
    customerPhone: string;
    customerCategory: string;
    jobType: string;
  }): { token: string; jobCardNo: string } {
    const now = nowIso();
    const year = new Date(now).getUTCFullYear();
    // The job card number is UNIQUE across every centre, so the next number has
    // to be derived from the highest existing one. Counting rows produced gaps
    // after a re-seed and collided on the unique index.
    const highest = Number(
      one<{ m: number }>(
        this.db,
        `SELECT COALESCE(MAX(CAST(substr(job_card_no, 12) AS INTEGER)), 0) AS m
           FROM msd_job_cards WHERE job_card_no LIKE ?`,
        [`JC-RE-${year}-%`],
      )?.m ?? 0,
    );
    let seq = highest + 1;
    let jobCardNo = `JC-RE-${year}-${String(seq).padStart(5, '0')}`;
    while (this.getJobCard(jobCardNo)) {
      seq += 1;
      jobCardNo = `JC-RE-${year}-${String(seq).padStart(5, '0')}`;
    }
    const token = `TKN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    run(
      this.db,
      `INSERT INTO msd_job_cards
        (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name,
         customer_phone, customer_category, job_type, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('msd'),
        input.centreId,
        jobCardNo,
        token,
        input.vin,
        input.registrationNo,
        input.model,
        input.customerName,
        input.customerPhone,
        input.customerCategory,
        input.jobType,
        'INWARD',
        now,
        now,
      ],
    );
    this.log('createInward', 'OUTBOUND', 'confirmed', { jobCardNo, token }, jobCardNo);
    return { token, jobCardNo };
  }

  saveStatus(jobCardNo: string, status: string): MsdResult {
    const exists = this.getJobCard(jobCardNo);
    if (!exists) return { status: 'rejected', detail: 'Job card not found in MSD' };
    run(this.db, 'UPDATE msd_job_cards SET status = ?, updated_at = ? WHERE job_card_no = ?', [
      status,
      nowIso(),
      jobCardNo,
    ]);
    this.log('saveStatus', 'OUTBOUND', 'confirmed', { jobCardNo, status }, jobCardNo);
    return { status: 'confirmed', data: { jobCardNo, status } };
  }

  saveAssignment(jobCardNo: string, technicianName: string | null, bayCode: string | null): MsdResult {
    const exists = this.getJobCard(jobCardNo);
    if (!exists) return { status: 'rejected', detail: 'Job card not found in MSD' };
    run(
      this.db,
      'UPDATE msd_job_cards SET assigned_technician = ?, bay_code = ?, updated_at = ? WHERE job_card_no = ?',
      [technicianName, bayCode, nowIso(), jobCardNo],
    );
    this.log('saveAssignment', 'OUTBOUND', 'confirmed', { jobCardNo, technicianName, bayCode }, jobCardNo);
    return { status: 'confirmed' };
  }

  saveRecommendedPdt(jobCardNo: string, valueIso: string | null): MsdResult {
    if (!this.getJobCard(jobCardNo)) return { status: 'rejected', detail: 'Job card not found' };
    run(this.db, 'UPDATE msd_job_cards SET recommended_pdt = ?, updated_at = ? WHERE job_card_no = ?', [
      valueIso,
      nowIso(),
      jobCardNo,
    ]);
    this.log('saveRecommendedPdt', 'OUTBOUND', 'confirmed', { jobCardNo, valueIso }, jobCardNo);
    return { status: 'confirmed' };
  }

  commitPdt(jobCardNo: string, valueIso: string): MsdResult {
    if (!this.getJobCard(jobCardNo)) return { status: 'rejected', detail: 'Job card not found' };
    run(this.db, 'UPDATE msd_job_cards SET committed_pdt = ?, updated_at = ? WHERE job_card_no = ?', [
      valueIso,
      nowIso(),
      jobCardNo,
    ]);
    this.log('commitPdt', 'OUTBOUND', 'confirmed', { jobCardNo, valueIso }, jobCardNo);
    return { status: 'confirmed' };
  }

  addLine(input: {
    jobCardNo: string;
    kind: 'LABOUR' | 'PART' | 'OTHER';
    description: string;
    quantity: number;
    unitPaise: number;
    sourceRef?: string;
    state?: string;
  }): { lineId: string; amountPaise: number } {
    const amountPaise = input.quantity * input.unitPaise;
    const id = newId('msdline');
    run(
      this.db,
      `INSERT INTO msd_estimate_lines
        (id, job_card_no, kind, description, quantity, unit_paise, amount_paise, state, source_ref)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        id,
        input.jobCardNo,
        input.kind,
        input.description,
        input.quantity,
        input.unitPaise,
        amountPaise,
        input.state ?? 'OPEN',
        input.sourceRef ?? null,
      ],
    );
    const total = Number(
      one<{ t: number }>(
        this.db,
        "SELECT COALESCE(SUM(amount_paise),0) AS t FROM msd_estimate_lines WHERE job_card_no = ? AND state != 'VOID'",
        [input.jobCardNo],
      )?.t ?? 0,
    );
    run(this.db, 'UPDATE msd_job_cards SET estimate_paise = ?, invoice_paise = ?, updated_at = ? WHERE job_card_no = ?', [
      total,
      total,
      nowIso(),
      input.jobCardNo,
    ]);
    this.log('addLine', 'OUTBOUND', 'confirmed', { ...input }, input.jobCardNo);
    return { lineId: id, amountPaise };
  }

  /** AUD-5.2: removing a returned part line so the customer is never over-billed. */
  voidLinesBySourceRef(jobCardNo: string, sourceRef: string): number {
    const rows = all<{ id: string; amount_paise: number }>(
      this.db,
      "SELECT id, amount_paise FROM msd_estimate_lines WHERE job_card_no = ? AND source_ref = ? AND state != 'VOID'",
      [jobCardNo, sourceRef],
    );
    for (const row of rows) {
      run(this.db, "UPDATE msd_estimate_lines SET state = 'VOID' WHERE id = ?", [row.id]);
    }
    const total = Number(
      one<{ t: number }>(
        this.db,
        "SELECT COALESCE(SUM(amount_paise),0) AS t FROM msd_estimate_lines WHERE job_card_no = ? AND state != 'VOID'",
        [jobCardNo],
      )?.t ?? 0,
    );
    run(this.db, 'UPDATE msd_job_cards SET estimate_paise = ?, invoice_paise = ?, updated_at = ? WHERE job_card_no = ?', [
      total,
      total,
      nowIso(),
      jobCardNo,
    ]);
    this.log('voidLines', 'OUTBOUND', 'confirmed', { jobCardNo, sourceRef, removed: rows.length }, jobCardNo);
    return rows.length;
  }

  confirmInvoicePayment(jobCardNo: string, amountPaise: number, reference: string): MsdResult {
    if (!this.getJobCard(jobCardNo)) return { status: 'rejected', detail: 'Job card not found' };
    run(
      this.db,
      "UPDATE msd_job_cards SET status = 'PAID', invoice_paise = ?, updated_at = ? WHERE job_card_no = ?",
      [amountPaise, nowIso(), jobCardNo],
    );
    this.log('confirmInvoicePayment', 'OUTBOUND', 'confirmed', { jobCardNo, amountPaise, reference }, jobCardNo);
    return { status: 'confirmed' };
  }

  closeJobCard(jobCardNo: string): MsdResult {
    if (!this.getJobCard(jobCardNo)) return { status: 'rejected', detail: 'Job card not found' };
    run(this.db, "UPDATE msd_job_cards SET status = 'CLOSED', updated_at = ? WHERE job_card_no = ?", [
      nowIso(),
      jobCardNo,
    ]);
    this.log('closeJobCard', 'OUTBOUND', 'confirmed', { jobCardNo }, jobCardNo);
    return { status: 'confirmed' };
  }

  // --- external (inbound) events used by chaos controls --------------------

  externalCancel(jobCardNo: string): void {
    run(this.db, "UPDATE msd_job_cards SET status = 'CANCELLED', updated_at = ? WHERE job_card_no = ?", [
      nowIso(),
      jobCardNo,
    ]);
    this.log('externalCancel', 'INBOUND', 'received', { jobCardNo }, jobCardNo);
  }

  externalEditCommittedPdt(jobCardNo: string, valueIso: string): void {
    run(this.db, 'UPDATE msd_job_cards SET committed_pdt = ?, updated_at = ? WHERE job_card_no = ?', [
      valueIso,
      nowIso(),
      jobCardNo,
    ]);
    this.log('externalEditCommittedPdt', 'INBOUND', 'received', { jobCardNo, valueIso }, jobCardNo);
  }

  private log(
    operation: string,
    direction: 'OUTBOUND' | 'INBOUND',
    result: string,
    payload: unknown,
    jobCardNo?: string,
  ): void {
    run(
      this.db,
      `INSERT INTO msd_sync_log (id, job_card_no, operation, direction, payload, result, at)
       VALUES (?,?,?,?,?,?,?)`,
      [newId('msdlog'), jobCardNo ?? null, operation, direction, JSON.stringify(payload), result, nowIso()],
    );
  }
}
