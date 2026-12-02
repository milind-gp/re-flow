/**
 * Reports (BUILD_SPEC §18) — provisional formulas, clearly labelled.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  JOB_STAGES,
  OPEN_STAGES,
  type ReportResult,
  type ReportRow,
} from '@workshop/shared';
import { all, one } from '../db/index.ts';
import { minutesBetween } from '@workshop/shared';

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2 : (sorted[mid] as number);
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx] as number;
}

export function pdtAdherence(db: DatabaseSync, centreId: string): ReportResult {
  const rows = all<Record<string, any>>(
    db,
    `SELECT j.*, (SELECT value_iso FROM pdt_versions WHERE job_id = j.id AND kind = 'COMMITMENT'
       ORDER BY created_at ASC LIMIT 1) AS first_commit
       FROM jobs j WHERE j.centre_id = ? AND j.stage IN ('CLOSED','READY_FOR_HANDOVER','READY_FOR_DELIVERY')`,
    [centreId],
  );
  const tableRows: ReportRow[] = rows.map((r) => {
    const delivered = r.closed_at ?? r.ready_for_delivery_at ?? null;
    const latest = r.committed_pdt_iso ?? null;
    const first = r.first_commit ?? latest;
    const devLatest =
      delivered && latest ? Math.round((new Date(delivered).getTime() - new Date(latest).getTime()) / 60_000) : null;
    return {
      label: `${r.job_card_no} · ${r.registration_no}`,
      values: [
        first ? String(first) : null,
        latest ? String(latest) : null,
        delivered ? String(delivered) : null,
        devLatest,
        devLatest === null ? null : devLatest <= 0 ? 'on time' : 'late',
      ],
    };
  });
  const onTime = tableRows.filter((r) => r.values[4] === 'on time').length;
  return {
    key: 'pdt-adherence',
    title: 'PDT adherence',
    provisional: true,
    columns: ['Job', 'First commitment', 'Latest commitment', 'Delivered / ready', 'Deviation (min)', 'Result'],
    rows: tableRows,
    footnote: `${onTime} of ${tableRows.length} delivered by the latest commitment. Formula proposed for review.`,
  };
}

export function tatReport(db: DatabaseSync, centreId: string): ReportResult {
  const rows = all<Record<string, any>>(
    db,
    "SELECT * FROM jobs WHERE centre_id = ? AND stage = 'CLOSED' AND closed_at IS NOT NULL",
    [centreId],
  );
  const durations = rows.map((r) => minutesBetween(String(r.inward_at), String(r.closed_at)));
  return {
    key: 'tat',
    title: 'Turnaround time (inward to handover)',
    provisional: true,
    columns: ['Measure', 'Value (minutes)'],
    rows: [
      { label: 'Jobs closed', values: [rows.length] },
      { label: 'Median', values: [median(durations) ?? null] },
      { label: '90th percentile', values: [percentile(durations, 90) ?? null] },
      { label: 'Mean', values: [durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null] },
    ],
    footnote: 'Inward to handover, calendar minutes.',
  };
}

export function technicianProductivity(db: DatabaseSync, centreId: string): ReportResult {
  const techs = all<Record<string, any>>(
    db,
    "SELECT id, name FROM users WHERE centre_id = ? AND role = 'TECHNICIAN' AND active = 1",
    [centreId],
  );
  const rows: ReportRow[] = techs.map((t) => {
    const labour = one<{ mins: number; earned: number }>(
      db,
      `SELECT COALESCE(SUM(o.actual_minutes),0) AS mins, COALESCE(SUM(o.frt_earned_minutes),0) AS earned
         FROM job_operations o JOIN jobs j ON j.id = o.job_id
        WHERE j.assigned_technician_id = ? AND o.status = 'COMPLETED'`,
      [t.id],
    );
    const completedJobs = Number(
      one<{ c: number }>(
        db,
        "SELECT COUNT(*) AS c FROM jobs WHERE assigned_technician_id = ? AND stage = 'CLOSED'",
        [t.id],
      )?.c ?? 0,
    );
    // A technician who is still checked in has worked from check-in to now, so
    // open rows are measured to the present. Clamp at zero so a seed or clock
    // skew can never report negative available time.
    const availableMins = Math.max(
      0,
      Number(
        one<{ mins: number }>(
          db,
          `SELECT COALESCE(SUM(MAX(0, (julianday(COALESCE(a.check_out_at, ?)) - julianday(a.check_in_at)) * 1440)),0) AS mins
             FROM attendance_logs a WHERE a.user_id = ? AND a.check_in_at IS NOT NULL`,
          [new Date().toISOString(), t.id],
        )?.mins ?? 0,
      ),
    );
    // Labour income this technician generated, from the priced labour lines that
    // trace back to their completed operations (CSV row 84).
    const labourIncomePaise = Number(
      one<{ t: number }>(
        db,
        `SELECT COALESCE(SUM(l.amount_paise),0) AS t
           FROM msd_estimate_lines l
          WHERE l.kind = 'LABOUR' AND l.state != 'VOID' AND l.source_ref IN (
            SELECT 'op:' || o.operation_id FROM job_operations o JOIN jobs j ON j.id = o.job_id
             WHERE j.assigned_technician_id = ? AND o.status = 'COMPLETED'
          )`,
        [t.id],
      )?.t ?? 0,
    );
    // Jobs this technician delivered after the promise, or currently flagged late.
    const delayedJobs = Number(
      one<{ c: number }>(
        db,
        `SELECT COUNT(*) AS c FROM jobs
          WHERE assigned_technician_id = ? AND (
            flags LIKE '%DELAYED%'
            OR (closed_at IS NOT NULL AND committed_pdt_iso IS NOT NULL AND closed_at > committed_pdt_iso)
          )`,
        [t.id],
      )?.c ?? 0,
    );
    const actual = Number(labour?.mins ?? 0);
    const earned = Number(labour?.earned ?? 0);
    return {
      label: String(t.name),
      values: [
        Math.round(actual),
        Math.round(availableMins),
        // A technician can log more billable time than one shift covers, so the
        // ratio is capped for display and the raw minutes stay beside it.
        availableMins > 0 ? Number((Math.min(100, (actual / availableMins) * 100)).toFixed(1)) : null,
        completedJobs,
        actual > 0 ? Number((earned / actual).toFixed(2)) : null,
        Number((labourIncomePaise / 100).toFixed(0)),
        delayedJobs,
      ],
    };
  });
  return {
    key: 'technician-productivity',
    title: 'Technician productivity and efficiency',
    provisional: true,
    columns: [
      'Technician',
      'Billed minutes',
      'Available minutes',
      'Billed %',
      'Jobs closed',
      'Efficiency (FRT/actual)',
      'Labour income (₹)',
      'Delayed jobs',
    ],
    rows,
    footnote: 'Efficiency = FRT earned ÷ actual labour time. Income reads priced labour lines linked to this technician.',
  };
}

export function bayUtilisation(db: DatabaseSync, centreId: string): ReportResult {
  const bays = all<Record<string, any>>(db, 'SELECT id, code FROM bays WHERE centre_id = ? ORDER BY code', [centreId]);
  const rows: ReportRow[] = bays.map((bay) => {
    const occupied = Number(
      one<{ mins: number }>(
        db,
        `SELECT COALESCE(SUM((julianday(COALESCE(br.released_at, ?)) - julianday(br.created_at)) * 1440),0) AS mins
           FROM bay_reservations br WHERE br.bay_id = ?`,
        [new Date().toISOString(), bay.id],
      )?.mins ?? 0,
    );
    const availableMins = 540;
    return {
      label: String(bay.code),
      values: [
        Math.round(occupied),
        availableMins,
        availableMins > 0 ? Number(((occupied / availableMins) * 100).toFixed(1)) : null,
      ],
    };
  });
  return {
    key: 'bay-utilisation',
    title: 'Bay utilisation',
    provisional: true,
    columns: ['Bay', 'Reserved minutes', 'Available minutes', 'Utilisation %'],
    rows,
    footnote: 'Billable bay hours ÷ available bay hours for the current day.',
  };
}

export function spareApprovalAgeing(db: DatabaseSync, centreId: string): ReportResult {
  const rows = all<Record<string, any>>(
    db,
    `SELECT si.*, j.job_card_no FROM spare_items si JOIN jobs j ON j.id = si.job_id
      WHERE j.centre_id = ? AND si.state IN ('QUOTED','STRUCTURED','REQUESTED','APPROVED')`,
    [centreId],
  );
  const nowMs = Date.now();
  const tableRows: ReportRow[] = rows.map((r) => {
    const since = String(r.quoted_at ?? r.updated_at);
    const minutes = Math.round((nowMs - new Date(since).getTime()) / 60_000);
    return {
      label: `${r.job_card_no} · ${r.description}`,
      values: [String(r.state), minutes, minutes > 120 ? 'breach' : 'within threshold'],
    };
  });
  return {
    key: 'spare-ageing',
    title: 'Spare approval ageing',
    provisional: true,
    columns: ['Item', 'State', 'Age (minutes)', 'Against 120 min threshold'],
    rows: tableRows,
  };
}

export function fqiRejection(db: DatabaseSync, centreId: string): ReportResult {
  const rows = all<Record<string, any>>(
    db,
    `SELECT ic.* FROM inspection_cycles ic JOIN jobs j ON j.id = ic.job_id WHERE j.centre_id = ?`,
    [centreId],
  );
  const cycle1 = rows.filter((r) => Number(r.cycle_number) === 1);
  const rejected = cycle1.filter((r) => r.outcome === 'REJECTED');
  const reasons = new Map<string, number>();
  for (const r of rejected) {
    const reason = String(r.rejected_reason ?? 'unspecified');
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return {
    key: 'fqi-rejection',
    title: 'FQI first-pass rejection',
    provisional: true,
    columns: ['Measure', 'Value'],
    rows: [
      { label: 'Jobs completing cycle 1', values: [cycle1.length] },
      { label: 'Rejected in cycle 1', values: [rejected.length] },
      {
        label: 'First-pass rejection rate',
        values: [cycle1.length ? Number(((rejected.length / cycle1.length) * 100).toFixed(1)) : null],
      },
      ...Array.from(reasons.entries()).map(([reason, count]) => ({
        label: `Reason: ${reason}`,
        values: [count],
      })),
    ],
    footnote: 'Jobs rejected in cycle 1 ÷ jobs completing cycle 1.',
  };
}

export function stageDistribution(db: DatabaseSync, centreId: string): ReportResult {
  const counts = new Map<string, number>();
  const ages = new Map<string, number[]>();
  const nowMs = Date.now();
  const jobs = all<Record<string, any>>(
    db,
    'SELECT * FROM jobs WHERE centre_id = ? AND stage NOT IN (?, ?)',
    [centreId, 'CLOSED', 'CANCELLED'],
  );
  for (const job of jobs) {
    const stage = String(job.stage);
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
    const mins = Math.round((nowMs - new Date(String(job.updated_at)).getTime()) / 60_000);
    ages.set(stage, [...(ages.get(stage) ?? []), mins]);
  }
  const rows: ReportRow[] = OPEN_STAGES.map((stage) => ({
    label: stage,
    values: [counts.get(stage) ?? 0, median(ages.get(stage) ?? []) ?? null],
  }));
  void JOB_STAGES;
  return {
    key: 'stage-distribution',
    title: 'Job stage distribution and age',
    provisional: true,
    columns: ['Stage', 'Jobs', 'Median age (minutes)'],
    rows,
  };
}

export function dailyRevenue(db: DatabaseSync, centreId: string): ReportResult {
  const rows = all<Record<string, any>>(
    db,
    `SELECT substr(p.created_at,1,10) AS day, SUM(p.amount_paise) AS total
       FROM payments p JOIN jobs j ON j.id = p.job_id
      WHERE j.centre_id = ? AND p.state = 'SUCCEEDED'
      GROUP BY day ORDER BY day DESC LIMIT 14`,
    [centreId],
  );
  const partsRevenue = Number(
    one<{ t: number }>(
      db,
      `SELECT COALESCE(SUM(l.amount_paise),0) AS t FROM msd_estimate_lines l
        JOIN jobs j ON j.job_card_no = l.job_card_no WHERE j.centre_id = ? AND l.kind = 'PART' AND l.state != 'VOID'`,
      [centreId],
    )?.t ?? 0,
  );
  return {
    key: 'daily-revenue',
    title: 'Daily revenue',
    provisional: true,
    columns: ['Day', 'Payments received (₹)'],
    rows: [
      ...rows.map((r) => ({ label: String(r.day), values: [Number(r.total) / 100] })),
      { label: 'Parts billed (all open and closed jobs)', values: [partsRevenue / 100] },
    ],
    footnote: 'Revenue source must be confirmed in MSD before this report is treated as final.',
  };
}

export function liveWorkshopStatus(db: DatabaseSync, centreId: string): ReportResult {
  const jobs = all<Record<string, any>>(db, 'SELECT * FROM jobs WHERE centre_id = ?', [centreId]);
  const open = jobs.filter((j) => !['CLOSED', 'CANCELLED'].includes(String(j.stage)));
  const delayed = open.filter((j) => JSON.parse(String(j.flags ?? '[]')).includes('DELAYED'));
  const blocked = open.filter((j) => JSON.parse(String(j.blockers ?? '[]')).length > 0);
  return {
    key: 'live-status',
    title: 'Live workshop status',
    provisional: false,
    columns: ['Measure', 'Value'],
    rows: [
      { label: 'Open jobs', values: [open.length] },
      { label: 'Blocked jobs', values: [blocked.length] },
      { label: 'Delayed jobs', values: [delayed.length] },
      { label: 'Closed today', values: [jobs.filter((j) => String(j.closed_at ?? '').startsWith(new Date().toISOString().slice(0, 10))).length] },
    ],
  };
}

export function allReports(db: DatabaseSync, centreId: string): ReportResult[] {
  return [
    liveWorkshopStatus(db, centreId),
    pdtAdherence(db, centreId),
    tatReport(db, centreId),
    technicianProductivity(db, centreId),
    bayUtilisation(db, centreId),
    spareApprovalAgeing(db, centreId),
    fqiRejection(db, centreId),
    stageDistribution(db, centreId),
    dailyRevenue(db, centreId),
  ];
}

export function toCsv(report: ReportResult): string {
  const escape = (v: unknown): string => {
    const str = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const header = [report.columns[0], ...report.columns.slice(1)].map(escape).join(',');
  const body = report.rows.map((row) => [row.label, ...row.values].map(escape).join(',')).join('\n');
  return `${header}\n${body}\n`;
}
