export type DayOfWeekName =
  | 'Sunday'
  | 'None'
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday';

export interface EmployeeProfile {
  userId: number;
  name: string;
  department: string;
  designation: string;
  shiftHours: number; // e.g., 8 or 7.25
  fixedSalaryCap: number; // Monthly cap in selected currency
  weeklyOffDay: DayOfWeekName; // 'Sunday' or 'None' => 1 weekly off; other day => 2 weekly offs (Sunday + selected day)
  bonus: number;
  fine: number;
  loan: number;
}

export interface RawPunch {
  id: string;
  userId: number;
  timestamp: string; // ISO local datetime "YYYY-MM-DDTHH:mm" or "YYYY-MM-DD HH:mm:ss"
  source: 'zkteco' | 'import' | 'manual';
}

export type DayOverrideMode =
  | 'NONE'
  | 'MANUAL_PUNCHES'
  | 'WFH'
  | 'PAID_LEAVE'
  | 'UNPAID_LEAVE';

export interface ManualAdjustment {
  userId: number;
  date: string; // YYYY-MM-DD
  mode: DayOverrideMode;
  punches: string[]; // ["09:00", "17:05", ...] up to 6 entries
  reason: string;
  updatedAt: string;
}

export interface OfficialHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
}

export interface PayrollPolicy {
  companyName: string;
  currencySymbol: string;
  breakDeductionEnabled: boolean;
  breakDeductionHours: number; // Default 0.5 (30 min) included inside 09:00–17:30 for 8-hour shift
  breakShiftThresholdHours: number; // Applies when employee shiftHours >= 8
  officeStartTime: string; // Fixed arrival HH:mm (default "09:00")
  officeEndTime: string; // Fixed departure HH:mm (default "17:30")
  strictOfficeWindow: boolean; // Enforce max 8h/day cap for 8h and 4h staff
  brandPrimaryColor?: string; // Hex accent color e.g. "#0F766E"
  brandSurfaceColor?: string; // Hex dark surface color e.g. "#0F172A"
  companyLogoDataUrl?: string; // Compact PNG data URL stored locally for header & PDFs
  logoExtractedColors?: string[]; // Palette swatches auto-picked from uploaded company logo
  deviceIp: string;
  devicePort: number;
}

export type DailyAttendanceStatus =
  | 'Present'
  | 'Present (Multiple Punches)'
  | 'Missing Out'
  | 'WFH'
  | 'Paid Leave'
  | 'Unpaid Leave'
  | 'Official Holiday'
  | 'Weekly Off'
  | 'Absent';

export interface ComputedDailyLog {
  date: string; // YYYY-MM-DD
  dayShort: string; // Mon, Tue, ...
  userId: number;
  employeeName: string;
  department: string;
  status: DailyAttendanceStatus;
  in1: string;
  out1: string;
  in2: string;
  out2: string;
  in3: string;
  out3: string;
  rawPunches: string[];
  machineHours: number;
  breakDeduction: number;
  holidayCreditHours: number;
  finalHours: number;
  isManualOverride: boolean;
  remarks: string;
}

export interface ComputedEmployeeReport {
  employee: EmployeeProfile;
  month: string; // YYYY-MM
  calendarDays: number;
  policyWeeklyOffs: 1 | 2;
  actualWeeklyOffDays: number;
  officialHolidayDays: number;
  workingDays: number;
  presentDays: number;
  multiplePunchDays: number;
  missingOutDays: number;
  wfhDays: number;
  paidLeaveDays: number;
  absentDays: number;
  effectiveShiftHours: number;
  allowedHours: number;
  totalMachineHours: number;
  totalBreakDeduction: number;
  totalHolidayCredit: number;
  finalWorkHours: number;
  attendancePct: number;
  hoursDiff: number;
  // 70 / 30 Salary Engine
  basicPool: number; // 70% of Fixed Salary Cap
  allowancePool: number; // 30% of Fixed Salary Cap
  hourlyRate: number;
  dailyAllowanceRate: number;
  payableAllowanceDays: number;
  earnedBasic: number;
  earnedAllowance: number;
  uncappedGross: number;
  grossSalary: number; // Capped at Fixed Salary Cap
  isCapped: boolean;
  bonus: number;
  fine: number;
  loan: number;
  netSalary: number;
  dailyLogs: ComputedDailyLog[];
}

export interface TMSStoreState {
  employees: EmployeeProfile[];
  punches: RawPunch[];
  adjustments: Record<string, ManualAdjustment>; // key: `${userId}_${YYYY-MM-DD}`
  holidays: OfficialHoliday[];
  policy: PayrollPolicy;
  selectedMonth: string; // YYYY-MM
  lastSyncAt: string | null;
}

export interface UserSettingsJsonExport {
  exportedAt: string;
  policy: PayrollPolicy;
  employees: EmployeeProfile[];
  adjustments: Record<string, ManualAdjustment>;
}
