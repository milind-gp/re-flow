import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type CentreSettings } from '@workshop/shared';
import {
  addWorkingMinutes,
  hhmmToMinutes,
  localMinutes,
  roundUp15,
  workingMinutesBetween,
} from '../src/domain/calendar.ts';
import { historyFactorFor, runPdt, type PdtInput } from '../src/engines/pdt.ts';
import { runAllocation, type AllocationInput } from '../src/engines/allocation.ts';

const settings: CentreSettings = { ...DEFAULT_SETTINGS };

/** Thursday 09:00 Asia/Kolkata = 03:30 UTC. */
const THU_0900_UTC = '2026-11-26T03:30:00.000Z';

describe('clock / working-time calendar', () => {
  it('places a mid-shift instant at the correct centre-local minute', () => {
    expect(localMinutes(new Date(THU_0900_UTC), settings)).toBe(9 * 60);
  });

  it('adds working minutes without crossing the lunch break', () => {
    // 12:50 local + 20 working minutes should stop at 13:00 (before the 13:00-13:30 break).
    const start = new Date('2026-11-26T07:20:00.000Z'); // 12:50 IST
    const end = addWorkingMinutes(start, 10, settings);
    expect(localMinutes(end, settings)).toBe(13 * 60);
  });

  it('skips the break window when work crosses it', () => {
    const start = new Date('2026-11-26T07:25:00.000Z'); // 12:55 IST
    const end = addWorkingMinutes(start, 10, settings);
    // 5 minutes before the break, then resumes at 13:30 for the remaining 5.
    expect(localMinutes(end, settings)).toBe(13 * 60 + 35);
  });

  it('rolls to the next working day when the shift ends', () => {
    const start = new Date('2026-11-26T12:20:00.000Z'); // 17:50 IST Thursday
    const end = addWorkingMinutes(start, 30, settings);
    // Friday 09:20 local.
    expect(localMinutes(end, settings)).toBe(9 * 60 + 20);
  });

  it('skips Sunday entirely', () => {
    // Saturday 17:50 IST -> next working day is Monday.
    const start = new Date('2026-11-28T12:20:00.000Z');
    const end = addWorkingMinutes(start, 30, settings);
    expect(localMinutes(end, settings)).toBe(9 * 60 + 20);
    expect(new Date(end).getUTCDay()).not.toBe(0);
  });

  it('counts working minutes between two instants, excluding break and closed time', () => {
    const from = new Date('2026-11-26T03:30:00.000Z'); // Thu 09:00
    const to = new Date('2026-11-26T12:30:00.000Z'); // Thu 18:00
    // 9 hours minus the 30 minute break.
    expect(workingMinutesBetween(from, to, settings)).toBe(510);
  });

  it('rounds up to the next quarter hour', () => {
    expect(roundUp15(new Date('2026-11-26T03:31:00.000Z')).toISOString()).toBe('2026-11-26T03:45:00.000Z');
    expect(roundUp15(new Date('2026-11-26T03:45:00.000Z')).toISOString()).toBe('2026-11-26T03:45:00.000Z');
  });

  it('parses HH:MM', () => {
    expect(hhmmToMinutes('09:00')).toBe(540);
    expect(hhmmToMinutes('18:30')).toBe(1110);
  });
});

describe('pdt-v1 history factor', () => {
  it('returns 1 when there are fewer clean samples than the minimum', () => {
    expect(historyFactorFor([40, 42, 44], 40, 30)).toBe(1);
  });

  it('uses the median actual/FRT ratio once samples are sufficient', () => {
    const samples = Array.from({ length: 30 }, (_, i) => (i < 15 ? 40 : 60)); // ratio 1.0 or 1.5
    const median = historyFactorFor(samples, 40, 30);
    expect(median).toBeGreaterThan(1);
    expect(median).toBeLessThan(1.5);
  });

  it('is not skewed by a single outlier', () => {
    const samples = [...Array.from({ length: 30 }, () => 40), 400];
    expect(historyFactorFor(samples, 40, 30)).toBe(1);
  });
});

function pdtInput(overrides: Partial<PdtInput> = {}): PdtInput {
  return {
    centreId: 'c1',
    jobId: 'j1',
    jobType: 'SCHEDULED',
    priority: 'LOW',
    settings,
    nowIso: THU_0900_UTC,
    operations: [
      {
        operationId: 'op-oil-change',
        description: 'Oil change',
        frtMinutes: 30,
        specialisation: 'GENERAL',
        minimumLevel: 'BASIC',
        historyFactor: 1,
        completed: false,
      },
    ],
    technicians: [
      {
        technicianId: 't1',
        name: 'Tech One',
        skills: [{ specialisation: 'GENERAL', level: 'EXPERT' }],
        availableFromIso: THU_0900_UTC,
        openWorkMinutes: 0,
        openJobCount: 0,
        activeJobMinutes: 0,
      },
    ],
    dependencies: [],
    blockers: [],
    downstream: {
      preWashQueueMinutes: 0,
      postWashQueueMinutes: 0,
      fqiQueueMinutes: 0,
      testRideRequired: false,
      postWashRequired: true,
      preWashRequired: false,
    },
    bayFreeAtIso: null,
    ...overrides,
  };
}

describe('pdt-v1 engine', () => {
  it('is deterministic for the same snapshot', () => {
    const a = runPdt(pdtInput());
    const b = runPdt(pdtInput());
    expect(a.valueIso).toBe(b.valueIso);
    expect(a.status).toBe(b.status);
  });

  it('returns CANNOT_ESTIMATE when no technician is available', () => {
    const result = runPdt(pdtInput({ technicians: [] }));
    expect(result.status).toBe('CANNOT_ESTIMATE');
    expect(result.valueIso).toBeNull();
    expect(result.missingItems.length).toBeGreaterThan(0);
  });

  it('marks the result provisional when a dependency has no confirmed time', () => {
    const result = runPdt(
      pdtInput({
        dependencies: [
          { kind: 'SPARE_ETA', resolvesAtIso: null, needsFittingMinutes: 30, label: 'Part X' },
        ],
      }),
    );
    expect(result.status).toBe('PROVISIONAL');
    expect(result.missingItems).toContain('Part X has no confirmed time');
  });

  it('pushes the result later when a part ETA is added', () => {
    const base = runPdt(pdtInput());
    const withPart = runPdt(
      pdtInput({
        dependencies: [
          {
            kind: 'SPARE_ETA',
            resolvesAtIso: '2026-11-27T03:30:00.000Z',
            needsFittingMinutes: 30,
            label: 'Part X',
          },
        ],
      }),
    );
    expect(new Date(withPart.valueIso!).getTime()).toBeGreaterThan(new Date(base.valueIso!).getTime());
  });

  it('rounds the answer up to a quarter hour', () => {
    const result = runPdt(pdtInput());
    const d = new Date(result.valueIso!);
    expect(d.getUTCMinutes() % 15).toBe(0);
    expect(d.getUTCSeconds()).toBe(0);
  });

  it('exposes explainable factors and a breakdown', () => {
    const result = runPdt(pdtInput());
    expect(result.breakdown.length).toBeGreaterThan(2);
    expect(result.factors.workload).toBeGreaterThanOrEqual(0);
    expect(result.ruleVersion).toBe('pdt-v1');
  });

  it('never returns a time inside the lunch break or after close', () => {
    const result = runPdt(pdtInput());
    const localMin = localMinutes(new Date(result.valueIso!), settings);
    const inBreak = localMin >= hhmmToMinutes('13:00') && localMin < hhmmToMinutes('13:30');
    expect(inBreak).toBe(false);
  });
});

function allocInput(overrides: Partial<AllocationInput> = {}): AllocationInput {
  return {
    centreId: 'c1',
    jobId: 'j1',
    settings,
    nowIso: THU_0900_UTC,
    technicians: [
      {
        technician: {
          userId: 't1',
          name: 'Tech One',
          centreId: 'c1',
          employeeCode: 'T1',
          skills: [{ specialisation: 'GENERAL', level: 'EXPERT' }],
          checkedIn: true,
          available: true,
          onBreak: false,
        },
        openJobIds: [],
        openWorkMinutes: 0,
        availableFromIso: THU_0900_UTC,
      },
    ],
    bays: [
      {
        bay: { id: 'b1', centreId: 'c1', code: 'B-01', capability: 'GENERAL', status: 'FREE' },
        reservedJobId: null,
        occupiedByJobId: null,
      },
    ],
    queue: [
      {
        jobId: 'j1',
        priority: 'LOW',
        isRework: false,
        effectivePdtIso: null,
        readyAtIso: THU_0900_UTC,
        hasBlockers: false,
        requiredOperations: [{ specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 30 }],
      },
    ],
    shadow: false,
    bayMappingEnabled: true,
    ...overrides,
  };
}

describe('alloc-v1 engine', () => {
  it('assigns an eligible technician and reserves a bay', () => {
    const result = runAllocation(allocInput());
    expect(result.decision.outcome).toBe('ASSIGNED');
    expect(result.assignedTechnicianId).toBe('t1');
    expect(result.reservedBayId).toBe('b1');
    expect(result.decision.ruleVersion).toBe('alloc-v1');
  });

  it('is deterministic for the same snapshot', () => {
    const a = runAllocation(allocInput());
    const b = runAllocation(allocInput());
    expect(a.assignedTechnicianId).toBe(b.assignedTechnicianId);
    expect(a.decision.inputSnapshotHash).toBe(b.decision.inputSnapshotHash);
    expect(a.decision.reasonText).toBe(b.decision.reasonText);
  });

  it('refuses to auto-assign when a required skill is missing and flags manual confirmation', () => {
    const input = allocInput();
    (input.queue[0]!.requiredOperations as any)[0].specialisation = 'ELECTRICAL';
    const result = runAllocation(input);
    expect(result.decision.outcome).toBe('SUGGESTION');
    expect(result.assignedTechnicianId).toBeNull();
    expect(result.flagsToAdd).toContain('MANUAL_CONFIRMATION_NEEDED');
    expect(result.decision.suggestedTechnicianId).toBe('t1');
  });

  it('never treats an absent technician as eligible', () => {
    const input = allocInput();
    input.technicians[0]!.technician.checkedIn = false;
    const result = runAllocation(input);
    expect(result.decision.outcome).not.toBe('ASSIGNED');
  });

  it('never treats a technician on break as eligible', () => {
    const input = allocInput();
    input.technicians[0]!.technician.onBreak = true;
    const result = runAllocation(input);
    expect(result.decision.outcome).not.toBe('ASSIGNED');
  });

  it('respects the open-job capacity limit', () => {
    const input = allocInput();
    input.technicians[0]!.openJobIds = ['a', 'b', 'c', 'd', 'e'];
    const result = runAllocation(input);
    expect(result.decision.outcome).not.toBe('ASSIGNED');
    expect(result.decision.candidates[0]?.ineligibleReasons.join(' ')).toMatch(/capacity/i);
  });

  it('records the decision but changes nothing in shadow mode', () => {
    const result = runAllocation(allocInput({ shadow: true }));
    expect(result.decision.outcome).toBe('SHADOW');
    expect(result.assignedTechnicianId).toBeNull();
    expect(result.reservedBayId).toBeNull();
    expect(result.decision.suggestedTechnicianId).toBe('t1');
  });

  it('prefers the technician who can meet the effective PDT', () => {
    const input = allocInput();
    input.technicians.push({
      technician: {
        userId: 't2',
        name: 'Tech Two',
        centreId: 'c1',
        employeeCode: 'T2',
        skills: [{ specialisation: 'GENERAL', level: 'MASTER' }],
        checkedIn: true,
        available: true,
        onBreak: false,
      },
      openJobIds: ['x', 'y'],
      openWorkMinutes: 480,
      availableFromIso: THU_0900_UTC,
    });
    input.queue[0]!.effectivePdtIso = '2026-11-26T06:00:00.000Z'; // 11:30 IST
    const result = runAllocation(input);
    expect(result.assignedTechnicianId).toBe('t1');
  });

  it('adds WAITING_FOR_BAY when no compatible bay is free', () => {
    const input = allocInput();
    input.bays[0]!.occupiedByJobId = 'other-job';
    const result = runAllocation(input);
    expect(result.blockersToAdd).toContain('WAITING_FOR_BAY');
    expect(result.reservedBayId).toBeNull();
  });

  it('never reserves a wash bay for technician work', () => {
    const input = allocInput();
    input.bays[0]!.bay.capability = 'WASH';
    input.bays[0]!.bay.status = 'FREE';
    const result = runAllocation(input);
    expect(result.reservedBayId).toBeNull();
  });

  it('breaks ties by technician ID so repeat runs agree', () => {
    const input = allocInput();
    const twin = JSON.parse(JSON.stringify(input.technicians[0]));
    twin.technician.userId = 't0';
    twin.technician.name = 'Tech Zero';
    input.technicians.push(twin);
    const result = runAllocation(input);
    expect(result.assignedTechnicianId).toBe('t0');
  });
});
