/**
 * alloc-v1 (BUILD_SPEC §9). Pure function of an input snapshot + rule version.
 * No database access; the clock is an input.
 */
import {
  SKILL_LEVEL_RANK,
  type AllocationCandidateScore,
  type AllocationDecision,
  type Bay,
  type CentreSettings,
  type JobBlocker,
  type JobFlag,
  type Priority,
  type SkillLevel,
  type Specialisation,
  type Technician,
} from '@workshop/shared';
import { addWorkingMinutes, shiftMinutes } from '../domain/calendar.ts';

export const ALLOC_RULE_VERSION = 'alloc-v1';

export interface QueueJobSnapshot {
  jobId: string;
  priority: Priority;
  isRework: boolean;
  effectivePdtIso: string | null;
  readyAtIso: string;
  hasBlockers: boolean;
  /** Appointment arrivals jump ahead of walk-ins at the same priority (CSV row 43). */
  fastTrack?: boolean;
  requiredOperations: { specialisation: Specialisation; minimumLevel: SkillLevel; frtMinutes: number }[];
}

export interface TechnicianSnapshot {
  technician: Technician;
  openJobIds: string[];
  /** Remaining work minutes already committed to this technician. */
  openWorkMinutes: number;
  /** Instant this technician can begin new work. */
  availableFromIso: string;
}

export interface BaySnapshot {
  bay: Bay;
  reservedJobId: string | null;
  occupiedByJobId: string | null;
  /** Unfinished working minutes left on the job holding this bay. 0 when free. */
  remainingMinutes?: number;
  /** Instant this bay becomes usable for a new job. */
  freeAtIso?: string;
}

export interface AllocationInput {
  centreId: string;
  jobId: string;
  settings: CentreSettings;
  nowIso: string;
  technicians: TechnicianSnapshot[];
  bays: BaySnapshot[];
  queue: QueueJobSnapshot[];
  /** When true, only record the decision (BUILD_SPEC §9 shadow mode). */
  shadow: boolean;
  /** When false, skip bay checks (M2 behaviour). */
  bayMappingEnabled: boolean;
}

export interface AllocationOutcome {
  decision: AllocationDecision;
  assignedTechnicianId: string | null;
  reservedBayId: string | null;
  blockersToAdd: JobBlocker[];
  flagsToAdd: JobFlag[];
}

function requiredSkills(
  ops: { specialisation: Specialisation; minimumLevel: SkillLevel }[],
): Map<Specialisation, SkillLevel> {
  const map = new Map<Specialisation, SkillLevel>();
  for (const op of ops) {
    const existing = map.get(op.specialisation);
    if (!existing || SKILL_LEVEL_RANK[op.minimumLevel] > SKILL_LEVEL_RANK[existing]) {
      map.set(op.specialisation, op.minimumLevel);
    }
  }
  return map;
}

export function queueSortKey(job: QueueJobSnapshot): [number, number, number, number, string, string] {
  // Active/rework first, then priority, then appointments ahead of walk-ins,
  // then effective PDT, then job-ready time (BUILD_SPEC §8, CSV row 43).
  const reworkRank = job.isRework ? 0 : 1;
  const priorityRank = job.priority === 'HIGH' ? 0 : job.priority === 'MEDIUM' ? 1 : 2;
  const fastTrackRank = job.fastTrack ? 0 : 1;
  const pdtRank = job.effectivePdtIso ? new Date(job.effectivePdtIso).getTime() : Number.MAX_SAFE_INTEGER;
  return [reworkRank, priorityRank, fastTrackRank, pdtRank, job.readyAtIso, job.jobId];
}

export function compareQueue(a: QueueJobSnapshot, b: QueueJobSnapshot): number {
  const ka = queueSortKey(a);
  const kb = queueSortKey(b);
  for (let i = 0; i < ka.length; i += 1) {
    if (ka[i] < kb[i]) return -1;
    if (ka[i] > kb[i]) return 1;
  }
  return 0;
}

/** Simulates the finish time if `job` is inserted into this technician's queue. */
function simulateFinish(
  tech: TechnicianSnapshot,
  job: QueueJobSnapshot,
  newJobMinutes: number,
  settings: CentreSettings,
  insertionIndex: number,
): { startIso: string; finishIso: string } {
  const priorMinutes = tech.openWorkMinutes;
  // Insertion respects priority: work ahead of the new job only.
  const aheadMinutes = insertionIndex <= 0 ? 0 : priorMinutes;
  const start = addWorkingMinutes(new Date(tech.availableFromIso), 0, settings);
  const workStart = addWorkingMinutes(start, aheadMinutes, settings);
  const finish = addWorkingMinutes(workStart, newJobMinutes, settings);
  return { startIso: workStart.toISOString(), finishIso: finish.toISOString() };
}

export function runAllocation(input: AllocationInput): AllocationOutcome {
  const { settings, nowIso: nowStr } = input;
  const job = input.queue.find((q) => q.jobId === input.jobId);
  if (!job) {
    throw new Error(`Job ${input.jobId} missing from allocation input queue`);
  }
  const needed = requiredSkills(job.requiredOperations);
  const jobMinutes = job.requiredOperations.reduce((sum, op) => sum + op.frtMinutes, 0);
  const jobStartInstant = new Date(nowStr);

  const candidates: AllocationCandidateScore[] = [];

  for (const snapshot of input.technicians) {
    const tech = snapshot.technician;
    const reasons: string[] = [];
    if (!tech.checkedIn) reasons.push('Not checked in');
    if (!tech.available) reasons.push('Marked unavailable');
    if (tech.onBreak) reasons.push('On break');
    if (settings.maxOpenJobsPerTechnician > 0 && snapshot.openJobIds.length >= settings.maxOpenJobsPerTechnician) {
      reasons.push(`At capacity (${snapshot.openJobIds.length}/${settings.maxOpenJobsPerTechnician} open jobs)`);
    }

    let missingSpecialisations = 0;
    let levelShortfall = 0;
    let excessSkillLevel = 0;
    for (const [spec, level] of needed) {
      const held = tech.skills.find((s) => s.specialisation === spec);
      if (!held) {
        missingSpecialisations += 1;
        levelShortfall += SKILL_LEVEL_RANK[level];
        continue;
      }
      const diff = SKILL_LEVEL_RANK[held.level] - SKILL_LEVEL_RANK[level];
      if (diff < 0) levelShortfall += -diff;
      else excessSkillLevel += diff;
    }
    if (missingSpecialisations > 0) reasons.push('Missing required specialisation');
    if (levelShortfall > 0) reasons.push('Below required skill level');

    const eligible = reasons.length === 0;
    const { startIso, finishIso } = simulateFinish(snapshot, job, jobMinutes, settings, 1);
    const meetsPdt =
      job.effectivePdtIso == null || new Date(finishIso).getTime() <= new Date(job.effectivePdtIso).getTime();

    candidates.push({
      technicianId: tech.userId,
      technicianName: tech.name,
      eligible,
      ineligibleReasons: reasons,
      meetsPdt,
      earliestStartIso: startIso,
      openWorkMinutes: snapshot.openWorkMinutes,
      openJobCount: snapshot.openJobIds.length,
      excessSkillLevel,
      missingSpecialisations,
      levelShortfall,
      rank: null,
      // finishIso kept off the public score shape; recomputed below for ordering
      ...({ finishIso } as Record<string, unknown>),
    } as AllocationCandidateScore);
  }

  const eligible = candidates.filter((c) => c.eligible);
  const finishOf = (c: AllocationCandidateScore): number =>
    new Date((c as unknown as { finishIso: string }).finishIso).getTime();

  eligible.sort((a, b) => {
    if (a.meetsPdt !== b.meetsPdt) return a.meetsPdt ? -1 : 1;
    const fa = finishOf(a);
    const fb = finishOf(b);
    if (fa !== fb) return fa - fb;
    if (a.openWorkMinutes !== b.openWorkMinutes) return a.openWorkMinutes - b.openWorkMinutes;
    if (a.openJobCount !== b.openJobCount) return a.openJobCount - b.openJobCount;
    if (a.excessSkillLevel !== b.excessSkillLevel) return a.excessSkillLevel - b.excessSkillLevel;
    return a.technicianId.localeCompare(b.technicianId);
  });
  eligible.forEach((c, i) => {
    c.rank = i + 1;
  });

  // Bay feasibility (BUILD_SPEC §9, D23): a compatible bay must exist. When one
  // is free it is reserved; when every bay is busy the job is pointed at the bay
  // that clears soonest, so the floor knows where the bike is going and the PDT
  // can include the wait.
  const compatibleBays = input.bays
    .filter((b) => {
      if (!input.bayMappingEnabled) return true;
      if (b.bay.capability === 'WASH') return false;
      return b.bay.status !== 'BLOCKED';
    })
    .sort((a, b) => {
      const ra = a.remainingMinutes ?? 0;
      const rb = b.remainingMinutes ?? 0;
      if (ra !== rb) return ra - rb;
      const busyA = a.reservedJobId || a.occupiedByJobId ? 1 : 0;
      const busyB = b.reservedJobId || b.occupiedByJobId ? 1 : 0;
      if (busyA !== busyB) return busyA - busyB;
      return a.bay.code.localeCompare(b.bay.code);
    });
  const freeBay = compatibleBays.find(
    (b) => b.reservedJobId === null && b.occupiedByJobId === null && b.bay.status !== 'BLOCKED',
  );
  const nextBay = freeBay ?? compatibleBays[0];
  const canReserveBay = !input.bayMappingEnabled || freeBay !== undefined;

  const flagsToAdd: JobFlag[] = [];
  const blockersToAdd: JobBlocker[] = [];

  if (eligible.length === 0) {
    // Suggest the closest match when technicians exist but lack skills (BUILD_SPEC §9.5).
    const closest = [...candidates]
      .filter((c) => c.technicianId)
      .sort((a, b) => {
        if (a.missingSpecialisations !== b.missingSpecialisations)
          return a.missingSpecialisations - b.missingSpecialisations;
        if (a.levelShortfall !== b.levelShortfall) return a.levelShortfall - b.levelShortfall;
        if (a.earliestStartIso !== b.earliestStartIso) return a.earliestStartIso.localeCompare(b.earliestStartIso);
        if (a.openWorkMinutes !== b.openWorkMinutes) return a.openWorkMinutes - b.openWorkMinutes;
        return a.technicianId.localeCompare(b.technicianId);
      })[0];

    const skillOnlyBlocked = candidates.some((c) => c.ineligibleReasons.every((r) => r.includes('skill') || r.includes('specialisation')));
    if (skillOnlyBlocked || (closest && (closest.missingSpecialisations > 0 || closest.levelShortfall > 0))) {
      flagsToAdd.push('MANUAL_CONFIRMATION_NEEDED');
    }
    if (input.bayMappingEnabled && !freeBay) blockersToAdd.push('WAITING_FOR_BAY');

    const reason =
      closest
        ? `No eligible technician. Closest match: ${closest.technicianName} — ${describeShortfall(closest)}. Reserved nothing.`
        : 'No technicians configured at this centre.';
    return {
      decision: buildDecision(input, {
        outcome: 'SUGGESTION',
        chosen: null,
        suggested: closest?.technicianId ?? null,
        candidates,
        reason,
        bayId: null,
      }),
      assignedTechnicianId: null,
      reservedBayId: null,
      blockersToAdd,
      flagsToAdd,
    };
  }

  const winner = eligible[0] as AllocationCandidateScore;
  if (input.shadow) {
    return {
      decision: buildDecision(input, {
        outcome: 'SHADOW',
        chosen: null,
        suggested: winner.technicianId,
        candidates,
        reason: `Shadow mode: would assign ${winner.technicianName}. ${describeChoice(winner, job)}`,
        bayId: null,
      }),
      assignedTechnicianId: null,
      reservedBayId: null,
      blockersToAdd: [],
      flagsToAdd: [],
    };
  }

  // With every compatible bay busy the job still gets a target bay, the one that
  // clears soonest. The technician is assigned and the bike waits on the floor
  // with WAITING_FOR_BAY instead of the whole allocation being abandoned.
  const reserveNow = input.bayMappingEnabled && freeBay !== undefined;
  if (input.bayMappingEnabled && !freeBay) blockersToAdd.push('WAITING_FOR_BAY');

  const targetBay = reserveNow ? freeBay : nextBay;
  const bayPlan = targetBay
    ? reserveNow
      ? `Bay ${targetBay.bay.code} reserved.`
      : `All bays busy: queued for ${targetBay.bay.code}, which clears in ${targetBay.remainingMinutes ?? 0} min.`
    : '';
  return {
    decision: buildDecision(input, {
      outcome: 'ASSIGNED',
      chosen: winner.technicianId,
      suggested: null,
      candidates,
      reason: `${describeChoice(winner, job)} ${bayPlan}`.trim(),
      bayId: targetBay ? targetBay.bay.id : null,
    }),
    assignedTechnicianId: winner.technicianId,
    // Only a free bay is actually reserved. A busy bay is a plan, not a claim,
    // so a second job cannot hold a reservation on it.
    reservedBayId: reserveNow && freeBay ? freeBay.bay.id : null,
    blockersToAdd,
    flagsToAdd,
  };
}

function describeShortfall(c: AllocationCandidateScore): string {
  const bits: string[] = [];
  if (c.missingSpecialisations > 0) bits.push(`${c.missingSpecialisations} missing specialisation(s)`);
  if (c.levelShortfall > 0) bits.push(`skill level shortfall ${c.levelShortfall}`);
  if (c.ineligibleReasons.length > 0) bits.push(c.ineligibleReasons.join(', '));
  return bits.join('; ') || 'eligible';
}

function describeChoice(c: AllocationCandidateScore, job: QueueJobSnapshot): string {
  const bits = [`Skill match with ${c.technicianName}`];
  if (job.effectivePdtIso) bits.push(c.meetsPdt ? 'can meet the effective PDT' : 'cannot meet the PDT, flagged as risk');
  bits.push(`available from ${new Date(c.earliestStartIso).toISOString().slice(11, 16)} UTC`);
  bits.push(`${c.openJobCount} open job(s)`);
  if (c.excessSkillLevel === 0) bits.push('no over-skilling');
  return `${bits.join(', ')}.`;
}

function buildDecision(
  input: AllocationInput,
  args: {
    outcome: AllocationDecision['outcome'];
    chosen: string | null;
    suggested: string | null;
    candidates: AllocationCandidateScore[];
    reason: string;
    bayId: string | null;
  },
): AllocationDecision {
  const publicCandidates = args.candidates.map((c) => {
    const clone = { ...c } as AllocationCandidateScore & { finishIso?: string };
    delete clone.finishIso;
    return clone;
  });
  return {
    id: `alcd_${input.jobId}_${Date.now()}`,
    jobId: input.jobId,
    centreId: input.centreId,
    createdAt: input.nowIso,
    ruleVersion: ALLOC_RULE_VERSION,
    outcome: args.outcome,
    chosenTechnicianId: args.chosen,
    suggestedTechnicianId: args.suggested,
    candidates: publicCandidates,
    reasonText: args.reason,
    bayId: args.bayId,
    inputSnapshotHash: hashSnapshot(input),
  };
}

function hashSnapshot(input: AllocationInput): string {
  const material = JSON.stringify({
    job: input.jobId,
    techs: input.technicians
      .map((t) => [t.technician.userId, t.openWorkMinutes, t.openJobIds.length, t.technician.available])
      .sort(),
    bays: input.bays.map((b) => [b.bay.code, b.reservedJobId, b.occupiedByJobId]).sort(),
    queue: input.queue.map((q) => [q.jobId, q.priority, q.effectivePdtIso]).sort(),
    rule: ALLOC_RULE_VERSION,
  });
  let h = 0;
  for (let i = 0; i < material.length; i += 1) {
    h = (h * 31 + material.charCodeAt(i)) | 0;
  }
  return `snap_${Math.abs(h).toString(16)}`;
}

export { shiftMinutes };
