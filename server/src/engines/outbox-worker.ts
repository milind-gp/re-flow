/**
 * Transactional outbox worker (BUILD_SPEC §15).
 * Sends in order per job, retries with backoff, never duplicates on replay.
 */
import type { DatabaseSync } from 'node:sqlite';
import { all, one, run } from '../db/index.ts';
import { nowIso } from '../domain/clock.ts';
import { services } from '../services/container.ts';

const BACKOFF_MINUTES = [5 / 60, 0.5, 2, 10, 60];

function nextBackoff(attempts: number): number {
  return BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length - 1)] ?? 60;
}

export interface SimControls {
  msdOutage: boolean;
  msdLatencyMs: number;
  msdRejectWrites: boolean;
  timeoutAfterSuccess: boolean;
}

export function readControls(db: DatabaseSync): SimControls {
  const rows = all<{ key: string; value: string }>(db, 'SELECT key, value FROM sim_controls');
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    msdOutage: map.get('msd_outage') === 'true',
    msdLatencyMs: Number(map.get('msd_latency_ms') ?? 0),
    msdRejectWrites: map.get('msd_reject_writes') === 'true',
    timeoutAfterSuccess: map.get('msd_timeout_after_success') === 'true',
  };
}

export function setControl(db: DatabaseSync, key: string, value: string): void {
  run(
    db,
    'INSERT INTO sim_controls (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
    [key, value, nowIso()],
  );
}

/** Processes a single outbox message. Returns true when it reached a terminal state. */
export function processMessage(db: DatabaseSync, messageId: string): boolean {
  const msg = one<Record<string, any>>(db, 'SELECT * FROM outbox_messages WHERE id = ?', [messageId]);
  if (!msg) return true;
  if (['CONFIRMED', 'FAILED'].includes(String(msg.state))) return true;

  const controls = readControls(db);
  const { msd, sap } = services();

  if (msg.target === 'MSD' && controls.msdOutage) {
    const attempts = Number(msg.attempts) + 1;
    run(
      db,
      `UPDATE outbox_messages SET state = 'RETRY', attempts = ?, last_error = ?,
        next_attempt_at = ?, updated_at = ? WHERE id = ?`,
      [
        attempts,
        'MSD unavailable (simulated outage)',
        new Date(Date.now() + nextBackoff(attempts) * 60_000).toISOString(),
        nowIso(),
        messageId,
      ],
    );
    run(db, 'UPDATE jobs SET flags = ? WHERE id = ?', [
      JSON.stringify(addFlagJs(oneJson(db, String(msg.job_id ?? ''), 'flags'), 'SYNC_PENDING')),
      msg.job_id,
    ]);
    return false;
  }

  if (msg.target === 'MSD' && controls.msdRejectWrites) {
    run(
      db,
      "UPDATE outbox_messages SET state = 'FAILED', attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ?",
      ['MSD rejected the write (simulated)', nowIso(), messageId],
    );
    if (msg.job_id) {
      run(db, 'UPDATE jobs SET flags = ? WHERE id = ?', [
        JSON.stringify(addFlagJs(oneJson(db, String(msg.job_id), 'flags'), 'SYNC_FAILED')),
        msg.job_id,
      ]);
    }
    return true;
  }

  // Apply to the simulated system of record.
  let detail = 'applied';
  try {
    if (msg.target === 'MSD') {
      detail = applyMsd(db, String(msg.operation), msg);
      void msd;
    } else if (msg.target === 'SAP') {
      detail = 'queued to SAP';
      void sap;
    }
  } catch (err) {
    run(
      db,
      "UPDATE outbox_messages SET state = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?",
      [String(err), nowIso(), messageId],
    );
    return true;
  }

  // Simulated "timeout after success": MSD accepted the write but the client
  // never saw the response. Replay must not duplicate.
  if (controls.timeoutAfterSuccess && msg.target === 'MSD') {
    run(
      db,
      `UPDATE outbox_messages SET state = 'RETRY', attempts = attempts + 1, last_error = ?,
        next_attempt_at = ?, updated_at = ? WHERE id = ?`,
      ['Timeout after MSD success (simulated)', new Date(Date.now() + 30_000).toISOString(), nowIso(), messageId],
    );
    return false;
  }

  run(
    db,
    "UPDATE outbox_messages SET state = 'CONFIRMED', attempts = attempts + 1, response_payload = ?, updated_at = ? WHERE id = ?",
    [JSON.stringify({ detail }), nowIso(), messageId],
  );

  if (msg.job_id) {
    const remaining = all<Record<string, any>>(
      db,
      "SELECT id FROM outbox_messages WHERE job_id = ? AND state IN ('PENDING','RETRY')",
      [msg.job_id],
    );
    const flags = oneJson(db, String(msg.job_id), 'flags').filter(
      (f) => f !== 'SYNC_FAILED' && (remaining.length > 0 || f !== 'SYNC_PENDING'),
    );
    run(db, 'UPDATE jobs SET flags = ? WHERE id = ?', [JSON.stringify(flags), msg.job_id]);
  }

  return true;
}

function oneJson(db: DatabaseSync, jobId: string, column: 'flags'): string[] {
  if (!jobId) return [];
  const row = one<Record<string, any>>(db, `SELECT ${column} AS v FROM jobs WHERE id = ?`, [jobId]);
  if (!row?.v) return [];
  try {
    return JSON.parse(String(row.v)) as string[];
  } catch {
    return [];
  }
}

function addFlagJs(flags: string[], flag: string): string[] {
  return flags.includes(flag) ? flags : [...flags, flag];
}

function applyMsd(db: DatabaseSync, operation: string, msg: Record<string, any>): string {
  const payload = JSON.parse(String(msg.payload)) as Record<string, any>;
  const jobCardNo = String(payload.jobCardNo ?? '');
  if (!jobCardNo) return 'no job card reference';

  const statusMap: Record<string, string> = {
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
  };

  switch (operation) {
    case 'saveStatus': {
      const raw = String(payload.status ?? '');
      const mapped = statusMap[raw] ?? raw;
      run(db, 'UPDATE msd_job_cards SET status = ?, updated_at = ? WHERE job_card_no = ?', [mapped, nowIso(), jobCardNo]);
      return `status=${mapped}`;
    }
    case 'saveAssignment': {
      run(db, 'UPDATE msd_job_cards SET assigned_technician = ?, bay_code = ?, updated_at = ? WHERE job_card_no = ?', [
        payload.technicianName ?? null,
        payload.bayCode ?? null,
        nowIso(),
        jobCardNo,
      ]);
      return 'assignment synced';
    }
    case 'saveVoc': {
      return `voc synced (${(payload.complaints as string[] | undefined)?.length ?? 0} complaints)`;
    }
    case 'saveLabourEvent': {
      return `labour ${payload.event} synced`;
    }
    case 'saveQcResult': {
      return `qc ${payload.status} synced`;
    }
    case 'closeJobCard': {
      run(db, "UPDATE msd_job_cards SET status = 'CLOSED', updated_at = ? WHERE job_card_no = ?", [nowIso(), jobCardNo]);
      return 'job card closed';
    }
    default:
      return `applied ${operation}`;
  }
}

/** Drains all due messages in per-job order. */
export function drainOutbox(db: DatabaseSync, limit = 100): { processed: number; confirmed: number } {
  const now = nowIso();
  const due = all<Record<string, any>>(
    db,
    `SELECT * FROM outbox_messages
      WHERE state IN ('PENDING','RETRY') AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
      ORDER BY created_at ASC LIMIT ?`,
    [now, limit],
  );

  // Respect per-job ordering: only the oldest pending message for a job may run.
  const seenJobs = new Set<string>();
  let processed = 0;
  let confirmed = 0;
  for (const msg of due) {
    const jobKey = msg.job_id ? String(msg.job_id) : String(msg.id);
    if (msg.job_id && seenJobs.has(jobKey)) continue;
    if (msg.job_id) seenJobs.add(jobKey);
    processed += 1;
    if (processMessage(db, String(msg.id))) confirmed += 1;
  }
  return { processed, confirmed };
}

export function pendingCount(db: DatabaseSync): number {
  return Number(
    one<{ c: number }>(
      db,
      "SELECT COUNT(*) AS c FROM outbox_messages WHERE state IN ('PENDING','RETRY')",
      [],
    )?.c ?? 0,
  );
}

export function outboxFeed(db: DatabaseSync, limit = 60): Record<string, unknown>[] {
  return all(
    db,
    `SELECT o.*, j.job_card_no, j.registration_no FROM outbox_messages o
       LEFT JOIN jobs j ON j.id = o.job_id ORDER BY o.created_at DESC LIMIT ?`,
    [limit],
  ) as Record<string, unknown>[];
}

export function startOutboxWorker(getDb: () => DatabaseSync, intervalMs = 2500): NodeJS.Timeout {
  const timer = setInterval(() => {
    try {
      drainOutbox(getDb(), 40);
    } catch {
      /* worker must never crash the process */
    }
  }, intervalMs);
  timer.unref?.();
  return timer;
}
