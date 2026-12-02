/** Fake payment gateway (BUILD_SPEC §14). Dealer UPI, webhook-verified. */
import type { DatabaseSync } from 'node:sqlite';
import { all, one, run } from '../db/index.ts';
import { newId } from '../db/ids.ts';

export interface PaymentStart {
  attemptId: string;
  upiIntent: string;
  amountPaise: number;
}

export class PaymentAdapter {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  start(jobId: string, invoiceRef: string, amountPaise: number): PaymentStart {
    // Enforce one active attempt per invoice.
    const active = one<Record<string, any>>(
      this.db,
      "SELECT * FROM payments WHERE job_id = ? AND state IN ('CREATED','PENDING')",
      [jobId],
    );
    if (active) {
      return {
        attemptId: String(active.id),
        upiIntent: `upi://pay?pa=smartworkshop.mocked@okaxis&am=${(Number(active.amount_paise) / 100).toFixed(2)}&tr=${active.id}`,
        amountPaise: Number(active.amount_paise),
      };
    }
    const id = newId('pay');
    const now = new Date().toISOString();
    run(
      this.db,
      `INSERT INTO payments (id, job_id, invoice_ref, amount_paise, currency, state, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?)`,
      [id, jobId, invoiceRef, amountPaise, 'INR', 'CREATED', now, now],
    );
    return {
      attemptId: id,
      upiIntent: `upi://pay?pa=smartworkshop.mocked@okaxis&am=${(amountPaise / 100).toFixed(2)}&tr=${id}`,
      amountPaise,
    };
  }

  markPending(attemptId: string): void {
    run(this.db, "UPDATE payments SET state = 'PENDING', updated_at = ? WHERE id = ? AND state = 'CREATED'", [
      new Date().toISOString(),
      attemptId,
    ]);
  }

  /** Gateway callback. Idempotent: a second identical event changes nothing. */
  settle(
    attemptId: string,
    outcome: 'SUCCEEDED' | 'FAILED',
    gatewayRef: string,
    failureReason?: string,
  ): { changed: boolean; state: string } {
    const row = one<Record<string, any>>(this.db, 'SELECT * FROM payments WHERE id = ?', [attemptId]);
    if (!row) return { changed: false, state: 'MISSING' };
    if (row.state === 'SUCCEEDED') return { changed: false, state: 'SUCCEEDED' };
    run(this.db, 'UPDATE payments SET state = ?, gateway_ref = ?, failure_reason = ?, updated_at = ? WHERE id = ?', [
      outcome,
      gatewayRef,
      failureReason ?? null,
      new Date().toISOString(),
      attemptId,
    ]);
    // A late success over a failed attempt on the same invoice needs review (BUILD_SPEC §14).
    if (outcome === 'SUCCEEDED') {
      const others = all<Record<string, any>>(
        this.db,
        "SELECT * FROM payments WHERE job_id = ? AND id != ? AND state IN ('FAILED','EXPIRED')",
        [row.job_id, attemptId],
      );
      if (others.length > 0) {
        run(this.db, 'UPDATE payments SET duplicate_flagged = 1 WHERE id = ?', [attemptId]);
      }
    }
    return { changed: true, state: outcome };
  }

  confirmMsd(attemptId: string): void {
    run(this.db, 'UPDATE payments SET msd_confirmed = 1, updated_at = ? WHERE id = ?', [
      new Date().toISOString(),
      attemptId,
    ]);
  }

  getAttempt(attemptId: string): Record<string, any> | null {
    return one(this.db, 'SELECT * FROM payments WHERE id = ?', [attemptId]);
  }

  listForJob(jobId: string): Record<string, any>[] {
    return all(this.db, 'SELECT * FROM payments WHERE job_id = ? ORDER BY created_at DESC', [jobId]);
  }
}
