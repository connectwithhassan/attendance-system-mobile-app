import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  FileSpreadsheet,
  FileText,
  Users,
} from 'lucide-react';
import type { ComputedDailyLog, ComputedEmployeeReport, OfficialHoliday, PayrollPolicy } from '../types';
import { formatMoney, formatMonthLabel } from '../exporters/reportExporters';

interface OverviewViewProps {
  reports: ComputedEmployeeReport[];
  holidays: OfficialHoliday[];
  policy: PayrollPolicy;
  month: string;
  lastSyncAt: string | null;
  onNavigate: (tab: 'overview' | 'attendance' | 'employees' | 'payroll' | 'sync') => void;
  onQuickFixLog: (log: ComputedDailyLog) => void;
  onExportAction: (kind: 'att_xlsx' | 'att_pdf' | 'pay_xlsx' | 'pay_pdf') => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  reports,
  holidays,
  policy,
  month,
  lastSyncAt,
  onNavigate,
  onQuickFixLog,
  onExportAction,
}) => {
  const totalNetPayroll = reports.reduce((sum, r) => sum + r.netSalary, 0);
  const totalMissingOut = reports.reduce((sum, r) => sum + r.missingOutDays, 0);
  const avgAttendancePct =
    reports.length > 0
      ? reports.reduce((sum, r) => sum + r.attendancePct, 0) / reports.length
      : 0;
  const totalFinalHours = reports.reduce((sum, r) => sum + r.finalWorkHours, 0);
  const totalAllowedHours = reports.reduce((sum, r) => sum + r.allowedHours, 0);

  const missingLogs = reports
    .flatMap((r) => r.dailyLogs)
    .filter((log) => log.status === 'Missing Out');

  const monthHolidays = holidays
    .filter((h) => h.date.startsWith(month))
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="space-y-6">
      {/* Primary Payroll Anchor */}
      <section className="rounded-2xl bg-slate-900 p-5 text-white sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="text-xs font-medium text-slate-400">
              {policy.companyName} · {formatMonthLabel(month)}
            </p>
            <h1 className="mt-1.5 font-display text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">
              {formatMoney(totalNetPayroll, policy.currencySymbol)}
            </h1>
            <p className="mt-1.5 text-sm text-slate-300">
              Net payroll across {reports.length} active employees
              {lastSyncAt ? ` · Last synced ${new Date(lastSyncAt).toLocaleDateString()}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onExportAction('pay_pdf')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-medium text-white hover:bg-teal-500 whitespace-nowrap cursor-pointer"
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span>Salary Slips PDF</span>
            </button>
            <button
              type="button"
              onClick={() => onExportAction('pay_xlsx')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-800 px-4 text-sm font-medium text-slate-100 hover:bg-slate-700 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="h-4 w-4 shrink-0" />
              <span>Payroll Excel</span>
            </button>
          </div>
        </div>
      </section>

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Employees</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {reports.length}
          </p>
          <p className="mt-1 text-xs text-slate-500">Sorted by User ID</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Avg Attendance</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-teal-700 tabular-nums">
            {avgAttendancePct.toFixed(1)}%
          </p>
          <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            {totalFinalHours.toFixed(1)}h / {totalAllowedHours.toFixed(0)}h
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Missing Checkouts</p>
          <p
            className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
              totalMissingOut > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {totalMissingOut}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {totalMissingOut > 0 ? 'Tap row below to fix' : 'All shifts complete'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Official Holidays</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {monthHolidays.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {monthHolidays.length > 0 ? monthHolidays[0].name : 'None this month'}
          </p>
        </div>
      </section>

      {/* Two-Column Action & Review Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Missing Checkouts Queue */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Missing Checkout Review
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Reports stay unblocked · Tap any entry to set exact check-out or leave
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="inline-flex min-h-[40px] items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-900 whitespace-nowrap cursor-pointer"
            >
              <span>All Logs</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {missingLogs.length === 0 ? (
            <div className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center">
              <p className="text-sm font-medium text-slate-800">
                No missing check-outs for {formatMonthLabel(month)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Every biometric punch is cleanly paired and ready for payroll export.
              </p>
            </div>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {missingLogs.slice(0, 6).map((log) => (
                <button
                  key={`${log.userId}_${log.date}`}
                  type="button"
                  onClick={() => onQuickFixLog(log)}
                  className="flex min-h-[58px] w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                      <AlertTriangle className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        <span className="font-mono text-slate-500">#{log.userId}</span>{' '}
                        {log.employeeName}
                      </p>
                      <p className="text-xs text-slate-500">
                        <span className="font-mono">{log.date} ({log.dayShort})</span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>In 1: <strong className="font-mono text-slate-700">{log.in1 || '—'}</strong></span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span className="font-medium text-amber-700">Missing Out</span>
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-teal-700 whitespace-nowrap">
                    Fix Now
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Quick Export & Monthly Operations */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Export Center
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Generate print-ready PDF &amp; multi-sheet Excel reports offline
          </p>

          <div className="mt-4 divide-y divide-slate-100">
            <button
              type="button"
              onClick={() => onExportAction('att_xlsx')}
              className="flex min-h-[58px] w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50 cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">Attendance Workbook (.xlsx)</p>
                <p className="text-xs text-slate-500">Summary + 1 Separate Tab per Employee (In 1 – Out 3)</p>
              </div>
              <FileSpreadsheet className="h-5 w-5 shrink-0 text-emerald-700" />
            </button>

            <button
              type="button"
              onClick={() => onExportAction('att_pdf')}
              className="flex min-h-[58px] w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50 cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">Attendance Report (.pdf)</p>
                <p className="text-xs text-slate-500">Landscape A4 · Summary + 1 Page per Employee</p>
              </div>
              <FileText className="h-5 w-5 shrink-0 text-rose-700" />
            </button>

            <button
              type="button"
              onClick={() => onExportAction('pay_xlsx')}
              className="flex min-h-[58px] w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50 cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">Payroll Salary Sheet (.xlsx)</p>
                <p className="text-xs text-slate-500">Single sheet · 70/30 split, Bonus, Fine, Loan</p>
              </div>
              <FileSpreadsheet className="h-5 w-5 shrink-0 text-teal-700" />
            </button>

            <button
              type="button"
              onClick={() => onExportAction('pay_pdf')}
              className="flex min-h-[58px] w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50 cursor-pointer"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">Individual Salary Slips (.pdf)</p>
                <p className="text-xs text-slate-500">1 dedicated A4 slip page per employee</p>
              </div>
              <FileText className="h-5 w-5 shrink-0 text-slate-900" />
            </button>
          </div>

          <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => onNavigate('employees')}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Users className="h-4 w-4" />
              <span>Staff Profiles</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('sync')}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <CalendarDays className="h-4 w-4" />
              <span>Holidays &amp; Sync</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
