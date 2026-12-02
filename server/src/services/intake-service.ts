/**
 * Intake service: inward at the gate, job card linkage, VoC capture and media.
 * AUD-1 (appointments), AUD-2 (plate/VIN scan), AUD-3 (walkaround + past recs).
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  CUSTOMER_CATEGORY_LABELS,
  JOB_TYPE_DEFAULT_PRIORITY,
  OPERATION_BY_ID,
  JOB_TYPE_OPERATIONS,
  localDateKey,
  mileagePackageFor,
  partsForOperation,
  seasonalRecommendationsFor,
  type CustomerCategory,
  type Job,
  type JobOperation,
  type JobType,
  type SessionUser,
  type WalkaroundRecord,
} from '@workshop/shared';
import { all, jsonParse, one, run, transaction } from '../db/index.ts';
import { newId, newToken, pad } from '../db/ids.ts';
import { mapJob, mapJobOperation, mapWalkaround, s } from '../db/repo.ts';
import { nowIso } from '../domain/clock.ts';
import { enqueueOutbox, notify, writeAudit } from '../engines/events.ts';
import { WorkflowError, jobCardReady } from '../engines/workflow.ts';
import { renderTemplate } from '../adapters/speech-message-adapter.ts';
import { services } from './container.ts';

export interface InwardInput {
  registrationNo: string;
  vin?: string;
  appointmentId?: string;
  customerCategory?: CustomerCategory;
  jobType: JobType;
  odometer?: number;
  photoDataUrl?: string;
  scanSource?: 'PLATE_SCAN' | 'VIN_SCAN' | 'MANUAL';
  customerName?: string;
  customerPhone?: string;
  model?: string;
  idempotencyKey?: string;
}

export interface InwardResult {
  job: Job;
  token: string;
  customerCategory: CustomerCategory;
  fastTrack: boolean;
  vehicleKnown: boolean;
  unsoldRecommendations: Record<string, unknown>[];
}

/** Normalises "tn 09 ab 1234" to "TN09AB1234". */
export function normalisePlate(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function findVehicle(db: DatabaseSync, centreId: string, registrationNo: string) {
  const plate = normalisePlate(registrationNo);
  return one<Record<string, any>>(
    db,
    'SELECT * FROM vehicles WHERE registration_no = ? OR registration_no = ? LIMIT 1',
    [registrationNo.toUpperCase(), plate],
  );
}

export function findVehicleByVin(db: DatabaseSync, vin: string) {
  return one<Record<string, any>>(db, "SELECT * FROM vehicles WHERE upper(vin) = ? OR upper(vin) = ? LIMIT 1", [
    vin.toUpperCase(),
    vin.toUpperCase().replace(/[^A-Z0-9]/g, ''),
  ]);
}

/** Today's live appointment for a plate, in any pre-arrival state. */
export function appointmentForPlate(db: DatabaseSync, centreId: string, plate: string) {
  return one<Record<string, any>>(
    db,
    `SELECT * FROM appointments WHERE centre_id = ? AND registration_no = ? AND status IN ('BOOKED','CONFIRMED','ARRIVED')
     ORDER BY scheduled_at ASC LIMIT 1`,
    [centreId, normalisePlate(plate)],
  );
}

/** AUD-2.2: plate or VIN lookup that also returns any appointment for today. */
export function lookupVehicle(
  db: DatabaseSync,
  centreId: string,
  query: string,
): {
  vehicle: Record<string, any> | null;
  appointment: Record<string, any> | null;
  unsoldRecommendations: Record<string, unknown>[];
} {
  const q = query.trim();
  const vehicle =
    findVehicle(db, centreId, q) ?? findVehicleByVin(db, q) ?? null;
  const plate = vehicle ? s(vehicle.registration_no) : normalisePlate(q);
  const appointment = appointmentForPlate(db, centreId, plate);
  const unsold = vehicle
    ? jsonParse<Record<string, unknown>[]>(vehicle.unsold_recommendations, [])
    : [];
  return { vehicle, appointment, unsoldRecommendations: unsold };
}

export function createInward(
  db: DatabaseSync,
  session: SessionUser | null,
  centreId: string,
  input: InwardInput,
): InwardResult {
  return transaction(db, () => {
    if (!normalisePlate(input.registrationNo) || normalisePlate(input.registrationNo).length < 6) {
      throw new WorkflowError('VALIDATION', 'A valid registration number is required');
    }
    if (input.idempotencyKey) {
      const existing = one<Record<string, any>>(
        db,
        'SELECT result FROM idempotency_keys WHERE key = ? AND scope = ?',
        [input.idempotencyKey, 'inward'],
      );
      if (existing) {
        const replay = JSON.parse(String(existing.result)) as { jobId: string };
        const job = one(db, 'SELECT * FROM jobs WHERE id = ?', [replay.jobId]);
        return {
          job: mapJob(job),
          token: s((job as Record<string, any>).inward_token),
          customerCategory: (job as Record<string, any>).customer_category,
          fastTrack: Number((job as Record<string, any>).fast_track) === 1,
          vehicleKnown: true,
          unsoldRecommendations: [],
        };
      }
    }

    // A blank VIN field is meaningless, not a value. Treating '' as a VIN made
    // every manual walk-in share the same identity, so the second unknown bike
    // matched the first one's open job and was refused as a duplicate.
    const inputPlate = normalisePlate(input.registrationNo);
    const typedVin = (input.vin ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const knownByVin = typedVin ? findVehicleByVin(db, typedVin) : null;
    const found = knownByVin
      ? {
          vehicle: knownByVin,
          appointment: appointmentForPlate(db, centreId, s(knownByVin.registration_no)),
          unsoldRecommendations: jsonParse<Record<string, unknown>[]>(knownByVin.unsold_recommendations, []),
        }
      : lookupVehicle(db, centreId, inputPlate);
    const vehicle = found.vehicle;
    const appointment = input.appointmentId
      ? one<Record<string, any>>(db, 'SELECT * FROM appointments WHERE id = ?', [input.appointmentId])
      : found.appointment;
    const registrationNo = vehicle ? s(vehicle.registration_no) : inputPlate;

    // A blank VIN is an empty field, not an identity. Treating '' as a value made
    // every manual walk-in share one VIN, so the second unknown bike matched the
    // first one's open job and was refused as a duplicate.
    const vin = vehicle ? s(vehicle.vin) : typedVin || `VIN-${registrationNo}-${Date.now().toString(36).toUpperCase()}`;

    // One open inward per vehicle per centre (BUILD_SPEC §2).
    const openJob = one<Record<string, any>>(
      db,
      `SELECT * FROM jobs WHERE centre_id = ? AND (vin = ? OR registration_no = ?)
        AND stage NOT IN ('CLOSED','CANCELLED')`,
      [centreId, vin, registrationNo],
    );
    if (openJob) {
      throw new WorkflowError('DUPLICATE_INWARD', `This vehicle already has open job ${openJob.job_card_no}`, {
        jobId: openJob.id,
      });
    }

    const jobType: JobType = appointment?.job_type ?? input.jobType;
    const customerCategory: CustomerCategory =
      input.customerCategory ??
      (appointment
        ? appointment.service_category
        : (jobType === 'SCHEDULED' ? 'WALK_IN_FREE' : 'WALK_IN_PAID'));

    const model = vehicle ? s(vehicle.model) : (input.model ?? appointment?.model ?? 'Classic 350');
    const customerName = vehicle ? s(vehicle.customer_name) : (input.customerName ?? appointment?.customer_name ?? 'Walk-in customer');
    const customerPhone = vehicle
      ? s(vehicle.customer_phone)
      : (input.customerPhone ?? appointment?.phone ?? '0000000000');

    // A bike seen for the first time becomes a vehicle master row, so the next
    // visit is a known vehicle instead of another manual inward.
    if (!vehicle) {
      run(
        db,
        `INSERT INTO vehicles (id, centre_id, registration_no, vin, model, colour, customer_name, customer_phone,
           purchase_date, last_service_at, last_service_km, unsold_recommendations)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('veh'),
          centreId,
          registrationNo,
          vin,
          model,
          '',
          customerName,
          customerPhone,
          null,
          null,
          null,
          '[]',
        ],
      );
    }

    const msd = services().msd;
    const created = msd.createInward({
      centreId,
      vin,
      registrationNo,
      model,
      customerName,
      customerPhone,
      customerCategory,
      jobType,
    });

    const seq =
      Number(one<{ c: number }>(db, 'SELECT COUNT(*) AS c FROM jobs WHERE centre_id = ?', [centreId])?.c ?? 0) + 1;
    const jobId = newId('job');
    const now = nowIso();
    run(
      db,
      `INSERT INTO jobs
        (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name,
         customer_phone, customer_category, job_type, priority, stage, blockers, flags, version,
         recommended_pdt_status, inward_at, fast_track, appointment_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        jobId,
        centreId,
        created.jobCardNo,
        created.token,
        vin,
        registrationNo,
        model,
        customerName,
        customerPhone,
        customerCategory,
        jobType,
        JOB_TYPE_DEFAULT_PRIORITY[jobType],
        'INWARD',
        '[]',
        JSON.stringify(['SYNC_PENDING']),
        1,
        'OK',
        now,
        appointment ? 1 : 0,
        appointment?.id ?? null,
        now,
        now,
      ],
    );

    if (appointment) {
      run(db, "UPDATE appointments SET status = 'ARRIVED' WHERE id = ?", [appointment.id]);
    }

    // Job operations from the job-type bundle.
    const opIds = JOB_TYPE_OPERATIONS[jobType];
    opIds.forEach((opId, index) => {
      const op = OPERATION_BY_ID.get(opId);
      if (!op) return;
      run(
        db,
        `INSERT INTO job_operations
          (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
           frt_earned_minutes, status, recommendation_source, sequence)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('jobop'),
          jobId,
          op.id,
          op.code,
          op.description,
          op.frtMinutes,
          op.specialisation,
          op.minimumLevel,
          op.frtMinutes,
          'NOT_STARTED',
          'JOB_CARD',
          index,
        ],
      );
    });

    // Every job starts with the parts its scheduled work consumes, so nothing is
    // remembered verbally and the Parts Manager sees a real queue immediately.
    attachLinkedParts(db, jobId, opIds, model);

    if (input.photoDataUrl) {
      run(
        db,
        `INSERT INTO media_assets (id, job_id, owner_kind, owner_ref, angle, caption, data_url, created_at, created_by_user_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('media'),
          jobId,
          'GATE',
          jobId,
          'FRONT',
          'Gate entry photo',
          input.photoDataUrl,
          now,
          session?.userId ?? 'security',
        ],
      );
    }

    writeAudit(db, {
      centreId,
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Security',
      action: 'requestInward',
      entity: 'job',
      entityId: jobId,
      after: {
        registrationNo,
        vin,
        customerCategory,
        scanSource: input.scanSource ?? 'MANUAL',
        appointmentId: appointment?.id ?? null,
      },
    });

    // Customer SMS token (MSD sends it — D10).
    notify(db, {
      centreId,
      jobId,
      recipientRole: 'CUSTOMER',
      recipientPhone: customerPhone,
      channel: 'SMS',
      templateKey: 'GATE_TOKEN',
      title: 'Job token',
      body: renderTemplate('GATE_TOKEN', {
        centre: session?.centreName ?? 'Service centre',
        token: created.token,
      }),
    });

    // The floor must know a bike has arrived before it is even a job card.
    notify(db, {
      centreId,
      jobId,
      recipientRole: 'SC',
      channel: 'IN_APP',
      templateKey: 'INWARD_ARRIVAL',
      title: 'Vehicle at the gate',
      body: `${registrationNo} (${model}) checked in${appointment ? ' on an appointment' : ' as a walk-in'}. Capture the complaint and commit a delivery time.`,
    });

    if (appointment) {
      notify(db, {
        centreId,
        jobId,
        recipientRole: 'SC',
        channel: 'IN_APP',
        templateKey: 'FAST_TRACK_ARRIVAL',
        title: 'Appointment customer arrived',
        body: `${customerName} (${registrationNo}) arrived on an appointment. Fast-track reception.`,
      });
    }

    enqueueOutbox(db, {
      centreId,
      jobId,
      target: 'MSD',
      operation: 'createInward',
      payload: { jobCardNo: created.jobCardNo, registrationNo, vin },
    });

    run(db, 'INSERT INTO idempotency_keys (key, scope, result, created_at) VALUES (?,?,?,?)', [
      input.idempotencyKey ?? newId('idem'),
      'inward',
      JSON.stringify({ jobId }),
      now,
    ]);

    const jobRow = one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
    return {
      job: mapJob(jobRow),
      token: created.token,
      customerCategory,
      fastTrack: Boolean(appointment),
      vehicleKnown: Boolean(vehicle),
      unsoldRecommendations: found.unsoldRecommendations,
    };
  });
}

/** Marks the MSD job card as linked and moves the job into the floor flow. */
export function linkJobCard(db: DatabaseSync, session: SessionUser | null, jobId: string): Job {
  const result = jobCardReady({
    db,
    jobId,
    session,
    actorLabel: session?.name ?? 'System',
    payload: {},
  });
  return result.job;
}

// ---------------------------------------------------------------------------
// VoC
// ---------------------------------------------------------------------------

export interface VocInput {
  complaints: string[];
  testRideFindings?: string;
  voiceTranscript?: string;
  audioDataUrl?: string;
  mode?: 'ASSISTED' | 'SELF_INPUT';
}

export function saveVoc(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  input: VocInput,
): Job {
  return transaction(db, () => {
    const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!job) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
    if (session && job.centre_id !== session.centreId && session.role !== 'PLATFORM_ADMIN') {
      throw new WorkflowError('CROSS_CENTRE_DENIED', 'This job belongs to another service centre');
    }
    const complaints = input.complaints.map((c) => c.trim()).filter(Boolean);
    if (complaints.length === 0) throw new WorkflowError('VALIDATION', 'At least one complaint is required');

    let audioMediaId: string | null = null;
    if (input.audioDataUrl) {
      audioMediaId = newId('media');
      run(
        db,
        `INSERT INTO media_assets (id, job_id, owner_kind, owner_ref, angle, caption, data_url, created_at, created_by_user_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [audioMediaId, jobId, 'WALKAROUND', jobId, 'DETAIL', 'VoC voice note', input.audioDataUrl, nowIso(), session?.userId ?? 'customer'],
      );
    }

    const existing = one<Record<string, any>>(db, 'SELECT * FROM voc_records WHERE job_id = ?', [jobId]);
    if (existing) {
      run(
        db,
        `UPDATE voc_records SET mode = ?, complaints = ?, test_ride_findings = ?, voice_transcript = ?,
           audio_media_id = COALESCE(?, audio_media_id), submitted_at = ?, submitted_by_user_id = ?
         WHERE id = ?`,
        [
          input.mode ?? 'ASSISTED',
          JSON.stringify(complaints),
          input.testRideFindings ?? null,
          input.voiceTranscript ?? null,
          audioMediaId,
          nowIso(),
          session?.userId ?? null,
          existing.id,
        ],
      );
    } else {
      run(
        db,
        `INSERT INTO voc_records
          (id, job_id, mode, complaints, test_ride_findings, audio_media_id, voice_transcript, submitted_at, submitted_by_user_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('voc'),
          jobId,
          input.mode ?? 'ASSISTED',
          JSON.stringify(complaints),
          input.testRideFindings ?? null,
          audioMediaId,
          input.voiceTranscript ?? null,
          nowIso(),
          session?.userId ?? null,
        ],
      );
    }

    // SC ownership: the SC who captures VoC owns the job when MSD supplies none (BUILD_SPEC §3).
    if (session?.role === 'SC' && !job.owner_sc_user_id) {
      run(db, 'UPDATE jobs SET owner_sc_user_id = ?, updated_at = ? WHERE id = ?', [session.userId, nowIso(), jobId]);
    }

    // Raise operations implied by additional complaints.
    addOperationsForComplaints(db, jobId, complaints, job.job_type);

    writeAudit(db, {
      centreId: s(job.centre_id),
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Customer',
      action: 'saveVoc',
      entity: 'voc',
      entityId: jobId,
      after: { complaints, mode: input.mode ?? 'ASSISTED' },
    });

    enqueueOutbox(db, {
      centreId: s(job.centre_id),
      jobId,
      target: 'MSD',
      operation: 'saveVoc',
      payload: { jobCardNo: s(job.job_card_no), complaints },
    });

    return mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]));
  });
}

function addOperationsForComplaints(db: DatabaseSync, jobId: string, complaints: string[], jobType: string): void {
  const mapping: Record<string, string[]> = {
    brakes: ['op-brake-pad-front', 'op-brake-fluid'],
    engine: ['op-engine-tune'],
    electricals: ['op-wiring-diag'],
    electrical: ['op-wiring-diag'],
    suspension: ['op-fork-oil'],
    transmission: ['op-clutch-plate'],
    'noise & vibration': ['op-engine-tune'],
    'starting trouble': ['op-battery-check', 'op-wiring-diag'],
    mileage: ['op-engine-tune', 'op-throttle-body'],
  };
  const job = one<Record<string, any>>(db, 'SELECT model FROM jobs WHERE id = ?', [jobId]);
  const model = job ? s(job.model) : undefined;
  const existingOps = new Set(
    all<{ operation_id: string }>(db, 'SELECT operation_id FROM job_operations WHERE job_id = ?', [jobId]).map(
      (r) => r.operation_id,
    ),
  );
  const seqBase = existingOps.size;
  const addedOps: string[] = [];
  let added = 0;
  for (const complaint of complaints) {
    const key = complaint.toLowerCase();
    for (const [match, ops] of Object.entries(mapping)) {
      if (!key.includes(match)) continue;
      for (const opId of ops) {
        if (existingOps.has(opId)) continue;
        const op = OPERATION_BY_ID.get(opId);
        if (!op) continue;
        existingOps.add(opId);
        addedOps.push(opId);
        run(
          db,
          `INSERT INTO job_operations
            (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
             frt_earned_minutes, status, recommendation_source, sequence)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('jobop'),
            jobId,
            op.id,
            op.code,
            op.description,
            op.frtMinutes,
            op.specialisation,
            op.minimumLevel,
            op.frtMinutes,
            'NOT_STARTED',
            'JOB_CARD',
            seqBase + added,
          ],
        );
        added += 1;
      }
    }
  }
  // The service-to-part map decides what the service consumes, so the parts are
  // queued with the job instead of being remembered verbally (CSV rows 76-77).
  attachLinkedParts(db, jobId, addedOps, model);
  void jobType;
}

/**
 * Pre-loads the SAP parts that belong to a set of operations as STRUCTURED
 * spare items. They stay non-blocking until the Floor Manager confirms them.
 */
export function attachLinkedParts(
  db: DatabaseSync,
  jobId: string,
  operationIds: string[],
  model?: string,
): number {
  const existing = new Set(
    all<{ part_number: string | null }>(db, 'SELECT part_number FROM spare_items WHERE job_id = ?', [jobId])
      .map((r) => r.part_number)
      .filter((p): p is string => Boolean(p)),
  );
  const partNumbers = Array.from(new Set(operationIds.flatMap((opId) => partsForOperation(opId, model)))).filter(
    (p) => !existing.has(p),
  );
  if (partNumbers.length === 0) return 0;
  const { sap } = services();
  const requestId = newId('spr');
  run(db, 'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)', [
    requestId,
    jobId,
    'system',
    nowIso(),
  ]);
  let written = 0;
  for (const partNumber of partNumbers) {
    const part = sap.getPart(partNumber);
    if (!part) continue;
    run(
      db,
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, part_number, quantity, is_blocking,
         price_per_unit_paise, stock_status, bin_location, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('spi'),
        requestId,
        jobId,
        'STRUCTURED',
        part.description,
        partNumber,
        1,
        0,
        part.unitPricePaise,
        part.stockQty > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
        `${part.zoneCode}/${part.rackCode}/${part.binCode}`,
        '[]',
        nowIso(),
      ],
    );
    existing.add(partNumber);
    written += 1;
  }
  return written;
}

// ---------------------------------------------------------------------------
// Recommendations from mileage band and season (CSV rows 76-77)
// ---------------------------------------------------------------------------

export interface ServiceRecommendation {
  id: string;
  source: 'MILEAGE' | 'SEASONAL';
  name: string;
  note: string;
  operationIds: string[];
  parts: { partNumber: string; description: string; available: boolean }[];
}

/** Suggests the mileage package and any live seasonal package for a vehicle. */
export function recommendationsForVehicle(
  db: DatabaseSync,
  centreId: string,
  registrationNo: string,
  month = new Date().getMonth() + 1,
): { odometerKm: number | null; packages: ServiceRecommendation[] } {
  const vehicle = findVehicle(db, centreId, registrationNo);
  const odometerKm = vehicle ? Number(vehicle.last_service_km ?? 0) || null : null;
  const model = vehicle ? s(vehicle.model) : undefined;
  const { sap } = services();
  const packages: ServiceRecommendation[] = [];
  const build = (
    id: string,
    source: 'MILEAGE' | 'SEASONAL',
    name: string,
    note: string,
    operationIds: string[],
  ): ServiceRecommendation => {
    const parts = Array.from(new Set(operationIds.flatMap((opId) => partsForOperation(opId, model)))).map(
      (partNumber) => {
        const part = sap.getPart(partNumber);
        return {
          partNumber,
          description: part?.description ?? partNumber,
          available: part ? part.stockQty > 0 : false,
        };
      },
    );
    return { id, source, name, note, operationIds, parts };
  };

  const mileage = mileagePackageFor(odometerKm);
  if (mileage) {
    packages.push(build(mileage.id, 'MILEAGE', mileage.name, mileage.note, mileage.operationIds));
  }
  for (const seasonal of seasonalRecommendationsFor(month)) {
    // Skip a seasonal package that adds nothing beyond the mileage package.
    const already = new Set(mileage?.operationIds ?? []);
    const extra = seasonal.operationIds.filter((op) => !already.has(op));
    if (extra.length === 0) continue;
    packages.push(build(seasonal.id, 'SEASONAL', seasonal.name, seasonal.note, extra));
  }
  return { odometerKm, packages };
}

/**
 * Adds the chosen recommendation's operations to a job and pre-loads the linked
 * spare parts as STRUCTURED items for the Floor Manager to price. This is the
 * one-click hop from "recommended" to "on the estimate".
 */
export function applyRecommendation(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  recommendation: { name: string; operationIds: string[] },
): { addedOperations: number; addedParts: number } {
  return transaction(db, () => {
    const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!job) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
    if (session && job.centre_id !== session.centreId && session.role !== 'PLATFORM_ADMIN') {
      throw new WorkflowError('CROSS_CENTRE_DENIED', 'This job belongs to another service centre');
    }

    const existingOps = new Set(
      all<{ operation_id: string }>(db, 'SELECT operation_id FROM job_operations WHERE job_id = ?', [jobId]).map(
        (r) => r.operation_id,
      ),
    );
    const existingParts = new Set(
      all<{ part_number: string | null }>(db, 'SELECT part_number FROM spare_items WHERE job_id = ?', [jobId])
        .map((r) => r.part_number)
        .filter((p): p is string => Boolean(p)),
    );
    const model = s(job.model);
    let seq = existingOps.size;
    let addedOperations = 0;
    let addedParts = 0;

    for (const opId of recommendation.operationIds) {
      if (existingOps.has(opId)) continue;
      const op = OPERATION_BY_ID.get(opId);
      if (!op) continue;
      run(
        db,
        `INSERT INTO job_operations
          (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
           frt_earned_minutes, status, recommendation_source, sequence)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('jobop'),
          jobId,
          op.id,
          op.code,
          op.description,
          op.frtMinutes,
          op.specialisation,
          op.minimumLevel,
          op.frtMinutes,
          'NOT_STARTED',
          'RECOMMENDATION',
          seq,
        ],
      );
      existingOps.add(opId);
      seq += 1;
      addedOperations += 1;
    }

    if (addedOperations > 0) {
      const { sap } = services();
      const requestId = newId('spr');
      let partsWritten = 0;
      const parts = Array.from(
        new Set(recommendation.operationIds.flatMap((opId) => partsForOperation(opId, model))),
      ).filter((p) => !existingParts.has(p));
      for (const partNumber of parts) {
        const part = sap.getPart(partNumber);
        if (!part) continue;
        if (partsWritten === 0) {
          run(db, 'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)', [
            requestId,
            jobId,
            session?.userId ?? 'system',
            nowIso(),
          ]);
        }
        run(
          db,
          `INSERT INTO spare_items
            (id, request_id, job_id, state, description, part_number, quantity, is_blocking,
             price_per_unit_paise, stock_status, bin_location, linked_photo_ids, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('spi'),
            requestId,
            jobId,
            'STRUCTURED',
            part.description,
            partNumber,
            1,
            0,
            part.unitPricePaise,
            part.stockQty > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
            `${part.zoneCode}/${part.rackCode}/${part.binCode}`,
            '[]',
            nowIso(),
          ],
        );
        existingParts.add(partNumber);
        partsWritten += 1;
        addedParts += 1;
      }
    }

    writeAudit(db, {
      centreId: s(job.centre_id),
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'System',
      action: 'recommendation.apply',
      entity: 'job',
      entityId: jobId,
      after: { name: recommendation.name, addedOperations, addedParts },
    });

    return { addedOperations, addedParts };
  });
}

// ---------------------------------------------------------------------------
// Walkaround (AUD-3.1)
// ---------------------------------------------------------------------------

export interface WalkaroundInput {
  odometer: number;
  fuelLevel: number;
  photos: { angle: string; dataUrl: string }[];
  observations: { label: string; severity: 'MINOR' | 'MAJOR' | 'CRITICAL'; photoIndex?: number; note?: string }[];
}

export function saveWalkaround(
  db: DatabaseSync,
  session: SessionUser | null,
  jobId: string,
  input: WalkaroundInput,
): WalkaroundRecord {  return transaction(db, () => {
    const job = one<Record<string, any>>(db, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
    if (!job) throw new WorkflowError('JOB_NOT_FOUND', 'Job not found');
    if (session && job.centre_id !== session.centreId && session.role !== 'PLATFORM_ADMIN') {
      throw new WorkflowError('CROSS_CENTRE_DENIED', 'This job belongs to another service centre');
    }
    if (input.photos.length < 4) {
      throw new WorkflowError('PHOTOS_REQUIRED', 'Four-side photos (front, rear, left, right) are required');
    }

    const mediaIds: string[] = [];
    for (const photo of input.photos) {
      const id = newId('media');
      run(
        db,
        `INSERT INTO media_assets (id, job_id, owner_kind, owner_ref, angle, caption, data_url, created_at, created_by_user_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          id,
          jobId,
          'WALKAROUND',
          jobId,
          photo.angle,
          `${photo.angle} view`,
          photo.dataUrl,
          nowIso(),
          session?.userId ?? 'sc',
        ],
      );
      mediaIds.push(id);
    }

    const observations = input.observations.map((o) => ({
      id: newId('obs'),
      label: o.label,
      severity: o.severity,
      photoId: o.photoIndex !== undefined ? mediaIds[o.photoIndex] : undefined,
      note: o.note,
    }));

    const existing = one<Record<string, any>>(db, 'SELECT * FROM walkarounds WHERE job_id = ?', [jobId]);
    if (existing) {
      run(db, 'UPDATE walkarounds SET odometer = ?, fuel_level = ?, observations = ?, completed_at = ?, completed_by_user_id = ? WHERE id = ?', [
        input.odometer,
        input.fuelLevel,
        JSON.stringify(observations),
        nowIso(),
        session?.userId ?? 'sc',
        existing.id,
      ]);
    } else {
      run(
        db,
        'INSERT INTO walkarounds (id, job_id, odometer, fuel_level, observations, completed_at, completed_by_user_id) VALUES (?,?,?,?,?,?,?)',
        [newId('walk'), jobId, input.odometer, input.fuelLevel, JSON.stringify(observations), nowIso(), session?.userId ?? 'sc'],
      );
    }

    writeAudit(db, {
      centreId: s(job.centre_id),
      jobId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? 'Service Consultant',
      action: 'saveWalkaround',
      entity: 'walkaround',
      entityId: jobId,
      after: { odometer: input.odometer, photos: input.photos.length, observations: observations.length },
    });

    return {
      id: String(one<Record<string, any>>(db, 'SELECT id FROM walkarounds WHERE job_id = ?', [jobId])?.id ?? ''),
      jobId,
      odometer: input.odometer,
      fuelLevel: input.fuelLevel,
      photos: mediaIds.map((mediaId, idx) => ({
        angle: (input.photos[idx]?.angle ?? 'DETAIL') as WalkaroundRecord['photos'][number]['angle'],
        mediaId,
      })),
      observations,
      completedAt: nowIso(),
      completedByUserId: session?.userId ?? 'sc',
    };
  });
}

export function walkaroundWithPhotos(db: DatabaseSync, jobId: string): WalkaroundRecord | null {
  const row = one(db, 'SELECT * FROM walkarounds WHERE job_id = ?', [jobId]);
  if (!row) return null;
  const record = mapWalkaround(row);
  const media = all<Record<string, any>>(
    db,
    "SELECT id, angle FROM media_assets WHERE job_id = ? AND owner_kind = 'WALKAROUND' ORDER BY created_at",
    [jobId],
  );
  record.photos = media.map((m) => ({ angle: m.angle, mediaId: s(m.id) })) as WalkaroundRecord['photos'];
  return record;
}

// ---------------------------------------------------------------------------
// Appointments (AUD-1)
// ---------------------------------------------------------------------------

export function capacityLedSlots(
  db: DatabaseSync,
  centreId: string,
  dateKey: string,
): { capacity: number; booked: number; arrived: number; noShow: number; walkInAllowance: number } {
  const bays = Number(one<{ c: number }>(db, 'SELECT COUNT(*) AS c FROM bays WHERE centre_id = ?', [centreId])?.c ?? 0);
  const techs = Number(
    one<{ c: number }>(db, "SELECT COUNT(*) AS c FROM users WHERE centre_id = ? AND role = 'TECHNICIAN'", [centreId])?.c ?? 0,
  );
  const slotCapacity = Math.max(1, Math.round((bays * techs) / 2 + techs));
  // Appointments are stored as UTC instants but belong to the centre's local day,
  // so the day is compared in the centre timezone rather than by string prefix.
  const ofDay = all<{ scheduled_at: string; status: string }>(
    db,
    'SELECT scheduled_at, status FROM appointments WHERE centre_id = ?',
    [centreId],
  ).filter((r) => localDateKey(r.scheduled_at) === dateKey);
  const booked = ofDay.length;
  const arrived = ofDay.filter((r) => r.status === 'ARRIVED').length;
  const noShow = ofDay.filter((r) => r.status === 'NO_SHOW').length;
  return {
    capacity: slotCapacity,
    booked,
    arrived,
    noShow,
    walkInAllowance: Math.round(slotCapacity * 1.5),
  };
}

export { pad, CUSTOMER_CATEGORY_LABELS, mapJobOperation, newToken };
