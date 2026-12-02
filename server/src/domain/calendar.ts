/**
 * Pure working-time calendar. No database, no I/O — safe for unit tests and
 * for reuse by the allocation and PDT engines (AGENTS.md: engines are pure).
 */
import type { CentreSettings } from '@workshop/shared';

const TZ_OFFSET_MINUTES: Record<string, number> = {
  'Asia/Kolkata': 330,
};

function tzOffsetMinutes(timezone: string): number {
  return TZ_OFFSET_MINUTES[timezone] ?? 0;
}

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function minutesToHhmm(mins: number): string {
  const wrapped = ((mins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Centre-local wall-clock minutes for an instant. */
export function localMinutes(instant: Date, settings: CentreSettings): number {
  const shifted = new Date(instant.getTime() + tzOffsetMinutes(settings.timezone) * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** Centre-local weekday, 0 = Sunday. */
export function localWeekday(instant: Date, settings: CentreSettings): number {
  const shifted = new Date(instant.getTime() + tzOffsetMinutes(settings.timezone) * 60_000);
  return shifted.getUTCDay();
}

/** Centre-local date key YYYY-MM-DD. */
export function localDateKey(instant: Date, settings: CentreSettings): string {
  const shifted = new Date(instant.getTime() + tzOffsetMinutes(settings.timezone) * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/** Converts centre-local date + minutes-from-midnight back to a UTC instant. */
export function fromLocal(dateKey: string, minutes: number, settings: CentreSettings): Date {
  const base = Date.parse(`${dateKey}T00:00:00.000Z`);
  return new Date(base + (minutes - tzOffsetMinutes(settings.timezone)) * 60_000);
}

export interface WorkWindow {
  startMin: number;
  endMin: number;
  breakMin: number | null;
  breakEndMin: number | null;
  working: boolean;
}

export function workWindowFor(instant: Date, settings: CentreSettings): WorkWindow {
  const weekday = localWeekday(instant, settings);
  const working = settings.workingDays.includes(weekday);
  const shift = settings.shifts[0];
  return {
    startMin: hhmmToMinutes(shift?.start ?? settings.openTime),
    endMin: hhmmToMinutes(shift?.end ?? settings.closeTime),
    breakMin: shift?.breakStart ? hhmmToMinutes(shift.breakStart) : null,
    breakEndMin: shift?.breakEnd ? hhmmToMinutes(shift.breakEnd) : null,
    working,
  };
}

function nextWorkingDateKey(dateKey: string, settings: CentreSettings): string {
  let cursor = new Date(`${dateKey}T12:00:00.000Z`);
  for (let i = 0; i < 21; i += 1) {
    cursor = new Date(cursor.getTime() + 86_400_000);
    const key = cursor.toISOString().slice(0, 10);
    const weekday = new Date(`${key}T12:00:00.000Z`).getUTCDay();
    if (settings.workingDays.includes(weekday)) return key;
  }
  return dateKey;
}

/**
 * Advances an instant by `minutes` of *working* time, respecting shift hours,
 * breaks and non-working days. Calendar-time waits (part ETA, customer
 * approval) must not use this helper (BUILD_SPEC §10.4).
 */
export function addWorkingMinutes(start: Date, minutes: number, settings: CentreSettings): Date {
  if (minutes <= 0) {
    const w = workWindowFor(start, settings);
    const local = localMinutes(start, settings);
    if (!w.working || local < w.startMin) return fromLocal(localDateKey(start, settings), w.startMin, settings);
    return start;
  }
  let remaining = minutes;
  let cursor = new Date(start.getTime());
  let guard = 0;

  while (remaining > 0 && guard < 10_000) {
    guard += 1;
    const window = workWindowFor(cursor, settings);
    const local = localMinutes(cursor, settings);
    const dateKey = localDateKey(cursor, settings);

    if (!window.working) {
      cursor = fromLocal(nextWorkingDateKey(dateKey, settings), window.startMin, settings);
      continue;
    }
    if (local < window.startMin) {
      cursor = fromLocal(dateKey, window.startMin, settings);
      continue;
    }
    if (local >= window.endMin) {
      cursor = fromLocal(nextWorkingDateKey(dateKey, settings), window.startMin, settings);
      continue;
    }
    if (
      window.breakMin !== null &&
      window.breakEndMin !== null &&
      local >= window.breakMin &&
      local < window.breakEndMin
    ) {
      cursor = fromLocal(dateKey, window.breakEndMin, settings);
      continue;
    }

    let segmentEnd = window.endMin;
    if (window.breakMin !== null && local < window.breakMin) segmentEnd = Math.min(segmentEnd, window.breakMin);
    const available = segmentEnd - local;
    if (available <= 0) {
      cursor = new Date(cursor.getTime() + 60_000);
      continue;
    }
    if (remaining <= available) {
      return new Date(cursor.getTime() + remaining * 60_000);
    }
    remaining -= available;
    cursor = fromLocal(dateKey, segmentEnd, settings);
  }
  return cursor;
}

/** Working minutes between two instants (capacity and PDT simulation). */
export function workingMinutesBetween(from: Date, to: Date, settings: CentreSettings): number {
  if (to <= from) return 0;
  let total = 0;
  let cursor = new Date(from.getTime());
  let guard = 0;
  while (cursor < to && guard < 5000) {
    guard += 1;
    const window = workWindowFor(cursor, settings);
    const local = localMinutes(cursor, settings);
    const dateKey = localDateKey(cursor, settings);
    if (!window.working) {
      cursor = fromLocal(nextWorkingDateKey(dateKey, settings), window.startMin, settings);
      continue;
    }
    if (local < window.startMin) {
      cursor = fromLocal(dateKey, window.startMin, settings);
      continue;
    }
    if (local >= window.endMin) {
      cursor = fromLocal(nextWorkingDateKey(dateKey, settings), window.startMin, settings);
      continue;
    }
    if (
      window.breakMin !== null &&
      window.breakEndMin !== null &&
      local >= window.breakMin &&
      local < window.breakEndMin
    ) {
      cursor = fromLocal(dateKey, window.breakEndMin, settings);
      continue;
    }
    let segmentEnd = window.endMin;
    if (window.breakMin !== null && local < window.breakMin) segmentEnd = Math.min(segmentEnd, window.breakMin);
    const segEndInstant = fromLocal(dateKey, segmentEnd, settings);
    const stop = segEndInstant < to ? segEndInstant : to;
    total += (stop.getTime() - cursor.getTime()) / 60_000;
    cursor = stop;
    if (cursor.getTime() === segEndInstant.getTime()) {
      cursor = new Date(cursor.getTime() + 60_000);
    }
  }
  return Math.max(0, Math.round(total));
}

export function workingDaysPerWeek(settings: CentreSettings): number {
  return settings.workingDays.length || 6;
}

/** Working minutes available in one shift, net of break. */
export function shiftMinutes(settings: CentreSettings): number {
  const shift = settings.shifts[0];
  const start = hhmmToMinutes(shift?.start ?? settings.openTime);
  const end = hhmmToMinutes(shift?.end ?? settings.closeTime);
  let mins = end - start;
  if (shift?.breakStart && shift?.breakEnd) {
    mins -= hhmmToMinutes(shift.breakEnd) - hhmmToMinutes(shift.breakStart);
  }
  return Math.max(0, mins);
}

/** Rounds an instant up to the next 15-minute boundary (BUILD_SPEC §10.6). */
export function roundUp15(d: Date): Date {
  const ms = d.getTime();
  const step = 15 * 60_000;
  return new Date(Math.ceil(ms / step) * step);
}
