/**
 * Demo-feedback regressions. Each block is one thing a viewer caught while
 * watching the product being used, pinned so it cannot silently come back.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { CENTRE_A, freshDb, jobInStage, rows, sessionFor } from './helpers.ts';
import { one } from '../src/db/index.ts';
import { mapJob } from '../src/db/repo.ts';
import { createInward } from '../src/services/intake-service.ts';
import { runAllocationForJob } from '../src/services/allocation-service.ts';
import { computePdt, partAvailability } from '../src/services/pdt-service.ts';
import { attendanceRoster, checkIn, quitForDay } from '../src/services/attendance-service.ts';
import { bayAvailability, serviceBaysByLeastTimeLeft } from '../src/services/bay-service.ts';
import { assign, completeTask, jobCardReady, passFqi, rejectFqi, skipWash, startFqi, startPreWash, startTask } from '../src/engines/workflow.ts';
import { services } from '../src/services/container.ts';

let db: DatabaseSync;
const security = () => sessionFor(db, 'SG-110');
const sc = () => sessionFor(db, 'SC-104');
const floor = () => sessionFor(db, 'FM-102');
const wash = () => sessionFor(db, 'WS-108');
const fqi = () => sessionFor(db, 'FQ-109');

beforeEach(() => {
  db = freshDb();
});

function createWalkIn(plate: string, vin?: string, jobType: 'SCHEDULED' | 'REPAIR' | 'BREAKDOWN' = 'REPAIR') {
  return createInward(db, security(), CENTRE_A, {
    registrationNo: plate,
    vin,
    jobType,
    customerName: 'Walk In',
    customerPhone: '9800000000',
    model: 'Classic 350',
  });
}

/** Rewrites centre settings through JSON so routing rules are deterministic. */
function patchSettings(patch: Record<string, unknown>, centreId = CENTRE_A): void {
  const row = one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [centreId])!;
  const current = JSON.parse(String(row.payload)) as Record<string, unknown>;
  db.prepare('UPDATE centre_settings SET payload = ? WHERE centre_id = ?').run(
    JSON.stringify({ ...current, ...patch }),
    centreId,
  );
}

describe('1. gate inward for a vehicle the system has never seen', () => {
  it('accepts two unknown bikes in a row with a blank VIN', () => {
    const first = createWalkIn('TN11ZZ0001');
    const second = createWalkIn('TN11ZZ0002');
    expect(first.job.id).not.toBe(second.job.id);
    expect(first.job.vin).not.toBe(second.job.vin);
    expect(first.job.jobCardNo).not.toBe(second.job.jobCardNo);
  });

  it('stores the new bike in the vehicle master so the next visit is known', () => {
    const inward = createWalkIn('TN11ZZ0003');
    const vehicle = one<Record<string, any>>(db, 'SELECT * FROM vehicles WHERE registration_no = ?', ['TN11ZZ0003']);
    expect(vehicle).not.toBeNull();
    expect(String(vehicle!.vin)).toBe(inward.job.vin);
  });

  it('never issues the same MSD job card number twice', () => {
    const numbers = new Set<string>();
    for (const plate of ['TN11ZZ0010', 'TN11ZZ0011', 'TN11ZZ0012']) {
      numbers.add(createWalkIn(plate).job.jobCardNo);
    }
    expect(numbers.size).toBe(3);
  });
});

describe('2. parts availability feeds the PDT', () => {
  it('reports a part as in stock from live SAP quantities', () => {
    const part = services().sap.listParts()[0]!;
    const availability = partAvailability(db, part.partNumber, 1);
    expect(availability.inStock).toBe(part.stockQty > 0);
    expect(availability.freeQty).toBeGreaterThanOrEqual(0);
  });

  it('falls back to procurement lead time when nothing is on the shelf', () => {
    const part = services().sap.listParts()[0]!;
    db.prepare('UPDATE sap_parts SET stock_qty = 0 WHERE part_number = ?').run(part.partNumber);
    const availability = partAvailability(db, part.partNumber, 1);
    expect(availability.inStock).toBe(false);
    expect(availability.arrivesAtIso).toBeTruthy();
    expect(availability.source).toBe('PROCUREMENT_LEAD_TIME');
  });

  it('uses an open purchase order as the ETA when one exists', () => {
    const part = services().sap.listParts()[0]!;
    db.prepare('UPDATE sap_parts SET stock_qty = 0 WHERE part_number = ?').run(part.partNumber);
    db.prepare(
      `INSERT INTO sap_purchase_orders
        (po_number, part_number, description, quantity, vendor, status, created_at, expected_delivery_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).run('PO-TEST-1', part.partNumber, part.description, 5, 'Vendor', 'OPEN', new Date().toISOString(), '2030-01-01T00:00:00.000Z');
    const availability = partAvailability(db, part.partNumber, 1);
    expect(availability.source).toBe('PURCHASE_ORDER');
    expect(availability.arrivesAtIso).toBe('2030-01-01T00:00:00.000Z');
  });

  it('does not mark an approved in-stock part as provisional', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const part = services().sap.listParts()[0]!;
    db.prepare('UPDATE sap_parts SET stock_qty = 500 WHERE part_number = ?').run(part.partNumber);
    db.prepare(
      `INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)`,
    ).run('spr_test', job.id, 'test', new Date().toISOString());
    db.prepare(
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, part_number, quantity, is_blocking, stock_status, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).run('spi_test', 'spr_test', job.id, 'APPROVED', part.description, part.partNumber, 1, 1, 'IN_STOCK', '[]', new Date().toISOString());

    const result = computePdt(db, String(job.id));
    const partLine = result.breakdown.find((line) => line.label.startsWith('Part in stock'));
    expect(partLine).toBeTruthy();
    expect(result.missingItems.join(' ')).not.toContain('no confirmed time');
  });
});

describe('3. bays are chosen by least time left, and the wait reaches the PDT', () => {
  it('lists service bays in ascending remaining time', () => {
    const settings = JSON.parse(
      String(one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [CENTRE_A])!.payload),
    );
    const ordered = serviceBaysByLeastTimeLeft(db, CENTRE_A, { ...settings, timezone: 'Asia/Kolkata' });
    expect(ordered.length).toBeGreaterThan(0);
    for (let i = 1; i < ordered.length; i += 1) {
      expect(ordered[i - 1]!.remainingMinutes).toBeLessThanOrEqual(ordered[i]!.remainingMinutes);
    }
  });

  it('takes a busy bay into account instead of pretending one is free', () => {
    const settings = JSON.parse(
      String(one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [CENTRE_A])!.payload),
    );
    const bays = bayAvailability(db, CENTRE_A, { ...settings, timezone: 'Asia/Kolkata' }).filter((b) => b.bay.capability !== 'WASH');
    const busy = bays.find((b) => b.jobId !== null);
    if (busy) expect(busy.remainingMinutes).toBeGreaterThan(0);
    expect(bays.length).toBeGreaterThan(0);
  });

  it('assigns a target bay even when every service bay is taken', () => {
    // Occupy every service bay with seeded work, then ask for a new allocation.
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const allBays = rows<Record<string, any>>(db, "SELECT * FROM bays WHERE centre_id = ? AND capability != 'WASH'", [CENTRE_A]);
    const holders = rows<Record<string, any>>(
      db,
      "SELECT id FROM jobs WHERE centre_id = ? AND id != ? LIMIT ?",
      [CENTRE_A, job.id, allBays.length],
    );
    allBays.forEach((bay, index) => {
      const holder = holders[index];
      if (!holder) return;
      db.prepare("UPDATE bays SET status = 'OCCUPIED' WHERE id = ?").run(bay.id);
      if (!one(db, "SELECT 1 AS x FROM bay_reservations WHERE bay_id = ? AND released_at IS NULL", [bay.id])) {
        db.prepare('INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at) VALUES (?,?,?,?,?)').run(
          `res_${bay.id}`,
          bay.id,
          holder.id,
          CENTRE_A,
          new Date().toISOString(),
        );
      }
    });
    const result = runAllocationForJob(db, floor(), String(job.id));
    expect(result.decision.bayId).toBeTruthy();
    expect(result.decision.reasonText).toMatch(/clears in|reserved/);
  });
});

describe('4. attendance is for every role', () => {
  it('lists the whole centre, not only technicians', () => {
    const roster = attendanceRoster(db, CENTRE_A);
    const roles = new Set(roster.map((r) => r.role));
    expect(roles.has('SC')).toBe(true);
    expect(roles.has('SECURITY')).toBe(true);
    expect(roles.has('TECHNICIAN')).toBe(true);
    expect(roles.has('FLOOR_MANAGER')).toBe(true);
  });

  it('lets a security guard mark their own attendance', () => {
    const guard = security();
    const before = attendanceRoster(db, CENTRE_A).find((r) => r.userId === guard.userId)!;
    if (!before.checkedIn) {
      const after = checkIn(db, guard, guard.userId);
      expect(after.checkedIn).toBe(true);
      expect(after.checkInAt).toBeTruthy();
    }
  });
});

describe('5. a technician leaving hands the work back', () => {
  it('pauses timers, frees the bay and reassigns or queues every open job', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const techRow = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [job.assigned_technician_id])!;
    const techSession = {
      ...security(),
      userId: String(techRow.id),
      role: 'TECHNICIAN' as const,
      name: String(techRow.name),
    };
    checkIn(db, techSession, techSession.userId);
    db.prepare('UPDATE attendance_logs SET available = 1 WHERE user_id = ?').run(techSession.userId);

    const op = one<Record<string, any>>(db, "SELECT * FROM job_operations WHERE job_id = ? AND status != 'COMPLETED' LIMIT 1", [job.id])!;
    startTask({ db, jobId: String(job.id), session: techSession, actorLabel: 'Tech', payload: { operationId: op.id } });

    const result = quitForDay(db, techSession, techSession.userId, 'Left for the day');

    const after = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [job.id])!);
    expect(after.assignedTechnicianId).not.toBe(techSession.userId);
    expect(after.assignedTechnicianId === null || after.assignedTechnicianId !== techSession.userId).toBe(true);
    expect(result.reassignedJobs.length + result.queuedJobs.length).toBeGreaterThan(0);
    const paused = one<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE id = ?', [op.id])!;
    expect(paused.status).toBe('PAUSED');
    const log = one<Record<string, any>>(db, 'SELECT * FROM attendance_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1', [
      techSession.userId,
    ])!;
    expect(log.check_out_at).toBeTruthy();
  });
});

describe('6. every handoff notifies the person who now owns the work', () => {
  it('tells the wash supervisor when a bike needs a pre-wash', () => {
    const inward = createWalkIn('TN11ZZ0100', undefined, 'SCHEDULED');
    // Force a wash: no free service bay to skip on, and no daily skip allowance.
    patchSettings({ skipWashWhenBayFree: false, preWashSkipCount: 0 });
    const job = jobCardReady({ db, jobId: inward.job.id, session: sc(), actorLabel: 'SC' }).job;
    expect(job.stage).toBe('PRE_WASH');
    const alert = one<Record<string, any>>(
      db,
      "SELECT * FROM notifications WHERE job_id = ? AND recipient_role = 'WASHING_SUPERVISOR' ORDER BY rowid DESC LIMIT 1",
      [inward.job.id],
    );
    expect(alert).not.toBeNull();
    expect(String(alert!.template_key)).toBe('WASH_ARRIVAL');
  });

  it('tells the technician who receives a job and the one who lost it', () => {
    const job = jobInStage(db, 'ASSIGNED');
    const original = String(job.assigned_technician_id);
    const other = one<Record<string, any>>(
      db,
      "SELECT * FROM users WHERE role = 'TECHNICIAN' AND centre_id = ? AND id != ? LIMIT 1",
      [CENTRE_A, original],
    )!;
    db.prepare('UPDATE attendance_logs SET available = 1 WHERE user_id = ?').run(other.id);
    const { reassign } = requireWorkflow();
    reassign({
      db,
      jobId: String(job.id),
      session: floor(),
      actorLabel: 'FM',
      reason: 'Balance the queue',
      payload: { technicianId: String(other.id) },
    });
    const newAlert = one<Record<string, any>>(
      db,
      "SELECT * FROM notifications WHERE job_id = ? AND recipient_user_id = ? AND template_key = 'REASSIGNMENT'",
      [job.id, other.id],
    );
    const oldAlert = one<Record<string, any>>(
      db,
      "SELECT * FROM notifications WHERE job_id = ? AND recipient_user_id = ? AND template_key = 'REASSIGNED_AWAY'",
      [job.id, original],
    );
    expect(newAlert).not.toBeNull();
    expect(oldAlert).not.toBeNull();
  });
});

describe('7. quality check needs evidence and failing it reassigns', () => {
  function readyForInspection() {
    const job = jobInStage(db, 'READY_FOR_FQI');
    const cycle = startFqi({ db, jobId: String(job.id), session: fqi(), actorLabel: 'FQI' }).job;
    expect(cycle.stage).toBe('FQI_IN_PROGRESS');
    const current = one<Record<string, any>>(
      db,
      'SELECT * FROM inspection_cycles WHERE job_id = ? ORDER BY cycle_number DESC LIMIT 1',
      [job.id],
    )!;
    return {
      jobId: String(job.id),
      cycleId: String(current.id),
      answers: JSON.parse(String(current.answers)) as any[],
    };
  }

  it('refuses to pass a checklist item with no photo', () => {
    const { jobId, cycleId, answers } = readyForInspection();
    const ticked = answers.map((a) => ({ ...a, result: 'PASS', photoIds: [] }));
    db.prepare('UPDATE inspection_cycles SET answers = ? WHERE id = ?').run(JSON.stringify(ticked), cycleId);
    expect(() => passFqi({ db, jobId, session: fqi(), actorLabel: 'FQI' })).toThrow(/photo/i);
  });

  it('passes once every checked item carries a photo', () => {
    const { jobId, cycleId, answers } = readyForInspection();
    const ticked = answers.map((a, i) => ({ ...a, result: 'PASS', photoIds: [`media_${i}`] }));
    db.prepare('UPDATE inspection_cycles SET answers = ? WHERE id = ?').run(JSON.stringify(ticked), cycleId);
    // Whatever triggered the ride rule (job type or a brake complaint), record it
    // so this test stays about photo evidence.
    db.prepare(
      `INSERT INTO test_rides (id, job_id, inspection_cycle_id, out_km, in_km, distance_km, flagged, recorded_at, recorded_by_user_id)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    ).run(`ride_${jobId}`, jobId, cycleId, 1000, 1005, 5, 0, new Date().toISOString(), 'fqi');
    const result = passFqi({ db, jobId, session: fqi(), actorLabel: 'FQI' });
    expect(['POST_WASH', 'READY_FOR_DELIVERY']).toContain(result.job.stage);
  });

  it('sends the rework to a technician, reserves a bay and alerts both', () => {
    const { jobId } = readyForInspection();
    const before = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId])!);
    const result = rejectFqi({ db, jobId, session: fqi(), actorLabel: 'FQI', reason: 'Brake free play out of spec' });
    expect(result.job.stage).toBe('FQI_REWORK');
    expect(result.job.assignedTechnicianId).toBeTruthy();
    const toFloor = one<Record<string, any>>(
      db,
      "SELECT * FROM notifications WHERE job_id = ? AND recipient_role = 'FLOOR_MANAGER' AND template_key = 'REWORK_RAISED'",
      [jobId],
    );
    const toTech = one<Record<string, any>>(
      db,
      "SELECT * FROM notifications WHERE job_id = ? AND recipient_role = 'TECHNICIAN' AND template_key = 'REWORK_ASSIGNED'",
      [jobId],
    );
    expect(toFloor).not.toBeNull();
    expect(toTech).not.toBeNull();
    void before;
  });
});

describe('8. washing is live and can be skipped', () => {
  it('occupies a wash bay while a wash runs and frees it afterwards', () => {
    const inward = createWalkIn('TN11ZZ0200', undefined, 'SCHEDULED');
    patchSettings({ skipWashWhenBayFree: false, preWashSkipCount: 0 });
    const job = jobCardReady({ db, jobId: inward.job.id, session: sc(), actorLabel: 'SC' }).job;
    expect(job.stage).toBe('PRE_WASH');

    const started = startPreWash({ db, jobId: job.id, session: wash(), actorLabel: 'Wash' }).job;
    expect(started.assignedBayId).toBeTruthy();
    const bay = one<Record<string, any>>(db, 'SELECT * FROM bays WHERE id = ?', [started.assignedBayId])!;
    expect(String(bay.capability)).toBe('WASH');
    expect(String(bay.status)).toBe('OCCUPIED');

    const again = startPreWash({ db, jobId: job.id, session: wash(), actorLabel: 'Wash' }).job;
    expect(again.stage).toBe('PRE_WASH');

    const { completePreWash } = requireWorkflow();
    completePreWash({ db, jobId: job.id, session: wash(), actorLabel: 'Wash', payload: { afterPhotoId: 'photo_after' } });
    const freed = one<Record<string, any>>(db, 'SELECT * FROM bays WHERE id = ?', [started.assignedBayId])!;
    expect(String(freed.status)).toBe('FREE');
  });

  it('skips the wash, frees the bay and moves the bike on', () => {
    const inward = createWalkIn('TN11ZZ0201', undefined, 'SCHEDULED');
    patchSettings({ skipWashWhenBayFree: false, preWashSkipCount: 0 });
    const job = jobCardReady({ db, jobId: inward.job.id, session: sc(), actorLabel: 'SC' }).job;
    startPreWash({ db, jobId: job.id, session: wash(), actorLabel: 'Wash' });

    const skipped = skipWash({
      db,
      jobId: job.id,
      session: wash(),
      actorLabel: 'Wash',
      reason: 'Service bay is free, no wash needed',
    }).job;
    expect(skipped.stage).toBe('WAITING_FOR_ASSIGNMENT');
    expect(skipped.assignedBayId).toBeNull();
    const record = one<Record<string, any>>(
      db,
      "SELECT * FROM wash_records WHERE job_id = ? AND kind = 'PRE_WASH' ORDER BY rowid DESC LIMIT 1",
      [job.id],
    )!;
    expect(Number(record.skipped)).toBe(1);
  });
});

import * as workflowModule from '../src/engines/workflow.ts';
function requireWorkflow() {
  return workflowModule;
}
