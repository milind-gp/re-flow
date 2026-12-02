/** Formatting helpers shared by server and client. */

export function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

export function formatInrPrecise(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
  }).format(paise / 100);
}

export function formatTime(iso: string | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function formatDate(iso: string | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: timezone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}

export function formatDateTime(
  iso: string | null | undefined,
  timezone = 'Asia/Kolkata',
): string {
  if (!iso) return '—';
  return `${formatDate(iso, timezone)}, ${formatTime(iso, timezone)}`;
}

export function relativeTime(iso: string | null | undefined, nowIso: string): string {
  if (!iso) return '—';
  const diffMs = new Date(nowIso).getTime() - new Date(iso).getTime();
  const abs = Math.abs(diffMs);
  const mins = Math.round(abs / 60000);
  const label =
    mins < 1
      ? 'just now'
      : mins < 60
        ? `${mins}m`
        : mins < 1440
          ? `${Math.floor(mins / 60)}h ${mins % 60}m`
          : `${Math.floor(mins / 1440)}d`;
  if (mins < 1) return label;
  return diffMs >= 0 ? `${label} ago` : `in ${label}`;
}

export function minutesBetween(fromIso: string, toIso: string): number {  return Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60000);
}

/** Human label for a job stage. */
/** YYYY-MM-DD in the centre's local calendar, so "today" means the workshop's today. */
export function localDateKey(value: Date | string, timezone = 'Asia/Kolkata'): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function stageLabel(stage: string): string {
  const map: Record<string, string> = {
    INWARD: 'Inward',
    PRE_WASH: 'Pre-wash',
    WAITING_FOR_ASSIGNMENT: 'Waiting for assignment',
    ASSIGNED: 'Assigned',
    IN_PROGRESS: 'In progress',
    READY_FOR_FQI: 'Ready for FQI',
    FQI_IN_PROGRESS: 'FQI in progress',
    FQI_REWORK: 'FQI rework',
    POST_WASH: 'Post-wash',
    READY_FOR_DELIVERY: 'Ready for delivery',
    READY_FOR_HANDOVER: 'Ready for handover',
    CLOSED: 'Closed',
    CANCELLED: 'Cancelled',
  };
  return map[stage] ?? stage;
}

export function blockerLabel(blocker: string): string {
  const map: Record<string, string> = {
    WAITING_FOR_SPARE: 'Waiting for spare (ETA)',
    WAITING_FOR_SPARE_APPROVAL: 'Waiting for spare approval',
    WAITING_FOR_SPARE_ALLOCATION: 'Waiting for spare allocation',
    WAITING_FOR_BAY: 'Waiting for bay',
    PAUSED: 'Paused',
  };
  return map[blocker] ?? blocker;
}

/** Alias used by screens. */
export const blockLabel = blockerLabel;

export function flagLabel(flag: string): string {
  const map: Record<string, string> = {
    DELAYED: 'Delayed',
    PDT_CHANGED: 'PDT changed',
    MANUAL_CONFIRMATION_NEEDED: 'Manual confirmation needed',
    HEALTH_CARD_MISSING: 'Health card missing',
    SYNC_PENDING: 'Sync pending',
    SYNC_FAILED: 'Sync failed',
    REVIEW_REQUIRED: 'Review required',
    TECHNICIAN_UNAVAILABLE: 'Technician unavailable',
  };
  return map[flag] ?? flag;
}

export function priorityLabel(p: string): string {
  return p === 'HIGH' ? 'High' : p === 'MEDIUM' ? 'Medium' : 'Low';
}

export function jobTypeLabel(t: string): string {
  return t === 'SCHEDULED' ? 'Scheduled Service' : t === 'REPAIR' ? 'Repair' : 'Breakdown';
}

export function formatMinutes(mins: number): string {
  if (mins < 60) return `${Math.round(mins)}m`;
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}
