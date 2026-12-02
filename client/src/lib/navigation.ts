/** Navigation model per role (BUILD_SPEC §4, PRD §3). */
import type { Role } from '@workshop/shared';

export type ScreenId =
  | 'board'
  | 'gate'
  | 'appointments'
  | 'sc'
  | 'technician'
  | 'floor'
  | 'parts'
  | 'wash'
  | 'fqi'
  | 'delivery'
  | 'manager'
  | 'reports'
  | 'admin';

export interface NavEntry {
  id: ScreenId;
  label: string;
  group: string;
}

const ENTRIES: Record<ScreenId, NavEntry> = {
  board: { id: 'board', label: 'Live board', group: 'Overview' },
  gate: { id: 'gate', label: 'Gate & inward', group: 'Intake' },
  appointments: { id: 'appointments', label: 'Appointments', group: 'Intake' },
  sc: { id: 'sc', label: 'My jobs', group: 'Reception' },
  technician: { id: 'technician', label: 'My work', group: 'Workshop' },
  floor: { id: 'floor', label: 'Floor & bays', group: 'Workshop' },
  parts: { id: 'parts', label: 'Spare parts', group: 'Workshop' },
  wash: { id: 'wash', label: 'Washing', group: 'Quality' },
  fqi: { id: 'fqi', label: 'Quality control', group: 'Quality' },
  delivery: { id: 'delivery', label: 'Payment & handover', group: 'Quality' },
  manager: { id: 'manager', label: 'Workshop control', group: 'Management' },
  reports: { id: 'reports', label: 'Reports', group: 'Management' },
  admin: { id: 'admin', label: 'Integrations', group: 'Management' },
};

const BY_ROLE: Record<Role, ScreenId[]> = {
  SECURITY: ['board', 'gate', 'delivery'],
  SC: ['board', 'sc', 'appointments', 'delivery'],
  TECHNICIAN: ['technician', 'board'],
  FLOOR_MANAGER: ['board', 'floor', 'parts', 'appointments'],
  PARTS_MANAGER: ['parts', 'board'],
  WASHING_SUPERVISOR: ['wash', 'board'],
  FQI_INSPECTOR: ['fqi', 'board'],
  WORKS_MANAGER: ['board', 'manager', 'reports', 'floor', 'admin', 'delivery'],
  PLATFORM_ADMIN: ['admin', 'board', 'manager', 'reports'],
};

export function navForRole(role: Role): NavEntry[] {
  return BY_ROLE[role].map((id) => ENTRIES[id]);
}

export function defaultScreen(role: Role): ScreenId {
  return BY_ROLE[role][0] ?? 'board';
}

export const ALL_SCREENS = ENTRIES;
