import type {
  EmployeeProfile,
  ManualAdjustment,
  OfficialHoliday,
  PayrollPolicy,
  RawPunch,
  TMSStoreState,
} from '../types';
import { getMonthCalendarDates } from '../engine/payrollEngine';

const STORAGE_KEY = 'tms_ultimate_store_v1';

export function getCurrentMonthYYYYMM(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export const DEFAULT_POLICY: PayrollPolicy = {
  companyName: 'TMS Ultimate Operations',
  currencySymbol: 'PKR',
  breakDeductionEnabled: true,
  breakDeductionHours: 0.5, // 30-min break included inside 09:00–17:30 (8.5h window => 8.0h net)
  breakShiftThresholdHours: 8,
  officeStartTime: '09:00',
  officeEndTime: '17:30',
  strictOfficeWindow: true,
  brandPrimaryColor: '#0F766E',
  brandSurfaceColor: '#0F172A',
  deviceIp: '192.168.0.194',
  devicePort: 4370,
};

export function createSampleDataset(month: string): TMSStoreState {
  const year = month.split('-')[0] || '2026';

  const employees: EmployeeProfile[] = [
    {
      userId: 1,
      name: 'Hassan Abbas',
      department: 'Engineering',
      designation: 'Lead Systems Engineer',
      shiftHours: 8,
      fixedSalaryCap: 160000,
      weeklyOffDay: 'Saturday', // 2 Weekly Offs (Sun + Sat)
      bonus: 10000,
      fine: 0,
      loan: 5000,
    },
    {
      userId: 2,
      name: 'Ayesha Siddiqui',
      department: 'Finance',
      designation: 'Payroll Manager',
      shiftHours: 8,
      fixedSalaryCap: 125000,
      weeklyOffDay: 'Sunday', // 1 Weekly Off (Sun)
      bonus: 5000,
      fine: 0,
      loan: 0,
    },
    {
      userId: 3,
      name: 'Bilal Mahmood',
      department: 'Operations',
      designation: 'Shift Supervisor',
      shiftHours: 8,
      fixedSalaryCap: 85000,
      weeklyOffDay: 'Sunday',
      bonus: 3500,
      fine: 1000,
      loan: 4000,
    },
    {
      userId: 4,
      name: 'Zainab Tariq',
      department: 'Human Resources',
      designation: 'HR Executive',
      shiftHours: 7.25,
      fixedSalaryCap: 92000,
      weeklyOffDay: 'Saturday',
      bonus: 2500,
      fine: 0,
      loan: 0,
    },
    {
      userId: 5,
      name: 'Usman Farooq',
      department: 'Engineering',
      designation: 'QA Automation Engineer',
      shiftHours: 8,
      fixedSalaryCap: 110000,
      weeklyOffDay: 'Saturday',
      bonus: 0,
      fine: 1500,
      loan: 6000,
    },
    {
      userId: 6,
      name: 'Sanaullah Khan',
      department: 'Logistics',
      designation: 'Part-Time Coordinator',
      shiftHours: 4,
      fixedSalaryCap: 45000,
      weeklyOffDay: 'None', // 1 Weekly Off (Sun only)
      bonus: 2000,
      fine: 0,
      loan: 2500,
    },
    {
      userId: 10,
      name: 'Mariam Qureshi',
      department: 'Design',
      designation: 'Product Designer',
      shiftHours: 8,
      fixedSalaryCap: 118000,
      weeklyOffDay: 'Saturday',
      bonus: 4000,
      fine: 0,
      loan: 0,
    },
  ];

  const holidays: OfficialHoliday[] = [
    { id: 'hol_1', date: `${year}-03-23`, name: 'Pakistan Day' },
    { id: 'hol_2', date: `${year}-05-01`, name: 'Labour Day' },
    { id: 'hol_3', date: `${year}-08-14`, name: 'Independence Day' },
    { id: 'hol_4', date: `${year}-11-09`, name: 'Iqbal Day' },
    { id: 'hol_5', date: `${year}-12-25`, name: 'Quaid-e-Azam Day' },
  ];

  const calendarDates = getMonthCalendarDates(month);
  // Ensure there is at least one official holiday inside the selected month for demonstration
  const hasMonthHoliday = holidays.some((h) => h.date.startsWith(month));
  if (!hasMonthHoliday && calendarDates.length >= 14) {
    const weekday = calendarDates.find((d, i) => i >= 10 && d.dayOfWeek !== 0 && d.dayOfWeek !== 6);
    if (weekday) {
      holidays.push({
        id: `hol_month_${weekday.date}`,
        date: weekday.date,
        name: 'Company Official Holiday',
      });
    }
  }

  const holidaySet = new Set(holidays.map((h) => h.date));
  const punches: RawPunch[] = [];
  const adjustments: Record<string, ManualAdjustment> = {};

  let punchSeq = 1;
  const addPunch = (userId: number, date: string, hhmm: string) => {
    punches.push({
      id: `zk_${punchSeq++}`,
      userId,
      timestamp: `${date}T${hhmm}`,
      source: 'zkteco',
    });
  };

  for (const emp of employees) {
    let workingDayIdx = 0;

    for (const dayInfo of calendarDates) {
      const isWeeklyOff =
        dayInfo.dayOfWeek === 0 ||
        (emp.weeklyOffDay !== 'Sunday' &&
          emp.weeklyOffDay !== 'None' &&
          dayInfo.dayName === emp.weeklyOffDay);

      if (isWeeklyOff || holidaySet.has(dayInfo.date)) {
        continue;
      }

      workingDayIdx += 1;

      // Deterministic realistic scenarios across employees
      // 1) Missing check-out cases so HR can see non-blocking Missing Out review flow
      if (
        (emp.userId === 3 && workingDayIdx === 4) ||
        (emp.userId === 5 && workingDayIdx === 6) ||
        (emp.userId === 10 && workingDayIdx === 9)
      ) {
        addPunch(emp.userId, dayInfo.date, '09:07');
        continue;
      }

      // 2) WFH & Paid Leave manual adjustments
      if (emp.userId === 1 && workingDayIdx === 5) {
        adjustments[`${emp.userId}_${dayInfo.date}`] = {
          userId: emp.userId,
          date: dayInfo.date,
          mode: 'WFH',
          punches: [],
          reason: 'Remote server deployment',
          updatedAt: new Date().toISOString(),
        };
        continue;
      }

      if (emp.userId === 4 && workingDayIdx === 7) {
        adjustments[`${emp.userId}_${dayInfo.date}`] = {
          userId: emp.userId,
          date: dayInfo.date,
          mode: 'PAID_LEAVE',
          punches: [],
          reason: 'Medical appointment (Approved)',
          updatedAt: new Date().toISOString(),
        };
        continue;
      }

      // 3) Occasional genuine absence
      if ((emp.userId === 5 && workingDayIdx === 11) || (emp.userId === 6 && workingDayIdx === 8)) {
        continue;
      }

      // 4) Multiple punches (Lunch break out/in -> In1, Out1, In2, Out2, and occasional 3rd pair)
      if (
        (emp.userId === 1 && workingDayIdx % 4 === 0) ||
        (emp.userId === 2 && workingDayIdx % 5 === 0) ||
        (emp.userId === 3 && workingDayIdx % 6 === 0)
      ) {
        addPunch(emp.userId, dayInfo.date, '08:58');
        addPunch(emp.userId, dayInfo.date, '13:05');
        addPunch(emp.userId, dayInfo.date, '13:52');
        if (emp.userId === 1 && workingDayIdx === 8) {
          addPunch(emp.userId, dayInfo.date, '15:40');
          addPunch(emp.userId, dayInfo.date, '16:05');
          addPunch(emp.userId, dayInfo.date, '17:45');
        } else {
          addPunch(emp.userId, dayInfo.date, '17:18');
        }
        continue;
      }

      // 5) Standard 2-punch day aligned with 09:00–17:30 (8h + 30m break) or 4h shift
      const jitterIn = (emp.userId * 3 + workingDayIdx * 7) % 14;
      const inMins = 9 * 60 + jitterIn - 4;
      const shiftTargetMins =
        emp.shiftHours >= 8
          ? Math.round((emp.shiftHours + DEFAULT_POLICY.breakDeductionHours) * 60)
          : Math.round(emp.shiftHours * 60);
      const outJitter = ((emp.userId * 5 + workingDayIdx * 3) % 18) - 4;
      const outMins = inMins + shiftTargetMins + outJitter;

      const fmt = (m: number) =>
        `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      addPunch(emp.userId, dayInfo.date, fmt(inMins));
      addPunch(emp.userId, dayInfo.date, fmt(outMins));
    }
  }

  return {
    employees,
    punches,
    adjustments,
    holidays,
    policy: { ...DEFAULT_POLICY },
    selectedMonth: month,
    lastSyncAt: new Date().toISOString(),
  };
}

export function loadStore(): TMSStoreState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TMSStoreState>;
      if (Array.isArray(parsed.employees) && parsed.policy) {
        const isLegacyPolicy = !parsed.policy.officeStartTime;
        const mergedPolicy: PayrollPolicy = {
          ...DEFAULT_POLICY,
          ...parsed.policy,
          officeStartTime: parsed.policy.officeStartTime || DEFAULT_POLICY.officeStartTime,
          officeEndTime: parsed.policy.officeEndTime || DEFAULT_POLICY.officeEndTime,
          strictOfficeWindow:
            typeof parsed.policy.strictOfficeWindow === 'boolean'
              ? parsed.policy.strictOfficeWindow
              : DEFAULT_POLICY.strictOfficeWindow,
          // Upgrade legacy 0.75h default once when migrating to 09:00–17:30 (8h + 0.5h break)
          breakDeductionHours:
            isLegacyPolicy && parsed.policy.breakDeductionHours === 0.75
              ? DEFAULT_POLICY.breakDeductionHours
              : parsed.policy.breakDeductionHours ?? DEFAULT_POLICY.breakDeductionHours,
        };
        return {
          employees: parsed.employees,
          punches: Array.isArray(parsed.punches) ? parsed.punches : [],
          adjustments: parsed.adjustments ?? {},
          holidays: Array.isArray(parsed.holidays) ? parsed.holidays : [],
          policy: mergedPolicy,
          selectedMonth: parsed.selectedMonth || getCurrentMonthYYYYMM(),
          lastSyncAt: parsed.lastSyncAt ?? null,
        };
      }
    }
  } catch {
    // Fallback to initial dataset
  }
  return createSampleDataset(getCurrentMonthYYYYMM());
}

export function saveStore(state: TMSStoreState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage quota exceeded - ignore gracefully
  }
}
