/** Assembles the full JobDetail view used by every role screen. */
import type { DatabaseSync } from 'node:sqlite';
import type { JobDetail, Job, PhotoAngle } from '@workshop/shared';
import { all, one } from '../db/index.ts';
import {
  loadInvoice,
  mapAdditionalWork,
  mapGatePass,
  mapInspection,
  mapJob,
  mapJobOperation,
  mapMedia,
  mapNotification,
  mapPayment,
  mapPdtVersion,
  mapSpareItem,
  mapStageEvent,
  mapTechnicalInspection,
  mapTestRide,
  mapVoc,
  mapWalkaround,
  mapWash,
} from '../db/repo.ts';

export function getJobDetail(db: DatabaseSync, jobId: string): JobDetail | null {
  const row = one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!row) return null;
  const job: Job = mapJob(row);

  const vehicle = one<Record<string, any>>(db, 'SELECT * FROM vehicles WHERE vin = ?', [job.vin]);

  const ops = all(db, 'SELECT * FROM job_operations WHERE job_id = ? ORDER BY sequence, rowid', [jobId]).map(
    mapJobOperation,
  );
  const spareItems = all(db, 'SELECT * FROM spare_items WHERE job_id = ? ORDER BY rowid', [jobId]).map(mapSpareItem);
  const additionalWork = all(db, 'SELECT * FROM additional_work WHERE job_id = ? ORDER BY raised_at', [jobId]).map(
    mapAdditionalWork,
  );
  const inspections = all(
    db,
    'SELECT * FROM inspection_cycles WHERE job_id = ? ORDER BY cycle_number',
    [jobId],
  ).map(mapInspection);
  const testRides = all(db, 'SELECT * FROM test_rides WHERE job_id = ?', [jobId]).map(mapTestRide);
  const pdtHistory = all(db, 'SELECT * FROM pdt_versions WHERE job_id = ? ORDER BY created_at', [jobId]).map(
    mapPdtVersion,
  );
  const payments = all(db, 'SELECT * FROM payments WHERE job_id = ? ORDER BY created_at', [jobId]).map(mapPayment);
  const pass = one(db, 'SELECT * FROM gate_passes WHERE job_id = ? ORDER BY issued_at DESC LIMIT 1', [jobId]);
  const events = all(db, 'SELECT * FROM stage_events WHERE job_id = ? ORDER BY at', [jobId]).map(mapStageEvent);
  const photos = all(db, 'SELECT * FROM media_assets WHERE job_id = ? ORDER BY created_at', [jobId]).map(mapMedia);
  const notifications = all(db, 'SELECT * FROM notifications WHERE job_id = ? ORDER BY created_at', [jobId]).map(
    mapNotification,
  );

  const walkRow = one(db, 'SELECT * FROM walkarounds WHERE job_id = ?', [jobId]);
  const walkaround = walkRow ? mapWalkaround(walkRow) : null;
  if (walkaround) {
    walkaround.photos = photos
      .filter((p) => p.ownerKind === 'WALKAROUND')
      .map((p) => ({ angle: p.angle as PhotoAngle, mediaId: p.id }));
  }

  const tiRow = one(db, 'SELECT * FROM technical_inspections WHERE job_id = ?', [jobId]);
  const washRows = all(db, 'SELECT * FROM wash_records WHERE job_id = ? ORDER BY rowid', [jobId]).map(mapWash);
  const vocRow = one(db, 'SELECT * FROM voc_records WHERE job_id = ?', [jobId]);

  return {
    ...job,
    vehicle: vehicle
      ? {
          id: String(vehicle.id),
          registrationNo: String(vehicle.registration_no),
          vin: String(vehicle.vin),
          model: String(vehicle.model),
          colour: String(vehicle.colour ?? ''),
          customerName: String(vehicle.customer_name),
          customerPhone: String(vehicle.customer_phone),
          purchaseDate: String(vehicle.purchase_date ?? ''),
          lastServiceDate: vehicle.last_service_at ?? undefined,
          lastServiceKm: vehicle.last_service_km ?? undefined,
          unsoldRecommendations: JSON.parse(String(vehicle.unsold_recommendations ?? '[]')),
        }
      : null,
    operations: ops,
    spareItems,
    additionalWork,
    inspections,
    testRides,
    pdtHistory,
    payments,
    gatePass: pass ? mapGatePass(pass) : null,
    invoice: loadInvoice(db, job.jobCardNo, jobId),
    walkaround,
    technicalInspection: tiRow ? mapTechnicalInspection(tiRow) : null,
    wash: washRows[washRows.length - 1] ?? null,
    voc: vocRow ? mapVoc(vocRow) : null,
    events,
    photos,
    notifications,
  };
}

export function listJobsForRole(
  db: DatabaseSync,
  centreId: string,
  role: string,
  userId: string,
): Job[] {
  const base = 'SELECT * FROM jobs WHERE centre_id = ?';
  if (role === 'TECHNICIAN') {
    return all<Record<string, any>>(db, `${base} AND assigned_technician_id = ? ORDER BY updated_at DESC`, [
      centreId,
      userId,
    ]).map(mapJob);
  }
  if (role === 'SECURITY') {
    return all<Record<string, any>>(db, `${base} AND stage IN ('INWARD','READY_FOR_HANDOVER') ORDER BY updated_at DESC`, [
      centreId,
    ]).map(mapJob);
  }
  if (role === 'SC') {
    return all<Record<string, any>>(db, `${base} AND (owner_sc_user_id = ? OR stage IN ('INWARD','WAITING_FOR_ASSIGNMENT','READY_FOR_DELIVERY','READY_FOR_HANDOVER')) ORDER BY updated_at DESC`, [
      centreId,
      userId,
    ]).map(mapJob);
  }
  return all<Record<string, any>>(db, `${base} ORDER BY updated_at DESC`, [centreId]).map(mapJob);
}

export function listMedia(db: DatabaseSync, jobId: string): Record<string, unknown>[] {
  return all<Record<string, any>>(db, 'SELECT * FROM media_assets WHERE job_id = ? ORDER BY created_at', [jobId]).map(
    (r) => ({
      id: r.id,
      angle: r.angle,
      ownerKind: r.owner_kind,
      caption: r.caption,
      dataUrl: r.data_url,
      createdAt: r.created_at,
    }),
  );
}

export function addMedia(
  db: DatabaseSync,
  input: {
    jobId: string;
    ownerKind: string;
    ownerRef: string;
    angle: string;
    dataUrl: string;
    caption?: string;
    mediaKind?: 'PHOTO' | 'VIDEO';
    userId: string;
  },
): { id: string; mediaKind: 'PHOTO' | 'VIDEO' } {
  const id = `media_${Math.random().toString(36).slice(2, 14)}`;
  const mediaKind = input.mediaKind ?? 'PHOTO';
  db.prepare(
    `INSERT INTO media_assets (id, job_id, owner_kind, owner_ref, angle, caption, media_kind, data_url, created_at, created_by_user_id)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    input.jobId,
    input.ownerKind,
    input.ownerRef,
    input.angle,
    input.caption ?? null,
    mediaKind,
    input.dataUrl,
    new Date().toISOString(),
    input.userId,
  );
  return { id, mediaKind };
}
