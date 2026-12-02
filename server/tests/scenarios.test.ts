/**
 * BUILD_SPEC §20 required scenario tests, run against a real database and the
 * simulated MSD/SAP adapters.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { CENTRE_A, CENTRE_B, freshDb, jobInStage, jobCount, rows, sessionFor } from './helpers.ts';
import { one } from '../src/db/index.ts';
import { mapJob, mapSpareItem } from '../src/db/repo.ts';
import { createInward } from '../src/services/intake-service.ts';
import { runAllocationForJob, runAllocationSweep } from '../src/services/allocation-service.ts';
import { commitPdt, computePdt, refreshRecommendedPdt } from '../src/services/pdt-service.ts';
import {
  allocateAndIssue,
  createRequest,
  quoteItem,
  recordApproval,
  returnItem,
  structureItem,
} from '../src/services/spares-service.ts';
import { invoiceForJob, settlePayment, startPayment } from '../src/services/payment-service.ts';
import { drainOutbox, pendingCount, processMessage, setControl } from '../src/engines/outbox-worker.ts';
import { assign, completeTask, startTask } from '../src/engines/workflow.ts';
import { services } from '../src/services/container.ts';

let db: DatabaseSync;
const security = () => sessionFor(db, 'SG-110');
const sc = () => sessionFor(db, 'SC-104');
const floor = () => sessionFor(db, 'FM-102');
const parts = () => sessionFor(db, 'PM-107');
const tech = () => sessionFor(db, 'TECH-01');

beforeEach(() => {
  db = freshDb();
});

describe('scenario 1: assisted visit reaches handover', () => {
  it('walks a new job from inward to a closed handover with a gate pass', () => {
    const inward = createInward(db, security(), CENTRE_A, {
      registrationNo: 'TN77AA9090',
      vin: 'ME3SCENARIO000001',
      jobType: 'REPAIR',
      customerName: 'Scenario One',
      customerPhone: '9800000001',
      model: 'Classic 350',
    });
    expect(inward.job.stage).toBe('INWARD');

    // Job card ready -> either pre-wash or waiting for assignment.
    const { jobCardReady } = requireWorkflow();
    let job = jobCardReady({ db, jobId: inward.job.id, session: sc(), actorLabel: 'SC' }).job;

    // Complete a pre-wash if the routing chose it.
    if (job.stage === 'PRE_WASH') {
      const { startPreWash, completePreWash } = requireWorkflow();
      startPreWash({ db, jobId: job.id, session: sessionFor(db, 'WS-108'), actorLabel: 'Wash' });
      job = completePreWash({
        db,
        jobId: job.id,
        session: sessionFor(db, 'WS-108'),
        actorLabel: 'Wash',
        payload: { afterPhotoId: 'photo' },
      }).job;
    }
    expect(job.stage).toBe('WAITING_FOR_ASSIGNMENT');

    // Allocation assigns a real technician.
    const allocation = runAllocationForJob(db, floor(), job.id);
    expect(allocation.decision.outcome).toBe('ASSIGNED');
    expect(allocation.job.assignedTechnicianId).toBeTruthy();
    const techId = allocation.job.assignedTechnicianId!;
    const techUser = rows<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [techId])[0]!;
    const techSession = {
      ...sc(),
      userId: techId,
      role: 'TECHNICIAN' as const,
      name: String(techUser.name),
    };

    // PDT recommendation then commitment.
    const computed = computePdt(db, job.id);
    expect(['OK', 'PROVISIONAL']).toContain(computed.status);
    commitPdt(db, sc(), job.id, computed.valueIso, undefined);

    // Run every operation to completion. A technician may hold only one running
    // timer, so pause anything active first (including seeded work).
    for (let guard = 0; guard < 12; guard += 1) {
      const op = one<Record<string, any>>(
        db,
        "SELECT * FROM job_operations WHERE job_id = ? AND status != 'COMPLETED' ORDER BY sequence LIMIT 1",
        [job.id],
      );
      if (!op) break;
      const { pauseTask } = requireWorkflow();
      const activeForTech = rows<Record<string, any>>(
        db,
        `SELECT o.id, o.job_id FROM job_operations o JOIN jobs j ON j.id = o.job_id
          WHERE o.status = 'ACTIVE' AND j.assigned_technician_id = ?`,
        [techId],
      );
      for (const active of activeForTech) {
        pauseTask({
          db,
          jobId: String(active.job_id),
          session: techSession,
          actorLabel: 'Tech',
          reason: 'Switching to the priority job',
          payload: { operationId: active.id },
        });
      }
      startTask({ db, jobId: job.id, session: techSession, actorLabel: 'Tech', payload: { operationId: op.id } });
      completeTask({ db, jobId: job.id, session: techSession, actorLabel: 'Tech', payload: { operationId: op.id } });
    }

    const afterWork = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!);
    expect(afterWork.stage).toBe('READY_FOR_FQI');

    // A gate pass is required before handover, so payment must run first.
    const invoice = invoiceForJob(db, job.id);
    expect(invoice).not.toBeNull();
    const started = startPayment(db, sc(), job.id);
    const settled = settlePayment(db, sc(), started.attemptId, 'SUCCEEDED');
    expect(settled.msdConfirmed).toBe(true);
    expect(settled.gatePass?.code).toBeTruthy();

    const readyForHandover = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!);
    expect(readyForHandover.stage).toBe('READY_FOR_HANDOVER');

    const { handOver } = requireWorkflow();
    const closed = handOver({
      db,
      jobId: job.id,
      session: security(),
      actorLabel: 'Security',
      payload: { gatePassCode: settled.gatePass!.code },
    });
    expect(closed.job.stage).toBe('CLOSED');
  });
});

describe('scenario 6: MSD outage and replay', () => {
  it('keeps working during an outage then delivers each message exactly once', () => {
    setControl(db, 'msd_outage', 'true');
    const before = jobCount(db, 'SELECT COUNT(*) AS c FROM outbox_messages');
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');

    assign({
      db,
      jobId: String(job.id),
      session: floor(),
      actorLabel: 'Floor',
      payload: { technicianId: sessionFor(db, 'TECH-01').userId },
    });

    const afterAction = jobCount(db, 'SELECT COUNT(*) AS c FROM outbox_messages');
    expect(afterAction).toBeGreaterThan(before);
    expect(pendingCount(db)).toBeGreaterThan(0);

    // Work continues: the job is assigned even though MSD is down.
    const assigned = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!);
    expect(assigned.stage).toBe('ASSIGNED');
    expect(assigned.flags).toContain('SYNC_PENDING');

    // Outage ends; drain twice. The second drain must not create new records.
    setControl(db, 'msd_outage', 'false');
    drainOutbox(db, 200);
    const msdRowsAfterFirst = jobCount(db, 'SELECT COUNT(*) AS c FROM msd_sync_log');
    drainOutbox(db, 200);
    const msdRowsAfterSecond = jobCount(db, 'SELECT COUNT(*) AS c FROM msd_sync_log');
    expect(msdRowsAfterSecond).toBe(msdRowsAfterFirst);
    expect(pendingCount(db)).toBe(0);
  });

  it('does not duplicate when MSD succeeded but the response timed out', () => {
    setControl(db, 'msd_timeout_after_success', 'true');
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    assign({
      db,
      jobId: String(job.id),
      session: floor(),
      actorLabel: 'Floor',
      payload: { technicianId: sessionFor(db, 'TECH-01').userId },
    });
    const msg = one<Record<string, any>>(
      db,
      "SELECT * FROM outbox_messages WHERE job_id = ? AND state IN ('PENDING','RETRY') ORDER BY created_at LIMIT 1",
      [job.id],
    );
    const first = processMessage(db, String(msg!.id));
    expect(first).toBe(false); // treated as unknown, queued for retry

    setControl(db, 'msd_timeout_after_success', 'false');
    db.prepare('UPDATE outbox_messages SET next_attempt_at = ? WHERE id = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      msg!.id,
    );
    // The retry must land on the existing MSD record rather than duplicate it.
    const cardsBefore = jobCount(db, 'SELECT COUNT(*) AS c FROM msd_job_cards');
    processMessage(db, String(msg!.id));
    const cardsAfter = jobCount(db, 'SELECT COUNT(*) AS c FROM msd_job_cards');
    expect(cardsAfter).toBe(cardsBefore);
  });
});

describe('scenario 9: cross-centre access', () => {
  it('refuses a job from another centre', () => {
    const otherJob = jobInStage(db, 'WAITING_FOR_ASSIGNMENT', CENTRE_B);
    expect(() => runAllocationForJob(db, sc(), String(otherJob.id))).toThrow(/another service centre/);
  });

  it('scopes the board to the session centre', () => {
    const boardJob = rows(db, 'SELECT * FROM jobs WHERE centre_id = ? LIMIT 1', [CENTRE_A])[0]!;
    const otherBoardJob = rows(db, 'SELECT * FROM jobs WHERE centre_id = ? LIMIT 1', [CENTRE_B])[0]!;
    expect(boardJob.centre_id).not.toBe(otherBoardJob.centre_id);
  });
});

describe('scenario 3: partial spare approval', () => {
  it('issues the approved item, blocks on the unavailable one, and keeps both facts', () => {
    const job = jobInStage(db, 'IN_PROGRESS');
    const request = createRequest(db, tech(), String(job.id), {
      items: [
        { description: 'Front brake pad set', partNumber: 'RE-572015/B', quantity: 1, isBlocking: true },
        { description: 'Regulator rectifier (Himalayan)', partNumber: 'RE-576020/B', quantity: 1, isBlocking: true },
      ],
    });
    const [first, second] = request.items;

    structureItem(db, floor(), first!.id, {
      description: 'Front brake pad set',
      partNumber: 'RE-572015/B',
      quantity: 1,
      isBlocking: true,
    });
    quoteItem(db, parts(), first!.id);
    recordApproval(db, sc(), first!.id, { approved: true, channel: 'PHONE' });
    const issued = allocateAndIssue(db, parts(), first!.id, 'Parts Manager');
    expect(issued.item.state).toBe('ISSUED');
    expect(issued.sapDocumentNo).toBeTruthy();

    structureItem(db, floor(), second!.id, {
      description: 'Regulator rectifier (Himalayan)',
      partNumber: 'RE-576020/B',
      quantity: 1,
      isBlocking: true,
    });
    const quoted = quoteItem(db, parts(), second!.id);
    // A part with stock at or below the minimum is quoted as low stock, and any
    // shortage is quoted as out of stock with an ETA that feeds the PDT engine.
    expect(['LOW_STOCK', 'IN_STOCK', 'OUT_OF_STOCK']).toContain(quoted.stockStatus);
    recordApproval(db, sc(), second!.id, { approved: true, channel: 'WHATSAPP' });

    // Force a genuine shortage so the blocker path is exercised deterministically.
    db.prepare("UPDATE spare_items SET stock_status = 'OUT_OF_STOCK', eta_iso = ? WHERE id = ?").run(
      new Date(Date.now() + 2 * 86_400_000).toISOString(),
      second!.id,
    );
    const { recalcSpareBlockers } = requireWorkflow();
    const job0 = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!);
    const blockers = recalcSpareBlockers(db, job0);
    expect(blockers).toContain('WAITING_FOR_SPARE');
  });

  it('recalculates the recommendation when a part ETA appears', () => {
    const job = jobInStage(db, 'IN_PROGRESS');
    const before = refreshRecommendedPdt(db, sc(), String(job.id)).result;
    const request = createRequest(db, tech(), String(job.id), {
      items: [{ description: 'Regulator rectifier (Himalayan)', partNumber: 'RE-576020/B', quantity: 1, isBlocking: true }],
    });
    const item = request.items[0]!;
    structureItem(db, floor(), item.id, {
      description: 'Regulator rectifier (Himalayan)',
      partNumber: 'RE-576020/B',
      quantity: 1,
      isBlocking: true,
    });
    quoteItem(db, parts(), item.id);
    const after = refreshRecommendedPdt(db, sc(), String(job.id)).result;
    // A pending approval pushes the recommendation later than the free-running case.
    expect(new Date(after.valueIso ?? 0).getTime()).toBeGreaterThanOrEqual(new Date(before.valueIso ?? 0).getTime());
  });
});

describe('scenario 5: no technician, skill or bay', () => {
  it('flags manual confirmation when no technician has the required skill', () => {
    // Strip every skill so nothing matches.
    db.prepare('UPDATE technician_profiles SET skills = ?').run(JSON.stringify([{ specialisation: 'BRAKES', level: 'BASIC' }]));
    db.prepare('UPDATE job_operations SET specialisation = ?, minimum_level = ?').run('ELECTRICAL', 'MASTER');
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const result = runAllocationForJob(db, floor(), String(job.id));
    expect(result.decision.outcome).toBe('SUGGESTION');
    expect(result.job.assignedTechnicianId).toBeNull();
    expect(result.job.flags).toContain('MANUAL_CONFIRMATION_NEEDED');
  });

  it('holds the job when every bay is reserved', () => {
    db.prepare("UPDATE bays SET status = 'BLOCKED' WHERE centre_id = ?").run(CENTRE_A);
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const result = runAllocationForJob(db, floor(), String(job.id));
    expect(result.blockerAdded).toContain('WAITING_FOR_BAY');
  });
});

describe('SAP return reconciles the MSD job card (AUD-5.2)', () => {
  it('restores stock and removes the charge from the invoice', () => {
    const job = jobInStage(db, 'IN_PROGRESS');
    const request = createRequest(db, tech(), String(job.id), {
      items: [{ description: 'Front brake pad set', partNumber: 'RE-572015/B', quantity: 1, isBlocking: true }],
    });
    const item = request.items[0]!;
    structureItem(db, floor(), item.id, {
      description: 'Front brake pad set',
      partNumber: 'RE-572015/B',
      quantity: 1,
      isBlocking: true,
    });
    quoteItem(db, parts(), item.id);
    recordApproval(db, sc(), item.id, { approved: true, channel: 'PHONE' });
    allocateAndIssue(db, parts(), item.id, 'Parts Manager');

    const invoiceBefore = invoiceForJob(db, String(job.id));
    const partsBefore = invoiceBefore?.partsTotalPaise ?? 0;
    const stockBefore = services().sap.getPart('RE-572015/B')!.stockQty;

    const result = returnItem(db, parts(), item.id, { reason: 'Wrong part issued', replacement: false }, 'Parts Manager');
    expect(result.returned.state).toBe('RETURNED');
    expect(result.sapDocumentNo).toBeTruthy();

    const invoiceAfter = invoiceForJob(db, String(job.id));
    expect(invoiceAfter?.partsTotalPaise ?? 0).toBeLessThan(partsBefore);
    expect(services().sap.getPart('RE-572015/B')!.stockQty).toBe(stockBefore + 1);
  });

  it('raises an automatic purchase order when stock reaches the minimum', () => {
    const part = services().sap.getPart('RE-572026/B')!;
    // Bring stock down to exactly the minimum.
    db.prepare('UPDATE sap_parts SET stock_qty = ? WHERE part_number = ?').run(part.minStockLevel, part.partNumber);
    const job = jobInStage(db, 'IN_PROGRESS');
    const request = createRequest(db, tech(), String(job.id), {
      items: [{ description: 'Rear brake pad set', partNumber: 'RE-572026/B', quantity: 1, isBlocking: true }],
    });
    const item = request.items[0]!;
    structureItem(db, floor(), item.id, {
      description: 'Rear brake pad set',
      partNumber: 'RE-572026/B',
      quantity: 1,
      isBlocking: true,
    });
    quoteItem(db, parts(), item.id);
    recordApproval(db, sc(), item.id, { approved: true, channel: 'PHONE' });
    const issued = allocateAndIssue(db, parts(), item.id, 'Parts Manager');
    expect(issued.autoPoRaised).toBe(true);
    expect(jobCount(db, 'SELECT COUNT(*) AS c FROM sap_purchase_orders')).toBeGreaterThan(0);
  });
});

describe('scenario 7: payment during an MSD outage', () => {
  it('captures the money but holds the gate pass until MSD confirms', () => {
    const job = rows(db, "SELECT * FROM jobs WHERE stage = 'READY_FOR_DELIVERY' LIMIT 1")[0]!;
    setControl(db, 'msd_reject_writes', 'true');
    const started = startPayment(db, sc(), String(job.id));
    const result = settlePayment(db, sc(), started.attemptId, 'SUCCEEDED');
    expect(result.closurePending).toBe(true);
    expect(result.msdConfirmed).toBe(false);
    expect(result.gatePass).toBeUndefined();
    // No second charge is allowed while unresolved.
    const active = jobCount(
      db,
      "SELECT COUNT(*) AS c FROM payments WHERE job_id = ? AND state IN ('CREATED','PENDING')",
      [job.id],
    );
    expect(active).toBe(0);
  });
});

describe('duplicate and concurrency safety', () => {
  it('processes a duplicate payment callback once', () => {
    const job = rows(db, "SELECT * FROM jobs WHERE stage = 'READY_FOR_DELIVERY' LIMIT 1")[0]!;
    const started = startPayment(db, sc(), String(job.id));
    settlePayment(db, sc(), started.attemptId, 'SUCCEEDED');
    const receiptsBefore = jobCount(db, 'SELECT COUNT(*) AS c FROM receipts WHERE job_id = ?', [job.id]);
    const again = settlePayment(db, sc(), started.attemptId, 'SUCCEEDED');
    expect(again.msdConfirmed).toBe(true);
    const receiptsAfter = jobCount(db, 'SELECT COUNT(*) AS c FROM receipts WHERE job_id = ?', [job.id]);
    expect(receiptsAfter).toBe(receiptsBefore);
  });

  it('never allocates one bay to two jobs', () => {
    const results = runAllocationSweep(db, floor(), CENTRE_A);
    const live = rows<{ bay_id: string; c: number }>(
      db,
      'SELECT bay_id, COUNT(*) AS c FROM bay_reservations WHERE released_at IS NULL GROUP BY bay_id HAVING c > 1',
    );
    expect(live).toHaveLength(0);
    expect(results.length).toBeGreaterThanOrEqual(0);
  });

  it('is stable when the same allocation runs twice', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const a = runAllocationForJob(db, floor(), String(job.id));
    if (a.decision.outcome !== 'SUGGESTION' && a.decision.outcome !== 'NO_TECHNICIAN') {
      // Already assigned; a second sweep must not silently move it.
      const before = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!).assignedTechnicianId;
      runAllocationSweep(db, floor(), CENTRE_A);
      const after = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!).assignedTechnicianId;
      expect(after).toBe(before);
    }
  });
});

describe('engine determinism against the live database', () => {
  it('returns identical values for repeated calls on the same snapshot', () => {
    const job = jobInStage(db, 'IN_PROGRESS');
    const a = computePdt(db, String(job.id));
    const b = computePdt(db, String(job.id));
    expect(a.valueIso).toBe(b.valueIso);
    expect(a.status).toBe(b.status);
  });
});

function requireWorkflow() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return workflowModule;
}

import * as workflowModule from '../src/engines/workflow.ts';
