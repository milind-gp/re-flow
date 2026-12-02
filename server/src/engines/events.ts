/**
 * Event/outbox plumbing shared by the workflow engine.
 * Every accepted command writes state + audit + outbox in ONE transaction.
 */
import type { DatabaseSync } from 'node:sqlite';
import { getDb, jsonParse, one, run } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { nowIso } from '../domain/clock.ts';

export interface OutboxInput {
  centreId: string;
  jobId?: string | null;
  target: 'MSD' | 'SAP' | 'PAYMENT' | 'MESSAGE';
  operation: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
}

export function enqueueOutbox(db: DatabaseSync, input: OutboxInput): void {
  const now = nowIso();
  run(
    db,
    `INSERT INTO outbox_messages
      (id, job_id, centre_id, target, operation, payload, idempotency_key, state, attempts,
       next_attempt_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      newId('ob'),
      input.jobId ?? null,
      input.centreId,
      input.target,
      input.operation,
      JSON.stringify(input.payload),
      input.idempotencyKey ?? newId('idem'),
      'PENDING',
      0,
      now,
      now,
      now,
    ],
  );

  // The floor must see that this job is not yet confirmed by MSD (BUILD_SPEC §2 flags).
  if (input.target === 'MSD' && input.jobId) {
    const row = one<{ flags: string }>(db, 'SELECT flags FROM jobs WHERE id = ?', [input.jobId]);
    if (row) {
      const flags = jsonParse<string[]>(row.flags, []);
      if (!flags.includes('SYNC_PENDING')) {
        flags.push('SYNC_PENDING');
        run(db, 'UPDATE jobs SET flags = ? WHERE id = ?', [JSON.stringify(flags), input.jobId]);
      }
    }
  }
}

export interface AuditInput {
  centreId: string;
  jobId?: string | null;
  actorUserId?: string | null;
  actorLabel: string;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

export function writeAudit(db: DatabaseSync, input: AuditInput): void {
  run(
    db,
    `INSERT INTO audit_events
      (id, centre_id, job_id, actor_user_id, actor_label, action, entity, entity_id,
       before, after, reason, at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      newId('aud'),
      input.centreId,
      input.jobId ?? null,
      input.actorUserId ?? null,
      input.actorLabel,
      input.action,
      input.entity,
      input.entityId,
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.reason ?? null,
      nowIso(),
    ],
  );
}

export function writeStageEvent(
  db: DatabaseSync,
  input: {
    jobId: string;
    command: string;
    fromStage: string | null;
    toStage: string;
    actorUserId?: string | null;
    actorLabel: string;
    reason?: string;
  },
): void {
  run(
    db,
    `INSERT INTO stage_events (id, job_id, command, from_stage, to_stage, actor_user_id, actor_label, reason, at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      newId('sev'),
      input.jobId,
      input.command,
      input.fromStage,
      input.toStage,
      input.actorUserId ?? null,
      input.actorLabel,
      input.reason ?? null,
      nowIso(),
    ],
  );
}

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

export function lookupIdempotent<T>(db: DatabaseSync, key: string, scope: string): T | null {
  const row = one<{ result: string }>(
    db,
    'SELECT result FROM idempotency_keys WHERE key = ? AND scope = ?',
    [key, scope],
  );
  return row ? jsonParse<T>(row.result, null as T) : null;
}

export function storeIdempotent(db: DatabaseSync, key: string, scope: string, result: unknown): void {
  run(db, 'INSERT OR REPLACE INTO idempotency_keys (key, scope, result, created_at) VALUES (?,?,?,?)', [
    key,
    scope,
    JSON.stringify(result),
    nowIso(),
  ]);
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export interface NotifyInput {
  centreId: string;
  jobId?: string | null;
  recipientRole: string;
  recipientUserId?: string | null;
  recipientPhone?: string | null;
  channel: 'IN_APP' | 'SMS' | 'WHATSAPP' | 'EMAIL';
  templateKey: string;
  title: string;
  body: string;
  attachmentKind?: string;
  attachmentRef?: string;
}

export function notify(db: DatabaseSync, input: NotifyInput): void {
  const now = nowIso();
  run(
    db,
    `INSERT INTO notifications
      (id, job_id, centre_id, recipient_role, recipient_user_id, recipient_phone, channel,
       template_key, title, body, status, created_at, attachment_kind, attachment_ref)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      newId('ntf'),
      input.jobId ?? null,
      input.centreId,
      input.recipientRole,
      input.recipientUserId ?? null,
      input.recipientPhone ?? null,
      input.channel,
      input.templateKey,
      input.title,
      input.body,
      input.channel === 'IN_APP' ? 'QUEUED' : 'SENT',
      now,
      input.attachmentKind ?? null,
      input.attachmentRef ?? null,
    ],
  );
}

export function currentDb(): DatabaseSync {
  return getDb();
}
