/**
 * Walkthrough regressions. Each test is a thing that went wrong while the flow
 * was being demonstrated end to end, so it cannot quietly come back.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { CENTRE_A, freshDb, jobInStage, rows, sessionFor } from './helpers.ts';
import { one } from '../src/db/index.ts';
import { isOnShiftToday, mapJob } from '../src/db/repo.ts';
import { createInward } from '../src/services/intake-service.ts';
import { computePdt } from '../src/services/pdt-service.ts';
import { attendanceRoster, checkIn } from '../src/services/attendance-service.ts';
import {
  decideAdditionalWork,
  confirmPickup,
  draftPipeline,
  matchPartForDescription,
  quoteItem,
  structureItem,
} from '../src/services/spares-service.ts';
import { completeTask, startTask } from '../src/engines/workflow.ts';
import { JOB_TYPE_OPERATIONS } from '@workshop/shared';

let db: DatabaseSync;
const security = () => sessionFor(db, 'SG-110');
const sc = () => sessionFor(db, 'SC-104');
const floor = () => sessionFor(db, 'FM-102');
const parts = () => sessionFor(db, 'PM-107');

beforeEach(() => {
  db = freshDb();
});

describe('1. pending approvals read as one wait, not one hour each', () => {
  it('folds every customer approval into a single PDT row', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    // Five lines waiting on the same phone call.
    db.prepare(
      'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)',
    ).run('spr_approval', job.id, 'test', new Date().toISOString());
    for (let i = 0; i < 5; i += 1) {
      db.prepare(
        `INSERT INTO spare_items
          (id, request_id, job_id, state, description, part_number, quantity, is_blocking, linked_photo_ids, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(`spi_appr_${i}`, 'spr_approval', job.id, 'QUOTED', `Line ${i}`, `PART-${i}`, 1, 1, '[]', new Date().toISOString());
    }

    const result = computePdt(db, String(job.id));
    const approvalRows = result.breakdown.filter((line) => line.label.startsWith('Customer approval'));
    expect(approvalRows).toHaveLength(1);
    expect(approvalRows[0]!.label).toContain('5 items');
    // One hour in total, not five.
    expect(approvalRows[0]!.minutes).toBeLessThanOrEqual(61);
  });
});

describe('2. a stale shift does not make a technician available', () => {
  it('treats an open shift from days ago as closed', () => {
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
    expect(isOnShiftToday({ check_in_at: old, check_out_at: null, available: 1 })).toBe(false);
  });

  it('treats a shift that started a few hours ago as current', () => {
    const recent = new Date(Date.now() - 3 * 3_600_000).toISOString();
    expect(isOnShiftToday({ check_in_at: recent, check_out_at: null, available: 1 })).toBe(true);
  });

  it('reports nobody as available before anyone checks in today', () => {
    // Move every seeded shift to days ago, as a demo left overnight would be.
    const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
    db.prepare('UPDATE attendance_logs SET check_in_at = ?, check_out_at = NULL').run(old);
    const roster = attendanceRoster(db, CENTRE_A);
    expect(roster.every((r) => !r.checkedIn)).toBe(true);
  });
});

describe('3. the diagnosis clock exists on every job type', () => {
  it('gives a scheduled service the diagnosis operation', () => {
    expect(JOB_TYPE_OPERATIONS.SCHEDULED).toContain('op-initial-diag');
  });

  it('creates a scheduled job with the diagnosis operation attached', () => {
    const inward = createInward(db, security(), CENTRE_A, {
      registrationNo: 'TN11DIAG001',
      jobType: 'SCHEDULED',
      customerName: 'Diag Owner',
      customerPhone: '9800000011',
      model: 'Classic 350',
    });
    const ops = rows<{ operation_id: string }>(
      db,
      'SELECT operation_id FROM job_operations WHERE job_id = ?',
      [inward.job.id],
    );
    expect(ops.map((o) => o.operation_id)).toContain('op-initial-diag');
  });
});

describe('4. parts can be quoted with price, stock and bin visible', () => {
  it('matches a described part to a SAP number', () => {
    const part = matchPartForDescription(db, 'front brake pad set');
    expect(part).toBeTruthy();
    const row = one<Record<string, any>>(db, 'SELECT * FROM sap_parts WHERE part_number = ?', [part!]);
    expect(row).not.toBeNull();
  });

  it('lists a structured part with stock and bin in the parts bucket', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const part = one<Record<string, any>>(db, 'SELECT * FROM sap_parts WHERE stock_qty > 0 LIMIT 1')!;
    db.prepare('INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)').run(
      'spr_struct',
      job.id,
      'test',
      new Date().toISOString(),
    );
    db.prepare(
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, part_number, quantity, is_blocking, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      'spi_struct',
      'spr_struct',
      job.id,
      'STRUCTURED',
      String(part.description),
      String(part.part_number),
      1,
      1,
      '[]',
      new Date().toISOString(),
    );

    const bucket = draftPipeline(db, CENTRE_A).partsRequired.find((r) => r.id === 'spi_struct');
    expect(bucket).toBeTruthy();
    expect(bucket!.partNumber).toBe(String(part.part_number));
    expect(bucket!.stockQty).toBe(Number(part.stock_qty));
    expect(bucket!.binLocation).toBe(`${part.zone_code}/${part.rack_code}/${part.bin_code}`);
  });

  it('resolves a part number when the floor structures a line without one', () => {
    const job = jobInStage(db, 'ASSIGNED');
    db.prepare('INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)').run(
      'spr_nopart',
      job.id,
      'test',
      new Date().toISOString(),
    );
    db.prepare(
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, quantity, is_blocking, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run('spi_nopart', 'spr_nopart', job.id, 'REQUESTED', 'front brake pad set', 1, 1, '[]', new Date().toISOString());

    const structured = structureItem(db, floor(), 'spi_nopart', {
      description: 'front brake pad set',
      quantity: 1,
      isBlocking: true,
    });
    expect(structured.partNumber).toBeTruthy();
  });

  it('quotes a described line even when no part number was typed', () => {
    const job = jobInStage(db, 'ASSIGNED');
    db.prepare('INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)').run(
      'spr_quote',
      job.id,
      'test',
      new Date().toISOString(),
    );
    db.prepare(
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, quantity, is_blocking, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run('spi_quote', 'spr_quote', job.id, 'STRUCTURED', 'engine oil filter element', 1, 1, '[]', new Date().toISOString());

    const quoted = quoteItem(db, parts(), 'spi_quote');
    expect(quoted.state).toBe('QUOTED');
    expect(quoted.pricePerUnitPaise).toBeGreaterThan(0);
    expect(quoted.binLocation).toBeTruthy();
  });
});

describe('5. approvals complete the job instead of stranding it', () => {
  it('turns an approved recommended service into real work', () => {
    const job = jobInStage(db, 'ASSIGNED');
    db.prepare(
      `INSERT INTO additional_work
        (id, job_id, description, labour_minutes, estimated_cost_paise, state, raised_by_user_id, raised_at, linked_photo_ids, is_labour_only)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run('aw_1', job.id, 'Rear tail panel replacement', 30, 56700, 'PENDING_APPROVAL', 'tech', new Date().toISOString(), '[]', 1);

    decideAdditionalWork(db, sc(), 'aw_1', true);
    const op = one<Record<string, any>>(
      db,
      "SELECT * FROM job_operations WHERE job_id = ? AND description = 'Rear tail panel replacement'",
      [job.id],
    );
    expect(op).not.toBeNull();
    expect(String(op!.status)).toBe('NOT_STARTED');
  });

  it('moves the job to ready for inspection once the last task and pickup are done', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const techRow = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [job.assigned_technician_id])!;
    const tech = { ...secretarySession(), userId: String(techRow.id), role: 'TECHNICIAN' as const, name: String(techRow.name) };
    checkIn(db, tech, tech.userId);
    db.prepare('UPDATE attendance_logs SET available = 1 WHERE user_id = ?').run(tech.userId);

    // One approved part, issued, waiting for pickup.
    const part = one<Record<string, any>>(db, 'SELECT * FROM sap_parts WHERE stock_qty > 2 LIMIT 1')!;
    db.prepare('INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)').run(
      'spr_pick',
      job.id,
      'test',
      new Date().toISOString(),
    );
    db.prepare(
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, part_number, quantity, is_blocking, stock_status, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      'spi_pick',
      'spr_pick',
      job.id,
      'ISSUED',
      String(part.description),
      String(part.part_number),
      1,
      1,
      'IN_STOCK',
      '[]',
      new Date().toISOString(),
    );

    // Finish every open task, then confirm the pickup, which is the last gate.
    const open = rows<Record<string, any>>(db, "SELECT * FROM job_operations WHERE job_id = ? AND status != 'COMPLETED'", [job.id]);
    for (const op of open) {
      db.prepare("UPDATE job_operations SET status = 'COMPLETED', actual_minutes = 5 WHERE id = ?").run(op.id);
    }
    confirmPickup(db, tech, 'spi_pick');

    const after = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!);
    expect(after.stage).toBe('READY_FOR_FQI');
  });
});

describe('6. only the assigned technician runs the task clock', () => {
  it('lets the customer accept a recommended service from the same place as a part', () => {
    const job = jobInStage(db, 'ASSIGNED');
    db.prepare(
      `INSERT INTO additional_work
        (id, job_id, description, labour_minutes, estimated_cost_paise, state, raised_by_user_id, raised_at, linked_photo_ids, is_labour_only)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run('aw_customer', job.id, 'Rear tail panel cracked', 25, 48000, 'PENDING_APPROVAL', 'tech', new Date().toISOString(), '[]', 1);

    // What the customer's approval card lists.
    const bucket = draftPipeline(db, CENTRE_A).customerApprovalRequired;
    const row = bucket.find((r) => r.id === 'aw_customer');
    expect(row).toBeTruthy();
    expect(row!.kind).toBe('SERVICE');

    decideAdditionalWork(db, null, 'aw_customer', true);
    const decided = one<Record<string, any>>(db, 'SELECT * FROM additional_work WHERE id = ?', ['aw_customer'])!;
    expect(String(decided.state)).toBe('APPROVED');
  });

  it('refuses a consultant starting a task', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const op = one<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ? LIMIT 1', [job.id])!;
    expect(() =>
      startTask({ db, jobId: String(job.id), session: sc(), actorLabel: 'SC', payload: { operationId: op.id } }),
    ).toThrow(/technician/i);
  });

  it('refuses a technician starting a task that belongs to someone else', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const op = one<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ? LIMIT 1', [job.id])!;
    const other = one<Record<string, any>>(
      db,
      "SELECT * FROM users WHERE role = 'TECHNICIAN' AND id != ? LIMIT 1",
      [job.assigned_technician_id],
    )!;
    const session = { ...secretarySession(), userId: String(other.id), role: 'TECHNICIAN' as const, name: String(other.name) };
    expect(() =>
      startTask({ db, jobId: String(job.id), session, actorLabel: 'Tech', payload: { operationId: op.id } }),
    ).toThrow(/another technician|assigned/i);
  });

  it('lets the assigned technician start and complete a task', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const techRow = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [job.assigned_technician_id])!;
    const tech = { ...secretarySession(), userId: String(techRow.id), role: 'TECHNICIAN' as const, name: String(techRow.name) };
    const op = one<Record<string, any>>(
      db,
      "SELECT * FROM job_operations WHERE job_id = ? AND status != 'COMPLETED' LIMIT 1",
      [job.id],
    )!;
    const started = startTask({ db, jobId: String(job.id), session: tech, actorLabel: 'Tech', payload: { operationId: op.id } });
    expect(started.job.stage).toBe('IN_PROGRESS');
    const done = completeTask({ db, jobId: String(job.id), session: tech, actorLabel: 'Tech', payload: { operationId: op.id } });
    expect(done.job.stage).toMatch(/IN_PROGRESS|READY_FOR_FQI/);
  });
});

function secretarySession() {
  return sessionFor(db, 'SG-110');
}
