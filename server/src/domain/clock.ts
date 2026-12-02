/**
 * Clock abstraction. Engines take an injected clock (AGENTS.md architecture
 * rules), so the demo can shift time for scenario testing. Pure calendar maths
 * lives in calendar.ts and is re-exported here for convenience.
 */
import { all, getDb, one, run } from '../db/index.ts';

export * from './calendar.ts';

let cachedOffset = 0;

export function loadClockOffset(): void {
  const row = one<{ offset_minutes: number }>(
    getDb(),
    'SELECT offset_minutes FROM clock_state WHERE id = ?',
    ['global'],
  );
  cachedOffset = row?.offset_minutes ?? 0;
}

export function getClockOffsetMinutes(): number {
  return cachedOffset;
}

export function setClockOffsetMinutes(minutes: number): void {
  cachedOffset = minutes;
  const db = getDb();
  const now = new Date().toISOString();
  run(
    db,
    'INSERT INTO clock_state (id, offset_minutes, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET offset_minutes=excluded.offset_minutes, updated_at=excluded.updated_at',
    ['global', minutes, now],
  );
}

export function now(): Date {
  return new Date(Date.now() + cachedOffset * 60_000);
}

export function nowIso(): string {
  return now().toISOString();
}

/** Reads simulated controls table. */
export function readSimControls(): Record<string, string> {
  const rows = all<{ key: string; value: string }>(getDb(), 'SELECT key, value FROM sim_controls');
  const out: Record<string, string> = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}
