/**
 * Payment, invoice, receipt, gate pass and closure (BUILD_SPEC §14).
 * Customer-safe rules: never show success without MSD confirmation.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { GatePass, Invoice, SessionUser } from '@workshop/shared';
import { all, one, run, transaction } from '../db/index.ts';
import { newId, newToken } from '../db/ids.ts';
import { loadInvoice } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import { notify, writeAudit } from '../engines/events.ts';
import { readControls } from '../engines/outbox-worker.ts';
import { WorkflowError, handOver } from '../engines/workflow.ts';
import { services } from './container.ts';
import { renderTemplate } from '../adapters/speech-message-adapter.ts';

export function invoiceForJob(db: DatabaseSync, jobId: string): Invoice | null {
  const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!job) return null;
  return loadInvoice(db, String(job.job_card_no), jobId);
}

export interface PaymentFlowResult {
  attemptId: string;
  state: string;
  receiptNo?: string;
  gatePass?: GatePass;
  closurePending?: boolean;
  msdConfirmed: boolean;
}

/** Creates (or reuses) the single active UPI attempt for the invoice. */
export function startPayment(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
): { attemptId: string; upiIntent: string; amountPaise: number; invoice: Invoice } {
  const invoice = invoiceForJob(db, jobId);
  if (!invoice) throw new WorkflowError('NO_INVOICE', 'No invoice lines exist for this job yet');
  const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (['CLOSED', 'CANCELLED'].includes(String(job?.stage))) {
    throw new WorkflowError('INVALID_STATE', 'This job is already final');
  }
  void session;
  const started = services().payments.start(jobId, invoice.ref, invoice.totalPaise);
  return { ...started, invoice };
}

/**
 * Simulated verified gateway callback. Handles:
 *  - duplicate callbacks (no double effect)
 *  - success while MSD is unavailable (closure pending, gate pass held)
 */
export function settlePayment(
  db: DatabaseSync,
  session: SessionUser | null,
  attemptId: string,
  outcome: 'SUCCEEDED' | 'FAILED',
): PaymentFlowResult {
  return transaction(db, () => {
    const { payments, msd } = services();
    const attempt = payments.getAttempt(attemptId);
    if (!attempt) throw new WorkflowError('NOT_FOUND', 'Payment attempt not found');
    const jobId = String(attempt.job_id);
    const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!job) throw new WorkflowError('NOT_FOUND', 'Job not found');

    const settled = payments.settle(attemptId, outcome, `GW-${newToken(6)}`);
    if (!settled.changed) {
      // Duplicate callback: report the existing state without side effects.
      return {
        attemptId,
        state: settled.state,
        msdConfirmed: Boolean(payments.getAttempt(attemptId)?.msd_confirmed),
      };
    }

    if (outcome === 'FAILED') {
      writeAudit(db, {
        centreId: String(job.centre_id),
        jobId,
        actorUserId: session?.userId ?? null,
        actorLabel: 'Payment gateway',
        action: 'payment.failed',
        entity: 'payment',
        entityId: attemptId,
      });
      return { attemptId, state: 'FAILED', msdConfirmed: false };
    }

    // Success: confirm with MSD before anything customer-visible. The simulated
    // outage and rejection switches must be honoured here too, or the demo would
    // show a confirmed closure while MSD is down (BUILD_SPEC §14, PAY-3).
    const controls = readControls(db);
    const msdResult = controls.msdOutage || controls.msdRejectWrites
      ? { status: 'retryable_error' as const, detail: 'MSD unavailable (simulated outage)' }
      : msd.confirmInvoicePayment(String(job.job_card_no), Number(attempt.amount_paise), attemptId);

    if (msdResult.status !== 'confirmed') {
      notify(db, {
        centreId: String(job.centre_id),
        jobId,
        recipientRole: 'SC',
        channel: 'IN_APP',
        templateKey: 'MSD_CONFIRM_PENDING',
        title: 'MSD confirmation pending',
        body: 'Payment succeeded but MSD has not confirmed the invoice. Gate pass is held.',
      });
      return { attemptId, state: 'SUCCEEDED', msdConfirmed: false, closurePending: true };
    }

    payments.confirmMsd(attemptId);

    // Digital receipt.
    const receiptNo = `RCPT-${job.job_card_no}-${String(Date.now()).slice(-5)}`;
    run(
      db,
      'INSERT INTO receipts (id, job_id, payment_id, receipt_no, amount_paise, issued_at, payload) VALUES (?,?,?,?,?,?,?)',
      [
        newId('rcpt'),
        jobId,
        attemptId,
        receiptNo,
        Number(attempt.amount_paise),
        nowIso(),
        JSON.stringify({ invoiceRef: attempt.invoice_ref, amountPaise: attempt.amount_paise }),
      ],
    );

    // Gate pass: single use, tied to job and vehicle.
    const pass: GatePass = {
      id: newId('gp'),
      jobId,
      code: `GP-${newToken(8)}`,
      issuedAt: nowIso(),
    };
    run(db, 'INSERT INTO gate_passes (id, job_id, code, issued_at) VALUES (?,?,?,?)', [
      pass.id,
      jobId,
      pass.code,
      pass.issuedAt,
    ]);

    // Security needs the pass before the bike reaches the gate, and the
    // consultant needs to know the customer is on their way out.
    notify(db, {
      centreId: String(job.centre_id),
      jobId,
      recipientRole: 'SECURITY',
      channel: 'IN_APP',
      templateKey: 'READY_FOR_HANDOVER',
      title: 'Vehicle ready for exit',
      body: `${job.registration_no} is paid and cleared. Gate pass ${pass.code}.`,
    });
    notify(db, {
      centreId: String(job.centre_id),
      jobId,
      recipientRole: 'SC',
      channel: 'IN_APP',
      templateKey: 'READY_FOR_HANDOVER',
      title: 'Paid, ready for handover',
      body: `${job.registration_no}: payment settled and gate pass issued. Hand the bike over.`,
    });

    notify(db, {
      centreId: String(job.centre_id),
      jobId,
      recipientRole: 'CUSTOMER',
      recipientPhone: String(job.customer_phone),
      channel: 'WHATSAPP',
      templateKey: 'PAYMENT_RECEIPT',
      title: 'Payment received',
      body: renderTemplate('PAYMENT_RECEIPT', {
        amount: `₹${(Number(attempt.amount_paise) / 100).toFixed(2)}`,
        reg: String(job.registration_no),
        receipt: receiptNo,
        gatePass: pass.code,
      }),
      attachmentKind: 'RECEIPT',
      attachmentRef: receiptNo,
    });

    run(
      db,
      "UPDATE jobs SET stage = 'READY_FOR_HANDOVER', committed_pdt_pending = 0, updated_at = ? WHERE id = ?",
      [nowIso(), jobId],
    );

    writeAudit(db, {
      centreId: String(job.centre_id),
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: 'Payment gateway',
      action: 'payment.succeeded',
      entity: 'payment',
      entityId: attemptId,
      after: { receiptNo, gatePass: pass.code },
    });

    return { attemptId, state: 'SUCCEEDED', msdConfirmed: true, receiptNo, gatePass: pass };
  });
}

export function activeGatePass(db: DatabaseSync, jobId: string): GatePass | null {
  const row = one<Record<string, any>>(
    db,
    'SELECT * FROM gate_passes WHERE job_id = ? AND used_at IS NULL AND revoked_at IS NULL ORDER BY issued_at DESC LIMIT 1',
    [jobId],
  );
  if (!row) return null;
  return {
    id: String(row.id),
    jobId: String(row.job_id),
    code: String(row.code),
    issuedAt: String(row.issued_at),
    usedAt: row.used_at ?? undefined,
    revokedAt: row.revoked_at ?? undefined,
    revokeReason: row.revoke_reason ?? undefined,
  };
}

export function revokeGatePass(db: DatabaseSync, session: SessionUser | null, passId: string, reason: string): void {
  const row = one<Record<string, any>>(db, 'SELECT * FROM gate_passes WHERE id = ?', [passId]);
  if (!row) throw new WorkflowError('NOT_FOUND', 'Gate pass not found');
  if (row.used_at) throw new WorkflowError('ALREADY_USED', 'This gate pass has already been used');
  run(db, 'UPDATE gate_passes SET revoked_at = ?, revoke_reason = ? WHERE id = ?', [nowIso(), reason, passId]);
  writeAudit(db, {
    centreId: '',
    jobId: String(row.job_id),
    actorUserId: session?.userId ?? null,
    actorLabel: session?.name ?? 'Service Consultant',
    action: 'gatepass.revoke',
    entity: 'gate_pass',
    entityId: passId,
    reason,
  });
}

export function verifyGatePass(
  db: DatabaseSync,
  session: SessionUser | null,
  code: string,
): { jobId: string; valid: boolean; reason?: string } {
  const trimmed = code.trim();
  const row = one<Record<string, any>>(
    db,
    'SELECT * FROM gate_passes WHERE upper(code) = upper(?)',
    [trimmed],
  );
  if (!row) return { jobId: '', valid: false, reason: 'No gate pass matches that code' };
  if (row.used_at) return { jobId: String(row.job_id), valid: false, reason: 'This gate pass was already used' };
  if (row.revoked_at) return { jobId: String(row.job_id), valid: false, reason: 'This gate pass was revoked' };
  void session;
  return { jobId: String(row.job_id), valid: true };
}

export function completeHandover(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  gatePassCode?: string,
): { job: Record<string, unknown> } {
  const result = handOver({
    db,
    jobId,
    session,
    actorLabel: session?.name ?? 'Security',
    payload: { gatePassCode },
  });
  return { job: result.job as unknown as Record<string, unknown> };
}

export function listPayments(db: DatabaseSync, centreId: string): Record<string, unknown>[] {
  return all(
    db,
    `SELECT p.*, j.job_card_no, j.registration_no FROM payments p JOIN jobs j ON j.id = p.job_id
      WHERE j.centre_id = ? ORDER BY p.created_at DESC LIMIT 100`,
    [centreId],
  ) as Record<string, unknown>[];
}

export function receiptsForJob(db: DatabaseSync, jobId: string): Record<string, unknown>[] {
  return all(db, 'SELECT * FROM receipts WHERE job_id = ? ORDER BY issued_at DESC', [jobId]) as Record<string, unknown>[];
}
