/**
 * Master reference data: operations catalogue, SAP part catalogue, checklists,
 * technical inspection sheets, appointment slot rules.
 * All values are SAMPLE (BUILD_SPEC §19). Royal Enfield logos/artwork are not used.
 */
import type {
  ChecklistVersion,
  JobType,
  Operation,
  SapPart,
  SkillLevel,
  Specialisation,
} from './types.ts';

export interface ReModel {
  model: string;
  family: string;
  cc: number;
}

export const RE_MODELS: ReModel[] = [
  { model: 'Classic 350', family: 'Classic', cc: 349 },
  { model: 'Bullet 350', family: 'Bullet', cc: 349 },
  { model: 'Hunter 350', family: 'Hunter', cc: 349 },
  { model: 'Meteor 350', family: 'Meteor', cc: 349 },
  { model: 'Himalayan 450', family: 'Himalayan', cc: 452 },
  { model: 'Scram 440', family: 'Scram', cc: 443 },
  { model: 'Interceptor 650', family: 'Interceptor', cc: 648 },
  { model: 'Continental GT 650', family: 'GT', cc: 648 },
  { model: 'Super Meteor 650', family: 'Meteor', cc: 648 },
];

/** Model -> parts family used by the service-to-part resolver. */
export const MODEL_FAMILY: Record<string, 'J350' | 'H450' | 'T650'> = {
  'Classic 350': 'J350',
  'Bullet 350': 'J350',
  'Hunter 350': 'J350',
  'Meteor 350': 'J350',
  'Himalayan 450': 'H450',
  'Scram 440': 'H450',
  'Interceptor 650': 'T650',
  'Continental GT 650': 'T650',
  'Super Meteor 650': 'T650',
};

export const COLOURS = [
  'Halcyon Green',
  'Stealth Black',
  'Gunmetal Grey',
  'Canyon Red',
  'Marsh Grey',
  'Aurora Blue',
  'Celestial Blue',
  'Dapper White',
];

/** Operation catalogue — 25 operations (BUILD_SPEC §19 asks for 20+). */
export const OPERATIONS: Operation[] = [
  { id: 'op-initial-diag', code: 'DIAG-01', description: 'Vehicle diagnosis and digital inspection', specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 30, labourRate: 35000 },
  { id: 'op-oil-change', code: 'LUB-01', description: 'Engine oil and filter change', specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 25, labourRate: 45000 },
  { id: 'op-air-filter', code: 'LUB-02', description: 'Air filter clean or replace', specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 15, labourRate: 30000 },
  { id: 'op-chain-adjust', code: 'DRV-01', description: 'Drive chain inspect, lube and adjust', specialisation: 'TRANSMISSION', minimumLevel: 'BASIC', frtMinutes: 20, labourRate: 35000 },
  { id: 'op-brake-pad-front', code: 'BRK-01', description: 'Front brake pad replacement', specialisation: 'BRAKES', minimumLevel: 'EXPERT', frtMinutes: 40, labourRate: 60000, bayCapability: 'GENERAL' },
  { id: 'op-brake-pad-rear', code: 'BRK-02', description: 'Rear brake pad replacement', specialisation: 'BRAKES', minimumLevel: 'EXPERT', frtMinutes: 35, labourRate: 55000 },
  { id: 'op-brake-fluid', code: 'BRK-03', description: 'Brake fluid flush and bleed', specialisation: 'BRAKES', minimumLevel: 'EXPERT', frtMinutes: 45, labourRate: 65000 },
  { id: 'op-clutch-plate', code: 'TRN-01', description: 'Clutch plate and pressure plate replacement', specialisation: 'TRANSMISSION', minimumLevel: 'MASTER', frtMinutes: 150, labourRate: 180000, bayCapability: 'HEAVY' },
  { id: 'op-valve-clearance', code: 'ENG-01', description: 'Valve clearance inspection and adjustment', specialisation: 'ENGINE', minimumLevel: 'MASTER', frtMinutes: 120, labourRate: 150000, bayCapability: 'HEAVY' },
  { id: 'op-engine-tune', code: 'ENG-02', description: 'Engine tune-up, idle and CO setting', specialisation: 'ENGINE', minimumLevel: 'EXPERT', frtMinutes: 60, labourRate: 85000 },
  { id: 'op-battery-check', code: 'ELE-01', description: 'Battery load test and terminal service', specialisation: 'ELECTRICAL', minimumLevel: 'BASIC', frtMinutes: 20, labourRate: 30000 },
  { id: 'op-regulator-replace', code: 'ELE-02', description: 'Regulator rectifier replacement', specialisation: 'ELECTRICAL', minimumLevel: 'MASTER', frtMinutes: 90, labourRate: 120000, bayCapability: 'ELECTRICAL' },
  { id: 'op-wiring-diag', code: 'ELE-03', description: 'Electrical fault diagnosis (charging / starting)', specialisation: 'ELECTRICAL', minimumLevel: 'EXPERT', frtMinutes: 75, labourRate: 95000, bayCapability: 'ELECTRICAL' },
  { id: 'op-fork-oil', code: 'SUS-01', description: 'Front fork oil replacement', specialisation: 'SUSPENSION', minimumLevel: 'EXPERT', frtMinutes: 70, labourRate: 90000 },
  { id: 'op-fork-seal', code: 'SUS-02', description: 'Front fork seal replacement', specialisation: 'SUSPENSION', minimumLevel: 'MASTER', frtMinutes: 110, labourRate: 140000, bayCapability: 'HEAVY' },
  { id: 'op-rear-shock', code: 'SUS-03', description: 'Rear shock absorber replacement', specialisation: 'SUSPENSION', minimumLevel: 'EXPERT', frtMinutes: 55, labourRate: 75000 },
  { id: 'op-tyre-front', code: 'TYR-01', description: 'Front tyre replacement and balancing', specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 40, labourRate: 50000 },
  { id: 'op-tyre-rear', code: 'TYR-02', description: 'Rear tyre replacement and balancing', specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 45, labourRate: 55000 },
  { id: 'op-wheel-bearing', code: 'TYR-03', description: 'Wheel bearing replacement', specialisation: 'GENERAL', minimumLevel: 'EXPERT', frtMinutes: 50, labourRate: 60000 },
  { id: 'op-coolant', code: 'ENG-03', description: 'Coolant drain, flush and refill', specialisation: 'ENGINE', minimumLevel: 'EXPERT', frtMinutes: 40, labourRate: 55000 },
  { id: 'op-throttle-body', code: 'ENG-04', description: 'Throttle body clean and calibration', specialisation: 'ENGINE', minimumLevel: 'EXPERT', frtMinutes: 65, labourRate: 95000 },
  { id: 'op-chain-sprocket-kit', code: 'DRV-02', description: 'Chain and sprocket kit replacement', specialisation: 'TRANSMISSION', minimumLevel: 'EXPERT', frtMinutes: 80, labourRate: 105000 },
  { id: 'op-abs-bleed', code: 'BRK-04', description: 'ABS module bleed and calibration', specialisation: 'BRAKES', minimumLevel: 'MASTER', frtMinutes: 70, labourRate: 110000, bayCapability: 'ELECTRICAL' },
  { id: 'op-swingarm-bush', code: 'SUS-04', description: 'Swingarm bush and linkage service', specialisation: 'SUSPENSION', minimumLevel: 'EXPERT', frtMinutes: 85, labourRate: 100000, bayCapability: 'HEAVY' },
  { id: 'op-pdi-check', code: 'GEN-01', description: 'Pre-delivery inspection and road test', specialisation: 'GENERAL', minimumLevel: 'BASIC', frtMinutes: 30, labourRate: 40000 },
];

export const OPERATION_BY_ID = new Map(OPERATIONS.map((o) => [o.id, o]));

/**
 * Standard FRT bundles per job type — which operations a job normally carries.
 * Bundles stay within one or two trades so a single primary technician can own
 * the job (BUILD_SPEC §9.1 requires every required specialisation).
 */
export const JOB_TYPE_OPERATIONS: Record<JobType, string[]> = {
  // Every job starts with the timed diagnosis, so the technician always has a
  // clock for the time spent finding the fault and that time stays billable
  // even when the customer declines the repairs it uncovers.
  SCHEDULED: ['op-initial-diag', 'op-oil-change', 'op-air-filter', 'op-chain-adjust', 'op-battery-check'],
  REPAIR: ['op-initial-diag', 'op-brake-pad-front', 'op-brake-fluid', 'op-engine-tune'],
  BREAKDOWN: ['op-initial-diag', 'op-wiring-diag', 'op-battery-check', 'op-engine-tune'],
};

/**
 * The diagnosis operation is timed and chargeable. When every repair the
 * customer was quoted is declined, this line stays on the estimate (CSV row 56).
 */
export const DIAGNOSIS_OPERATION_ID = 'op-initial-diag';

/** Job types that always carry the timed diagnosis operation. */
export const DIAGNOSIS_JOB_TYPES: JobType[] = ['REPAIR', 'BREAKDOWN'];

/** Minimum skill level required by job type/complexity (BUILD_SPEC §8, [SAMPLE]). */
export const JOB_TYPE_BASE_LEVEL: Record<JobType, SkillLevel> = {
  SCHEDULED: 'BASIC',
  REPAIR: 'EXPERT',
  BREAKDOWN: 'MASTER',
};

export const JOB_TYPE_DEFAULT_PRIORITY: Record<JobType, 'HIGH' | 'MEDIUM' | 'LOW'> = {
  BREAKDOWN: 'HIGH',
  REPAIR: 'MEDIUM',
  SCHEDULED: 'LOW',
};

/** Wash rules (BUILD_SPEC §7). */
export const WASH_RULES: Record<JobType, { preWash: boolean; postWash: boolean }> = {
  SCHEDULED: { preWash: true, postWash: true },
  REPAIR: { preWash: false, postWash: true },
  BREAKDOWN: { preWash: false, postWash: false },
};

/** Complaint categories that require a mandatory test ride (BUILD_SPEC §12). */
export const MANDATORY_TEST_RIDE_COMPLAINTS = ['Brakes', 'Engine'];
export const MANDATORY_TEST_RIDE_JOB_TYPES: JobType[] = ['BREAKDOWN'];

export const COMPLAINT_CATEGORIES = [
  'Engine',
  'Brakes',
  'Electricals',
  'Suspension',
  'Transmission',
  'Noise & Vibration',
  'Starting Trouble',
  'Mileage',
  'General Service',
  'Body & Paint',
];

// ---------------------------------------------------------------------------
// Technical inspection sheet (AUD-4.1)
// ---------------------------------------------------------------------------

export interface InspectionTemplateItem {
  id: string;
  group: string;
  label: string;
  lmsLink?: string;
}

export const TECHNICAL_INSPECTION_TEMPLATE: InspectionTemplateItem[] = [
  { id: 'ti-01', group: 'Brakes', label: 'Front brake pad thickness' },
  { id: 'ti-02', group: 'Brakes', label: 'Rear brake shoe/pad wear' },
  { id: 'ti-03', group: 'Brakes', label: 'Brake lever and pedal free play' },
  { id: 'ti-04', group: 'Brakes', label: 'Brake fluid level and colour' },
  { id: 'ti-05', group: 'Chain & Sprocket', label: 'Chain slack and lubrication' },
  { id: 'ti-06', group: 'Chain & Sprocket', label: 'Sprocket tooth wear' },
  { id: 'ti-07', group: 'Chain & Sprocket', label: 'Chain adjuster and axle nuts' },
  { id: 'ti-08', group: 'Electricals', label: 'Battery voltage and terminals' },
  { id: 'ti-09', group: 'Electricals', label: 'Charging system output', lmsLink: 'LMS-EL-014' },
  { id: 'ti-10', group: 'Electricals', label: 'Headlamp, indicators and horn' },
  { id: 'ti-11', group: 'Tyres', label: 'Front tyre tread depth' },
  { id: 'ti-12', group: 'Tyres', label: 'Rear tyre tread depth' },
  { id: 'ti-13', group: 'Tyres', label: 'Tyre pressure (spec)' },
  { id: 'ti-14', group: 'Engine & Fluids', label: 'Engine oil level and condition' },
  { id: 'ti-15', group: 'Engine & Fluids', label: 'Oil and coolant leaks', lmsLink: 'LMS-EN-002' },
  { id: 'ti-16', group: 'Engine & Fluids', label: 'Air filter condition' },
  { id: 'ti-17', group: 'Engine & Fluids', label: 'Valve train noise', lmsLink: 'LMS-EN-031' },
  { id: 'ti-18', group: 'Suspension', label: 'Front fork travel and leaks' },
  { id: 'ti-19', group: 'Suspension', label: 'Rear shock condition' },
  { id: 'ti-20', group: 'Suspension', label: 'Steering head play' },
  { id: 'ti-21', group: 'General', label: 'Clutch operation and free play' },
  { id: 'ti-22', group: 'General', label: 'Gear shift operation' },
  { id: 'ti-23', group: 'General', label: 'Mirrors, stand and fittings' },
  { id: 'ti-24', group: 'General', label: 'Warning lamps and cluster' },
];

// ---------------------------------------------------------------------------
// FQI checklists (BUILD_SPEC §12) — sample items only
// ---------------------------------------------------------------------------

const COMMON_FQI_ITEMS = [
  { id: 'fqi-road-test', label: 'Road test completed with no abnormal noise or vibration', group: 'Ride Quality', requiresRemarkOnFail: true },
  { id: 'fqi-brakes', label: 'Brakes operate firmly and return correctly', group: 'Safety', requiresRemarkOnFail: true },
  { id: 'fqi-lights', label: 'All lamps, indicators and horn work', group: 'Electrical', requiresRemarkOnFail: false },
  { id: 'fqi-leaks', label: 'No oil, coolant or fuel leaks visible', group: 'Engine', requiresRemarkOnFail: true },
  { id: 'fqi-fasteners', label: 'All fasteners torqued and marked', group: 'Assembly', requiresRemarkOnFail: false },
  { id: 'fqi-controls', label: 'Clutch, throttle and gear shift operate smoothly', group: 'Ride Quality', requiresRemarkOnFail: true },
  { id: 'fqi-tyre-pressure', label: 'Tyre pressure set to specification', group: 'Safety', requiresRemarkOnFail: false },
  { id: 'fqi-cleanliness', label: 'Vehicle delivered clean and polished', group: 'Presentation', requiresRemarkOnFail: false },
  { id: 'fqi-tools', label: 'No tools, rags or foreign material left on vehicle', group: 'Presentation', requiresRemarkOnFail: false },
  { id: 'fqi-documents', label: 'Job card quantities matched to parts issued', group: 'Documentation', requiresRemarkOnFail: true },
];

export const CHECKLIST_VERSIONS: ChecklistVersion[] = [
  {
    id: 'cl-v1-any',
    name: 'Standard FQI (all models)',
    jobType: 'ANY',
    model: 'ANY',
    version: 1,
    items: COMMON_FQI_ITEMS,
  },
  {
    id: 'cl-v1-650',
    name: 'Twin-cylinder 650 FQI',
    jobType: 'ANY',
    model: 'Interceptor 650',
    version: 1,
    items: [
      ...COMMON_FQI_ITEMS,
      { id: 'fqi-650-balance', label: 'Throttle body balance verified', group: 'Engine', requiresRemarkOnFail: true },
      { id: 'fqi-650-heat', label: 'Exhaust and heat shield fittings secure', group: 'Assembly', requiresRemarkOnFail: false },
    ],
  },
  {
    id: 'cl-v1-breakdown',
    name: 'Breakdown Recovery FQI',
    jobType: 'BREAKDOWN',
    model: 'ANY',
    version: 1,
    items: [
      ...COMMON_FQI_ITEMS,
      { id: 'fqi-bd-charging', label: 'Charging system output measured and in range', group: 'Electrical', requiresRemarkOnFail: true },
      { id: 'fqi-bd-restart', label: 'Three consecutive cold starts successful', group: 'Engine', requiresRemarkOnFail: true },
    ],
  },
];

// ---------------------------------------------------------------------------
// SAP part catalogue (AUD-5.1) — 44 parts with Zone/Rack/Bin
// ---------------------------------------------------------------------------

function part(
  partNumber: string,
  description: string,
  compatibility: string[],
  rupees: number,
  stockQty: number,
  minStockLevel: number,
  zoneCode: string,
  rackCode: string,
  binCode: string,
  supplier: string,
): SapPart {
  return {
    partNumber,
    description,
    compatibility,
    unitPricePaise: rupees * 100,
    stockQty,
    reservedQty: 0,
    minStockLevel,
    reorderQty: Math.max(minStockLevel * 2, 6),
    zoneCode,
    rackCode,
    binCode,
    supplier,
  };
}

const J350 = ['Classic 350', 'Bullet 350', 'Hunter 350', 'Meteor 350'];
const H450 = ['Himalayan 450', 'Scram 440'];
const T650 = ['Interceptor 650', 'Continental GT 650', 'Super Meteor 650'];

export const SAP_PARTS: SapPart[] = [
  part('RE-571042/A', 'Engine oil filter element', J350, 285, 48, 12, 'A', 'R01', 'B03', 'RE Genuine Parts — Chennai'),
  part('RE-574010/A', 'Air filter element', J350, 645, 26, 8, 'A', 'R01', 'B05', 'RE Genuine Parts — Chennai'),
  part('RE-1050001', 'Semi-synthetic engine oil 15W-50 (1L)', [...J350, ...T650], 780, 120, 30, 'A', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-1100002', 'Fully synthetic engine oil 10W-50 (1L)', [...H450, ...T650], 1180, 34, 20, 'A', 'R02', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-572015/B', 'Front brake pad set', J350, 1240, 14, 6, 'B', 'R01', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-572026/B', 'Rear brake pad set', J350, 980, 5, 6, 'B', 'R01', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-572301/C', 'Front brake pad set (twin disc)', T650, 1980, 9, 4, 'B', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-572310/C', 'Rear brake pad set (twin)', T650, 1620, 7, 4, 'B', 'R02', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-573000/F', 'Front brake pad set (Himalayan)', H450, 1560, 11, 5, 'B', 'R03', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-574500/B', 'Brake fluid DOT 4 (500ml)', [...J350, ...H450, ...T650], 420, 40, 15, 'B', 'R03', 'B04', 'RE Genuine Parts — Chennai'),
  part('RE-571180/D', 'Drive chain and sprocket kit', J350, 3480, 6, 4, 'C', 'R01', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-571190/D', 'Drive chain and sprocket kit (650)', T650, 4680, 3, 3, 'C', 'R01', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-571200/A', 'Chain lubricant spray (400ml)', [...J350, ...H450, ...T650], 460, 32, 10, 'C', 'R01', 'B05', 'RE Genuine Parts — Chennai'),
  part('RE-574120/G', 'Clutch plate set', J350, 2860, 8, 4, 'C', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-574130/G', 'Clutch pressure plate', J350, 1980, 5, 3, 'C', 'R02', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-574140/G', 'Clutch plate set (650)', T650, 4260, 4, 3, 'C', 'R02', 'B03', 'RE Genuine Parts — Chennai'),
  part('RE-575010/C', 'Front fork seal kit', J350, 890, 10, 4, 'D', 'R01', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-575020/C', 'Front fork oil (1L)', [...J350, ...H450, ...T650], 720, 22, 8, 'D', 'R01', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-575030/E', 'Rear shock absorber pair', J350, 5680, 4, 2, 'D', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-575040/E', 'Swingarm bush kit', J350, 1240, 6, 3, 'D', 'R02', 'B04', 'RE Genuine Parts — Chennai'),
  part('RE-576010/B', 'Regulator rectifier', J350, 3240, 5, 3, 'E', 'R01', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-576020/B', 'Regulator rectifier (Himalayan)', H450, 4180, 2, 3, 'E', 'R01', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-576030/A', 'Battery 12V 8Ah (MF)', J350, 4260, 9, 4, 'E', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-576040/A', 'Battery 12V 12Ah (MF)', [...H450, ...T650], 5680, 6, 3, 'E', 'R02', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-576050/C', 'Spark plug (twin pack)', [...J350, ...H450], 560, 36, 12, 'E', 'R03', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-576060/C', 'Spark plug set (650)', T650, 1480, 18, 8, 'E', 'R03', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-576070/D', 'Starter relay', J350, 1420, 7, 3, 'E', 'R03', 'B03', 'RE Genuine Parts — Chennai'),
  part('RE-577010/A', 'Front tyre 100/90-19 (tubeless)', J350, 6480, 8, 4, 'F', 'R01', 'B01', 'MRF — Chennai'),
  part('RE-577020/A', 'Rear tyre 140/70-17 (tubeless)', J350, 8240, 7, 4, 'F', 'R01', 'B02', 'MRF — Chennai'),
  part('RE-577030/B', 'Front tyre 110/70-17 (650)', T650, 9860, 4, 3, 'F', 'R02', 'B01', 'MRF — Chennai'),
  part('RE-577040/B', 'Rear tyre 160/60-17 (650)', T650, 12480, 3, 3, 'F', 'R02', 'B02', 'MRF — Chennai'),
  part('RE-577050/C', 'Wheel bearing kit (front)', [...J350, ...T650], 1180, 12, 5, 'F', 'R03', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-578010/A', 'Coolant premix (1L)', H450, 640, 16, 6, 'A', 'R03', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-578020/A', 'Engine gasket kit', J350, 2180, 5, 3, 'G', 'R01', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-578030/B', 'Valve shim kit', J350, 3240, 3, 2, 'G', 'R01', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-578040/B', 'Throttle body assembly', H450, 12400, 2, 2, 'G', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-579010/A', 'Mirror pair (black)', [...J350, ...T650], 1240, 14, 6, 'H', 'R01', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-579020/A', 'Indicator bulb set', [...J350, ...H450, ...T650], 280, 40, 12, 'H', 'R01', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-579030/B', 'Front mudguard (Halcyon Green)', ['Classic 350'], 3480, 2, 2, 'H', 'R02', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-579040/B', 'Side panel (Stealth Black)', J350, 2860, 3, 2, 'H', 'R02', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-579050/C', 'Grab rail (chrome)', ['Classic 350', 'Bullet 350'], 1680, 5, 3, 'H', 'R03', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-579060/C', 'Rider seat assembly', J350, 5460, 3, 2, 'H', 'R03', 'B02', 'RE Genuine Parts — Chennai'),
  part('RE-579070/D', 'ABS sensor (front wheel)', [...J350, ...T650], 2640, 4, 3, 'E', 'R04', 'B01', 'RE Genuine Parts — Chennai'),
  part('RE-579080/D', 'Clutch cable', J350, 340, 24, 8, 'C', 'R03', 'B01', 'RE Genuine Parts — Chennai'),
];

export const PART_BY_NUMBER = new Map(SAP_PARTS.map((p) => [p.partNumber, p]));

/** Parts commonly requested together with an operation. */
export const OPERATION_PART_MAP: Record<string, string[]> = {
  'op-initial-diag': [],
  'op-oil-change': ['RE-571042/A', 'RE-1050001'],
  'op-air-filter': ['RE-574010/A'],
  'op-chain-adjust': ['RE-571200/A'],
  'op-brake-pad-front': ['RE-572015/B'],
  'op-brake-pad-rear': ['RE-572026/B'],
  'op-brake-fluid': ['RE-574500/B'],
  'op-clutch-plate': ['RE-574120/G', 'RE-574130/G'],
  'op-valve-clearance': ['RE-578030/B', 'RE-578020/A'],
  'op-engine-tune': ['RE-576050/C', 'RE-574010/A'],
  'op-battery-check': ['RE-576030/A'],
  'op-regulator-replace': ['RE-576010/B'],
  'op-wiring-diag': ['RE-576070/D'],
  'op-fork-oil': ['RE-575020/C'],
  'op-fork-seal': ['RE-575010/C', 'RE-575020/C'],
  'op-rear-shock': ['RE-575030/E'],
  'op-tyre-front': ['RE-577010/A'],
  'op-tyre-rear': ['RE-577020/A'],
  'op-wheel-bearing': ['RE-577050/C'],
  'op-coolant': ['RE-578010/A'],
  'op-throttle-body': ['RE-578040/B'],
  'op-chain-sprocket-kit': ['RE-571180/D'],
  'op-abs-bleed': ['RE-579070/D', 'RE-574500/B'],
  'op-swingarm-bush': ['RE-575040/E'],
  'op-pdi-check': [],
};

/**
 * Model-specific part overrides. A 650 or a Himalayan shares the operation but
 * not the part number, so the resolver checks this table before OPERATION_PART_MAP.
 */
export const OPERATION_MODEL_PART_MAP: Record<string, Record<string, string[]>> = {
  'op-oil-change': { T650: ['RE-571042/A', 'RE-1100002'], H450: ['RE-571042/A', 'RE-1100002'] },
  'op-brake-pad-front': { T650: ['RE-572301/C'], H450: ['RE-573000/F'] },
  'op-brake-pad-rear': { T650: ['RE-572310/C'] },
  'op-chain-sprocket-kit': { T650: ['RE-571190/D'] },
  'op-clutch-plate': { T650: ['RE-574140/G'] },
  'op-engine-tune': { T650: ['RE-576060/C', 'RE-574010/A'] },
  'op-coolant': { H450: ['RE-578010/A'] },
  'op-tyre-front': { T650: ['RE-577030/B'] },
  'op-tyre-rear': { T650: ['RE-577040/B'] },
};

/** Resolves the parts for an operation, honouring the model when one is supplied. */
export function partsForOperation(operationId: string, model?: string): string[] {
  const family = model ? MODEL_FAMILY[model] : undefined;
  const overrides = family ? OPERATION_MODEL_PART_MAP[operationId]?.[family] : undefined;
  return overrides ?? OPERATION_PART_MAP[operationId] ?? [];
}

// ---------------------------------------------------------------------------
// Mileage and seasonal recommendations (CSV rows 76-77)
// ---------------------------------------------------------------------------

export interface ServicePackage {
  id: string;
  name: string;
  /** Lowest odometer reading (km) where this package applies. */
  fromKm: number;
  /** Highest odometer reading (km) where this package applies, inclusive. */
  toKm: number;
  operationIds: string[];
  note: string;
}

/** Periodic maintenance packages keyed by odometer band. All values are [SAMPLE]. */
export const MILEAGE_SERVICE_PACKAGES: ServicePackage[] = [
  {
    id: 'pkg-first-free',
    name: 'First service (free)',
    fromKm: 400,
    toKm: 750,
    operationIds: ['op-oil-change', 'op-chain-adjust', 'op-battery-check', 'op-pdi-check'],
    note: 'Complimentary first service inside the running-in window',
  },
  {
    id: 'pkg-5000',
    name: '5,000 km service',
    fromKm: 4000,
    toKm: 6000,
    operationIds: ['op-oil-change', 'op-air-filter', 'op-chain-adjust', 'op-brake-fluid'],
    note: 'Oil and filter, air filter clean, chain adjustment, brake fluid check',
  },
  {
    id: 'pkg-10000',
    name: '10,000 km service',
    fromKm: 9000,
    toKm: 11000,
    operationIds: ['op-oil-change', 'op-air-filter', 'op-chain-adjust', 'op-valve-clearance', 'op-brake-pad-front'],
    note: 'Valve clearance inspection added, brake pads measured',
  },
  {
    id: 'pkg-15000',
    name: '15,000 km service',
    fromKm: 14000,
    toKm: 16000,
    operationIds: ['op-oil-change', 'op-air-filter', 'op-chain-sprocket-kit', 'op-brake-fluid', 'op-fork-oil'],
    note: 'Chain and sprocket kit, fork oil, brake fluid flush',
  },
  {
    id: 'pkg-20000',
    name: '20,000 km service',
    fromKm: 19000,
    toKm: 21000,
    operationIds: ['op-oil-change', 'op-valve-clearance', 'op-fork-seal', 'op-rear-shock', 'op-wheel-bearing'],
    note: 'Suspension refresh and wheel bearing inspection',
  },
  {
    id: 'pkg-30000',
    name: '30,000 km major service',
    fromKm: 28000,
    toKm: 33000,
    operationIds: ['op-oil-change', 'op-valve-clearance', 'op-clutch-plate', 'op-throttle-body', 'op-swingarm-bush'],
    note: 'Major service: clutch, throttle body and swingarm linkage',
  },
];

export interface SeasonalRecommendation {
  id: string;
  name: string;
  months: number[];
  operationIds: string[];
  note: string;
}

/** Seasonal care recommendations. Months are 1-12 in the centre's local calendar. */
export const SEASONAL_RECOMMENDATIONS: SeasonalRecommendation[] = [
  {
    id: 'season-monsoon',
    name: 'Monsoon protection',
    months: [6, 7, 8, 9],
    operationIds: ['op-brake-fluid', 'op-chain-adjust', 'op-wiring-diag'],
    note: 'Brake fluid moisture check, chain lubrication and electrical connector inspection',
  },
  {
    id: 'season-summer',
    name: 'Summer highway preparation',
    months: [3, 4, 5],
    operationIds: ['op-coolant', 'op-engine-tune', 'op-tyre-front', 'op-tyre-rear'],
    note: 'Coolant flush, tune-up and tyre condition ahead of long rides',
  },
  {
    id: 'season-winter',
    name: 'Winter battery and cold start',
    months: [11, 12, 1, 2],
    operationIds: ['op-battery-check', 'op-wiring-diag', 'op-oil-change'],
    note: 'Battery load test, charging system check and thinner-grade oil',
  },
];

/** The package suggested for a given odometer reading, if any. */
export function mileagePackageFor(odometerKm: number | null | undefined): ServicePackage | null {
  if (odometerKm == null || odometerKm <= 0) return null;
  return MILEAGE_SERVICE_PACKAGES.find((p) => odometerKm >= p.fromKm && odometerKm <= p.toKm) ?? null;
}

/** Seasonal packages that apply to a month (1-12). */
export function seasonalRecommendationsFor(month: number): SeasonalRecommendation[] {
  return SEASONAL_RECOMMENDATIONS.filter((s) => s.months.includes(month));
}

/** Specialisation mix used when generating technicians. */
export const SPECIALISATION_POOL: Specialisation[] = [
  'ENGINE',
  'ELECTRICAL',
  'BRAKES',
  'SUSPENSION',
  'TRANSMISSION',
  'GENERAL',
];
