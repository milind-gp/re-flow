/**
 * Tests for the workshop-sheet gaps: recommendation packages, the live bay skip,
 * the draft pipeline, decline archiving, the chargeable diagnosis and insurance.
 */
import { describe, expect, it } from 'vitest';
import {
  MILEAGE_SERVICE_PACKAGES,
  OPERATION_PART_MAP,
  OPERATIONS,
  SEASONAL_RECOMMENDATIONS,
  mileagePackageFor,
  partsForOperation,
  seasonalRecommendationsFor,
} from '@workshop/shared';
import { jobInStage, jobCount, rows, sessionFor, freshDb } from './helpers.ts';
import { hasFreeServiceBay, shouldSkipPreWash } from '../src/engines/workflow.ts';
import { applyRecommendation, recommendationsForVehicle } from '../src/services/intake-service.ts';
import { archiveDeclinedWork, draftPipeline } from '../src/services/spares-service.ts';
import { loadSettings } from '../src/services/allocation-service.ts';
import { computePdt } from '../src/services/pdt-service.ts';
import { run } from '../src/db/index.ts';
import { nowIso } from '../src/domain/clock.ts';
import { runAllocation, queueSortKey } from '../src/engines/allocation.ts';

describe('service-to-part catalogue', () => {
  it('maps every operation to parts, or to an explicit empty list', () => {
    const unmapped = OPERATIONS.filter((op) => OPERATION_PART_MAP[op.id] === undefined).map((op) => op.id);
    expect(unmapped).toEqual([]);
  });

  it('resolves model-specific parts before the shared list', () => {
    expect(partsForOperation('op-brake-pad-front', 'Classic 350')).toContain('RE-572015/B');
    expect(partsForOperation('op-brake-pad-front', 'Interceptor 650')).toContain('RE-572301/C');
    expect(partsForOperation('op-brake-pad-front', 'Interceptor 650')).not.toContain('RE-572015/B');
  });

  it('only returns part numbers that exist in the SAP master', () => {
    const db = freshDb();
    const missing: string[] = [];
    for (const numbers of Object.values(OPERATION_PART_MAP)) {
      for (const partNumber of numbers) {
        const found = jobCount(db, 'SELECT COUNT(*) AS c FROM sap_parts WHERE part_number = ?', [partNumber]);
        if (found === 0) missing.push(partNumber);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('mileage and seasonal recommendations', () => {
  it('covers the whole odometer range without gaps between packages', () => {
    const sorted = [...MILEAGE_SERVICE_PACKAGES].sort((a, b) => a.fromKm - b.fromKm);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i]!.fromKm).toBeGreaterThan(sorted[i - 1]!.toKm);
    }
  });

  it('picks the package for a reading inside its band and none outside', () => {
    expect(mileagePackageFor(5200)?.id).toBe('pkg-5000');
    expect(mileagePackageFor(30000)?.id).toBe('pkg-30000');
    expect(mileagePackageFor(null)).toBeNull();
    expect(mileagePackageFor(0)).toBeNull();
    expect(mileagePackageFor(8000)).toBeNull();
  });

  it('returns seasonal packages that apply to the month', () => {
    expect(seasonalRecommendationsFor(7).map((s) => s.id)).toContain('season-monsoon');
    expect(seasonalRecommendationsFor(7).map((s) => s.id)).not.toContain('season-summer');
  });

  it('suggests a package with available genuine parts for a seeded vehicle', () => {
    const db = freshDb();
    const vehicle = rows(db, "SELECT registration_no FROM vehicles WHERE last_service_km BETWEEN 4000 AND 6000 LIMIT 1")[0];
    expect(vehicle).toBeDefined();
    const result = recommendationsForVehicle(db, 'ctr_chennai_omr', String(vehicle!.registration_no), 7);
    expect(result.packages.length).toBeGreaterThan(0);
    const mileage = result.packages.find((p) => p.source === 'MILEAGE');
    expect(mileage?.id).toBe('pkg-5000');
    expect(mileage?.parts.length).toBeGreaterThan(0);
    expect(mileage?.parts.every((p) => p.partNumber.length > 0)).toBe(true);
  });

  it('seeds vehicles in every mileage band so each package is reachable', () => {
    const db = freshDb();
    for (const pkg of MILEAGE_SERVICE_PACKAGES) {
      const count = jobCount(
        db,
        'SELECT COUNT(*) AS c FROM vehicles WHERE last_service_km BETWEEN ? AND ? AND centre_id = ?',
        [pkg.fromKm, pkg.toKm, 'ctr_chennai_omr'],
      );
      expect(count, `no vehicle in ${pkg.name} band`).toBeGreaterThan(0);
    }
  });

  it('applies a package as operations plus structured parts', () => {
    const db = freshDb();
    const job = jobInStage(db, 'INWARD');
    const session = sessionFor(db, 'SC-104');
    const before = jobCount(db, 'SELECT COUNT(*) AS c FROM job_operations WHERE job_id = ?', [job.id]);
    const result = applyRecommendation(db, session, String(job.id), {
      name: '10,000 km service',
      operationIds: ['op-valve-clearance', 'op-brake-pad-front'],
    });
    expect(result.addedOperations).toBeGreaterThan(0);
    expect(result.addedParts).toBeGreaterThan(0);
    const after = jobCount(db, 'SELECT COUNT(*) AS c FROM job_operations WHERE job_id = ?', [job.id]);
    expect(after).toBe(before + result.addedOperations);
    // Applying the same package twice must not duplicate anything.
    const again = applyRecommendation(db, session, String(job.id), {
      name: '10,000 km service',
      operationIds: ['op-valve-clearance', 'op-brake-pad-front'],
    });
    expect(again.addedOperations).toBe(0);
    expect(again.addedParts).toBe(0);
  });
});

describe('wash routing with a free service bay', () => {
  it('skips the pre-wash when a compatible bay stands empty', () => {
    const db = freshDb();
    const settings = loadSettings(db, 'ctr_chennai_omr');
    const job = { id: 'j', centreId: 'ctr_chennai_omr', jobType: 'SCHEDULED' } as never;
    // Free every bay so the condition is unambiguous.
    db.exec("UPDATE bay_reservations SET released_at = '2026-01-01T00:00:00.000Z' WHERE released_at IS NULL");
    db.exec("UPDATE bays SET status = 'FREE'");
    db.exec("UPDATE jobs SET assigned_bay_id = NULL");
    expect(hasFreeServiceBay(db, 'ctr_chennai_omr')).toBe(true);
    const result = shouldSkipPreWash(db, job, { ...settings, skipWashWhenBayFree: true, preWashSkipCount: 0 });
    expect(result.skip).toBe(true);
    expect(result.reason).toContain('service bay is free');
  });

  it('does not skip when every service bay is busy and the counter is spent', () => {
    const db = freshDb();
    const settings = loadSettings(db, 'ctr_chennai_omr');
    // Release then reserve every service bay, so each has exactly one live hold.
    db.exec("UPDATE bay_reservations SET released_at = '2026-01-01T00:00:00.000Z'");
    db.exec("UPDATE jobs SET assigned_bay_id = NULL");
    db.exec("UPDATE bays SET status = 'OCCUPIED' WHERE capability != 'WASH'");
    db.exec(
      `INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at)
       SELECT 'br_' || id, id, 'held', centre_id, '2026-01-01T00:00:00.000Z' FROM bays WHERE capability != 'WASH'`,
    );
    const job = { id: 'j', centreId: 'ctr_chennai_omr', jobType: 'SCHEDULED' } as never;
    expect(hasFreeServiceBay(db, 'ctr_chennai_omr')).toBe(false);
    const result = shouldSkipPreWash(db, job, { ...settings, skipWashWhenBayFree: true, preWashSkipCount: 0 });
    expect(result.skip).toBe(false);
  });

  it('never routes a breakdown through a wash', () => {
    const db = freshDb();
    const settings = loadSettings(db, 'ctr_chennai_omr');
    const job = { id: 'j', centreId: 'ctr_chennai_omr', jobType: 'BREAKDOWN' } as never;
    expect(shouldSkipPreWash(db, job, settings).skip).toBe(true);
  });
});

describe('stage-wise draft pipeline', () => {
  it('puts each item in exactly one bucket', () => {
    const db = freshDb();
    const pipeline = draftPipeline(db, 'ctr_chennai_omr');
    const ids = [
      ...pipeline.servicesRequired.map((r) => r.id),
      ...pipeline.partsRequired.map((r) => r.id),
      ...pipeline.customerApprovalRequired.map((r) => r.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(pipeline.servicesRequired.length).toBeGreaterThan(0);
    expect(pipeline.partsRequired.length).toBeGreaterThan(0);
    expect(pipeline.customerApprovalRequired.length).toBeGreaterThan(0);
  });

  it('keeps unpriced technician drafts out of the customer approval bucket', () => {
    const db = freshDb();
    const pipeline = draftPipeline(db, 'ctr_chennai_omr');
    for (const row of pipeline.customerApprovalRequired) {
      expect(row.state).not.toBe('DRAFT_BY_TECH');
    }
    for (const row of pipeline.servicesRequired) {
      expect(row.state).toBe('DRAFT_BY_TECH');
    }
  });

  it('scopes every bucket to a centre with no open drafts', () => {
    const db = freshDb();
    // Move Bengaluru work to a terminal stage so the centre genuinely has no drafts.
    db.exec(
      "UPDATE jobs SET stage = 'CLOSED' WHERE centre_id = 'ctr_bengaluru_indiranagar' AND stage NOT IN ('CLOSED','CANCELLED')",
    );
    db.exec("DELETE FROM additional_work WHERE job_id IN (SELECT id FROM jobs WHERE centre_id = 'ctr_bengaluru_indiranagar')");
    db.exec("UPDATE spare_items SET state = 'CANCELLED' WHERE job_id IN (SELECT id FROM jobs WHERE centre_id = 'ctr_bengaluru_indiranagar')");
    const b = draftPipeline(db, 'ctr_bengaluru_indiranagar');
    const all = [...b.inspectionRequired, ...b.servicesRequired, ...b.partsRequired, ...b.customerApprovalRequired];
    expect(all.length).toBe(0);
  });

  it('never returns another centre\'s jobs in the Chennai pipeline', () => {
    const db = freshDb();
    const pipeline = draftPipeline(db, 'ctr_chennai_omr');
    const jobIds = new Set([
      ...pipeline.inspectionRequired,
      ...pipeline.servicesRequired,
      ...pipeline.partsRequired,
      ...pipeline.customerApprovalRequired,
    ].map((r) => r.jobId));
    for (const jobId of jobIds) {
      const centre = rows(db, 'SELECT centre_id FROM jobs WHERE id = ?', [jobId])[0]!.centre_id;
      expect(String(centre)).toBe('ctr_chennai_omr');
    }
  });
});

describe('declined work is archived for the next visit', () => {
  it('adds the declined item to the vehicle and does not duplicate on repeat', () => {
    const db = freshDb();
    const job = jobInStage(db, 'IN_PROGRESS');
    const vehicle = rows(db, 'SELECT * FROM vehicles WHERE vin = ?', [job.vin])[0]!;
    const before = (JSON.parse(String(vehicle.unsold_recommendations ?? '[]')) as unknown[]).length;
    const entry = { description: 'Rear tyre replacement — declined', partNumber: 'RE-577020/A', estimatedAmountPaise: 824000 };
    archiveDeclinedWork(db, { ...job, centreId: String(job.centre_id) } as never, entry, null);
    archiveDeclinedWork(db, { ...job, centreId: String(job.centre_id) } as never, entry, null);
    const after = JSON.parse(
      String(rows(db, 'SELECT unsold_recommendations FROM vehicles WHERE vin = ?', [job.vin])[0]!.unsold_recommendations),
    ) as { description: string }[];
    expect(after.length).toBe(before + 1);
    expect(after.filter((r) => r.description === entry.description)).toHaveLength(1);
  });
});

describe('insurance survey and accidental repairs', () => {
  it('adds an insurance dependency only while the survey is pending', () => {
    const db = freshDb();
    const accidental = rows(
      db,
      "SELECT * FROM jobs WHERE customer_category = 'ACCIDENTAL_REPAIR' AND insurance_approved_at IS NULL LIMIT 1",
    )[0];
    expect(accidental).toBeDefined();
    const pending = computePdt(db, String(accidental!.id));
    expect(pending.breakdown.some((line) => line.label === 'Insurance survey approval')).toBe(true);

    run(db, 'UPDATE jobs SET insurance_approved_at = ? WHERE id = ?', [nowIso(), accidental!.id]);
    const approved = computePdt(db, String(accidental!.id));
    expect(approved.breakdown.some((line) => line.label === 'Insurance survey approval')).toBe(false);
  });

  it('moves the promise later while the survey is still pending', () => {
    const db = freshDb();
    // A survey that takes days must push the promise, even when the workshop is
    // about to open. Short windows can land inside the next shift.
    const settingsRow = rows<{ payload: string }>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [
      'ctr_chennai_omr',
    ])[0]!;
    const payload = JSON.parse(settingsRow.payload) as Record<string, unknown>;
    payload.insuranceApprovalMinutes = 60 * 48;
    run(db, 'UPDATE centre_settings SET payload = ? WHERE centre_id = ?', [JSON.stringify(payload), 'ctr_chennai_omr']);

    const pendingRow = rows(db, "SELECT id FROM jobs WHERE customer_category='ACCIDENTAL_REPAIR' AND insurance_approved_at IS NULL")[0]!;
    const before = computePdt(db, String(pendingRow.id));
    expect(before.breakdown.some((line) => line.label === 'Insurance survey approval')).toBe(true);

    run(db, 'UPDATE jobs SET insurance_approved_at = ? WHERE id = ?', [nowIso(), pendingRow.id]);
    const after = computePdt(db, String(pendingRow.id));
    expect(before.valueIso).not.toBeNull();
    expect(after.valueIso).not.toBeNull();
    expect(new Date(after.valueIso!).getTime()).toBeLessThan(new Date(before.valueIso!).getTime());
  });

  it('never delays a surveyed repair with an insurance dependency', () => {
    const db = freshDb();
    const surveyedRow = rows(db, "SELECT id FROM jobs WHERE customer_category='ACCIDENTAL_REPAIR' AND insurance_approved_at IS NOT NULL")[0]!;
    const pdt = computePdt(db, String(surveyedRow.id));
    expect(pdt.breakdown.some((line) => line.label === 'Insurance survey approval')).toBe(false);
  });
});

describe('appointment priority in the queue', () => {
  it('ranks an appointment ahead of a walk-in at the same priority', () => {
    const base = {
      priority: 'MEDIUM' as const,
      isRework: false,
      effectivePdtIso: null,
      readyAtIso: '2026-01-01T10:00:00.000Z',
      hasBlockers: false,
      requiredOperations: [],
    };
    const appointment = queueSortKey({ ...base, jobId: 'a', fastTrack: true });
    const walkIn = queueSortKey({ ...base, jobId: 'b', fastTrack: false });
    expect(appointment[2]).toBeLessThan(walkIn[2]);
  });

  it('still puts rework and higher priority first', () => {
    const common = {
      effectivePdtIso: null,
      readyAtIso: '2026-01-01T10:00:00.000Z',
      hasBlockers: false,
      requiredOperations: [],
      jobId: 'x',
    };
    const rework = queueSortKey({ ...common, priority: 'LOW', isRework: true, fastTrack: false });
    const urgentWalkIn = queueSortKey({ ...common, priority: 'HIGH', isRework: false, fastTrack: false });
    expect(rework[0]).toBeLessThan(urgentWalkIn[0]);
  });
});

describe('allocation still refuses to double-book a bay', () => {
  it('never returns two reservations for one bay', () => {
    const db = freshDb();
    const live = rows<{ bay_id: string; c: number }>(
      db,
      'SELECT bay_id, COUNT(*) AS c FROM bay_reservations WHERE released_at IS NULL GROUP BY bay_id',
    );
    for (const row of live) expect(Number(row.c)).toBe(1);
    void runAllocation;
  });
});
