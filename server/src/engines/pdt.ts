/**
 * pdt-v1 (BUILD_SPEC §10). Pure function of a snapshot, rule version and clock.
 * Returns OK / PROVISIONAL / CANNOT_ESTIMATE with the reasons behind the value.
 */
import type {
  CentreSettings,
  JobBlocker,
  JobType,
  PdtBreakdownLine,
  PdtFactors,
  PdtResult,
  Priority,
  SkillLevel,
  Specialisation,
} from '@workshop/shared';
import { SKILL_LEVEL_RANK } from '@workshop/shared';
import {
  addWorkingMinutes,
  localDateKey,
  localMinutes,
  hhmmToMinutes,
  roundUp15,
  shiftMinutes,
  workWindowFor,
} from '../domain/calendar.ts';

export const PDT_RULE_VERSION = 'pdt-v1';

export interface PdtOperationInput {
  operationId: string;
  description: string;
  frtMinutes: number;
  specialisation: Specialisation;
  minimumLevel: SkillLevel;
  /** Median actual/FRT factor for this operation at this centre (1 when insufficient samples). */
  historyFactor: number;
  completed: boolean;
  remainingMinutes?: number;
}

export interface PdtTechnicianInput {
  technicianId: string;
  name: string;
  skills: { specialisation: Specialisation; level: SkillLevel }[];
  availableFromIso: string;
  openWorkMinutes: number;
  openJobCount: number;
  activeJobMinutes: number;
}

export interface PdtDependencyInput {
  kind: 'SPARE_ETA' | 'CUSTOMER_APPROVAL' | 'INSURANCE_APPROVAL';
  /** Calendar-time instant the dependency resolves, when known. */
  resolvesAtIso: string | null;
  needsFittingMinutes: number;
  label: string;
}

export interface PdtInput {
  centreId: string;
  jobId: string;
  jobType: JobType;
  priority: Priority;
  settings: CentreSettings;
  nowIso: string;
  operations: PdtOperationInput[];
  technicians: PdtTechnicianInput[];
  dependencies: PdtDependencyInput[];
  blockers: JobBlocker[];
  /** Downstream queues waiting ahead of this job. */
  downstream: {
    preWashQueueMinutes: number;
    postWashQueueMinutes: number;
    fqiQueueMinutes: number;
    testRideRequired: boolean;
    postWashRequired: boolean;
    preWashRequired: boolean;
  };
  bayFreeAtIso: string | null;
  /** Bay whose wait was used, so the breakdown can name it. */
  bayLabel?: string | null;
  /** True when a mapping (FRT, skill) is missing, forcing a manual decision. */
  missingMapping?: string | null;
  provisionalTechnicianId?: string | null;
}

/** History factor from clean samples (BUILD_SPEC §10.1). */
export function historyFactorFor(actualMinutes: number[], frtMinutes: number, minSamples: number): number {
  const clean = actualMinutes.filter((m) => m > 0);
  if (clean.length < minSamples || frtMinutes <= 0) return 1;
  const ratios = clean.map((m) => m / frtMinutes).sort((a, b) => a - b);
  const mid = Math.floor(ratios.length / 2);
  const median =
    ratios.length % 2 === 0 ? ((ratios[mid - 1] as number) + (ratios[mid] as number)) / 2 : (ratios[mid] as number);
  return Number(median.toFixed(3));
}

function skillFit(
  tech: PdtTechnicianInput,
  required: Map<Specialisation, SkillLevel>,
): { eligible: boolean; excess: number; missing: number; shortfall: number } {
  let missing = 0;
  let shortfall = 0;
  let excess = 0;
  for (const [spec, level] of required) {
    const held = tech.skills.find((s) => s.specialisation === spec);
    if (!held) {
      missing += 1;
      shortfall += SKILL_LEVEL_RANK[level];
      continue;
    }
    const diff = SKILL_LEVEL_RANK[held.level] - SKILL_LEVEL_RANK[level];
    if (diff < 0) shortfall += -diff;
    else excess += diff;
  }
  return { eligible: missing === 0 && shortfall === 0, excess, missing, shortfall };
}

export function runPdt(input: PdtInput): PdtResult {
  const { settings } = input;
  const now = new Date(input.nowIso);
  const breakdown: PdtBreakdownLine[] = [];
  const missingItems: string[] = [];
  let provisional = false;

  if (input.missingMapping) {
    missingItems.push(input.missingMapping);
  }

  // 1. Operation minutes = FRT x history factor, only for unfinished operations.
  let workMinutes = 0;
  let historyFactorWeighted = 0;
  let frtTotal = 0;
  for (const op of input.operations) {
    const base = op.remainingMinutes ?? op.frtMinutes;
    const effective = Math.round(base * op.historyFactor);
    if (!op.completed) {
      workMinutes += effective;
      historyFactorWeighted += effective * op.historyFactor;
      frtTotal += base;
    }
  }
  const historyFactor = frtTotal > 0 ? Number((historyFactorWeighted / Math.max(1, workMinutes)).toFixed(2)) : 1;
  breakdown.push({
    label: 'Technician work',
    minutes: workMinutes,
    detail: `${input.operations.filter((o) => !o.completed).length} operation(s), history factor ${historyFactor}`,
  });

  // 2. Required skills, to test candidates.
  const required = new Map<Specialisation, SkillLevel>();
  for (const op of input.operations.filter((o) => !o.completed)) {
    const existing = required.get(op.specialisation);
    if (!existing || SKILL_LEVEL_RANK[op.minimumLevel] > SKILL_LEVEL_RANK[existing]) {
      required.set(op.specialisation, op.minimumLevel);
    }
  }

  // 3. Technician queues: wait for the earliest feasible technician.
  const techCandidates = input.technicians
    .map((t) => ({
      tech: t,
      fit: skillFit(t, required),
      waitMinutes: Math.max(0, t.openWorkMinutes),
    }))
    .filter((c) => c.fit.eligible)
    .sort((a, b) => {
      if (a.waitMinutes !== b.waitMinutes) return a.waitMinutes - b.waitMinutes;
      if (a.tech.openJobCount !== b.tech.openJobCount) return a.tech.openJobCount - b.tech.openJobCount;
      if (a.fit.excess !== b.fit.excess) return a.fit.excess - b.fit.excess;
      return a.tech.technicianId.localeCompare(b.tech.technicianId);
    });

  if (input.technicians.length === 0) {
    missingItems.push('No technicians available at this centre');
  }

  let cursor = new Date(now.getTime());
  if (input.bayFreeAtIso) {
    const bayFree = new Date(input.bayFreeAtIso);
    if (bayFree > cursor) {
      cursor = bayFree;
      breakdown.push({
        label: 'Bay availability',
        minutes: Math.round((bayFree.getTime() - now.getTime()) / 60_000),
        detail: `${input.bayLabel ?? 'A bay'} frees up at ${bayFree.toISOString().slice(11, 16)} UTC`,
      });
    }
  }

  if (input.blockers.includes('PAUSED')) {
    breakdown.push({ label: 'Job paused', minutes: 0, detail: 'PDT cannot advance while paused' });
  }

  // 4. Dependencies. ETA and customer approval use CALENDAR time.
  //
  // Customer approval is one conversation, not one per line: the SC reads the
  // whole estimate to the customer once. Listing five separate hour-long rows
  // made the promise look five hours longer than it is, so every approval item
  // is folded into a single row that resolves at the latest of them.
  let dependencyFinish = new Date(cursor.getTime());
  const approvalDeps: PdtDependencyInput[] = [];
  let latestApprovalResolve: Date | null = null;
  for (const dep of input.dependencies) {
    if (!dep.resolvesAtIso) {
      missingItems.push(`${dep.label} has no confirmed time`);
      provisional = true;
      continue;
    }
    const resolves = new Date(dep.resolvesAtIso);
    const after = addWorkingMinutes(resolves, dep.needsFittingMinutes, settings);
    if (after > dependencyFinish) dependencyFinish = after;

    if (dep.kind === 'CUSTOMER_APPROVAL') {
      approvalDeps.push(dep);
      if (!latestApprovalResolve || resolves > latestApprovalResolve) latestApprovalResolve = resolves;
      continue;
    }

    breakdown.push({
      label: dep.label,
      minutes: Math.max(0, Math.round((resolves.getTime() - now.getTime()) / 60000)),
      detail: `Resolves ${dep.resolvesAtIso.slice(11, 16)} UTC (calendar time)`,
    });
  }

  if (approvalDeps.length > 0 && latestApprovalResolve) {
    const approvalMinutes = Math.max(0, Math.round((latestApprovalResolve.getTime() - now.getTime()) / 60_000));
    // Name the items so the row is still explainable, but keep it to a preview.
    const names = approvalDeps
      .map((dep) => dep.label.replace(/^Customer approval:\s*/i, ''))
      .slice(0, 3);
    const more = approvalDeps.length - names.length;
    breakdown.push({
      label: `Customer approval (${approvalDeps.length} item${approvalDeps.length === 1 ? '' : 's'})`,
      minutes: approvalMinutes,
      detail: `One approval covers: ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}. Resolves ${latestApprovalResolve.toISOString().slice(11, 16)} UTC (calendar time)`,
    });
  }

  // Work may not start before dependencies resolve.
  let workStart = addWorkingMinutes(cursor, 0, settings);
  if (dependencyFinish > workStart) workStart = addWorkingMinutes(dependencyFinish, 0, settings);

  // Technician wait (work ahead in the queue).
  let technicianWait = 0;
  if (techCandidates.length > 0) {
    const best = techCandidates[0] as (typeof techCandidates)[number];
    technicianWait = best.waitMinutes;
    breakdown.push({
      label: 'Queue wait',
      minutes: technicianWait,
      detail: `${best.tech.name} has ${best.waitMinutes} min of work ahead`,
    });
  } else if (input.technicians.length > 0) {
    missingItems.push('No technician with the required skills');
    provisional = true;
    technicianWait = Math.min(...input.technicians.map((t) => t.openWorkMinutes));
    breakdown.push({ label: 'Queue wait (closest fit)', minutes: technicianWait });
  }

  const workBegin = addWorkingMinutes(workStart, technicianWait, settings);
  const workEnd = addWorkingMinutes(workBegin, workMinutes, settings);
  breakdown.push({ label: 'Work window', minutes: 0, detail: `Starts ${workBegin.toISOString().slice(11, 16)} UTC` });

  // 5. Downstream: wash, FQI, test ride, billing, buffer.
  const downstreamMinutes =
    (input.downstream.preWashRequired ? 0 : 0) +
    (input.downstream.postWashRequired ? settings.postWashMinutes : 0) +
    (input.downstream.fqiQueueMinutes ?? 0) +
    settings.fqiMinutes +
    (input.downstream.testRideRequired ? settings.testRideMinutes : 0) +
    settings.billingMinutes;
  const fqiStart = addWorkingMinutes(workEnd, input.downstream.postWashRequired ? settings.postWashMinutes : 0, settings);
  const fqiEnd = addWorkingMinutes(fqiStart, settings.fqiMinutes + (input.downstream.testRideRequired ? settings.testRideMinutes : 0), settings);
  breakdown.push({
    label: 'Post-wash and FQI',
    minutes: settings.postWashMinutes + settings.fqiMinutes + (input.downstream.testRideRequired ? settings.testRideMinutes : 0),
    detail: input.downstream.postWashRequired ? 'Post-wash, FQI and test ride' : 'FQI and test ride',
  });
  breakdown.push({ label: 'Billing', minutes: settings.billingMinutes });

  const buffer = settings.bufferMinutes[input.jobType] ?? 30;
  breakdown.push({ label: 'Job-type buffer', minutes: buffer, detail: input.jobType });

  let result = new Date(fqiEnd.getTime());
  result = addWorkingMinutes(result, settings.billingMinutes + buffer, settings);
  void downstreamMinutes;
  result = roundUp15(result);

  // Move into working time if it lands after close.
  const window = workWindowFor(result, settings);
  if (!window.working) result = addWorkingMinutes(result, 0, settings);
  const endLocal = hhmmToMinutes(settings.shifts[0]?.end ?? settings.closeTime);
  if (localMinutes(result, settings) >= endLocal) {
    result = addWorkingMinutes(result, 1, settings);
  }

  const factors: PdtFactors = {
    workload: Math.round(technicianWait + workMinutes),
    sparesOrApprovals: Math.max(0, Math.round((dependencyFinish.getTime() - now.getTime()) / 60000)),
    complexity: input.jobType === 'BREAKDOWN' ? 3 : input.jobType === 'REPAIR' ? 2 : 1,
    historyFactor,
  };

  if (missingItems.length > 0 && input.technicians.length === 0) {
    return {
      status: 'CANNOT_ESTIMATE',
      valueIso: null,
      missingItems,
      factors,
      breakdown,
      provisionalTechnicianId: null,
      ruleVersion: PDT_RULE_VERSION,
    };
  }

  return {
    status: provisional || missingItems.length > 0 ? 'PROVISIONAL' : 'OK',
    valueIso: result.toISOString(),
    missingItems,
    factors,
    breakdown,
    provisionalTechnicianId: techCandidates[0]?.tech.technicianId ?? input.provisionalTechnicianId ?? null,
    ruleVersion: PDT_RULE_VERSION,
  };
}

export { shiftMinutes, localDateKey };
