/**
 * Attendance service: everyone on the floor marks their own day, and the people
 * responsible for the floor can see the whole roster.
 *
 * Leaving for the day is not just a timestamp: a technician who checks out with
 * live work would otherwise keep a bay and a queue slot forever, so quitForDay
 * hands the work back.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Role, SessionUser } from '@workshop/shared';
import { all, one, run, transaction } from '../db/index.ts';
import { newId } from '../db/ids.ts';
import { nowIso } from '../domain/clock.ts';
import { localDateKey } from '@workshop/shared';
import { notify, writeAudit } from '../engines/events.ts';
import { WorkflowError, releaseBay } from '../engines/workflow.ts';
import { runAllocationForJob } from './allocation-service.ts';
import { isOnShiftToday } from '../db/repo.ts';

/** Roles that may look at the whole centre's attendance. */
const ROSTER_ROLES: Role[] = ['FLOOR_MANAGER', 'WORKS_MANAGER', 'SC', 'PARTS_MANAGER', 'WASHING_SUPERVISOR', 'FQI_INSPECTOR', 'PLATFORM_ADMIN'];

export interface AttendanceRow {
  userId: string;
  name: string;
  role: Role;
  employeeCode: string | null;
  checkedIn: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  onBreak: boolean;
  available: boolean;
  openJobCount: number;
  /** Minutes on the floor for the running shift; null when nobody is on shift. */
  minutesPresent: number | null;
  /** True when an open shift was never closed and has gone stale. */
  staleShift: boolean;
  /** Local date key (YYYY-MM-DD) the shift started on. */
  shiftDateKey: string | null;
  /** True when the running shift started before today, e.g. a night shift. */
  crossedMidnight: boolean;
}

function latestLog(db: DatabaseSync, userId: string): Record<string, any> | null {
  return one<Record<string, any>>(
    db,
    'SELECT * FROM attendance_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
    [userId],
  );
}

export function attendanceForUser(db: DatabaseSync, userId: string): AttendanceRow | null {
  const user = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) return null;
  return toRow(db, user);
}

function toRow(db: DatabaseSync, user: Record<string, any>): AttendanceRow {
  const log = latestLog(db, String(user.id));
  const openJobs = Number(
    one<{ c: number }>(
      db,
      `SELECT COUNT(*) AS c FROM jobs WHERE assigned_technician_id = ?
        AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK')`,
      [user.id],
    )?.c ?? 0,
  );
  const checkInAt = log?.check_in_at ? String(log.check_in_at) : null;
  const checkOutAt = log?.check_out_at ? String(log.check_out_at) : null;
  // Same rule as allocation and PDT, so the roster can never contradict the
  // floor. An open shift that started hours ago (even before midnight) counts.
  const present = isOnShiftToday(log);
  const endMs = checkOutAt ? new Date(checkOutAt).getTime() : Date.now();
  const shiftDateKey = checkInAt ? localDateKey(checkInAt) : null;
  const crossedMidnight = checkInAt ? shiftDateKey !== localDateKey(new Date()) : false;
  return {
    userId: String(user.id),
    name: String(user.name),
    role: user.role as Role,
    employeeCode: user.employee_code ? String(user.employee_code) : null,
    checkedIn: present,
    checkInAt,
    checkOutAt,
    onBreak: present && Boolean(log?.break_start_at && !log?.break_end_at),
    available: present && Number(log?.available ?? 0) === 1,
    openJobCount: openJobs,
    // Time on the floor only makes sense for a shift that is actually running.
    minutesPresent: present ? Math.max(0, Math.round((endMs - new Date(checkInAt as string).getTime()) / 60_000)) : null,
    staleShift: Boolean(checkInAt && !checkOutAt && !present),
    shiftDateKey,
    crossedMidnight,
  };
}

/** Whole-centre roster. Every role is listed, not just technicians. */
export function attendanceRoster(db: DatabaseSync, centreId: string, role?: Role | null): AttendanceRow[] {
  const users = all<Record<string, any>>(
    db,
    `SELECT * FROM users WHERE centre_id = ? AND active = 1 AND role != 'PLATFORM_ADMIN'
      ORDER BY CASE role
        WHEN 'WORKS_MANAGER' THEN 0 WHEN 'FLOOR_MANAGER' THEN 1 WHEN 'SC' THEN 2
        WHEN 'TECHNICIAN' THEN 3 WHEN 'PARTS_MANAGER' THEN 4
        WHEN 'WASHING_SUPERVISOR' THEN 5 WHEN 'FQI_INSPECTOR' THEN 6 ELSE 7 END, name`,
    [centreId],
  );
  return users.filter((u) => !role || u.role === role).map((u) => toRow(db, u));
}

export function canViewRoster(role: Role): boolean {
  return ROSTER_ROLES.includes(role);
}

export function checkIn(db: DatabaseSync, session: SessionUser | null, userId: string): AttendanceRow {
  return transaction(db, () => {
    const user = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) throw new WorkflowError('NOT_FOUND', 'Employee not found');
    const existing = latestLog(db, userId);
    const openShift = Boolean(existing?.check_in_at && !existing?.check_out_at);
    if (openShift) {
      // A running shift is already attendance. A stale one is closed at the time
      // it started, so a forgotten checkout cannot block today's shift.
      if (isOnShiftToday(existing)) return toRow(db, user);
      run(db, 'UPDATE attendance_logs SET check_out_at = ?, available = 0 WHERE id = ?', [
        String(existing!.check_in_at),
        existing!.id,
      ]);
    }
    run(
      db,
      `INSERT INTO attendance_logs (id, user_id, centre_id, check_in_at, available, created_at)
       VALUES (?,?,?,?,?,?)`,
      [newId('att'), userId, String(user.centre_id), nowIso(), 1, nowIso()],
    );
    writeAudit(db, {
      centreId: String(user.centre_id),
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? String(user.name),
      action: 'attendance.checkIn',
      entity: 'user',
      entityId: userId,
      after: { closedStaleShift: openShift },
    });
    return toRow(db, user);
  });
}

export function setAvailability(db: DatabaseSync, userId: string, available: boolean): AttendanceRow {
  const user = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [userId]);
  if (!user) throw new WorkflowError('NOT_FOUND', 'Employee not found');
  const log = latestLog(db, userId);
  if (!log) throw new WorkflowError('NOT_CHECKED_IN', 'Check in before changing availability');
  run(db, 'UPDATE attendance_logs SET available = ? WHERE id = ?', [available ? 1 : 0, log.id]);
  return toRow(db, user);
}

export interface QuitResult {
  userId: string;
  pausedJobs: string[];
  releasedJobs: string[];
  reassignedJobs: { jobId: string; registrationNo: string; technicianId: string | null }[];
  queuedJobs: { jobId: string; registrationNo: string }[];
}

/** Ends a technician's day and refuses to leave work stranded. Active timers are
 * paused with the elapsed minutes banked, bays are released, and every open job
 * is offered back to alloc-v1. Anything that cannot be placed immediately is put
 * back in the assignment queue and the floor manager is told.
 */
export function quitForDay(
  db: DatabaseSync,
  session: SessionUser | null,
  userId: string,
  reason = 'Technician ended shift for the day',
): QuitResult {
  return transaction(db, () => {
    const user = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ?', [userId]);
    if (!user) throw new WorkflowError('NOT_FOUND', 'Employee not found');
    const centreId = String(user.centre_id);

    const log = latestLog(db, userId);
    if (log && !log.check_out_at) {
      run(db, 'UPDATE attendance_logs SET check_out_at = ?, available = 0 WHERE id = ?', [nowIso(), log.id]);
    } else if (!log) {
      run(
        db,
        `INSERT INTO attendance_logs (id, user_id, centre_id, check_in_at, check_out_at, available, created_at)
         VALUES (?,?,?,?,?,?,?)`,
        [newId('att'), userId, centreId, nowIso(), nowIso(), 0, nowIso()],
      );
    }    const openJobs = all<Record<string, any>>(
      db,
      `SELECT * FROM jobs WHERE assigned_technician_id = ? AND stage IN ('ASSIGNED','IN_PROGRESS','FQI_REWORK')
        ORDER BY updated_at`,
      [userId],
    );

    const pausedJobs: string[] = [];
    const releasedJobs: string[] = [];
    const reassignedJobs: QuitResult['reassignedJobs'] = [];
    const queuedJobs: QuitResult['queuedJobs'] = [];

    for (const job of openJobs) {
      // Bank the running timer before the technician disappears.
      const active = all<Record<string, any>>(
        db,
        "SELECT * FROM job_operations WHERE job_id = ? AND status = 'ACTIVE'",
        [job.id],
      );
      for (const op of active) {
        const startedAt = op.started_at ? new Date(String(op.started_at)) : new Date();
        const elapsed = Math.max(1, Math.round((Date.now() - startedAt.getTime()) / 60_000));
        run(
          db,
          "UPDATE job_operations SET status = 'PAUSED', actual_minutes = actual_minutes + ? WHERE id = ?",
          [elapsed, op.id],
        );
        run(
          db,
          `INSERT INTO labour_events (id, job_id, operation_id, technician_id, kind, at, minutes, reason, actor_user_id)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [newId('lab'), String(job.id), String(op.id), userId, 'PAUSE', nowIso(), elapsed, reason, session?.userId ?? null],
        );
      }
      if (active.length > 0) pausedJobs.push(String(job.id));

      const hadBay = Boolean(job.assigned_bay_id);
      if (hadBay) {
        releaseBay(db, String(job.id), reason);
        releasedJobs.push(String(job.id));
      }

      const flags = new Set<string>(JSON.parse(String(job.flags ?? '[]')));
      flags.add('TECHNICIAN_UNAVAILABLE');
      const stage =
        job.stage === 'FQI_REWORK' ? 'FQI_REWORK' : 'WAITING_FOR_ASSIGNMENT';

      run(
        db,
        `UPDATE jobs SET assigned_technician_id = NULL, assigned_bay_id = NULL, stage = ?, flags = ?, updated_at = ?
          WHERE id = ?`,
        [stage, JSON.stringify([...flags]), nowIso(), job.id],
      );
    }

    // Hand every unassigned job to alloc-v1 now. A job it can place keeps moving;
    // one it cannot stays in the queue rather than being silently forgotten.
    for (const job of openJobs) {
      try {
        const result = runAllocationForJob(db, session, String(job.id));
        const assignedId = result.job.assignedTechnicianId;
        if (assignedId) {
          reassignedJobs.push({
            jobId: String(job.id),
            registrationNo: String(job.registration_no),
            technicianId: assignedId,
          });
        } else {
          queuedJobs.push({ jobId: String(job.id), registrationNo: String(job.registration_no) });
        }
      } catch {
        queuedJobs.push({ jobId: String(job.id), registrationNo: String(job.registration_no) });
      }
    }

    const moved = reassignedJobs.length;
    const pending = queuedJobs.length;
    if (openJobs.length > 0) {
      notify(db, {
        centreId,
        recipientRole: 'FLOOR_MANAGER',
        channel: 'IN_APP',
        templateKey: 'TECHNICIAN_QUIT',
        title: `${user.name} ended their shift`,
        body:
          `${openJobs.length} job(s) came back. ${moved} reassigned, ${pending} waiting in the assignment queue.` +
          (releasedJobs.length > 0 ? ` ${releasedJobs.length} bay(s) released.` : ''),
      });
    }

    writeAudit(db, {
      centreId,
      actorUserId: session?.userId ?? null,
      actorLabel: session?.name ?? String(user.name),
      action: 'attendance.quitForDay',
      entity: 'user',
      entityId: userId,
      after: { paused: pausedJobs.length, reassigned: moved, queued: pending, reason },
    });

    return {
      userId,
      pausedJobs,
      releasedJobs,
      reassignedJobs,
      queuedJobs,
    };
  });
}

export { latestLog };
