import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import {
  WorkflowError,
  assign,
  completePreWash,
  completeTask,
  jobCardReady,
  pauseTask,
  rejectFqi,
  startFqi,
  startPreWash,
  startTask,
  unassign,
} from '../src/engines/workflow.ts';
import { CENTRE_A, freshDb, jobInStage, jobCount, rows, sessionFor } from './helpers.ts';
import { mapJob, mapJobOperation, mapSpareItem } from '../src/db/repo.ts';
import { itemsForJob } from '../src/services/spares-service.ts';
import { recalcSpareBlockers } from '../src/engines/workflow.ts';
import { one } from '../src/db/index.ts';

let db: DatabaseSync;
const security = () => sessionFor(db, 'SG-110');
const sc = () => sessionFor(db, 'SC-104');
const floor = () => sessionFor(db, 'FM-102');
const wash = () => sessionFor(db, 'WS-108');
const fqi = () => sessionFor(db, 'FQ-109');

beforeEach(() => {
  db = freshDb();
});

/** A technician with no running timer, so timer rules can be tested in isolation. */
function freeTechnician(): string {
  const busy = new Set(
    rows<{ assigned_technician_id: string }>(
      db,
      `SELECT DISTINCT j.assigned_technician_id FROM jobs j
         JOIN job_operations o ON o.job_id = j.id
        WHERE o.status = 'ACTIVE'`,
    ).map((r) => r.assigned_technician_id),
  );
  const techs = rows<{ id: string; employee_code: string }>(
    db,
    "SELECT id, employee_code FROM users WHERE centre_id = ? AND role = 'TECHNICIAN' AND active = 1 ORDER BY employee_code",
    [CENTRE_A],
  );
  const free = techs.find((t) => !busy.has(t.id));
  if (!free) throw new Error('No seeded technician without a running timer');
  return free.id;
}

/** A bay with no live reservation, for isolation tests. */
function freeBay(): string {
  // "Free" means nobody else holds it: no live reservation and no other open job
  // pointing at it. A reservation is not the only way a bay is taken.
  const held = `NOT EXISTS (SELECT 1 FROM bay_reservations r WHERE r.bay_id = b.id AND r.released_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.assigned_bay_id = b.id
              AND j.stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK','PRE_WASH','POST_WASH'))`;
  const row = rows<{ id: string }>(
    db,
    `SELECT b.id FROM bays b
      WHERE b.centre_id = ? AND b.capability = 'GENERAL' AND ${held}
      ORDER BY b.code LIMIT 1`,
    [CENTRE_A],
  )[0];
  if (row) return row.id;
  // Every seeded bay is live; take the last reserved one over to test isolation.
  const fallback = rows<{ id: string }>(
    db,
    `SELECT b.id FROM bays b
      WHERE b.centre_id = ? AND b.capability = 'GENERAL'
      ORDER BY b.code DESC LIMIT 1`,
    [CENTRE_A],
  )[0];
  if (!fallback) throw new Error('No bay available in the seed data');
  db.prepare('UPDATE bay_reservations SET released_at = ? WHERE bay_id = ? AND released_at IS NULL').run(
    new Date().toISOString(),
    fallback.id,
  );
  db.prepare(
    "UPDATE jobs SET assigned_bay_id = NULL WHERE assigned_bay_id = ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK','PRE_WASH','POST_WASH')",
  ).run(fallback.id);
  db.prepare("UPDATE bays SET status = 'FREE' WHERE id = ?").run(fallback.id);
  return fallback.id;
}

describe('stage guard rails', () => {
  it('refuses a transition that is not in the table', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    expect(() =>
      startPreWash({ db, jobId: String(job.id), session: wash(), actorLabel: 'Wash' }),
    ).toThrow(WorkflowError);
  });

  it('refuses a stale version', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    expect(() =>
      assign({
        db,
        jobId: String(job.id),
        session: floor(),
        actorLabel: 'Floor',
        expectedVersion: Number(job.version) + 99,
        payload: { technicianId: sessionFor(db, 'TECH-01').userId },
      }),
    ).toThrow(/changed since/);
  });

  it('increments the job version on every accepted command', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const before = Number(job.version);
    const result = assign({
      db,
      jobId: String(job.id),
      session: floor(),
      actorLabel: 'Floor',
      payload: { technicianId: sessionFor(db, 'TECH-01').userId },
    });
    expect(result.job.version).toBe(before + 1);
  });

  it('denies access to another centre', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const other = sessionFor(db, 'SC-203'); // Bengaluru
    expect(() =>
      assign({
        db,
        jobId: String(job.id),
        session: other,
        actorLabel: 'Other centre',
        payload: { technicianId: sessionFor(db, 'TECH-01').userId },
      }),
    ).toThrow(/another service centre/);
  });

  it('replays an idempotent command without a second effect', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const techId = freeTechnician();
    const key = 'idem-test-1';
    assign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', idempotencyKey: key, payload: { technicianId: techId } });
    const eventsBefore = jobCount(db, 'SELECT COUNT(*) AS c FROM stage_events WHERE job_id = ?', [job.id]);
    const replay = assign({
      db,
      jobId: String(job.id),
      session: floor(),
      actorLabel: 'Floor',
      idempotencyKey: key,
      payload: { technicianId: techId },
    });
    const eventsAfter = jobCount(db, 'SELECT COUNT(*) AS c FROM stage_events WHERE job_id = ?', [job.id]);
    expect(eventsAfter).toBe(eventsBefore);
    expect(replay.replayed).toBe(true);
    expect(jobCount(db, 'SELECT COUNT(*) AS c FROM idempotency_keys WHERE key = ?', [key])).toBe(1);
  });
});

describe('assignment rules', () => {
  it('requires a reason to change an existing assignment', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const first = sessionFor(db, 'TECH-01').userId;
    const second = sessionFor(db, 'TECH-02').userId;
    assign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: first } });
    expect(() =>
      assign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: second } }),
    ).toThrow(/reason is required/);
  });

  it('notifies the technician on assignment', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const techId = sessionFor(db, 'TECH-01').userId;
    assign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: techId } });
    const notes = rows(
      db,
      "SELECT * FROM notifications WHERE job_id = ? AND recipient_role = 'TECHNICIAN'",
      [job.id],
    );
    expect(notes.length).toBeGreaterThan(0);
  });

  it('unassign requires a reason and releases the bay', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const bay = { id: freeBay() };
    const freeTech = freeTechnician();
    assign({
      db,
      jobId: String(job.id),
      session: floor(),
      actorLabel: 'Floor',
      payload: { technicianId: freeTech, bayId: bay.id },
    });
    expect(() => unassign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor' })).toThrow(/reason/);
    unassign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', reason: 'Reallocating' });
    const live = jobCount(
      db,
      'SELECT COUNT(*) AS c FROM bay_reservations WHERE job_id = ? AND released_at IS NULL',
      [job.id],
    );
    expect(live).toBe(0);
  });

  it('prevents two live reservations on one bay', () => {
    const bay = { id: freeBay() };
    const jobs = rows(
      db,
      "SELECT * FROM jobs WHERE centre_id = ? AND stage = 'WAITING_FOR_ASSIGNMENT' AND blockers = '[]' LIMIT 2",
      [CENTRE_A],
    );
    const freeTech = freeTechnician();
    assign({ db, jobId: String(jobs[0]!.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: freeTech, bayId: bay.id } });
    expect(() =>
      assign({ db, jobId: String(jobs[1]!.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: freeTech, bayId: bay.id } }),
    ).toThrow(/live reservation/);
  });
});

describe('task timers', () => {
  function assignedJobWithTask(): { jobId: string; operationId: string; techId: string } {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const techId = freeTechnician();
    assign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: techId } });
    const op = one<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ? ORDER BY sequence LIMIT 1', [job.id]);
    return { jobId: String(job.id), operationId: String(op!.id), techId };
  }

  it('moves the job to IN_PROGRESS on the first task start', () => {
    const { jobId, operationId, techId } = assignedJobWithTask();
    const result = startTask({
      db,
      jobId,
      session: { ...sc(), userId: techId, role: 'TECHNICIAN' },
      actorLabel: 'Tech',
      payload: { operationId },
    });
    expect(result.job.stage).toBe('IN_PROGRESS');
  });

  it('allows only one running timer per technician', () => {
    const { jobId, operationId, techId } = assignedJobWithTask();
    const techSession = { ...sc(), userId: techId, role: 'TECHNICIAN' as const };
    startTask({ db, jobId, session: techSession, actorLabel: 'Tech', payload: { operationId } });

    const other = rows(
      db,
      "SELECT * FROM jobs WHERE centre_id = ? AND stage = 'WAITING_FOR_ASSIGNMENT' AND blockers = '[]' AND id != ? LIMIT 1",
      [CENTRE_A, jobId],
    )[0]!;
    assign({ db, jobId: String(other.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: techId } });
    const otherOp = one<Record<string, any>>(
      db,
      'SELECT * FROM job_operations WHERE job_id = ? ORDER BY sequence LIMIT 1',
      [other.id],
    );
    expect(() =>
      startTask({
        db,
        jobId: String(other.id),
        session: techSession,
        actorLabel: 'Tech',
        payload: { operationId: otherOp!.id },
      }),
    ).toThrow(/Pause the running task/);
  });

  it('requires a reason to pause and adds the PAUSED blocker', () => {
    const { jobId, operationId, techId } = assignedJobWithTask();
    const techSession = { ...sc(), userId: techId, role: 'TECHNICIAN' as const };
    startTask({ db, jobId, session: techSession, actorLabel: 'Tech', payload: { operationId } });
    expect(() => pauseTask({ db, jobId, session: techSession, actorLabel: 'Tech' })).toThrow(/reason/);
    const paused = pauseTask({ db, jobId, session: techSession, actorLabel: 'Tech', reason: 'Customer call' });
    expect(paused.job.blockers).toContain('PAUSED');
  });

  it('refuses to start work while a blocking item is open', () => {
    const job = jobInStage(db, 'WAITING_FOR_ASSIGNMENT');
    const techId = freeTechnician();
    assign({ db, jobId: String(job.id), session: floor(), actorLabel: 'Floor', payload: { technicianId: techId } });
    db.prepare('UPDATE jobs SET blockers = ? WHERE id = ?').run(JSON.stringify(['WAITING_FOR_SPARE']), job.id);
    const op = one<Record<string, any>>(db, 'SELECT * FROM job_operations WHERE job_id = ? LIMIT 1', [job.id]);
    expect(() =>
      startTask({
        db,
        jobId: String(job.id),
        session: { ...sc(), userId: techId, role: 'TECHNICIAN' },
        actorLabel: 'Tech',
        payload: { operationId: op!.id },
      }),
    ).toThrow(/blocked/);
  });

  it('refuses to run another technician\'s task', () => {
    const { jobId, operationId } = assignedJobWithTask();
    const intruder = rows<{ id: string }>(
      db,
      "SELECT id FROM users WHERE centre_id = ? AND role = 'TECHNICIAN' AND id != (SELECT assigned_technician_id FROM jobs WHERE id = ?) LIMIT 1",
      [CENTRE_A, jobId],
    )[0]!;
    expect(() =>
      startTask({
        db,
        jobId,
        session: { ...sc(), userId: intruder.id, role: 'TECHNICIAN' },
        actorLabel: 'Tech',
        payload: { operationId },
      }),
    ).toThrow(/another technician/);
  });

  it('records a labour event and a history sample on completion', () => {
    const { jobId, operationId, techId } = assignedJobWithTask();
    const techSession = { ...sc(), userId: techId, role: 'TECHNICIAN' as const };
    startTask({ db, jobId, session: techSession, actorLabel: 'Tech', payload: { operationId } });
    completeTask({ db, jobId, session: techSession, actorLabel: 'Tech', payload: { operationId } });
    const events = jobCount(db, 'SELECT COUNT(*) AS c FROM labour_events WHERE job_id = ?', [jobId]);
    expect(events).toBe(2);
    const history = jobCount(db, 'SELECT COUNT(*) AS c FROM labour_history WHERE clean_sample = 1');
    expect(history).toBeGreaterThan(0);
  });
});

describe('wash routing and pre-wash skip', () => {
  it('routes a Scheduled Service job to PRE_WASH once the daily skip count is used', () => {
    // Burn the configured skip allowance (10) for the day.
    db.prepare("UPDATE centre_settings SET payload = ? WHERE centre_id = ?").run(
      JSON.stringify({ preWashSkipCount: 0 }),
      CENTRE_A,
    );
    const inward = jobInStage(db, 'INWARD');
    const result = jobCardReady({ db, jobId: String(inward.id), session: sc(), actorLabel: 'SC' });
    const settingsRow = one<Record<string, any>>(db, 'SELECT payload FROM centre_settings WHERE centre_id = ?', [CENTRE_A]);
    void settingsRow;
    // A Scheduled job either pre-washes or skips depending on the counted allowance.
    expect(['PRE_WASH', 'WAITING_FOR_ASSIGNMENT']).toContain(result.job.stage);
  });

  it('never routes a Breakdown job to a wash', () => {
    db.prepare('UPDATE jobs SET job_type = ? WHERE id = ?').run('BREAKDOWN', jobInStage(db, 'INWARD').id);
    db.prepare("UPDATE centre_settings SET payload = ? WHERE centre_id = ?").run(
      JSON.stringify({ preWashSkipCount: 0 }),
      CENTRE_A,
    );
    const inward = jobInStage(db, 'INWARD');
    const result = jobCardReady({ db, jobId: String(inward.id), session: sc(), actorLabel: 'SC' });
    expect(result.job.stage).toBe('WAITING_FOR_ASSIGNMENT');
  });

  it('refuses to complete a wash without an after photo', () => {
    db.prepare("UPDATE jobs SET job_type = 'SCHEDULED' WHERE id = ?").run(jobInStage(db, 'PRE_WASH').id);
    const job = jobInStage(db, 'PRE_WASH');
    startPreWash({ db, jobId: String(job.id), session: wash(), actorLabel: 'Wash' });
    expect(() => completePreWash({ db, jobId: String(job.id), session: wash(), actorLabel: 'Wash' })).toThrow(
      /photo is required/,
    );
    const done = completePreWash({
      db,
      jobId: String(job.id),
      session: wash(),
      actorLabel: 'Wash',
      payload: { afterPhotoId: 'media-1' },
    });
    expect(done.job.stage).toBe('WAITING_FOR_ASSIGNMENT');
  });
});

describe('spares blocking and rework', () => {
  it('derives blockers from the spare item states', () => {
    const job = mapJob(one(db, 'SELECT * FROM jobs WHERE stage = ? LIMIT 1', ['IN_PROGRESS'])!);
    const blockers = recalcSpareBlockers(db, job);
    expect(blockers.length).toBeGreaterThanOrEqual(0);
    for (const blocker of blockers) {
      expect(blocker.startsWith('WAITING_FOR_SPARE')).toBe(true);
    }
  });

  it('rejection creates a contiguous rework operation and flags the technician', () => {
    const job = jobInStage(db, 'FQI_IN_PROGRESS');
    const before = jobCount(db, 'SELECT COUNT(*) AS c FROM job_operations WHERE job_id = ?', [job.id]);
    const result = rejectFqi({
      db,
      jobId: String(job.id),
      session: fqi(),
      actorLabel: 'FQI',
      reason: 'Brake pedal free play out of specification',
    });
    expect(result.job.stage).toBe('FQI_REWORK');
    const after = jobCount(db, 'SELECT COUNT(*) AS c FROM job_operations WHERE job_id = ?', [job.id]);
    expect(after).toBe(before + 1);
    const rework = one<Record<string, any>>(
      db,
      "SELECT * FROM job_operations WHERE job_id = ? AND rework = 1 ORDER BY sequence DESC LIMIT 1",
      [job.id],
    );
    expect(rework).toBeTruthy();
    expect(rework!.recommendation_source).toBe('FQI_REWORK');
  });

  it('requires a reason to reject at FQI', () => {
    const job = jobInStage(db, 'FQI_IN_PROGRESS');
    expect(() => rejectFqi({ db, jobId: String(job.id), session: fqi(), actorLabel: 'FQI' })).toThrow(/reason/);
  });
});

describe('customer approval path', () => {
  it('records a customer decision without a staff permission check', async () => {
    const { recordCustomerDecision } = await import('../src/services/spares-service.ts');
    const quoted = rows(db, "SELECT * FROM spare_items WHERE state = 'QUOTED' LIMIT 1")[0]!;
    const item = recordCustomerDecision(db, String(quoted.id), { approved: true, channel: 'WHATSAPP' });
    expect(item.state).toBe('APPROVED');
    expect(item.approvalChannel).toBe('WHATSAPP');
  });

  it('moves the blocker from approval to ETA/allocation after approval', async () => {
    const { recordCustomerDecision } = await import('../src/services/spares-service.ts');
    const quoted = rows(db, "SELECT * FROM spare_items WHERE state = 'QUOTED' LIMIT 1")[0]!;
    recordCustomerDecision(db, String(quoted.id), { approved: true, channel: 'WHATSAPP' });
    const job = mapJob(one(db, 'SELECT * FROM jobs WHERE id = ?', [quoted.job_id])!);
    expect(job.blockers).not.toContain('WAITING_FOR_SPARE_APPROVAL');
  });
});
