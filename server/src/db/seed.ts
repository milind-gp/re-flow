/**
 * Seed data (BUILD_SPEC §19 + AUDIT_ADDENDUM §3).
 * Two centres, realistic job spread across every stage/blocker/flag, 44 SAP parts.
 * All names, numbers and plates are obviously fictional.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  JOB_TYPE_OPERATIONS,
  OPERATION_BY_ID,
  PART_BY_NUMBER,
  SAP_PARTS,
  partsForOperation,
  TECHNICAL_INSPECTION_TEMPLATE,
  RE_MODELS,
  COLOURS,
  type CentreSettings,
  type JobType,
  type Priority,
} from '@workshop/shared';
import { all, one, run, transaction } from '../db/index.ts';
import { mulberry32, newId, newToken, pad, pick } from '../db/ids.ts';

const rng = mulberry32(20261127);

const CENTRE_A = 'ctr_chennai_omr';
const CENTRE_B = 'ctr_bengaluru_indiranagar';

const FIRST_NAMES = [
  'Aravind', 'Bhavya', 'Chandran', 'Divya', 'Elango', 'Farhan', 'Gayatri', 'Harish',
  'Ishaan', 'Jaya', 'Karthik', 'Lakshmi', 'Manoj', 'Nandini', 'Omkar', 'Priya',
  'Raghav', 'Sneha', 'Tarun', 'Uma', 'Varun', 'Yamini',
];
const LAST_NAMES = [
  'Krishnan', 'Raman', 'Iyer', 'Menon', 'Sharma', 'Patel', 'Reddy', 'Nair',
  'Pillai', 'Ghosh', 'Bose', 'Deshpande', 'Kulkarni', 'Rao', 'Sundaram',
];
const TECHNICIAN_NAMES = [
  'Suresh Kumar', 'Ramesh Babu', 'Arun Prakash', 'Vijay Anand', 'Deepak Nair',
  'Senthil Raj', 'Mohan Das', 'Prakash Varma', 'Kiran Joseph', 'Balu Swamy',
  'Naveen Prasad', 'Sathish Muthu', 'Ganesh Perumal', 'Ravi Chandran',
];

function personName(): string {
  return `${pick(rng, FIRST_NAMES)} ${pick(rng, LAST_NAMES)}`;
}

function fakePlate(seed: number): string {
  const states = ['TN', 'KA', 'MH', 'AP', 'KL'];
  return `${pick(rng, states)}${String(10 + Math.floor(rng() * 80))}${String.fromCharCode(65 + Math.floor(rng() * 26))}${String.fromCharCode(65 + Math.floor(rng() * 26))}${pad(seed % 10000)}`;
}

function fakeVin(seed: number): string {
  const chars = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';
  // Base-33 encoding keeps VINs unique for every seed.
  let n = seed;
  let body = '';
  for (let i = 0; i < 14; i += 1) {
    body += chars[n % chars.length];
    n = Math.floor(n / chars.length);
  }
  return `ME3${body}`;
}

function fakePhone(): string {
  return `9${Math.floor(100000000 + rng() * 899999999)}`;
}

function hoursAgo(h: number): string {
  return new Date(Date.now() - h * 3_600_000).toISOString();
}

function hoursFromNow(h: number): string {
  return new Date(Date.now() + h * 3_600_000).toISOString();
}

function todayAt(hour: number, minute = 0): string {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

/**
 * A believable shift start for the demo: 09:00 today when that is already in the
 * past, otherwise a few hours before seeding. Clamping matters because seeding
 * after midnight would otherwise create attendance in the future, which makes
 * productivity percentages meaningless.
 */
function shiftStart(): string {
  const target = todayAt(9, 0);
  const nowMs = Date.now();
  if (new Date(target).getTime() < nowMs - 60 * 60_000) return target;
  return new Date(nowMs - 3.5 * 3_600_000).toISOString();
}

export function seedDatabase(db: DatabaseSync): void {
  const now = new Date().toISOString();

  transaction(db, () => {
    // --- centres ---------------------------------------------------------
    run(
      db,
      'INSERT OR REPLACE INTO centres (id, name, city, timezone, address, created_at) VALUES (?,?,?,?,?,?)',
      [CENTRE_A, 'Royal Enfield Service — Chennai OMR', 'Chennai', 'Asia/Kolkata', 'OMR Service Hub, Chennai (fictional address)', now],
    );
    run(
      db,
      'INSERT OR REPLACE INTO centres (id, name, city, timezone, address, created_at) VALUES (?,?,?,?,?,?)',
      [CENTRE_B, 'Royal Enfield Service — Bengaluru Indiranagar', 'Bengaluru', 'Asia/Kolkata', 'Indiranagar Service Point (fictional address)', now],
    );

    const settingsA: CentreSettings = { ...DEFAULT_SETTINGS, preWashSkipCount: 10, autoAllocation: 'on', appPayments: true };
    const settingsB: CentreSettings = { ...DEFAULT_SETTINGS, preWashSkipCount: 0, autoAllocation: 'on', appPayments: true };
    run(db, 'INSERT OR REPLACE INTO centre_settings (centre_id, version, payload, updated_at) VALUES (?,?,?,?)', [
      CENTRE_A,
      1,
      JSON.stringify(settingsA),
      now,
    ]);
    run(db, 'INSERT OR REPLACE INTO centre_settings (centre_id, version, payload, updated_at) VALUES (?,?,?,?)', [
      CENTRE_B,
      1,
      JSON.stringify(settingsB),
      now,
    ]);

    // --- bays ------------------------------------------------------------
    const baysA = [
      ['B-01', 'GENERAL'], ['B-02', 'GENERAL'], ['B-03', 'GENERAL'], ['B-04', 'GENERAL'],
      ['B-05', 'EXPRESS'], ['B-06', 'EXPRESS'], ['B-07', 'HEAVY'], ['B-08', 'HEAVY'],
      ['B-09', 'ELECTRICAL'], ['B-10', 'ELECTRICAL'], ['W-01', 'WASH'], ['W-02', 'WASH'],
    ] as const;
    const baysB = [
      ['B-01', 'GENERAL'], ['B-02', 'GENERAL'], ['B-03', 'HEAVY'], ['B-04', 'ELECTRICAL'],
    ] as const;

    for (const [code, capability] of baysA) {
      run(db, 'INSERT OR REPLACE INTO bays (id, centre_id, code, capability, status) VALUES (?,?,?,?,?)', [
        `bay_a_${code.replace(/-/g, '_')}`,
        CENTRE_A,
        code,
        capability,
        'FREE',
      ]);
    }
    for (const [code, capability] of baysB) {
      run(db, 'INSERT OR REPLACE INTO bays (id, centre_id, code, capability, status) VALUES (?,?,?,?,?)', [
        `bay_b_${code.replace(/-/g, '_')}`,
        CENTRE_B,
        code,
        capability,
        'FREE',
      ]);
    }

    // --- users -----------------------------------------------------------
    const staffSpec: { centre: string; role: string; name: string; code: string }[] = [
      { centre: CENTRE_A, role: 'WORKS_MANAGER', name: 'Vikram Sundar', code: 'WM-101' },
      { centre: CENTRE_A, role: 'FLOOR_MANAGER', name: 'Anand Krishnan', code: 'FM-102' },
      { centre: CENTRE_A, role: 'FLOOR_MANAGER', name: 'Meera Venkat', code: 'FM-103' },
      { centre: CENTRE_A, role: 'SC', name: 'Rohit Menon', code: 'SC-104' },
      { centre: CENTRE_A, role: 'SC', name: 'Priya Ramesh', code: 'SC-105' },
      { centre: CENTRE_A, role: 'SC', name: 'Sameer Iqbal', code: 'SC-106' },
      { centre: CENTRE_A, role: 'PARTS_MANAGER', name: 'Ganesh Iyer', code: 'PM-107' },
      { centre: CENTRE_A, role: 'WASHING_SUPERVISOR', name: 'Murugan S', code: 'WS-108' },
      { centre: CENTRE_A, role: 'FQI_INSPECTOR', name: 'Lakshman Rao', code: 'FQ-109' },
      { centre: CENTRE_A, role: 'SECURITY', name: 'Kumaravel P', code: 'SG-110' },
      { centre: CENTRE_A, role: 'PLATFORM_ADMIN', name: 'Nithya Balaji', code: 'PA-001' },

      { centre: CENTRE_B, role: 'WORKS_MANAGER', name: 'Sudhir Kamath', code: 'WM-201' },
      { centre: CENTRE_B, role: 'FLOOR_MANAGER', name: 'Ashwin Shetty', code: 'FM-202' },
      { centre: CENTRE_B, role: 'SC', name: 'Kavya Shenoy', code: 'SC-203' },
      { centre: CENTRE_B, role: 'PARTS_MANAGER', name: 'Jagdish Hegde', code: 'PM-204' },
      { centre: CENTRE_B, role: 'WASHING_SUPERVISOR', name: 'Basavaraj N', code: 'WS-205' },
      { centre: CENTRE_B, role: 'FQI_INSPECTOR', name: 'Vinod Pujar', code: 'FQ-206' },
      { centre: CENTRE_B, role: 'SECURITY', name: 'Shivanna K', code: 'SG-207' },
    ];

    const userIds: Record<string, string> = {};
    for (const staff of staffSpec) {
      const id = `usr_${staff.code.toLowerCase().replace(/-/g, '_')}`;
      userIds[staff.code] = id;
      run(
        db,
        'INSERT OR REPLACE INTO users (id, centre_id, name, role, employee_code, phone, active, created_at) VALUES (?,?,?,?,?,?,?,?)',
        [id, staff.centre, staff.name, staff.role, staff.code, fakePhone(), 1, now],
      );
    }

    // Technicians with mixed skills. A job's operations can span several trades,
    // and eligibility requires every required specialisation (BUILD_SPEC §9.1),
    // so realistic senior technicians hold multiple competencies.
    const techSkills: [string, [string, string][]][] = [
      ['TECH-01', [['ENGINE', 'MASTER'], ['GENERAL', 'MASTER'], ['BRAKES', 'EXPERT'], ['SUSPENSION', 'EXPERT'], ['TRANSMISSION', 'EXPERT'], ['ELECTRICAL', 'EXPERT']]],
      ['TECH-02', [['GENERAL', 'EXPERT'], ['BRAKES', 'EXPERT'], ['TRANSMISSION', 'EXPERT'], ['SUSPENSION', 'BASIC'], ['ELECTRICAL', 'BASIC']]],
      ['TECH-03', [['ELECTRICAL', 'MASTER'], ['GENERAL', 'EXPERT'], ['BRAKES', 'BASIC'], ['ENGINE', 'BASIC']]],
      ['TECH-04', [['BRAKES', 'MASTER'], ['SUSPENSION', 'EXPERT'], ['GENERAL', 'EXPERT'], ['TRANSMISSION', 'BASIC']]],
      ['TECH-05', [['SUSPENSION', 'MASTER'], ['GENERAL', 'EXPERT'], ['BRAKES', 'EXPERT'], ['TRANSMISSION', 'BASIC']]],
      ['TECH-06', [['TRANSMISSION', 'MASTER'], ['ENGINE', 'EXPERT'], ['GENERAL', 'EXPERT'], ['BRAKES', 'BASIC']]],
      ['TECH-07', [['GENERAL', 'MASTER'], ['ENGINE', 'EXPERT'], ['BRAKES', 'EXPERT'], ['ELECTRICAL', 'EXPERT'], ['SUSPENSION', 'BASIC']]],
      ['TECH-08', [['ELECTRICAL', 'EXPERT'], ['GENERAL', 'EXPERT'], ['BRAKES', 'BASIC'], ['ENGINE', 'BASIC']]],
      ['TECH-09', [['BRAKES', 'EXPERT'], ['GENERAL', 'EXPERT'], ['SUSPENSION', 'BASIC'], ['TRANSMISSION', 'BASIC']]],
      ['TECH-10', [['ENGINE', 'EXPERT'], ['TRANSMISSION', 'EXPERT'], ['GENERAL', 'EXPERT'], ['ELECTRICAL', 'BASIC']]],
      ['TECH-11', [['SUSPENSION', 'EXPERT'], ['GENERAL', 'EXPERT'], ['BRAKES', 'EXPERT'], ['TRANSMISSION', 'BASIC']]],
      ['TECH-12', [['GENERAL', 'EXPERT'], ['ELECTRICAL', 'EXPERT'], ['SUSPENSION', 'EXPERT'], ['BRAKES', 'BASIC']]],
    ];

    techSkills.forEach(([code, skills], index) => {
      const id = `usr_${code.toLowerCase().replace(/-/g, '_')}`;
      userIds[code] = id;
      run(
        db,
        'INSERT OR REPLACE INTO users (id, centre_id, name, role, employee_code, phone, active, created_at) VALUES (?,?,?,?,?,?,?,?)',
        [id, CENTRE_A, TECHNICIAN_NAMES[index] ?? personName(), 'TECHNICIAN', code, fakePhone(), 1, now],
      );
      run(
        db,
        'INSERT OR REPLACE INTO technician_profiles (user_id, centre_id, skills, max_open_jobs) VALUES (?,?,?,?)',
        [id, CENTRE_A, JSON.stringify(skills.map(([specialisation, level]) => ({ specialisation, level }))), 5],
      );
      // Checked in, available, shift 09:00-18:00; 2 on break.
      const onBreak = index === 3 || index === 8;
      const checkIn = shiftStart();
      run(
        db,
        `INSERT INTO attendance_logs (id, user_id, centre_id, check_in_at, break_start_at, available, created_at)
         VALUES (?,?,?,?,?,?,?)`,
        [
          newId('att'),
          id,
          CENTRE_A,
          checkIn,
          onBreak ? new Date(new Date(checkIn).getTime() + 4.1 * 3_600_000).toISOString() : null,
          onBreak ? 0 : 1,
          now,
        ],
      );
    });

    const techSkillsB: [string, [string, string][]][] = [
      ['TECH-B1', [['GENERAL', 'EXPERT'], ['ENGINE', 'EXPERT'], ['BRAKES', 'EXPERT']]],
      ['TECH-B2', [['BRAKES', 'EXPERT'], ['GENERAL', 'EXPERT'], ['SUSPENSION', 'BASIC']]],
      ['TECH-B3', [['ELECTRICAL', 'MASTER'], ['GENERAL', 'EXPERT']]],
      ['TECH-B4', [['SUSPENSION', 'EXPERT'], ['TRANSMISSION', 'BASIC'], ['GENERAL', 'BASIC']]],
    ];
    techSkillsB.forEach(([code, skills], index) => {
      const id = `usr_${code.toLowerCase().replace(/-/g, '_')}`;
      userIds[code] = id;
      run(
        db,
        'INSERT OR REPLACE INTO users (id, centre_id, name, role, employee_code, phone, active, created_at) VALUES (?,?,?,?,?,?,?,?)',
        [id, CENTRE_B, TECHNICIAN_NAMES[12 - index] ?? personName(), 'TECHNICIAN', code, fakePhone(), 1, now],
      );
      run(
        db,
        'INSERT OR REPLACE INTO technician_profiles (user_id, centre_id, skills, max_open_jobs) VALUES (?,?,?,?)',
        [id, CENTRE_B, JSON.stringify(skills.map(([specialisation, level]) => ({ specialisation, level }))), 5],
      );
      run(
        db,
        `INSERT INTO attendance_logs (id, user_id, centre_id, check_in_at, available, created_at) VALUES (?,?,?,?,?,?)`,
        [newId('att'), id, CENTRE_B, shiftStart(), 1, now],
      );
    });

    // Other-centre staff get attendance too.
    for (const staff of staffSpec.filter((s) => s.role !== 'PLATFORM_ADMIN')) {
      if (staff.role === 'TECHNICIAN') continue;
      run(
        db,
        `INSERT INTO attendance_logs (id, user_id, centre_id, check_in_at, available, created_at) VALUES (?,?,?,?,?,?)`,
        [newId('att'), userIds[staff.code]!, staff.centre, shiftStart(), 1, now],
      );
    }

    // --- SAP material master ---------------------------------------------
    for (const part of SAP_PARTS) {
      run(
        db,
        `INSERT OR REPLACE INTO sap_parts
          (part_number, description, compatibility, unit_price_paise, stock_qty, reserved_qty,
           min_stock_level, reorder_qty, zone_code, rack_code, bin_code, supplier, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          part.partNumber,
          part.description,
          JSON.stringify(part.compatibility),
          part.unitPricePaise,
          part.stockQty,
          part.reservedQty,
          part.minStockLevel,
          part.reorderQty,
          part.zoneCode,
          part.rackCode,
          part.binCode,
          part.supplier,
          now,
        ],
      );
    }

    // --- vehicles --------------------------------------------------------
    const vehicleDefs: { vin: string; plate: string; model: string; customer: string; phone: string; unsold: any[] }[] = [];
    let vehicleSeq = 1;
    for (let i = 0; i < 42; i += 1) {
      const model = RE_MODELS[i % RE_MODELS.length]!;
      const name = personName();
      vehicleDefs.push({
        vin: fakeVin(vehicleSeq),
        plate: fakePlate(vehicleSeq),
        model: model.model,
        customer: name,
        phone: fakePhone(),
        unsold:
          i % 7 === 0
            ? [
                {
                  id: `unsold_${i}`,
                  raisedOn: hoursAgo(24 * 180),
                  description: 'Chain and sprocket kit replacement recommended at 18,000 km service',
                  partNumber: 'RE-571180/D',
                  estimatedAmount: 348000,
                  declinedReason: 'Customer deferred to next service',
                },
              ]
            : i % 11 === 0
              ? [
                  {
                    id: `unsold_${i}`,
                    raisedOn: hoursAgo(24 * 95),
                    description: 'Front brake pad replacement — pads at 2.1 mm',
                    partNumber: 'RE-572015/B',
                    estimatedAmount: 124000,
                    declinedReason: 'Customer wanted to check with a local mechanic',
                  },
                ]
              : [],
      });
      vehicleSeq += 1;
    }

    for (const [index, v] of vehicleDefs.entries()) {
      run(
        db,
        `INSERT OR REPLACE INTO vehicles
          (id, centre_id, registration_no, vin, model, colour, customer_name, customer_phone,
           purchase_date, last_service_at, last_service_km, unsold_recommendations)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('veh'),
          CENTRE_A,
          v.plate,
          v.vin,
          v.model,
          pick(rng, COLOURS),
          v.customer,
          v.phone,
          hoursAgo(24 * 500),
          hoursAgo(24 * 120),
          // Spread readings across every package band so mileage suggestions are
          // exercisable, including low-mileage bikes near their first service.
          [650, 5200, 9600, 14800, 19500, 29500][index % 6]! + Math.floor(rng() * 400),
          JSON.stringify(v.unsold),
        ],
      );
    }

    // --- appointments (AUD-1) --------------------------------------------
    const apptStatuses = ['ARRIVED', 'ARRIVED', 'ARRIVED', 'ARRIVED', 'ARRIVED', 'CONFIRMED', 'BOOKED', 'NO_SHOW'];
    const categories = ['APPOINTMENT_FREE', 'APPOINTMENT_PAID', 'APPOINTMENT_FREE', 'APPOINTMENT_PAID'];
    apptStatuses.forEach((status, i) => {
      const vehicle = vehicleDefs[i]!;
      run(
        db,
        `INSERT INTO appointments
          (id, centre_id, customer_name, phone, registration_no, model, scheduled_at, source,
           service_category, status, reminders_sent, job_type, notes, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          `appt_${i + 1}`,
          CENTRE_A,
          vehicle.customer,
          vehicle.phone,
          vehicle.plate,
          vehicle.model,
          i < 5 ? todayAt(9 + i) : i === 5 ? todayAt(14) : i === 6 ? `${new Date(Date.now() + 86_400_000).toISOString()}` : todayAt(11, 30),
          i % 2 === 0 ? 'RE_APP' : 'CRM',
          pick(rng, categories),
          status,
          JSON.stringify(['D5', 'D3', 'D1']),
          status === 'NO_SHOW' ? 'SCHEDULED' : pick(rng, ['SCHEDULED', 'REPAIR']) as JobType,
          i === 2 ? 'Customer mentioned a brake noise on the phone' : null,
          hoursAgo(24 * 3),
        ],
      );
    });

    // --- historical labour for the PDT history factor ---------------------
    // historyMinSamples is 30, so each operation needs at least 30 clean samples.
    const opIds = Array.from(OPERATION_BY_ID.keys());
    for (let i = 0; i < 1400; i += 1) {
      const op = OPERATION_BY_ID.get(opIds[i % opIds.length]!)!;
      const drift = 0.85 + rng() * 0.45; // 0.85x .. 1.30x FRT
      run(
        db,
        `INSERT INTO labour_history (id, centre_id, job_type, operation_id, frt_minutes, actual_minutes, clean_sample, completed_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        [
          newId('hist'),
          CENTRE_A,
          pick(rng, ['SCHEDULED', 'REPAIR', 'BREAKDOWN']),
          op.id,
          op.frtMinutes,
          Math.max(5, Math.round(op.frtMinutes * drift)),
          1,
          hoursAgo(24 * (30 + Math.floor(rng() * 300))),
        ],
      );
    }

    // --- jobs across every stage -----------------------------------------
    interface JobDef {
      stage: string;
      jobType: JobType;
      priority: Priority;
      ageHours: number;
      blockers?: string[];
      flags?: string[];
      technician?: string;
      bay?: string;
      committed?: boolean;
      rework?: boolean;
      notes?: string;
    }

    const jobDefs: JobDef[] = [
      // INWARD
      { stage: 'INWARD', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 0.5 },
      { stage: 'INWARD', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 1.2 },
      { stage: 'INWARD', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 1.8, notes: 'unsold' },
      // PRE_WASH
      { stage: 'PRE_WASH', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 2.4, flags: ['SYNC_PENDING'] },
      { stage: 'PRE_WASH', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 3.1 },
      // WAITING_FOR_ASSIGNMENT
      { stage: 'WAITING_FOR_ASSIGNMENT', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 2.9 },
      { stage: 'WAITING_FOR_ASSIGNMENT', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 3.6, flags: ['MANUAL_CONFIRMATION_NEEDED'], notes: 'skillgap' },
      { stage: 'WAITING_FOR_ASSIGNMENT', jobType: 'BREAKDOWN', priority: 'HIGH', ageHours: 4.2 },
      { stage: 'WAITING_FOR_ASSIGNMENT', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 5.5, blockers: ['WAITING_FOR_BAY'] },
      // ASSIGNED
      { stage: 'ASSIGNED', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 4.5, technician: 'TECH-02', bay: 'B-02' },
      { stage: 'ASSIGNED', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 5.1, technician: 'TECH-04', bay: 'B-04' },
      // IN_PROGRESS
      { stage: 'IN_PROGRESS', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 6.0, technician: 'TECH-01', bay: 'B-01', committed: true },
      { stage: 'IN_PROGRESS', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 7.5, technician: 'TECH-06', bay: 'B-07', committed: true, blockers: ['WAITING_FOR_SPARE_APPROVAL'] },
      { stage: 'IN_PROGRESS', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 9.0, technician: 'TECH-03', bay: 'B-09', blockers: ['WAITING_FOR_SPARE'] },
      { stage: 'IN_PROGRESS', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 8.2, technician: 'TECH-07', bay: 'B-03', blockers: ['WAITING_FOR_SPARE_ALLOCATION'] },
      { stage: 'IN_PROGRESS', jobType: 'BREAKDOWN', priority: 'HIGH', ageHours: 10.5, technician: 'TECH-10', bay: 'B-08', blockers: ['PAUSED'], flags: ['DELAYED'], committed: true },
      { stage: 'IN_PROGRESS', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 11.0, technician: 'TECH-05', bay: 'B-05' },
      { stage: 'IN_PROGRESS', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 12.0, technician: 'TECH-12', bay: 'B-06', flags: ['PDT_CHANGED'] },
      // READY_FOR_FQI
      { stage: 'READY_FOR_FQI', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 13.0, technician: 'TECH-02', committed: true, notes: 'testride' },
      { stage: 'READY_FOR_FQI', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 14.0, technician: 'TECH-07', committed: true },
      // FQI_IN_PROGRESS
      { stage: 'FQI_IN_PROGRESS', jobType: 'BREAKDOWN', priority: 'HIGH', ageHours: 15.0, technician: 'TECH-10', flags: ['HEALTH_CARD_MISSING'], committed: true },
      // FQI_REWORK
      { stage: 'FQI_REWORK', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 16.0, technician: 'TECH-04', rework: true, committed: true },
      // POST_WASH
      { stage: 'POST_WASH', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 17.0, technician: 'TECH-01', committed: true },
      // READY_FOR_DELIVERY
      { stage: 'READY_FOR_DELIVERY', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 18.0, technician: 'TECH-02', committed: true },
      { stage: 'READY_FOR_DELIVERY', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 19.0, technician: 'TECH-06', committed: true, flags: ['SYNC_PENDING'] },
      // READY_FOR_HANDOVER
      { stage: 'READY_FOR_HANDOVER', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 21.0, technician: 'TECH-03', committed: true },
      // CLOSED
      { stage: 'CLOSED', jobType: 'SCHEDULED', priority: 'LOW', ageHours: 26.0, technician: 'TECH-01', committed: true },
      { stage: 'CLOSED', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 28.0, technician: 'TECH-06', committed: true },
      // CANCELLED
      { stage: 'CANCELLED', jobType: 'REPAIR', priority: 'MEDIUM', ageHours: 22.0, flags: ['REVIEW_REQUIRED'] },
    ];

    // Add a few extra jobs in each centre for volume.
    const extraStages = ['WAITING_FOR_ASSIGNMENT', 'ASSIGNED', 'IN_PROGRESS', 'READY_FOR_FQI', 'INWARD'];
    for (let i = 0; i < 7; i += 1) {
      jobDefs.push({
        stage: extraStages[i % extraStages.length]!,
        jobType: pick(rng, ['SCHEDULED', 'REPAIR']) as JobType,
        priority: pick(rng, ['LOW', 'MEDIUM']) as Priority,
        ageHours: 4 + i * 1.7,
        technician: jobDefs.length % 3 === 0 ? 'TECH-08' : jobDefs.length % 3 === 1 ? 'TECH-09' : 'TECH-11',
      });
    }

    let jobIndex = 0;
    let reservedBaysUsed = 0;
    const generalBayCount = baysA.filter((b) => b[1] !== 'WASH').length;
    for (const def of jobDefs) {
      jobIndex += 1;
      const vehicle = vehicleDefs[jobIndex % vehicleDefs.length]!;
      const jobId = `job_seed_${pad(jobIndex, 3)}`;
      const jobCardNo = `JC-RE-2026-${pad(1000 + jobIndex, 5)}`;
      const inwardAt = hoursAgo(def.ageHours);
      const techId = def.technician ? userIds[def.technician] : null;
      const scIds = ['SC-104', 'SC-105', 'SC-106'].map((c) => userIds[c]!);
      const ownerSc = scIds[jobIndex % scIds.length] ?? null;
      const bayId = def.bay ? `bay_a_${def.bay.replace(/-/g, '_')}` : null;
      const committedPdt = def.committed ? hoursFromNow(1 + (jobIndex % 8)) : null;

      run(
        db,
        `INSERT OR REPLACE INTO jobs
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name,
           customer_phone, customer_category, job_type, priority, stage, blockers, flags, version,
           assigned_technician_id, assigned_bay_id, owner_sc_user_id, committed_pdt_iso,
           committed_pdt_pending, recommended_pdt_iso, recommended_pdt_status, inward_at,
           job_card_ready_at, wash_completed_at, assigned_at, work_started_at, fqi_passed_at,
           ready_for_delivery_at, closed_at, cancelled_at, delay_episode_open, fast_track,
           appointment_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          jobId,
          CENTRE_A,
          jobCardNo,
          `TKN-${1000 + jobIndex}`,
          vehicle.vin,
          vehicle.plate,
          vehicle.model,
          vehicle.customer,
          vehicle.phone,
          jobIndex % 4 === 0 ? 'APPOINTMENT_PAID' : jobIndex % 3 === 0 ? 'APPOINTMENT_FREE' : jobIndex % 2 === 0 ? 'WALK_IN_FREE' : 'WALK_IN_PAID',
          def.jobType,
          def.priority,
          def.stage,
          JSON.stringify(def.blockers ?? []),
          JSON.stringify(def.flags ?? []),
          1,
          techId,
          bayId,
          ownerSc,
          committedPdt,
          committedPdt ? 1 : 0,
          hoursFromNow(2 + (jobIndex % 7)),
          committedPdt ? 'OK' : 'OK',
          inwardAt,
          ['INWARD'].includes(def.stage) ? null : hoursAgo(def.ageHours - 0.3),
          ['INWARD', 'PRE_WASH'].includes(def.stage) ? null : hoursAgo(def.ageHours - 0.5),
          techId ? hoursAgo(def.ageHours - 0.6) : null,
          ['IN_PROGRESS', 'READY_FOR_FQI', 'FQI_IN_PROGRESS', 'FQI_REWORK', 'POST_WASH', 'READY_FOR_DELIVERY', 'READY_FOR_HANDOVER', 'CLOSED'].includes(def.stage)
            ? hoursAgo(def.ageHours - 1)
            : null,
          ['POST_WASH', 'READY_FOR_DELIVERY', 'READY_FOR_HANDOVER', 'CLOSED'].includes(def.stage) ? hoursAgo(def.ageHours - 2) : null,
          ['READY_FOR_DELIVERY', 'READY_FOR_HANDOVER', 'CLOSED'].includes(def.stage) ? hoursAgo(def.ageHours - 2.5) : null,
          def.stage === 'CLOSED' ? hoursAgo(Math.max(0.5, def.ageHours - 3)) : null,
          def.stage === 'CANCELLED' ? hoursAgo(1) : null,
          0,
          jobIndex % 5 === 0 ? 1 : 0,
          jobIndex <= 5 ? `appt_${jobIndex}` : null,
          inwardAt,
          hoursAgo(Math.max(0.1, def.ageHours - 2)),
        ],
      );

      // MSD job card mirror.
      run(
        db,
        `INSERT OR REPLACE INTO msd_job_cards
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name,
           customer_phone, customer_category, job_type, status, assigned_technician, bay_code,
           recommended_pdt, committed_pdt, owner_sc, estimate_paise, invoice_paise,
           health_card_present, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('msd'),
          CENTRE_A,
          jobCardNo,
          `TKN-${1000 + jobIndex}`,
          vehicle.vin,
          vehicle.plate,
          vehicle.model,
          vehicle.customer,
          vehicle.phone,
          jobIndex % 4 === 0 ? 'APPOINTMENT_PAID' : 'WALK_IN_PAID',
          def.jobType,
          msdStatus(def.stage),
          def.technician ?? null,
          def.bay ?? null,
          hoursFromNow(2 + (jobIndex % 7)),
          committedPdt,
          ownerSc,
          0,
          0,
          def.stage === 'FQI_IN_PROGRESS' ? 0 : 1,
          inwardAt,
          hoursAgo(Math.max(0.1, def.ageHours - 2)),
        ],
      );

      // Operations.
      const opList = def.rework
        ? ['op-fqi-rework']
        : JOB_TYPE_OPERATIONS[def.jobType];
      opList.forEach((opId, seq) => {
        const op = OPERATION_BY_ID.get(opId);
        if (!op) {
          run(
            db,
            `INSERT INTO job_operations
              (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
               frt_earned_minutes, status, actual_minutes, recommendation_source, sequence, rework)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              newId('jobop'),
              jobId,
              opId,
              'QC-REW',
              'FQI rework: brake pedal free play out of specification',
              45,
              'GENERAL',
              'BASIC',
              0,
              'NOT_STARTED',
              0,
              'FQI_REWORK',
              seq,
              1,
            ],
          );
          return;
        }
        const doneStages = ['READY_FOR_FQI', 'FQI_IN_PROGRESS', 'FQI_REWORK', 'POST_WASH', 'READY_FOR_DELIVERY', 'READY_FOR_HANDOVER', 'CLOSED'];
        const isDone = doneStages.includes(def.stage);
        const isActive = def.stage === 'IN_PROGRESS' && seq === 0;
        run(
          db,
          `INSERT INTO job_operations
            (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
             frt_earned_minutes, status, actual_minutes, started_at, completed_at, recommendation_source, sequence, rework)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('jobop'),
            jobId,
            op.id,
            op.code,
            op.description,
            op.frtMinutes,
            op.specialisation,
            op.minimumLevel,
            isDone ? op.frtMinutes : 0,
            isDone ? 'COMPLETED' : isActive ? 'ACTIVE' : 'NOT_STARTED',
            isDone ? Math.round(op.frtMinutes * (0.9 + rng() * 0.35)) : isActive ? Math.round(op.frtMinutes * 0.4) : 0,
            isDone ? hoursAgo(def.ageHours - 1.2) : isActive ? hoursAgo(0.7) : null,
            isDone ? hoursAgo(def.ageHours - 1.6) : null,
            def.rework ? 'FQI_REWORK' : 'JOB_CARD',
            seq,
            def.rework ? 1 : 0,
          ],
        );
      });

      // MSD estimate lines from operations and parts issued.
      for (const opId of opList.slice(0, 3)) {
        const op = OPERATION_BY_ID.get(opId);
        if (!op) continue;
        run(
          db,
          `INSERT INTO msd_estimate_lines (id, job_card_no, kind, description, quantity, unit_paise, amount_paise, state, source_ref)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [newId('msdline'), jobCardNo, 'LABOUR', op.description, 1, op.labourRate, op.labourRate, 'OPEN', `op:${op.id}`],
        );
        // The parts a service consumes are billed with it, so an invoice never
        // shows labour with an empty parts total.
        const partNumber = partsForOperation(op.id, vehicle.model)[0];
        const partDef = partNumber ? PART_BY_NUMBER.get(partNumber) : undefined;
        if (partDef) {
          run(
            db,
            `INSERT INTO msd_estimate_lines (id, job_card_no, kind, description, quantity, unit_paise, amount_paise, state, source_ref)
             VALUES (?,?,?,?,?,?,?,?,?)`,
            [
              newId('msdline'),
              jobCardNo,
              'PART',
              partDef.description,
              1,
              partDef.unitPricePaise,
              partDef.unitPricePaise,
              'OPEN',
              `part:${partNumber}`,
            ],
          );
        }
      }

      // Bay reservation for live bays. B-04 is deliberately left free so the demo
      // has real capacity and alloc-v1 can reserve a bay, as on a live floor.
      const bayCap = Math.max(0, generalBayCount - 1);
      if (
        bayId &&
        bayId !== 'bay_a_B_04' &&
        techId &&
        reservedBaysUsed < bayCap &&
        !['CLOSED', 'CANCELLED', 'POST_WASH', 'READY_FOR_DELIVERY', 'READY_FOR_HANDOVER'].includes(def.stage)
      ) {
        reservedBaysUsed += 1;
        run(db, 'INSERT INTO bay_reservations (id, bay_id, job_id, centre_id, created_at) VALUES (?,?,?,?,?)', [
          newId('bayres'),
          bayId,
          jobId,
          CENTRE_A,
          hoursAgo(def.ageHours - 0.6),
        ]);
        run(db, def.stage === 'ASSIGNED' ? "UPDATE bays SET status = 'RESERVED' WHERE id = ?" : "UPDATE bays SET status = 'OCCUPIED' WHERE id = ?", [
          bayId,
        ]);
      }

      // VoC for anything past inward.
      if (def.stage !== 'INWARD') {
        const complaints =
          def.notes === 'testride'
            ? ['Brakes', 'Noise & Vibration']
            : def.jobType === 'BREAKDOWN'
              ? ['Starting Trouble', 'Electricals']
              : def.jobType === 'REPAIR'
                ? [pick(rng, ['Brakes', 'Engine', 'Suspension', 'Transmission'])]
                : ['General Service'];
        run(
          db,
          `INSERT INTO voc_records (id, job_id, mode, complaints, test_ride_findings, submitted_at, submitted_by_user_id, reviewed_by_sc_user_id)
           VALUES (?,?,?,?,?,?,?,?)`,
          [
            newId('voc'),
            jobId,
            'ASSISTED',
            JSON.stringify(complaints),
            def.notes === 'testride' ? 'Front brake lever felt spongy below 40 km/h; slight judder under braking.' : null,
            hoursAgo(def.ageHours - 0.2),
            ownerSc,
            ownerSc,
          ],
        );
      }

      // Walkaround for jobs that reached reception.
      if (!['INWARD'].includes(def.stage)) {
        run(
          db,
          'INSERT INTO walkarounds (id, job_id, odometer, fuel_level, observations, completed_at, completed_by_user_id) VALUES (?,?,?,?,?,?,?)',
          [
            newId('walk'),
            jobId,
            8000 + jobIndex * 137,
            30 + (jobIndex % 6) * 10,
            JSON.stringify(
              jobIndex % 4 === 0
                ? [
                    {
                      id: newId('obs'),
                      label: 'Scratch on right-side fuel tank',
                      severity: 'MINOR',
                      note: 'Pre-existing, customer acknowledged',
                    },
                  ]
                : [],
            ),
            hoursAgo(def.ageHours - 0.25),
            ownerSc ?? '',
          ],
        );
      }

      // Wash records.
      if (!['INWARD', 'PRE_WASH'].includes(def.stage)) {
        run(
          db,
          'INSERT INTO wash_records (id, job_id, kind, started_at, completed_at, skipped, skip_reason, supervisor_user_id) VALUES (?,?,?,?,?,?,?,?)',
          [
            newId('wash'),
            jobId,
            'PRE_WASH',
            hoursAgo(def.ageHours - 0.4),
            hoursAgo(def.ageHours - 0.2),
            jobIndex > 10 ? 1 : 0,
            jobIndex > 10 ? 'Arrival inside the daily pre-wash skip count' : null,
            userIds['WS-108'],
          ],
        );
      }
      if (['POST_WASH', 'READY_FOR_DELIVERY', 'READY_FOR_HANDOVER', 'CLOSED'].includes(def.stage)) {
        run(
          db,
          'INSERT INTO wash_records (id, job_id, kind, started_at, completed_at, skipped, supervisor_user_id) VALUES (?,?,?,?,?,?,?)',
          [newId('wash'), jobId, 'POST_WASH', hoursAgo(def.ageHours - 2.2), hoursAgo(def.ageHours - 2.1), 0, userIds['WS-108']],
        );
      }

      // Spares in the right states.
      if (def.blockers?.includes('WAITING_FOR_SPARE_APPROVAL')) {
        const reqId = newId('spr');
        run(db, 'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)', [
          reqId,
          jobId,
          techId ?? userIds['TECH-01'],
          hoursAgo(def.ageHours - 1.5),
        ]);
        run(
          db,
          `INSERT INTO spare_items (id, request_id, job_id, state, description, part_number, quantity, is_blocking,
             price_per_unit_paise, stock_status, eta_iso, bin_location, quoted_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('spi'),
            reqId,
            jobId,
            'QUOTED',
            'Clutch plate set',
            'RE-574120/G',
            1,
            1,
            286000,
            'IN_STOCK',
            null,
            'C/R02/B01',
            hoursAgo(def.ageHours - 1),
            hoursAgo(def.ageHours - 0.5),
          ],
        );
      }
      if (def.blockers?.includes('WAITING_FOR_SPARE')) {
        const reqId = newId('spr');
        run(db, 'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)', [
          reqId,
          jobId,
          techId ?? userIds['TECH-03'],
          hoursAgo(def.ageHours - 2),
        ]);
        run(
          db,
          `INSERT INTO spare_items (id, request_id, job_id, state, description, part_number, quantity, is_blocking,
             price_per_unit_paise, stock_status, eta_iso, bin_location, quoted_at, approved_at, approval_channel,
             approved_by_sc_id, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('spi'),
            reqId,
            jobId,
            'APPROVED',
            'Regulator rectifier (Himalayan)',
            'RE-576020/B',
            1,
            1,
            418000,
            'OUT_OF_STOCK',
            hoursFromNow(36),
            'E/R01/B02',
            hoursAgo(def.ageHours - 1.5),
            hoursAgo(def.ageHours - 1.2),
            'PHONE',
            ownerSc,
            hoursAgo(def.ageHours - 1.1),
          ],
        );
      }
      if (def.blockers?.includes('WAITING_FOR_SPARE_ALLOCATION')) {
        const reqId = newId('spr');
        run(db, 'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)', [
          reqId,
          jobId,
          techId ?? userIds['TECH-07'],
          hoursAgo(def.ageHours - 2.5),
        ]);
        run(
          db,
          `INSERT INTO spare_items (id, request_id, job_id, state, description, part_number, quantity, is_blocking,
             price_per_unit_paise, stock_status, eta_iso, bin_location, quoted_at, approved_at, approval_channel,
             approved_by_sc_id, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('spi'),
            reqId,
            jobId,
            'APPROVED',
            'Front brake pad set',
            'RE-572015/B',
            1,
            1,
            124000,
            'IN_STOCK',
            null,
            'B/R01/B01',
            hoursAgo(def.ageHours - 2),
            hoursAgo(def.ageHours - 1.8),
            'WHATSAPP',
            ownerSc,
            hoursAgo(def.ageHours - 1.7),
          ],
        );
      }

      // Rework cycle for FQI_REWORK.
      if (def.stage === 'FQI_REWORK') {
        run(
          db,
          `INSERT INTO inspection_cycles
            (id, job_id, cycle_number, checklist_version_id, checklist_name, answers, general_remarks,
             started_at, completed_at, outcome, rejected_reason, inspector_user_id)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            newId('insp'),
            jobId,
            1,
            'cl-v1-any',
            'Standard FQI (all models)',
            JSON.stringify([]),
            'Brake pedal free play measured 28 mm against a 15-20 mm specification.',
            hoursAgo(def.ageHours - 1),
            hoursAgo(def.ageHours - 0.8),
            'REJECTED',
            'Brake pedal free play out of specification',
            userIds['FQ-109']!,
          ],
        );
      }

      // An active inspection cycle so FQI_IN_PROGRESS jobs behave realistically.
      if (def.stage === 'FQI_IN_PROGRESS') {
        const cycleId = newId('insp');
        run(
          db,
          `INSERT INTO inspection_cycles
            (id, job_id, cycle_number, checklist_version_id, checklist_name, answers, general_remarks,
             started_at, inspector_user_id)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [
            cycleId,
            jobId,
            1,
            'cl-v1-breakdown',
            'Breakdown Recovery FQI',
            JSON.stringify([]),
            'Recovered from a no-start condition; charging system checked.',
            hoursAgo(def.ageHours - 1),
            userIds['FQ-109']!,
          ],
        );
      }

      // Payment and gate pass for ready-for-handover / closed.
      if (['READY_FOR_HANDOVER', 'CLOSED'].includes(def.stage)) {
        const amount = 1_500_000 + jobIndex * 45_000;
        const payId = newId('pay');
        run(
          db,
          `INSERT INTO payments (id, job_id, invoice_ref, amount_paise, currency, state, gateway_ref, created_at, updated_at, msd_confirmed)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [
            payId,
            jobId,
            `INV-${jobCardNo}`,
            amount,
            'INR',
            'SUCCEEDED',
            `GW-SEED-${jobIndex}`,
            hoursAgo(def.ageHours - 2.5),
            hoursAgo(def.ageHours - 2.4),
            1,
          ],
        );
        run(
          db,
          'INSERT INTO msd_estimate_lines (id, job_card_no, kind, description, quantity, unit_paise, amount_paise, state, source_ref) VALUES (?,?,?,?,?,?,?,?,?)',
          [newId('msdline'), jobCardNo, 'PART', 'Brake pad set and consumables', 1, 420000, 420000, 'OPEN', 'seed:parts'],
        );
        const passCode = def.stage === 'CLOSED' ? `GP-SEED-${jobIndex}-USED` : `GP-SEED-${jobIndex}`;
        run(db, 'INSERT INTO gate_passes (id, job_id, code, issued_at, used_at) VALUES (?,?,?,?,?)', [
          newId('gp'),
          jobId,
          passCode,
          hoursAgo(def.ageHours - 2.3),
          def.stage === 'CLOSED' ? hoursAgo(def.ageHours - 2.1) : null,
        ]);
        notifySeed(db, CENTRE_A, jobId, 'CUSTOMER', 'WHATSAPP', 'PAYMENT_RECEIPT', 'Payment received', `Receipt RCPT-${jobCardNo} issued; gate pass ${passCode}.`);
      }

      // Flag jobs that breached their commitment.
      if (def.flags?.includes('DELAYED')) {
        run(db, 'UPDATE jobs SET delay_episode_open = 1 WHERE id = ?', [jobId]);
      }
    }

    // Add a small set of jobs at the second centre to prove isolation.
    for (let i = 0; i < 6; i += 1) {
      const vehicle = vehicleDefs[(i + 30) % vehicleDefs.length]!;
      const jobId = `job_seed_b_${pad(i + 1, 3)}`;
      const jobCardNo = `JC-RE-2026-${pad(9000 + i, 5)}`;
      const stages = ['INWARD', 'PRE_WASH', 'WAITING_FOR_ASSIGNMENT', 'IN_PROGRESS', 'READY_FOR_FQI', 'READY_FOR_DELIVERY'];
      const stage = stages[i]!;
      run(
        db,
        `INSERT OR REPLACE INTO jobs
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name, customer_phone,
           customer_category, job_type, priority, stage, blockers, flags, version, recommended_pdt_status,
           inward_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          jobId,
          CENTRE_B,
          jobCardNo,
          `TKN-B${100 + i}`,
          vehicle.vin,
          vehicle.plate,
          vehicle.model,
          vehicle.customer,
          vehicle.phone,
          'WALK_IN_FREE',
          'SCHEDULED',
          'LOW',
          stage,
          '[]',
          '[]',
          1,
          'OK',
          hoursAgo(3 + i),
          hoursAgo(3 + i),
          hoursAgo(2 + i),
        ],
      );
      run(
        db,
        `INSERT OR REPLACE INTO msd_job_cards
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name, customer_phone,
           customer_category, job_type, status, estimate_paise, invoice_paise, health_card_present, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('msd'),
          CENTRE_B,
          jobCardNo,
          `TKN-B${100 + i}`,
          vehicle.vin,
          vehicle.plate,
          vehicle.model,
          vehicle.customer,
          vehicle.phone,
          'WALK_IN_FREE',
          'SCHEDULED',
          msdStatus(stage),
          0,
          0,
          1,
          hoursAgo(3 + i),
          hoursAgo(2 + i),
        ],
      );
    }

    // Historical closed jobs to power reports.
    for (let i = 0; i < 36; i += 1) {
      const vehicle = vehicleDefs[i % vehicleDefs.length]!;
      const jobId = `job_hist_${pad(i + 1, 3)}`;
      const jobCardNo = `JC-RE-2026-${pad(2000 + i, 5)}`;
      const inwardAt = hoursAgo(24 * (2 + i * 0.5));
      const closedAt = hoursAgo(24 * (2 + i * 0.5) - 5.5);
      const committed = hoursAgo(24 * (2 + i * 0.5) - 6);
      run(
        db,
        `INSERT OR REPLACE INTO jobs
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name, customer_phone,
           customer_category, job_type, priority, stage, blockers, flags, version, owner_sc_user_id,
           committed_pdt_iso, committed_pdt_pending, recommended_pdt_iso, recommended_pdt_status,
           inward_at, job_card_ready_at, wash_completed_at, assigned_at, work_started_at, fqi_passed_at,
           ready_for_delivery_at, closed_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          jobId,
          CENTRE_A,
          jobCardNo,
          `TKN-H${200 + i}`,
          vehicle.vin,
          vehicle.plate,
          vehicle.model,
          vehicle.customer,
          vehicle.phone,
          i % 3 === 0 ? 'APPOINTMENT_PAID' : 'WALK_IN_PAID',
          i % 5 === 0 ? 'REPAIR' : 'SCHEDULED',
          i % 5 === 0 ? 'MEDIUM' : 'LOW',
          'CLOSED',
          '[]',
          i % 9 === 0 ? JSON.stringify(['DELAYED']) : '[]',
          1,
          userIds[['SC-104', 'SC-105', 'SC-106'][i % 3]!],
          committed,
          0,
          committed,
          'OK',
          inwardAt,
          hoursAgo(24 * (2 + i * 0.5) - 0.5),
          hoursAgo(24 * (2 + i * 0.5) - 1),
          hoursAgo(24 * (2 + i * 0.5) - 1.2),
          hoursAgo(24 * (2 + i * 0.5) - 1.5),
          hoursAgo(24 * (2 + i * 0.5) - 4.5),
          hoursAgo(24 * (2 + i * 0.5) - 5),
          closedAt,
          inwardAt,
          closedAt,
        ],
      );
      const techCode = `TECH-${pad(1 + (i % 12), 2)}`;
      const amount = 1_200_000 + (i % 8) * 120_000;

      // Every closed job needs its MSD job card mirror (system of record).
      run(
        db,
        `INSERT OR REPLACE INTO msd_job_cards
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name, customer_phone,
           customer_category, job_type, status, estimate_paise, invoice_paise, health_card_present, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('msd'),
          CENTRE_A,
          jobCardNo,
          `TKN-H${200 + i}`,
          vehicle.vin,
          vehicle.plate,
          vehicle.model,
          vehicle.customer,
          vehicle.phone,
          i % 3 === 0 ? 'APPOINTMENT_PAID' : 'WALK_IN_PAID',
          i % 5 === 0 ? 'REPAIR' : 'SCHEDULED',
          'CLOSED',
          amount,
          amount,
          1,
          inwardAt,
          closedAt,
        ],
      );

      run(
        db,
        `INSERT INTO payments (id, job_id, invoice_ref, amount_paise, currency, state, gateway_ref, created_at, updated_at, msd_confirmed)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('pay'),
          jobId,
          `INV-${jobCardNo}`,
          amount,
          'INR',
          'SUCCEEDED',
          `GW-HIST-${i}`,
          hoursAgo(24 * (2 + i * 0.5) - 5.1),
          hoursAgo(24 * (2 + i * 0.5) - 5.1),
          1,
        ],
      );
      run(
        db,
        `INSERT INTO msd_estimate_lines (id, job_card_no, kind, description, quantity, unit_paise, amount_paise, state, source_ref)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [newId('msdline'), jobCardNo, 'PART', 'Service consumables', 1, Math.round(amount * 0.35), Math.round(amount * 0.35), 'OPEN', `hist:${i}`],
      );
      void techCode;
    }

    // Bay hours for utilisation reporting.
    for (const bay of baysA) {
      run(db, 'INSERT INTO bay_hours (id, centre_id, bay_id, day, billable_minutes, available_minutes) VALUES (?,?,?,?,?,?)', [
        newId('bh'),
        CENTRE_A,
        `bay_a_${bay[0].replace(/-/g, '_')}`,
        new Date().toISOString().slice(0, 10),
        200 + Math.floor(rng() * 300),
        540,
      ]);
    }

    // Notifications inbox examples.
    notifySeed(db, CENTRE_A, 'job_seed_013', 'FLOOR_MANAGER', 'IN_APP', 'SPARE_REQUESTED', 'Spare request raised', 'Clutch plate set requested for JC-RE-2026-01013.');
    notifySeed(db, CENTRE_A, 'job_seed_016', 'SC', 'IN_APP', 'PDT_CHANGED', 'Recommended PDT moved', 'Recommendation moved 45 minutes later than the commitment.');
    notifySeed(db, CENTRE_A, 'job_seed_021', 'WORKS_MANAGER', 'IN_APP', 'HEALTH_CARD_MISSING', 'Health card missing at FQI', 'Health card not found in MSD for JC-RE-2026-01021.');

    // Simulated switches default to healthy.
    const controls: [string, string][] = [
      ['msd_outage', 'false'],
      ['msd_latency_ms', '0'],
      ['msd_reject_writes', 'false'],
      ['msd_timeout_after_success', 'false'],
    ];
    for (const [key, value] of controls) {
      run(db, 'INSERT OR REPLACE INTO sim_controls (key, value, updated_at) VALUES (?,?,?)', [key, value, now]);
    }
    run(db, 'INSERT OR REPLACE INTO clock_state (id, offset_minutes, updated_at) VALUES (?,?,?)', ['global', 0, now]);

    // Technical inspections for in-progress jobs.
    const inspected = all<{ id: string }>(db, "SELECT id FROM jobs WHERE stage = 'IN_PROGRESS' AND centre_id = ?", [CENTRE_A]);
    for (const job of inspected) {
      run(
        db,
        'INSERT INTO technical_inspections (id, job_id, items, completed_at, completed_by_user_id) VALUES (?,?,?,?,?)',
        [
          newId('ti'),
          job.id,
          JSON.stringify(
            TECHNICAL_INSPECTION_TEMPLATE.map((item, idx) => ({
              id: item.id,
              group: item.group,
              label: item.label,
              result: idx % 9 === 0 ? 'NEEDS_ATTENTION' : idx < 18 ? 'OK' : 'NOT_CHECKED',
              note: idx % 9 === 0 ? 'Wear beyond specification — replacement recommended' : undefined,
              lmsLink: item.lmsLink,
            })),
          ),
          hoursAgo(1),
          userIds['TECH-01'],
        ],
      );
    }

    void newToken;

    seedDraftPipeline(db, userIds, vehicleDefs);
  });
}

/**
 * Fills the four draft buckets so every role has live work out of the box:
 * technician drafts, floor-priced services, structured and quoted parts, plus
 * the media, test-ride and insurance records the new screens read.
 */
function seedDraftPipeline(
  db: DatabaseSync,
  userIds: Record<string, string>,
  vehicleDefs: { vin: string; plate: string; model: string; customer: string; phone: string }[],
): void {
  const inProgress = all<{ id: string; registration_no: string; vin: string }>(
    db,
    "SELECT id, registration_no, vin FROM jobs WHERE centre_id = ? AND stage = 'IN_PROGRESS' ORDER BY job_card_no",
    [CENTRE_A],
  );
  if (inProgress.length === 0) return;

  const photo = (label: string, hue: number): string => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360">
  <rect width="480" height="360" fill="hsl(${hue},34%,90%)"/>
  <circle cx="240" cy="160" r="62" fill="none" stroke="hsl(${hue},36%,44%)" stroke-width="4" opacity="0.8"/>
  <text x="240" y="272" font-family="system-ui,sans-serif" font-size="15" fill="hsl(${hue},34%,30%)" text-anchor="middle" font-weight="600">${label}</text>
</svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  };

  const mediaFor = (
    jobId: string,
    ownerKind: string,
    ownerRef: string,
    angle: string,
    caption: string,
    hue: number,
    kind: 'PHOTO' | 'VIDEO',
    actor: string,
  ): string => {
    const id = newId('media');
    run(
      db,
      `INSERT INTO media_assets (id, job_id, owner_kind, owner_ref, angle, caption, media_kind, data_url, created_at, created_by_user_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, jobId, ownerKind, ownerRef, angle, caption, kind, photo(caption, hue), hoursAgo(1.5), actor],
    );
    return id;
  };

  const addWork = (
    jobId: string,
    description: string,
    minutes: number,
    costPaise: number,
    state: string,
    actor: string,
    photoIds: string[],
    isLabourOnly = false,
  ): void => {
    run(
      db,
      `INSERT INTO additional_work
        (id, job_id, description, labour_minutes, estimated_cost_paise, state, raised_by_user_id,
         raised_at, decided_at, linked_photo_ids, is_labour_only)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('aw'),
        jobId,
        description,
        minutes,
        costPaise,
        state,
        actor,
        hoursAgo(1.2),
        ['APPROVED', 'REJECTED'].includes(state) ? hoursAgo(0.6) : null,
        JSON.stringify(photoIds),
        isLabourOnly ? 1 : 0,
      ],
    );
  };

  const addSpare = (
    jobId: string,
    state: string,
    description: string,
    partNumber: string | null,
    quantity: number,
    pricePaise: number | null,
    stockStatus: string | null,
    actor: string,
    photoIds: string[],
  ): void => {
    const requestId = newId('spr');
    run(db, 'INSERT INTO spare_requests (id, job_id, raised_by_user_id, created_at) VALUES (?,?,?,?)', [
      requestId,
      jobId,
      actor,
      hoursAgo(1.4),
    ]);
    run(
      db,
      `INSERT INTO spare_items
        (id, request_id, job_id, state, description, part_number, quantity, is_blocking,
         price_per_unit_paise, stock_status, bin_location, quoted_at, approved_at, approval_channel,
         approved_by_sc_id, linked_photo_ids, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('spi'),
        requestId,
        jobId,
        state,
        description,
        partNumber,
        quantity,
        1,
        pricePaise,
        stockStatus,
        partNumber ? 'B/R01/B01' : null,
        state === 'STRUCTURED' ? null : hoursAgo(1),
        ['APPROVED', 'ALLOCATED', 'ISSUED', 'PICKED_UP'].includes(state) ? hoursAgo(0.8) : null,
        ['APPROVED', 'ALLOCATED', 'ISSUED', 'PICKED_UP'].includes(state) ? 'WHATSAPP' : null,
        ['APPROVED', 'ALLOCATED', 'ISSUED', 'PICKED_UP'].includes(state) ? userIds['SC-104']! : null,
        JSON.stringify(photoIds),
        hoursAgo(0.5),
      ],
    );
  };

  // Drafts across the first four in-progress jobs: one per pipeline step.
  const [draftJob, pricedJob, partsJob, approvalJob] = inProgress;
  if (draftJob) {
    const ph = mediaFor(draftJob.id, 'INSPECTION', 'service-draft', 'INSPECTION', 'Fork seal leak', 330, 'PHOTO', userIds['TECH-01']!);
    addWork(draftJob.id, 'Front fork seal replacement — visible oil mist on the left stanchion', 90, 0, 'DRAFT_BY_TECH', userIds['TECH-01']!, [ph], true);
  }
  if (pricedJob) {
    const ph = mediaFor(pricedJob.id, 'INSPECTION', 'service-draft', 'INSPECTION', 'Rear brake pad wear', 20, 'PHOTO', userIds['TECH-02']!);
    addWork(pricedJob.id, 'Rear brake pad replacement — pads at 2.0 mm', 35, 55000, 'PENDING_APPROVAL', userIds['TECH-02']!, [ph]);
    // One rejection already archived for the next visit.
    addWork(pricedJob.id, 'Chain and sprocket kit — chain at wear limit', 80, 348000, 'REJECTED', userIds['TECH-02']!, [], false);
  }
  if (partsJob) {
    const ph = mediaFor(partsJob.id, 'SPARE', 'Front brake pad set', 'INSPECTION', 'Front brake pad 1.8 mm', 18, 'PHOTO', userIds['TECH-03']!);
    addSpare(partsJob.id, 'STRUCTURED', 'Front brake pad set', 'RE-572015/B', 1, null, null, userIds['TECH-03']!, [ph]);
  }
  if (approvalJob) {
    const ph = mediaFor(approvalJob.id, 'SPARE', 'Brake fluid flush', 'INSPECTION', 'Discoloured brake fluid', 25, 'PHOTO', userIds['TECH-04']!);
    addSpare(approvalJob.id, 'QUOTED', 'Brake fluid DOT 4 and flush', 'RE-574500/B', 1, 42000, 'IN_STOCK', userIds['TECH-04']!, [ph]);
  }
  // A fully issued part and a returned part, so the parts screens have history.
  if (inProgress[4]) {
    addSpare(inProgress[4].id, 'ISSUED', 'Air filter element', 'RE-574010/A', 1, 64500, 'IN_STOCK', userIds['TECH-05']!, []);
  }
  if (inProgress[5]) {
    addSpare(inProgress[5].id, 'RETURNED', 'Rear brake pad set (wrong fitment)', 'RE-572026/B', 1, 98000, 'IN_STOCK', userIds['TECH-06']!, []);
  }

  // Wash records with before and after photos on the jobs that passed the wash bay.
  const washed = all<{ id: string }>(
    db,
    `SELECT j.id FROM jobs j JOIN wash_records w ON w.job_id = j.id AND w.kind = 'PRE_WASH'
      WHERE j.centre_id = ? AND w.started_at IS NOT NULL LIMIT 6`,
    [CENTRE_A],
  );
  washed.forEach((job, index) => {
    const before = mediaFor(job.id, 'WASH', job.id, 'WASH_BEFORE', 'Condition on arrival', 30 + index * 4, 'PHOTO', userIds['WS-108']!);
    const after = mediaFor(job.id, 'WASH', job.id, 'WASH_AFTER', 'After wash', 190 + index * 4, 'PHOTO', userIds['WS-108']!);
    run(
      db,
      `UPDATE wash_records SET before_photo_id = ?, after_photo_id = ? WHERE job_id = ? AND kind = 'PRE_WASH'`,
      [before, after, job.id],
    );
  });

  // Four-side walkaround photos for a few jobs so damage evidence is visible.
  all<{ id: string }>(db, "SELECT id FROM jobs WHERE centre_id = ? AND stage IN ('IN_PROGRESS','READY_FOR_FQI') LIMIT 3", [
    CENTRE_A,
  ]).forEach((job, index) => {
    (['FRONT', 'REAR', 'LEFT', 'RIGHT'] as const).forEach((angle, i) => {
      mediaFor(
        job.id,
        'WALKAROUND',
        job.id,
        angle,
        `${angle.charAt(0)}${angle.slice(1).toLowerCase()} view`,
        200 + index * 10 + i * 6,
        'PHOTO',
        userIds['SC-104']!,
      );
    });
  });

  // Inspection evidence (photo plus a video clip) on the flagged inspection items.
  all<{ id: string }>(
    db,
    "SELECT id FROM jobs WHERE centre_id = ? AND stage = 'IN_PROGRESS' ORDER BY job_card_no",
    [CENTRE_A],
  ).forEach((job, index) => {
    if (index > 1) return;
    mediaFor(job.id, 'INSPECTION', 'ti-01', 'INSPECTION', 'Front brake pad thickness — below limit', 12, 'PHOTO', userIds['TECH-01']!);
    mediaFor(job.id, 'INSPECTION', 'ti-01', 'INSPECTION', 'Brake pad wear clip', 14, 'VIDEO', userIds['TECH-01']!);
    mediaFor(job.id, 'INSPECTION', 'ti-15', 'INSPECTION', 'Oil mist at the fork seal', 330 + index * 6, 'PHOTO', userIds['TECH-01']!);
  });

  // Test rides on the jobs that require them, so FQI can be passed in the demo.
  all<{ id: string; job_card_no: string }>(
    db,
    "SELECT id, job_card_no FROM jobs WHERE centre_id = ? AND stage = 'READY_FOR_FQI' AND job_type IN ('REPAIR','BREAKDOWN')",
    [CENTRE_A],
  ).forEach((job) => {
    let cycle = one<{ id: string }>(
      db,
      'SELECT id FROM inspection_cycles WHERE job_id = ? ORDER BY cycle_number DESC LIMIT 1',
      [job.id],
    );
    if (!cycle) {
      // A vehicle reaching FQI has been inspected at least once.
      const cycleId = newId('insp');
      run(
        db,
        `INSERT INTO inspection_cycles
          (id, job_id, cycle_number, checklist_version_id, checklist_name, answers, general_remarks, started_at, inspector_user_id)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          cycleId,
          job.id,
          1,
          'cl-v1-any',
          'Standard FQI (all models)',
          JSON.stringify([]),
          'Work complete, ready for final quality inspection.',
          hoursAgo(1.2),
          userIds['FQ-109']!,
        ],
      );
      cycle = { id: cycleId };
    }
    run(
      db,
      `INSERT INTO test_rides (id, job_id, inspection_cycle_id, out_km, in_km, distance_km, flagged, notes, recorded_at, recorded_by_user_id)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [newId('ride'), job.id, cycle.id, 14200, 14214, 14, 0, 'Brake feel confirmed on a 14 km loop', hoursAgo(0.9), userIds['FQ-109']!],
    );
  });

  // One accidental repair that the insurer has not surveyed yet, so the
  // insurance branch of the PDT engine has a real case to show.
  const openVins = new Set(
    all<{ vin: string }>(db, "SELECT vin FROM jobs WHERE stage NOT IN ('CLOSED','CANCELLED')").map((r) => r.vin),
  );
  const accidentVehicle =
    vehicleDefs.find((v) => !openVins.has(v.vin)) ?? vehicleDefs[vehicleDefs.length - 1];
  if (accidentVehicle) {
    const accidentVins = [
      { vin: `${accidentVehicle.vin}ACC1`, plate: `${accidentVehicle.plate}A`, surveyed: false },
      { vin: `${accidentVehicle.vin}ACC2`, plate: `${accidentVehicle.plate}B`, surveyed: true },
    ];
    accidentVins.forEach((acc, index) => {
      run(
        db,
        `INSERT OR REPLACE INTO vehicles
          (id, centre_id, registration_no, vin, model, colour, customer_name, customer_phone,
           purchase_date, last_service_at, last_service_km, unsold_recommendations)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('veh'),
          CENTRE_A,
          acc.plate,
          acc.vin,
          accidentVehicle.model,
          'Marsh Grey',
          accidentVehicle.customer,
          accidentVehicle.phone,
          hoursAgo(24 * 400),
          hoursAgo(24 * 90),
          12500 + index * 1800,
          '[]',
        ],
      );
      const jobId = newId('job');
      const jobCardNo = `JC-RE-2026-0${7700 + index}`;
      const inwardAt = hoursAgo(acc.surveyed ? 9 : 6);
      const updatedAt = hoursAgo(acc.surveyed ? 1 : 6);
      run(
        db,
        `INSERT INTO jobs
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name, customer_phone,
           customer_category, job_type, priority, stage, blockers, flags, version, recommended_pdt_status,
           insurance_approved_at, inward_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          jobId,
          CENTRE_A,
          jobCardNo,
          `TKN-ACC-0${index + 1}`,
          acc.vin,
          acc.plate,
          accidentVehicle.model,
          accidentVehicle.customer,
          accidentVehicle.phone,
          'ACCIDENTAL_REPAIR',
          'REPAIR',
          index === 0 ? 'HIGH' : 'MEDIUM',
          acc.surveyed ? 'IN_PROGRESS' : 'WAITING_FOR_ASSIGNMENT',
          '[]',
          '[]',
          1,
          acc.surveyed ? 'OK' : 'PROVISIONAL',
          acc.surveyed ? hoursAgo(3) : null,
          inwardAt,
          inwardAt,
          updatedAt,
        ],
      );
      run(
        db,
        `INSERT INTO msd_job_cards
          (id, centre_id, job_card_no, inward_token, vin, registration_no, model, customer_name, customer_phone,
           customer_category, job_type, status, estimate_paise, invoice_paise, health_card_present, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          newId('msd'),
          CENTRE_A,
          jobCardNo,
          `TKN-ACC-0${index + 1}`,
          acc.vin,
          acc.plate,
          accidentVehicle.model,
          accidentVehicle.customer,
          accidentVehicle.phone,
          'ACCIDENTAL_REPAIR',
          'REPAIR',
          acc.surveyed ? 'IN_PROGRESS' : 'READY_FOR_TECHNICIAN',
          0,
          0,
          1,
          inwardAt,
          updatedAt,
        ],
      );
      JOB_TYPE_OPERATIONS.REPAIR.forEach((opId, seq) => {
        const op = OPERATION_BY_ID.get(opId);
        if (!op) return;
        run(
          db,
          `INSERT INTO job_operations
            (id, job_id, operation_id, code, description, frt_minutes, specialisation, minimum_level,
             frt_earned_minutes, status, recommendation_source, sequence)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          [newId('jobop'), jobId, op.id, op.code, op.description, op.frtMinutes, op.specialisation, op.minimumLevel, op.frtMinutes, 'NOT_STARTED', 'JOB_CARD', seq],
        );
      });
    });
  }

  // Archive one declined service so the next-visit upsell banner has content.
  const archiveTarget = vehicleDefs.find((v) => inProgress.some((j) => j.vin === v.vin));
  if (archiveTarget) {
    const vehicle = one<{ id: string; unsold_recommendations: string }>(
      db,
      'SELECT id, unsold_recommendations FROM vehicles WHERE vin = ?',
      [archiveTarget.vin],
    );
    if (vehicle) {
      const current = JSON.parse(String(vehicle.unsold_recommendations ?? '[]')) as unknown[];
      current.push({
        id: newId('unsold'),
        raisedOn: hoursAgo(2),
        description: 'Front fork seal replacement — declined at this visit',
        partNumber: 'RE-575010/C',
        estimatedAmount: 149000,
        declinedReason: 'Customer deferred to the next service',
      });
      run(db, 'UPDATE vehicles SET unsold_recommendations = ? WHERE id = ?', [JSON.stringify(current), vehicle.id]);
    }
  }

  // SAP goods movements so the parts ledger is not empty.
  all<{ id: string; bin_location: string | null; part_number: string | null; quantity: number }>(
    db,
    "SELECT id, bin_location, part_number, quantity FROM spare_items WHERE state IN ('ISSUED','PICKED_UP','RETURNED') LIMIT 8",
  ).forEach((item, index) => {
    if (!item.part_number) return;
    run(
      db,
      `INSERT INTO sap_goods_movements (id, document_no, type, part_number, quantity, job_id, job_card_no, bin_code, at, actor_label, note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('sapmv'),
        `49000${index + 1}`,
        '261',
        item.part_number,
        item.quantity,
        null,
        null,
        item.bin_location ?? 'B/R01/B01',
        hoursAgo(1.1),
        userIds['PM-107'] ?? 'Parts Manager',
        'Issued to job',
      ],
    );
  });
}

function msdStatus(stage: string): string {
  const map: Record<string, string> = {
    INWARD: 'INWARD',
    PRE_WASH: 'PRE_WASH',
    WAITING_FOR_ASSIGNMENT: 'READY_FOR_TECHNICIAN',
    ASSIGNED: 'ASSIGNED',
    IN_PROGRESS: 'IN_PROGRESS',
    READY_FOR_FQI: 'READY_FOR_QC',
    FQI_IN_PROGRESS: 'QC_IN_PROGRESS',
    FQI_REWORK: 'QC_REWORK',
    POST_WASH: 'POST_WASH',
    READY_FOR_DELIVERY: 'READY_FOR_DELIVERY',
    READY_FOR_HANDOVER: 'READY_FOR_HANDOVER',
    CLOSED: 'CLOSED',
    CANCELLED: 'CANCELLED',
  };
  return map[stage] ?? stage;
}

function notifySeed(
  db: DatabaseSync,
  centreId: string,
  jobId: string,
  role: string,
  channel: string,
  template: string,
  title: string,
  body: string,
): void {
  run(
    db,
    `INSERT INTO notifications (id, job_id, centre_id, recipient_role, channel, template_key, title, body, status, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [newId('ntf'), jobId, centreId, role, channel, template, title, body, 'QUEUED', new Date().toISOString()],
  );
}

export function resetDatabase(db: DatabaseSync): void {
  const tables = [
    'bay_hours', 'labour_history', 'clock_state', 'sim_controls', 'sap_purchase_orders',
    'sap_goods_movements', 'sap_parts', 'msd_sync_log', 'msd_estimate_lines', 'msd_job_cards',
    'idempotency_keys', 'outbox_messages', 'audit_events', 'notifications', 'receipts',
    'gate_passes', 'payments', 'test_rides', 'inspection_cycles', 'pdt_versions',
    'allocation_decisions', 'additional_work', 'spare_items', 'spare_requests',
    'media_assets', 'wash_records', 'technical_inspections', 'walkarounds', 'voc_links',
    'voc_records', 'stage_events', 'labour_events', 'job_operations', 'jobs', 'vehicles',
    'appointments', 'bay_reservations', 'bays', 'technician_profiles', 'attendance_logs',
    'users', 'centre_settings', 'centres',
  ];
  for (const table of tables) {
    db.exec(`DELETE FROM ${table}`);
  }
}
