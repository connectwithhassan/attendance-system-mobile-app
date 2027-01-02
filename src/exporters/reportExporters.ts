import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  ComputedEmployeeReport,
  EmployeeProfile,
  ManualAdjustment,
  OfficialHoliday,
  PayrollPolicy,
  UserSettingsJsonExport,
} from '../types';
import {
  saveExportedFile,
  utf8ToBase64,
  type SavedExportResult,
} from '../native/fileExportBridge';
import {
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SURFACE,
  hexToRgb,
} from '../utils/brandTheme';

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';
const JSON_MIME = 'application/json';

export function formatMoney(amount: number, currency: string): string {
  return `${currency} ${Math.round(amount).toLocaleString('en-US')}`;
}

export function formatMonthLabel(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  if (!y || !m) return monthStr;
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function pdfToBase64(doc: jsPDF): string {
  const dataUri = doc.output('datauristring');
  const commaIdx = dataUri.indexOf(',');
  return commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
}

function makeUniqueExcelSheetName(
  userId: number,
  name: string,
  usedLower: Set<string>
): string {
  const cleanedName = String(name || `User ${userId}`)
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/^'+|'+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const baseRaw = `${userId} - ${cleanedName || `User ${userId}`}`;
  let candidate = baseRaw.slice(0, 31).replace(/'+$/, '').trim();
  if (!candidate) candidate = `User_${userId}`;

  let suffix = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = `${baseRaw.slice(0, 31 - tag.length).replace(/'+$/, '').trim()}${tag}`;
    suffix += 1;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

/**
 * 1. Attendance Report Excel (.xlsx)
 * - Multi-employee export: "Summary" sheet + 1 separate worksheet tab per employee with full daily logs
 * - Single-employee export: Dedicated worksheet tab for the selected employee
 */
export async function exportAttendanceExcel(
  reports: ComputedEmployeeReport[],
  policy: PayrollPolicy,
  month: string
): Promise<SavedExportResult> {
  const wb = XLSX.utils.book_new();
  const periodLabel = formatMonthLabel(month);
  const usedSheetNames = new Set<string>();

  // Sheet 1: Summary (included when exporting multiple employees or when empty)
  if (reports.length !== 1) {
    const summaryRows = reports.map((r) => ({
      'User ID': r.employee.userId,
      'Employee Name': r.employee.name,
      Department: r.employee.department,
      Designation: r.employee.designation,
      'Shift Hrs': r.employee.shiftHours,
      'Weekly Offs (Policy)': r.policyWeeklyOffs,
      'Working Days': r.workingDays,
      'Allowed Hrs': r.allowedHours,
      'Machine Hrs': r.totalMachineHours,
      'Break Ded. Hrs': r.totalBreakDeduction,
      'Holiday Credit Hrs': r.totalHolidayCredit,
      'Final Work Hrs': r.finalWorkHours,
      'Attendance %': Number(r.attendancePct.toFixed(1)),
      'Hours Diff': r.hoursDiff,
      'Present Days': r.presentDays,
      'Multi-Punch Days': r.multiplePunchDays,
      'Missing Out': r.missingOutDays,
      'WFH / Paid Leave': r.wfhDays + r.paidLeaveDays,
      'Official Holidays': r.officialHolidayDays,
      Absents: r.absentDays,
    }));

    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    summarySheet['!cols'] = [
      { wch: 9 },
      { wch: 22 },
      { wch: 16 },
      { wch: 20 },
      { wch: 10 },
      { wch: 18 },
      { wch: 13 },
      { wch: 12 },
      { wch: 12 },
      { wch: 14 },
      { wch: 16 },
      { wch: 14 },
      { wch: 13 },
      { wch: 11 },
      { wch: 12 },
      { wch: 15 },
      { wch: 12 },
      { wch: 16 },
      { wch: 16 },
      { wch: 10 },
    ];
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');
    usedSheetNames.add('summary');
  }

  // Individual Employee Tabs: 1 separate tab per employee containing their daily attendance logs
  reports.forEach((r) => {
    const sheetName = makeUniqueExcelSheetName(
      r.employee.userId,
      r.employee.name,
      usedSheetNames
    );

    const diffLabel = `${r.hoursDiff >= 0 ? '+' : ''}${r.hoursDiff.toFixed(2)} hrs`;
    const rows: Array<Array<string | number>> = [
      [`${policy.companyName} — ${r.employee.name} (ID #${r.employee.userId}) — Attendance Logs (${periodLabel})`],
      [
        `Department: ${r.employee.department}   |   Designation: ${r.employee.designation}   |   Shift: ${r.employee.shiftHours}h (Net ${r.effectiveShiftHours}h)   |   Weekly Off: ${r.employee.weeklyOffDay} (${r.policyWeeklyOffs}/wk)`,
      ],
      [
        `Allowed Hrs: ${r.allowedHours.toFixed(2)}   |   Final Work Hrs: ${r.finalWorkHours.toFixed(2)} (${r.attendancePct.toFixed(1)}%)   |   Present: ${r.presentDays}   |   Missing Out: ${r.missingOutDays}   |   WFH/Leave: ${r.wfhDays + r.paidLeaveDays}   |   Holidays: ${r.officialHolidayDays}   |   Absents: ${r.absentDays}`,
      ],
      [],
      [
        'Date',
        'Day',
        'Status',
        'In 1',
        'Out 1',
        'In 2',
        'Out 2',
        'In 3',
        'Out 3',
        'Machine Hrs',
        'Break Ded.',
        'Final Hrs',
        'Remarks',
      ],
      ...r.dailyLogs.map((log) => [
        log.date,
        log.dayShort,
        log.status,
        log.in1 || '—',
        log.out1 || '—',
        log.in2 || '—',
        log.out2 || '—',
        log.in3 || '—',
        log.out3 || '—',
        log.machineHours,
        log.breakDeduction,
        log.finalHours,
        log.remarks,
      ]),
      [
        'TOTAL',
        '',
        `Working Days: ${r.workingDays}`,
        '',
        '',
        '',
        '',
        '',
        '',
        r.totalMachineHours,
        r.totalBreakDeduction,
        r.finalWorkHours,
        `Allowed: ${r.allowedHours.toFixed(2)} hrs · Diff: ${diffLabel}`,
      ],
    ];

    const empSheet = XLSX.utils.aoa_to_sheet(rows);
    empSheet['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 12 } },
      { s: { r: 2, c: 0 }, e: { r: 2, c: 12 } },
    ];
    empSheet['!cols'] = [
      { wch: 13 },
      { wch: 6 },
      { wch: 24 },
      { wch: 9 },
      { wch: 9 },
      { wch: 9 },
      { wch: 9 },
      { wch: 9 },
      { wch: 9 },
      { wch: 12 },
      { wch: 11 },
      { wch: 11 },
      { wch: 34 },
    ];

    XLSX.utils.book_append_sheet(wb, empSheet, sheetName);
  });

  const safeCompany = policy.companyName.replace(/[^a-z0-9]+/gi, '_').slice(0, 24);
  const singleEmpSlug =
    reports.length === 1
      ? `_${reports[0].employee.name.replace(/[^a-z0-9]+/gi, '_').slice(0, 24)}`
      : '';
  const filename = `${safeCompany}${singleEmpSlug}_Attendance_${month}.xlsx`;
  const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' }) as string;
  return saveExportedFile(filename, XLSX_MIME, base64);
}

/**
 * 2. Payroll / Salary Sheet Excel (.xlsx)
 * Single detailed summary sheet with Employee info, Shift Hrs, Weekly Offs, Fixed Salary,
 * Attendance metrics, 70/30 earnings, Bonus/Fine/Loan, and Net Salary.
 */
export async function exportPayrollExcel(
  reports: ComputedEmployeeReport[],
  policy: PayrollPolicy,
  month: string
): Promise<SavedExportResult> {
  const wb = XLSX.utils.book_new();

  const rows: Array<Record<string, string | number>> = reports.map((r) => ({
    'User ID': r.employee.userId,
    'Employee Name': r.employee.name,
    Department: r.employee.department,
    Designation: r.employee.designation,
    'Shift Hrs': r.employee.shiftHours,
    'Weekly Offs': r.policyWeeklyOffs,
    'Working Days': r.workingDays,
    'Payable Days': r.payableAllowanceDays,
    'Allowed Hrs': r.allowedHours,
    'Final Work Hrs': r.finalWorkHours,
    'Attendance %': Number(r.attendancePct.toFixed(1)),
    'Fixed Salary Cap': r.employee.fixedSalaryCap,
    'Basic Earned (70%)': Math.round(r.earnedBasic),
    'Daily Allowance (30%)': Math.round(r.earnedAllowance),
    'Gross Salary (Capped)': Math.round(r.grossSalary),
    Bonus: r.bonus,
    Fine: r.fine,
    Loan: r.loan,
    'Net Salary': r.netSalary,
  }));

  // Add Totals row
  const totals = reports.reduce(
    (acc, r) => ({
      fixedCap: acc.fixedCap + r.employee.fixedSalaryCap,
      basic: acc.basic + Math.round(r.earnedBasic),
      allowance: acc.allowance + Math.round(r.earnedAllowance),
      gross: acc.gross + Math.round(r.grossSalary),
      bonus: acc.bonus + r.bonus,
      fine: acc.fine + r.fine,
      loan: acc.loan + r.loan,
      net: acc.net + r.netSalary,
    }),
    { fixedCap: 0, basic: 0, allowance: 0, gross: 0, bonus: 0, fine: 0, loan: 0, net: 0 }
  );

  rows.push({
    'User ID': '',
    'Employee Name': 'TOTAL PAYROLL',
    Department: '',
    Designation: `${reports.length} Employees`,
    'Shift Hrs': '',
    'Weekly Offs': '',
    'Working Days': '',
    'Payable Days': '',
    'Allowed Hrs': '',
    'Final Work Hrs': '',
    'Attendance %': '',
    'Fixed Salary Cap': totals.fixedCap,
    'Basic Earned (70%)': totals.basic,
    'Daily Allowance (30%)': totals.allowance,
    'Gross Salary (Capped)': totals.gross,
    Bonus: totals.bonus,
    Fine: totals.fine,
    Loan: totals.loan,
    'Net Salary': totals.net,
  });

  const sheet = XLSX.utils.json_to_sheet(rows);
  sheet['!cols'] = [
    { wch: 9 },
    { wch: 22 },
    { wch: 15 },
    { wch: 20 },
    { wch: 10 },
    { wch: 12 },
    { wch: 13 },
    { wch: 13 },
    { wch: 12 },
    { wch: 14 },
    { wch: 13 },
    { wch: 16 },
    { wch: 18 },
    { wch: 20 },
    { wch: 20 },
    { wch: 11 },
    { wch: 11 },
    { wch: 11 },
    { wch: 15 },
  ];

  XLSX.utils.book_append_sheet(wb, sheet, 'Payroll Sheet');
  const safeCompany = policy.companyName.replace(/[^a-z0-9]+/gi, '_').slice(0, 24);
  const filename = `${safeCompany}_Payroll_${month}.xlsx`;
  const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' }) as string;
  return saveExportedFile(filename, XLSX_MIME, base64);
}

/**
 * 3. Attendance Report PDF (.pdf)
 * Landscape A4 layout:
 *   - Page 1: Summary Table
 *   - Subsequent pages: Complete Daily Logs (In 1 through Out 3)
 */
export async function exportAttendancePdf(
  reports: ComputedEmployeeReport[],
  policy: PayrollPolicy,
  month: string
): Promise<SavedExportResult> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const periodLabel = formatMonthLabel(month);
  const surfaceRgb = hexToRgb(policy.brandSurfaceColor || DEFAULT_BRAND_SURFACE);
  const primaryRgb = hexToRgb(policy.brandPrimaryColor || DEFAULT_BRAND_PRIMARY);
  const hasPngLogo =
    typeof policy.companyLogoDataUrl === 'string' &&
    policy.companyLogoDataUrl.startsWith('data:image/png;base64,');

  const isSingleEmployee = reports.length === 1;

  // Page 1 Summary Table (only when exporting multiple employees)
  if (!isSingleEmployee) {
    doc.setFillColor(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]);
    doc.rect(0, 0, 297, 22, 'F');
    let titleX = 14;
    if (hasPngLogo && policy.companyLogoDataUrl) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(12, 4, 14, 14, 1.5, 1.5, 'F');
        doc.addImage(policy.companyLogoDataUrl, 'PNG', 13, 5, 12, 12);
        titleX = 30;
      } catch {
        titleX = 14;
      }
    }
    doc.setTextColor(248, 250, 252);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(`${policy.companyName} — Attendance Summary Report`, titleX, 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(203, 213, 225);
    doc.text(`Period: ${periodLabel}   |   Employees: ${reports.length}   |   Sorted by User ID`, titleX, 17);

    autoTable(doc, {
      startY: 28,
      head: [[
        'ID',
        'Employee Name',
        'Department',
        'Shift',
        'Offs',
        'Work Days',
        'Allowed Hrs',
        'Work Hrs',
        'Att. %',
        'Diff Hrs',
        'Present',
        'Miss Out',
        'WFH/Lv',
        'Absents',
      ]],
      body: reports.map((r) => [
        String(r.employee.userId),
        r.employee.name,
        r.employee.department,
        `${r.employee.shiftHours}h`,
        String(r.policyWeeklyOffs),
        String(r.workingDays),
        r.allowedHours.toFixed(2),
        r.finalWorkHours.toFixed(2),
        `${r.attendancePct.toFixed(1)}%`,
        `${r.hoursDiff >= 0 ? '+' : ''}${r.hoursDiff.toFixed(2)}`,
        String(r.presentDays),
        String(r.missingOutDays),
        String(r.wfhDays + r.paidLeaveDays),
        String(r.absentDays),
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.5, textColor: [30, 41, 59] },
      headStyles: { fillColor: primaryRgb, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'right', cellWidth: 11 },
        3: { halign: 'right' },
        4: { halign: 'center' },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right' },
        8: { halign: 'right' },
        9: { halign: 'right' },
        10: { halign: 'right' },
        11: { halign: 'right' },
        12: { halign: 'right' },
        13: { halign: 'right' },
      },
      margin: { left: 12, right: 12 },
    });
  }

  // Dedicated single page per employee (all days of the month on 1 page)
  reports.forEach((r, idx) => {
    if (!isSingleEmployee || idx > 0) {
      doc.addPage('a4', 'landscape');
    }
    doc.setFillColor(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]);
    doc.rect(0, 0, 297, 19, 'F');

    let empHeaderX = 12;
    if (hasPngLogo && policy.companyLogoDataUrl) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(10, 3.5, 12, 12, 1.5, 1.5, 'F');
        doc.addImage(policy.companyLogoDataUrl, 'PNG', 11, 4.5, 10, 10);
        empHeaderX = 25;
      } catch {
        empHeaderX = 12;
      }
    }

    const deptMeta = [r.employee.department, r.employee.designation].filter(Boolean).join(' · ');
    doc.setTextColor(248, 250, 252);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text(
      `#${r.employee.userId}  ${r.employee.name}${deptMeta ? `  (${deptMeta})` : ''}`,
      empHeaderX,
      8.5
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(226, 232, 240);
    doc.text(periodLabel.toUpperCase(), 287, 8.5, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(203, 213, 225);
    doc.text(
      `Shift: ${r.employee.shiftHours}h   |   Allowed: ${r.allowedHours.toFixed(2)}h   |   Work: ${r.finalWorkHours.toFixed(2)}h (${r.attendancePct.toFixed(1)}%)   |   Present: ${r.presentDays}   |   Miss Out: ${r.missingOutDays}   |   WFH/Lv: ${r.wfhDays + r.paidLeaveDays}   |   Absent: ${r.absentDays}`,
      empHeaderX,
      14.8
    );

    const employeeBody = r.dailyLogs.map((log) => [
      log.date,
      log.dayShort,
      log.status,
      log.in1 || '—',
      log.out1 || '—',
      log.in2 || '—',
      log.out2 || '—',
      log.in3 || '—',
      log.out3 || '—',
      log.finalHours.toFixed(2),
      log.remarks || '',
    ]);

    autoTable(doc, {
      startY: 22,
      head: [[
        'Date',
        'Day',
        'Status',
        'In 1',
        'Out 1',
        'In 2',
        'Out 2',
        'In 3',
        'Out 3',
        'Final Hrs',
        'Remarks',
      ]],
      body: employeeBody,
      foot: [[
        'TOTAL',
        `${r.dailyLogs.length}d`,
        `Present ${r.presentDays} · Absent ${r.absentDays}`,
        '',
        '',
        '',
        '',
        '',
        '',
        r.finalWorkHours.toFixed(2),
        `Allowed: ${r.allowedHours.toFixed(2)}h  |  Diff: ${r.hoursDiff >= 0 ? '+' : ''}${r.hoursDiff.toFixed(2)}h  |  Attendance: ${r.attendancePct.toFixed(1)}%`,
      ]],
      styles: {
        fontSize: 7.3,
        cellPadding: { top: 1.0, bottom: 1.0, left: 2, right: 2 },
        textColor: [30, 41, 59],
        overflow: 'ellipsize',
      },
      headStyles: { fillColor: primaryRgb, textColor: [255, 255, 255], fontStyle: 'bold' },
      footStyles: { fillColor: surfaceRgb, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 11, halign: 'center' },
        2: { cellWidth: 34 },
        3: { cellWidth: 14, halign: 'center' },
        4: { cellWidth: 14, halign: 'center' },
        5: { cellWidth: 14, halign: 'center' },
        6: { cellWidth: 14, halign: 'center' },
        7: { cellWidth: 14, halign: 'center' },
        8: { cellWidth: 14, halign: 'center' },
        9: { cellWidth: 17, halign: 'right', fontStyle: 'bold' },
        10: { cellWidth: 109 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 2) {
          const val = String(data.cell.raw ?? '');
          if (val === 'Missing Out') {
            data.cell.styles.textColor = [180, 83, 9];
            data.cell.styles.fontStyle = 'bold';
          } else if (val === 'Absent' || val === 'Unpaid Leave') {
            data.cell.styles.textColor = [185, 28, 28];
          } else if (val.startsWith('Present')) {
            data.cell.styles.textColor = [21, 128, 61];
          }
        }
      },
      margin: { left: 10, right: 10, bottom: 9 },
    });
  });

  // Page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Attendify Pro Attendance Report · Page ${p} of ${totalPages}`, 285, 204, {
      align: 'right',
    });
  }

  const safeCompany = policy.companyName.replace(/[^a-z0-9]+/gi, '_').slice(0, 24);
  const singleEmpSlug =
    reports.length === 1
      ? `_${reports[0].employee.name.replace(/[^a-z0-9]+/gi, '_').slice(0, 24)}`
      : '';
  const filename = `${safeCompany}${singleEmpSlug}_Attendance_${month}.pdf`;
  return saveExportedFile(filename, PDF_MIME, pdfToBase64(doc));
}

/**
 * 4. Individual Salary Slips PDF (.pdf)
 * Multi-page A4 Portrait PDF: Each employee gets their own formatted Salary Slip on a separate page!
 */
export async function exportSalarySlipsPdf(
  reports: ComputedEmployeeReport[],
  policy: PayrollPolicy,
  month: string
): Promise<SavedExportResult> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const periodLabel = formatMonthLabel(month);
  const cur = policy.currencySymbol;
  const surfaceRgb = hexToRgb(policy.brandSurfaceColor || DEFAULT_BRAND_SURFACE);
  const primaryRgb = hexToRgb(policy.brandPrimaryColor || DEFAULT_BRAND_PRIMARY);
  const hasPngLogo =
    typeof policy.companyLogoDataUrl === 'string' &&
    policy.companyLogoDataUrl.startsWith('data:image/png;base64,');

  reports.forEach((r, idx) => {
    if (idx > 0) {
      doc.addPage('a4', 'portrait');
    }

    // Top Band
    doc.setFillColor(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]);
    doc.rect(0, 0, 210, 32, 'F');
    let slipTitleX = 16;
    if (hasPngLogo && policy.companyLogoDataUrl) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(14, 7, 18, 18, 2, 2, 'F');
        doc.addImage(policy.companyLogoDataUrl, 'PNG', 15.5, 8.5, 15, 15);
        slipTitleX = 36;
      } catch {
        slipTitleX = 16;
      }
    }
    doc.setTextColor(248, 250, 252);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text(policy.companyName, slipTitleX, 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(203, 213, 225);
    doc.text('INDIVIDUAL MONTHLY SALARY SLIP', slipTitleX, 22);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(226, 232, 240);
    doc.text(periodLabel.toUpperCase(), 194, 22, { align: 'right' });

    // Employee Profile Box
    doc.setDrawColor(226, 232, 240);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(16, 40, 178, 34, 2, 2, 'FD');

    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('Employee Name', 22, 48);
    doc.text('User ID', 120, 48);
    doc.text('Department', 22, 60);
    doc.text('Designation', 120, 60);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text(r.employee.name, 22, 53.5);
    doc.text(`#${r.employee.userId}`, 120, 53.5);
    doc.setFontSize(9.5);
    doc.text(r.employee.department, 22, 65.5);
    doc.text(r.employee.designation, 120, 65.5);

    // Attendance Summary Table
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('Attendance & Hours Summary', 16, 85);

    autoTable(doc, {
      startY: 89,
      head: [[
        'Shift Policy',
        'Weekly Offs',
        'Working Days',
        'Payable Days',
        'Allowed Hrs',
        'Final Work Hrs',
        'Attendance %',
      ]],
      body: [[
        `${r.employee.shiftHours}h (Net ${r.effectiveShiftHours}h)`,
        `${r.policyWeeklyOffs} (${r.employee.weeklyOffDay})`,
        String(r.workingDays),
        String(r.payableAllowanceDays),
        r.allowedHours.toFixed(2),
        r.finalWorkHours.toFixed(2),
        `${r.attendancePct.toFixed(1)}%`,
      ]],
      styles: { fontSize: 8.5, cellPadding: 3, halign: 'center' },
      headStyles: { fillColor: surfaceRgb, textColor: [255, 255, 255] },
      margin: { left: 16, right: 16 },
    });

    const afterAttY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 112;

    // Day Breakdown line
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Present: ${r.presentDays}   ·   WFH: ${r.wfhDays}   ·   Paid Leave: ${r.paidLeaveDays}   ·   Official Holidays: ${r.officialHolidayDays}   ·   Missing Out: ${r.missingOutDays}   ·   Absent: ${r.absentDays}`,
      16,
      afterAttY + 7
    );

    // Earnings & Deductions Breakdown
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('Salary Calculation (70/30 Split & Fixed Cap)', 16, afterAttY + 18);

    autoTable(doc, {
      startY: afterAttY + 22,
      head: [['Component', 'Basis / Formula', `Amount (${cur})`]],
      body: [
        [
          'Fixed Monthly Salary Cap',
          '70% Basic Pool + 30% Daily Allowance Pool',
          Math.round(r.employee.fixedSalaryCap).toLocaleString('en-US'),
        ],
        [
          'Earned Basic Salary (70%)',
          `${r.finalWorkHours.toFixed(2)} hrs × ${r.hourlyRate.toFixed(2)} / hr`,
          Math.round(r.earnedBasic).toLocaleString('en-US'),
        ],
        [
          'Earned Daily Allowance (30%)',
          `${r.payableAllowanceDays} payable days × ${r.dailyAllowanceRate.toFixed(2)} / day`,
          Math.round(r.earnedAllowance).toLocaleString('en-US'),
        ],
        [
          'Gross Salary (Capped)',
          r.isCapped ? 'Capped at Fixed Salary Cap' : 'Within Fixed Salary Cap',
          Math.round(r.grossSalary).toLocaleString('en-US'),
        ],
        ['Bonus (Addition)', 'Monthly performance / incentive bonus', `+ ${r.bonus.toLocaleString('en-US')}`],
        ['Fine (Deduction)', 'Late / disciplinary deductions', `- ${r.fine.toLocaleString('en-US')}`],
        ['Loan (Deduction)', 'Monthly loan installment recovery', `- ${r.loan.toLocaleString('en-US')}`],
      ],
      styles: { fontSize: 9, cellPadding: 3.2, textColor: [30, 41, 59] },
      headStyles: { fillColor: primaryRgb, textColor: [255, 255, 255] },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        2: { halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: 16, right: 16 },
    });

    const afterSalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 195;

    // Net Salary Payable Box
    doc.setFillColor(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]);
    doc.roundedRect(16, afterSalY + 8, 178, 18, 2, 2, 'F');
    doc.setTextColor(203, 213, 225);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text('NET PAYABLE SALARY', 22, afterSalY + 19);
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text(formatMoney(r.netSalary, cur), 188, afterSalY + 19.5, { align: 'right' });

    // Employee Signature Footer
    const sigY = 262;
    doc.setDrawColor(148, 163, 184);
    doc.line(134, sigY, 194, sigY);
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('Employee Signature', 194, sigY + 5, { align: 'right' });

    doc.setFontSize(7.5);
    doc.text(
      `Generated by Attendify Pro · Slip ${idx + 1} of ${reports.length} · ${new Date().toLocaleDateString()}`,
      105,
      284,
      { align: 'center' }
    );
  });

  const safeCompany = policy.companyName.replace(/[^a-z0-9]+/gi, '_').slice(0, 24);
  const filename = `${safeCompany}_Salary_Slips_${month}.pdf`;
  return saveExportedFile(filename, PDF_MIME, pdfToBase64(doc));
}

/**
 * Desktop-compatible JSON config backups: user_settings.json & holidays.json
 */
export async function exportUserSettingsJson(
  employees: EmployeeProfile[],
  adjustments: Record<string, ManualAdjustment>,
  policy: PayrollPolicy
): Promise<SavedExportResult> {
  const payload: UserSettingsJsonExport = {
    exportedAt: new Date().toISOString(),
    policy,
    employees: [...employees].sort((a, b) => a.userId - b.userId),
    adjustments,
  };
  return saveExportedFile(
    'user_settings.json',
    JSON_MIME,
    utf8ToBase64(JSON.stringify(payload, null, 2))
  );
}

export async function exportHolidaysJson(
  holidays: OfficialHoliday[]
): Promise<SavedExportResult> {
  const sorted = [...holidays].sort((a, b) => a.date.localeCompare(b.date));
  return saveExportedFile(
    'holidays.json',
    JSON_MIME,
    utf8ToBase64(JSON.stringify(sorted, null, 2))
  );
}
