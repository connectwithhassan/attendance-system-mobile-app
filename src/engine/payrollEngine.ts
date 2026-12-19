import type {
  ComputedDailyLog,
  ComputedEmployeeReport,
  DailyAttendanceStatus,
  DayOfWeekName,
  EmployeeProfile,
  ManualAdjustment,
  OfficialHoliday,
  PayrollPolicy,
  RawPunch,
} from '../types';

const DAY_NAMES: DayOfWeekName[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function getAdjustmentKey(userId: number, date: string): string {
  return `${userId}_${date}`;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getPolicyWeeklyOffCount(weeklyOffDay: DayOfWeekName): 1 | 2 {
  return weeklyOffDay === 'Sunday' || weeklyOffDay === 'None' ? 1 : 2;
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const clean = timeStr.trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = match[3] ? Number(match[3]) : 0;
  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) return null;
  return h * 60 + m + s / 60;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function extractDateAndTime(timestamp: string): { date: string; time: string } | null {
  const normalized = timestamp.trim().replace(' ', 'T');
  const match = normalized.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?/);
  if (!match) return null;
  return { date: match[1], time: match[2] };
}

export function getMonthCalendarDates(monthStr: string): Array<{
  date: string;
  dayOfWeek: number;
  dayName: DayOfWeekName;
  dayShort: string;
}> {
  const [yStr, mStr] = monthStr.split('-');
  const year = Number(yStr);
  const monthIndex = Number(mStr) - 1;
  if (!Number.isFinite(year) || !Number.isFinite(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return [];
  }
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const dates: Array<{
    date: string;
    dayOfWeek: number;
    dayName: DayOfWeekName;
    dayShort: string;
  }> = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(year, monthIndex, day);
    const dow = dt.getDay();
    const date = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    dates.push({
      date,
      dayOfWeek: dow,
      dayName: DAY_NAMES[dow],
      dayShort: DAY_SHORT[dow],
    });
  }
  return dates;
}

/**
 * Deduplicate accidental rapid biometric re-scans within 2 minutes of each other.
 */
function deduplicateSortedTimes(times: string[]): string[] {
  const parsed = times
    .map((t) => ({ raw: t.slice(0, 5), mins: parseTimeToMinutes(t) }))
    .filter((item): item is { raw: string; mins: number } => item.mins !== null)
    .sort((a, b) => a.mins - b.mins);

  const unique: string[] = [];
  let lastMins: number | null = null;
  for (const item of parsed) {
    if (lastMins === null || item.mins - lastMins >= 2) {
      unique.push(item.raw);
      lastMins = item.mins;
    }
  }
  return unique;
}

interface PairedPunchMetrics {
  workedHours: number;
  recordedBreakGapHours: number;
}

/**
 * Computes actual worked hours and recorded break gaps from paired punches (In1->Out1, In2->Out2, In3->Out3).
 * Supports flexible shift timings (e.g., 09:00–17:30, 14:00–22:00, or overnight shifts).
 */
function calculatePairedMetrics(punches: string[]): PairedPunchMetrics {
  let totalMinutes = 0;
  let breakGapMinutes = 0;
  let prevOutMins: number | null = null;

  for (let i = 0; i + 1 < punches.length && i < 6; i += 2) {
    const inM = parseTimeToMinutes(punches[i]);
    const outM = parseTimeToMinutes(punches[i + 1]);
    if (inM === null || outM === null) continue;

    if (prevOutMins !== null && inM > prevOutMins) {
      breakGapMinutes += inM - prevOutMins;
    }

    let diff = outM - inM;
    if (diff < 0) {
      diff += 24 * 60;
    }
    totalMinutes += diff;
    prevOutMins = outM;
  }

  return {
    workedHours: totalMinutes / 60,
    recordedBreakGapHours: breakGapMinutes / 60,
  };
}

export function computeMonthlyReports(
  employees: EmployeeProfile[],
  punches: RawPunch[],
  adjustments: Record<string, ManualAdjustment>,
  holidays: OfficialHoliday[],
  policy: PayrollPolicy,
  month: string
): ComputedEmployeeReport[] {
  // Always sort employees strictly by numerical User ID (1, 2, 3...)
  const sortedEmployees = [...employees].sort((a, b) => a.userId - b.userId);
  const calendarDates = getMonthCalendarDates(month);
  const holidayMap = new Map<string, OfficialHoliday>();
  for (const h of holidays) {
    holidayMap.set(h.date, h);
  }

  // Index punches by `${userId}_${date}`
  const punchIndex = new Map<string, string[]>();
  for (const p of punches) {
    const extracted = extractDateAndTime(p.timestamp);
    if (!extracted || !extracted.date.startsWith(month)) continue;
    const key = getAdjustmentKey(p.userId, extracted.date);
    const list = punchIndex.get(key) ?? [];
    list.push(extracted.time);
    punchIndex.set(key, list);
  }

  const enforceDailyCap = policy.strictOfficeWindow !== false;

  return sortedEmployees.map((employee) => {
    const policyWeeklyOffs = getPolicyWeeklyOffCount(employee.weeklyOffDay);
    const breakAppliesToShift =
      policy.breakDeductionEnabled && employee.shiftHours >= policy.breakShiftThresholdHours;

    // Daily shift target:
    //  - 8h staff => 8.00h/day target (0.5h break is deducted from raw punch duration, e.g. 8.5h raw => 8.0h net)
    //  - 4h staff => 4.00h/day target (allowed to work up to 8.00h max/day)
    const effectiveShiftHours = Math.max(1, round2(employee.shiftHours));
    // Daily max cap: 8 hours/day maximum for both 8h staff and 4h staff (or custom shiftHours if > 8)
    const dailyMaxHours = Math.max(8, effectiveShiftHours);

    let actualWeeklyOffDays = 0;
    let officialHolidayDays = 0;
    let presentDays = 0;
    let multiplePunchDays = 0;
    let missingOutDays = 0;
    let wfhDays = 0;
    let paidLeaveDays = 0;
    let absentDays = 0;

    let totalMachineHours = 0;
    let totalBreakDeduction = 0;
    let totalHolidayCredit = 0;
    let finalWorkHours = 0;

    const dailyLogs: ComputedDailyLog[] = calendarDates.map(({ date, dayOfWeek, dayName, dayShort }) => {
      const key = getAdjustmentKey(employee.userId, date);
      const adj = adjustments[key];
      const holiday = holidayMap.get(date);

      const isWeeklyOff =
        dayOfWeek === 0 ||
        (employee.weeklyOffDay !== 'Sunday' &&
          employee.weeklyOffDay !== 'None' &&
          dayName === employee.weeklyOffDay);

      if (isWeeklyOff) {
        actualWeeklyOffDays += 1;
      }

      const rawTimesFromDevice = punchIndex.get(key) ?? [];
      const activePunches =
        adj && adj.mode === 'MANUAL_PUNCHES'
          ? deduplicateSortedTimes(adj.punches)
          : deduplicateSortedTimes(rawTimesFromDevice);

      let status: DailyAttendanceStatus = 'Absent';
      let machineHours = 0;
      let breakDeduction = 0;
      let holidayCreditHours = 0;
      let dayFinalHours = 0;
      let isManualOverride = Boolean(adj && adj.mode !== 'NONE');
      let remarks = adj?.reason?.trim() || '';

      if (adj && adj.mode === 'WFH') {
        status = 'WFH';
        dayFinalHours = effectiveShiftHours;
        wfhDays += 1;
        if (!remarks) remarks = 'Work From Home';
      } else if (adj && adj.mode === 'PAID_LEAVE') {
        status = 'Paid Leave';
        dayFinalHours = effectiveShiftHours;
        paidLeaveDays += 1;
        if (!remarks) remarks = 'Approved Paid Leave';
      } else if (adj && adj.mode === 'UNPAID_LEAVE') {
        status = 'Unpaid Leave';
        dayFinalHours = 0;
        if (!isWeeklyOff) absentDays += 1;
        if (!remarks) remarks = 'Unpaid Leave';
      } else if (activePunches.length > 0) {
        const metrics = calculatePairedMetrics(activePunches);
        machineHours = metrics.workedHours;
        const isOddPunchCount = activePunches.length % 2 === 1;

        if (isOddPunchCount) {
          status = 'Missing Out';
          missingOutDays += 1;
          // Do not block report; keep completed pairs capped at dailyMaxHours
          dayFinalHours = enforceDailyCap
            ? Math.min(machineHours, dailyMaxHours)
            : machineHours;
          if (!remarks) remarks = 'Missing check-out punch';
        } else {
          const isMultiple = activePunches.length > 2;
          status = isMultiple ? 'Present (Multiple Punches)' : 'Present';
          presentDays += 1;
          if (isMultiple) {
            multiplePunchDays += 1;
          }

          // Break deduction applies to full-time (8h+) workers on shifts >= 5h.
          // On 2-punch shifts: deduct full break (e.g. 0.5h from 8.5h raw => 8.0h net).
          // On multi-punch shifts: deduct only any remaining unrecorded break gap.
          if (breakAppliesToShift && machineHours >= 5) {
            if (!isMultiple) {
              breakDeduction = Math.min(policy.breakDeductionHours, machineHours);
            } else {
              const remainingBreak = Math.max(
                0,
                policy.breakDeductionHours - metrics.recordedBreakGapHours
              );
              breakDeduction = Math.min(remainingBreak, machineHours);
            }
          }

          const netBeforeCap = Math.max(0, machineHours - breakDeduction);
          // Strict daily max cap: 8h max/day for 8h staff and 4h staff (flexible arrival/departure times allowed)
          dayFinalHours = enforceDailyCap
            ? Math.min(netBeforeCap, dailyMaxHours)
            : netBeforeCap;

          if (!remarks && enforceDailyCap && netBeforeCap > dailyMaxHours + 0.01) {
            remarks = `Capped at ${dailyMaxHours}h/day`;
          }
        }
      } else if (isWeeklyOff) {
        status = 'Weekly Off';
        dayFinalHours = 0;
      } else if (holiday) {
        status = 'Official Holiday';
        holidayCreditHours = effectiveShiftHours;
        dayFinalHours = effectiveShiftHours;
        officialHolidayDays += 1;
        remarks = holiday.name;
      } else {
        status = 'Absent';
        absentDays += 1;
      }

      totalMachineHours += machineHours;
      totalBreakDeduction += breakDeduction;
      totalHolidayCredit += holidayCreditHours;
      finalWorkHours += dayFinalHours;

      return {
        date,
        dayShort,
        userId: employee.userId,
        employeeName: employee.name,
        department: employee.department,
        status,
        in1: activePunches[0] ?? '',
        out1: activePunches[1] ?? '',
        in2: activePunches[2] ?? '',
        out2: activePunches[3] ?? '',
        in3: activePunches[4] ?? '',
        out3: activePunches[5] ?? '',
        rawPunches: activePunches,
        machineHours: round2(machineHours),
        breakDeduction: round2(breakDeduction),
        holidayCreditHours: round2(holidayCreditHours),
        finalHours: round2(dayFinalHours),
        isManualOverride,
        remarks,
      };
    });

    const calendarDays = calendarDates.length;
    const workingDays = Math.max(0, calendarDays - actualWeeklyOffDays);
    const allowedHours = round2(workingDays * effectiveShiftHours);
    const roundedFinalWorkHours = round2(finalWorkHours);
    const attendancePct = allowedHours > 0 ? round2((roundedFinalWorkHours / allowedHours) * 100) : 0;
    const hoursDiff = round2(roundedFinalWorkHours - allowedHours);

    // 70 / 30 Salary Split & Fixed Salary Cap
    const basicPool = round2(employee.fixedSalaryCap * 0.7);
    const allowancePool = round2(employee.fixedSalaryCap * 0.3);
    const hourlyRate = allowedHours > 0 ? basicPool / allowedHours : 0;
    const dailyAllowanceRate = workingDays > 0 ? allowancePool / workingDays : 0;

    const payableAllowanceDays = presentDays + wfhDays + paidLeaveDays + officialHolidayDays;
    const earnedBasic = round2(roundedFinalWorkHours * hourlyRate);
    const earnedAllowance = round2(payableAllowanceDays * dailyAllowanceRate);
    const uncappedGross = round2(earnedBasic + earnedAllowance);
    const isCapped = uncappedGross > employee.fixedSalaryCap;
    const grossSalary = round2(Math.min(uncappedGross, employee.fixedSalaryCap));
    const netSalary = Math.max(
      0,
      Math.round(grossSalary + employee.bonus - employee.fine - employee.loan)
    );

    return {
      employee,
      month,
      calendarDays,
      policyWeeklyOffs,
      actualWeeklyOffDays,
      officialHolidayDays,
      workingDays,
      presentDays,
      multiplePunchDays,
      missingOutDays,
      wfhDays,
      paidLeaveDays,
      absentDays,
      effectiveShiftHours,
      allowedHours,
      totalMachineHours: round2(totalMachineHours),
      totalBreakDeduction: round2(totalBreakDeduction),
      totalHolidayCredit: round2(totalHolidayCredit),
      finalWorkHours: roundedFinalWorkHours,
      attendancePct,
      hoursDiff,
      basicPool,
      allowancePool,
      hourlyRate: round2(hourlyRate),
      dailyAllowanceRate: round2(dailyAllowanceRate),
      payableAllowanceDays,
      earnedBasic,
      earnedAllowance,
      uncappedGross,
      grossSalary,
      isCapped,
      bonus: employee.bonus,
      fine: employee.fine,
      loan: employee.loan,
      netSalary,
      dailyLogs,
    };
  });
}

/**
 * Parses ZKTeco USB export files (attlog.dat / .txt) or CSV files into RawPunch records.
 * ZKTeco attlog.dat format is tab-separated:
 *   <UserID>\t<YYYY-MM-DD HH:MM:SS>\t<Status>\t<VerifyMode>\t<WorkCode>\t<Reserved>
 * CSV formats supported:
 *   userId,timestamp  OR  User ID,Date,Time
 */
export function parseAttendanceImportFile(
  content: string,
  source: 'import' | 'zkteco' = 'import'
): { punches: RawPunch[]; detectedUserIds: number[]; skippedLines: number } {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const punches: RawPunch[] = [];
  const detectedIds = new Set<number>();
  let skippedLines = 0;

  // Check if JSON array/object
  if (content.trim().startsWith('[') || content.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(content);
      const arr = Array.isArray(parsed) ? parsed : parsed.punches ?? parsed.logs ?? [];
      if (Array.isArray(arr)) {
        arr.forEach((item, idx) => {
          const uid = Number(item.userId ?? item.user_id ?? item.uid);
          const ts = String(item.timestamp ?? item.time ?? '');
          const ext = extractDateAndTime(ts);
          if (Number.isFinite(uid) && uid > 0 && ext) {
            detectedIds.add(uid);
            punches.push({
              id: `imp_${uid}_${ext.date}_${ext.time}_${idx}`,
              userId: uid,
              timestamp: `${ext.date}T${ext.time}`,
              source,
            });
          } else {
            skippedLines += 1;
          }
        });
        return {
          punches,
          detectedUserIds: Array.from(detectedIds).sort((a, b) => a - b),
          skippedLines,
        };
      }
    } catch {
      // Fall through to text parser
    }
  }

  lines.forEach((line, idx) => {
    // Skip CSV header rows
    if (/^(user|id|emp)/i.test(line)) return;

    const delimiter = line.includes('\t') ? '\t' : ',';
    const cols = line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));

    const uid = Number(cols[0]);
    if (!Number.isFinite(uid) || uid <= 0) {
      skippedLines += 1;
      return;
    }

    // Either col[1] has full datetime, or col[1] is date and col[2] is time
    let rawTs = cols[1] ?? '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawTs) && cols[2] && /^\d{1,2}:\d{2}/.test(cols[2])) {
      const paddedTime = cols[2].length === 4 ? `0${cols[2]}` : cols[2];
      rawTs = `${rawTs}T${paddedTime}`;
    }

    const ext = extractDateAndTime(rawTs);
    if (!ext) {
      skippedLines += 1;
      return;
    }

    detectedIds.add(uid);
    punches.push({
      id: `imp_${uid}_${ext.date}_${ext.time}_${idx}`,
      userId: uid,
      timestamp: `${ext.date}T${ext.time}`,
      source,
    });
  });

  return {
    punches,
    detectedUserIds: Array.from(detectedIds).sort((a, b) => a - b),
    skippedLines,
  };
}
