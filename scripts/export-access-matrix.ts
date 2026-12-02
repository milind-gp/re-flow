/**
 * Exports the live role/permission matrix to CSV.
 *
 *   npm run access:csv
 *
 * Reads ROLE_PERMISSIONS from the shared package, so the sheet cannot drift from
 * what the API enforces.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLES, ROLE_LABELS, ROLE_PERMISSIONS, type Permission, type Role } from '@workshop/shared';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../docs/ROLE_BASED_ACCESS_MANUAL.csv');

/** Every permission declared on any role, in a stable order. */
const ALL_PERMISSIONS: Permission[] = Array.from(
  new Set(ROLES.flatMap((role) => ROLE_PERMISSIONS[role] ?? [])),
).sort();

const csvCell = (value: string): string => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
const row = (...cells: string[]): string => cells.map(csvCell).join(',');
const roleLabels = ROLES.map((r) => ROLE_LABELS[r] as string);
const lines: string[] = [];

// Section 1: permission matrix read straight from the shared package.
lines.push(row('Section', 'Permission', ...roleLabels));
for (const permission of ALL_PERMISSIONS) {
  lines.push(
    row(
      'Permissions',
      permission,
      ...ROLES.map((role: Role) => ((ROLE_PERMISSIONS[role] ?? []).includes(permission) ? 'Allowed' : '-')),
    ),
  );
}

// Section 2: who acts where, and the code path that enforces it.
lines.push('');
lines.push(row('Section', 'Item', 'Who can act', 'Source of truth'));
const stageRows: [string, string, string, string][] = [
  ['Stage', 'Create inward at the gate', 'Security', 'commandGuards + requirePermission(inward.create)'],
  ['Stage', 'Capture VoC, walkaround and commit PDT', 'Service Consultant (own jobs)', 'ROLE_PERMISSIONS.SC'],
  ['Stage', 'Link the MSD job card and route the job', 'SC, Floor Manager, Works Manager', 'commandGuards.jobCardReady'],
  ['Stage', 'Pre-wash and post-wash', 'Washing Supervisor, Floor Manager, Works Manager', 'commandGuards.startPreWash / completePostWash'],
  ['Stage', 'Assign or reassign a technician, bay or priority', 'Floor Manager, Works Manager', 'commandGuards.assign / reassign / unassign'],
  ['Stage', 'Run task timers and complete work', 'Assigned Technician; Floor and Works Manager can correct time', 'commandGuards.startTask / completeTask'],
  ['Stage', 'Start, pass or reject FQI', 'FQI Inspector, Works Manager', 'commandGuards.startFqi / passFqi / rejectFqi'],
  ['Stage', 'Take payment and record handover', 'Service Consultant, Security (pass verification), Works Manager', 'commandGuards.handOver'],
  ['Stage', 'Cancel a job reported cancelled in MSD', 'Works Manager, Platform Admin', 'commandGuards.msdCancelled'],
  ['Spares', 'Raise a part request or service recommendation', 'Technician (own jobs)', 'ROLE_PERMISSIONS.TECHNICIAN recommendation.raise'],
  ['Spares', 'Structure a request and price the labour', 'Floor Manager', 'ROLE_PERMISSIONS.FLOOR_MANAGER spare.structure'],
  ['Spares', 'Quote SAP price, stock, bin and ETA', 'Parts Manager', 'ROLE_PERMISSIONS.PARTS_MANAGER spare.quote'],
  ['Spares', 'Approve or reject quoted work', 'Service Consultant (own jobs) or the Customer link', 'ROLE_PERMISSIONS.SC approval.record'],
  ['Spares', 'Allocate the bin and issue goods', 'Parts Manager', 'ROLE_PERMISSIONS.PARTS_MANAGER spare.allocate'],
  ['Spares', 'Confirm pickup from the bin', 'Technician (own jobs)', 'ROLE_PERMISSIONS.TECHNICIAN part.pickup'],
  ['Spares', 'Return, replace or cancel a part', 'Parts Manager', 'ROLE_PERMISSIONS.PARTS_MANAGER spare.allocate'],
  ['Recommendation', 'Apply a mileage or seasonal package', 'Service Consultant, Works Manager', 'ROLE_PERMISSIONS voc.capture'],
  ['Insurance', 'Record the surveyor approval', 'Service Consultant, Works Manager', 'ROLE_PERMISSIONS insurance.record'],
  ['Reports', 'Read reports and revenue', 'Works Manager', 'ROLE_PERMISSIONS.WORKS_MANAGER reports.view'],
  ['Control', 'Manage users, roles and centre settings', 'Works Manager; Platform Admin onboards centres', 'ROLE_PERMISSIONS settings.manage'],
];
for (const entry of stageRows) lines.push(row(...entry));

// Section 3: screen visibility per role.
lines.push('');
lines.push(row('Section', 'Screen', ...roleLabels));
const screens: [string, Partial<Record<Role, string>>][] = [
  ['Live board', { SECURITY: 'View', SC: 'View', TECHNICIAN: 'View', FLOOR_MANAGER: 'View', PARTS_MANAGER: 'View', WASHING_SUPERVISOR: 'View', FQI_INSPECTOR: 'View', WORKS_MANAGER: 'View' }],
  ['Gate and inward', { SECURITY: 'Full', WORKS_MANAGER: 'View' }],
  ['Gate pass verification', { SECURITY: 'Full' }],
  ['Appointments', { SC: 'View', FLOOR_MANAGER: 'View', WORKS_MANAGER: 'View' }],
  ['Reception (VoC, walkaround, PDT)', { SC: 'Full (own)', TECHNICIAN: 'View (own)', FLOOR_MANAGER: 'View', FQI_INSPECTOR: 'View', WORKS_MANAGER: 'View', SECURITY: 'Gate status only' }],
  ['Washing', { WASHING_SUPERVISOR: 'Full', FLOOR_MANAGER: 'Full', WORKS_MANAGER: 'Full' }],
  ['Floor and bays', { FLOOR_MANAGER: 'Full', WORKS_MANAGER: 'Full' }],
  ['Technician work', { TECHNICIAN: 'Full (own)' }],
  ['Spare parts', { PARTS_MANAGER: 'Full', FLOOR_MANAGER: 'Structure', WORKS_MANAGER: 'View' }],
  ['Stage drafts', { TECHNICIAN: 'Inspection bucket', FLOOR_MANAGER: 'Services bucket', PARTS_MANAGER: 'Parts bucket', SC: 'Approval bucket', WORKS_MANAGER: 'All buckets' }],
  ['Quality control (FQI)', { FQI_INSPECTOR: 'Full', WORKS_MANAGER: 'Full' }],
  ['Payment and handover', { SC: 'Full (own)', SECURITY: 'Verify pass', WORKS_MANAGER: 'Full' }],
  ['Workshop control', { WORKS_MANAGER: 'Full' }],
  ['Reports and revenue', { WORKS_MANAGER: 'Full + CSV' }],
  ['Integrations', { WORKS_MANAGER: 'Full', PLATFORM_ADMIN: 'Full' }],
];
for (const [screen, access] of screens) {
  lines.push(row('Screens', screen, ...ROLES.map((role) => access[role] ?? '-')));
}

writeFileSync(OUT, `${lines.join('\n')}\n`, 'utf8');
console.log(`Wrote ${OUT}`);
console.log(`${ALL_PERMISSIONS.length} permissions, ${stageRows.length} actions, ${screens.length} screens across ${ROLES.length} roles.`);
