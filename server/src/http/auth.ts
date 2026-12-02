/** Demo session handling (BUILD_SPEC §5): pick a seeded user; impossible in production. */
import type { Request, Response, NextFunction } from 'express';
import { ROLES, ROLE_PERMISSIONS, type Permission, type Role, type SessionUser } from '@workshop/shared';
import { all, one } from '../db/index.ts';
import { getDb } from '../db/index.ts';

export interface AuthedRequest extends Request {
  session?: SessionUser;
}

export function isDemoMode(): boolean {
  return process.env.NODE_ENV !== 'production';
}

export function listDemoUsers(): SessionUser[] {
  const db = getDb();
  const centres = new Map(
    all<{ id: string; name: string }>(db, 'SELECT id, name FROM centres').map((c) => [c.id, c.name]),
  );
  const rows = all<Record<string, any>>(
    db,
    "SELECT * FROM users WHERE active = 1 AND role != 'PLATFORM_ADMIN' ORDER BY centre_id, role, name",
  );
  const users: SessionUser[] = rows.map((r) => ({
    userId: String(r.id),
    name: String(r.name),
    role: r.role as Role,
    centreId: String(r.centre_id),
    centreName: centres.get(String(r.centre_id)) ?? '',
    permissions: ROLE_PERMISSIONS[r.role as Role] ?? [],
    employeeCode: r.employee_code ?? undefined,
  }));
  // Platform admin sits outside a single centre for the switcher.
  const admin = all<Record<string, any>>(db, "SELECT * FROM users WHERE role = 'PLATFORM_ADMIN' LIMIT 1")[0];
  if (admin) {
    users.unshift({
      userId: String(admin.id),
      name: String(admin.name),
      role: 'PLATFORM_ADMIN',
      centreId: String(admin.centre_id),
      centreName: 'Platform',
      permissions: ROLE_PERMISSIONS.PLATFORM_ADMIN,
    });
  }
  return users;
}

export function currentSession(req: Request): SessionUser | null {
  const header = req.headers['x-user-id'];
  const userId = Array.isArray(header) ? header[0] : header;
  if (!userId) return null;
  const db = getDb();
  const row = one<Record<string, any>>(db, 'SELECT * FROM users WHERE id = ? AND active = 1', [userId]);
  if (!row) return null;
  const centre = one<Record<string, any>>(db, 'SELECT name FROM centres WHERE id = ?', [row.centre_id]);
  return {
    userId: String(row.id),
    name: String(row.name),
    role: row.role as Role,
    centreId: String(row.centre_id),
    centreName: String(centre?.name ?? ''),
    permissions: ROLE_PERMISSIONS[row.role as Role] ?? [],
    employeeCode: row.employee_code ?? undefined,
  };
}

export function attachSession(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const session = currentSession(req);
  if (session) req.session = session;
  next();
}

export function requireSession(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.session) {
    res.status(401).json({ ok: false, error: { code: 'NO_SESSION', message: 'Pick a demo user to continue' } });
    return;
  }
  next();
}

export function requirePermission(permission: Permission) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const session = req.session;
    if (!session) {
      res.status(401).json({ ok: false, error: { code: 'NO_SESSION', message: 'Pick a demo user to continue' } });
      return;
    }
    if (session.role === 'PLATFORM_ADMIN' || session.permissions.includes(permission)) {
      next();
      return;
    }
    res.status(403).json({
      ok: false,
      error: { code: 'FORBIDDEN', message: `Role ${session.role} cannot perform ${permission}` },
    });
  };
}

/** Enforces centre isolation for any job-scoped route. */
export function assertSameCentre(session: SessionUser, centreId: string): void {
  if (session.role === 'PLATFORM_ADMIN') return;
  if (session.centreId !== centreId) {
    const err = new Error('This record belongs to another service centre') as Error & { code?: string };
    err.code = 'CROSS_CENTRE_DENIED';
    throw err;
  }
}

export { ROLES };
