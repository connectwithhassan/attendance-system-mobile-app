import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Pencil, Search } from 'lucide-react';
import type { ComputedDailyLog, ComputedEmployeeReport } from '../types';

interface AttendanceViewProps {
  reports: ComputedEmployeeReport[];
  onSelectLog: (log: ComputedDailyLog) => void;
  onExportExcel: (targetReports?: ComputedEmployeeReport[]) => void;
  onExportPdf: (targetReports?: ComputedEmployeeReport[]) => void;
}

type LogFilter = 'all' | 'missing' | 'multiple' | 'leave' | 'absent';
type ViewSubTab = 'daily' | 'summary';

function statusTextClass(status: ComputedDailyLog['status']): string {
  switch (status) {
    case 'Present':
    case 'Present (Multiple Punches)':
      return 'text-emerald-700';
    case 'Missing Out':
      return 'text-amber-700 font-semibold';
    case 'WFH':
    case 'Paid Leave':
    case 'Official Holiday':
      return 'text-teal-700';
    case 'Absent':
    case 'Unpaid Leave':
      return 'text-rose-700';
    default:
      return 'text-slate-400';
  }
}

export const AttendanceView: React.FC<AttendanceViewProps> = ({
  reports,
  onSelectLog,
  onExportExcel,
  onExportPdf,
}) => {
  const [subTab, setSubTab] = useState<ViewSubTab>('daily');
  const [statusFilter, setStatusFilter] = useState<LogFilter>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');
  const [search, setSearch] = useState<string>('');

  const effectiveEmployeeFilter = useMemo(() => {
    if (employeeFilter === 'all') return 'all';
    return reports.some((r) => String(r.employee.userId) === employeeFilter)
      ? employeeFilter
      : 'all';
  }, [reports, employeeFilter]);

  const filteredReports = useMemo(
    () =>
      reports.filter(
        (r) =>
          effectiveEmployeeFilter === 'all' ||
          String(r.employee.userId) === effectiveEmployeeFilter
      ),
    [reports, effectiveEmployeeFilter]
  );

  const selectedEmployee =
    effectiveEmployeeFilter !== 'all' ? filteredReports[0]?.employee ?? null : null;

  const filteredLogs = useMemo(() => {
    const query = search.trim().toLowerCase();
    return filteredReports
      .flatMap((r) => r.dailyLogs)
      .filter((log) => {
        if (statusFilter === 'missing' && log.status !== 'Missing Out') return false;
        if (statusFilter === 'multiple' && log.status !== 'Present (Multiple Punches)') return false;
        if (
          statusFilter === 'leave' &&
          log.status !== 'WFH' &&
          log.status !== 'Paid Leave' &&
          log.status !== 'Unpaid Leave' &&
          log.status !== 'Official Holiday'
        ) {
          return false;
        }
        if (statusFilter === 'absent' && log.status !== 'Absent' && log.status !== 'Unpaid Leave') {
          return false;
        }
        if (query) {
          const hay = `${log.userId} ${log.employeeName} ${log.date} ${log.status} ${log.remarks}`.toLowerCase();
          return hay.includes(query);
        }
        return true;
      });
  }, [filteredReports, statusFilter, search]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-xl bg-slate-200/70 p-1 self-start">
          <button
            type="button"
            onClick={() => setSubTab('daily')}
            className={`min-h-[40px] rounded-lg px-4 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'daily'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daily Logs (In 1 – Out 3)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('summary')}
            className={`min-h-[40px] rounded-lg px-4 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'summary'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Employee Summary
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onExportExcel(filteredReports)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            <span>
              {selectedEmployee ? `Excel (#${selectedEmployee.userId})` : 'Excel (.xlsx)'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onExportPdf(filteredReports)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <FileText className="h-4 w-4" />
            <span>
              {selectedEmployee ? `PDF (#${selectedEmployee.userId})` : 'Landscape PDF'}
            </span>
          </button>
        </div>
      </div>

      {subTab === 'summary' ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="px-4 py-3">ID</th>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-3 py-3 text-right">Shift</th>
                  <th className="px-3 py-3 text-right">Offs</th>
                  <th className="px-3 py-3 text-right">Allowed Hrs</th>
                  <th className="px-3 py-3 text-right">Work Hrs</th>
                  <th className="px-3 py-3 text-right">Att. %</th>
                  <th className="px-3 py-3 text-right">Diff</th>
                  <th className="px-3 py-3 text-right">Present</th>
                  <th className="px-3 py-3 text-right">Miss Out</th>
                  <th className="px-4 py-3 text-right">Absents</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reports.map((r) => (
                  <tr
                    key={r.employee.userId}
                    onClick={() => {
                      setEmployeeFilter(String(r.employee.userId));
                      setSubTab('daily');
                    }}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-500 tabular-nums">
                      #{r.employee.userId}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{r.employee.name}</p>
                      <p className="text-xs text-slate-500">{r.employee.department}</p>
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {r.employee.shiftHours}h
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {r.policyWeeklyOffs}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {r.allowedHours.toFixed(1)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {r.finalWorkHours.toFixed(1)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs font-semibold text-teal-700 tabular-nums">
                      {r.attendancePct.toFixed(1)}%
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono text-xs tabular-nums ${
                        r.hoursDiff >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {r.hoursDiff >= 0 ? '+' : ''}
                      {r.hoursDiff.toFixed(1)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs text-slate-800 tabular-nums">
                      {r.presentDays}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono text-xs font-medium tabular-nums ${
                        r.missingOutDays > 0 ? 'text-amber-700' : 'text-slate-400'
                      }`}
                    >
                      {r.missingOutDays}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs font-medium tabular-nums ${
                        r.absentDays > 0 ? 'text-rose-700' : 'text-slate-400'
                      }`}
                    >
                      {r.absentDays}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-200/70 p-1">
              {(
                [
                  ['all', 'All'],
                  ['missing', 'Missing Out'],
                  ['multiple', 'Multi-Punch'],
                  ['leave', 'WFH / Leave'],
                  ['absent', 'Absent'],
                ] as Array<[LogFilter, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`min-h-[38px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                aria-label="Filter by employee"
                value={effectiveEmployeeFilter}
                onChange={(e) => setEmployeeFilter(e.target.value)}
                className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
              >
                <option value="all">All Employees ({reports.length})</option>
                {reports.map((r) => (
                  <option key={r.employee.userId} value={String(r.employee.userId)}>
                    #{r.employee.userId} — {r.employee.name}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search date, name, note..."
                  className="h-11 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none sm:w-56"
                />
              </div>
            </div>
          </div>

          <p className="text-xs text-slate-500">
            Showing {filteredLogs.length} daily records · Tap or double-click any row to fix check-in/out times or mark WFH/Leave.
          </p>

          {/* Mobile Tap List (< md) */}
          <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white md:hidden">
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No attendance logs match the active filter.
              </div>
            ) : (
              filteredLogs.slice(0, 120).map((log) => (
                <button
                  key={`${log.userId}_${log.date}`}
                  type="button"
                  onClick={() => onSelectLog(log)}
                  className="flex w-full items-start justify-between gap-3 p-4 text-left active:bg-slate-50 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-700">#{log.userId}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{log.date} ({log.dayShort})</span>
                      {log.isManualOverride && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-teal-700">Adjusted</span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-sm font-medium text-slate-900">
                      {log.employeeName}
                    </p>
                    <p className={`mt-0.5 text-xs ${statusTextClass(log.status)}`}>{log.status}</p>
                    {log.rawPunches.length > 0 && (
                      <p className="mt-1.5 font-mono text-xs text-slate-600 tabular-nums">
                        {log.in1 && `In1 ${log.in1}`}
                        {log.out1 && ` · Out1 ${log.out1}`}
                        {log.in2 && ` · In2 ${log.in2}`}
                        {log.out2 && ` · Out2 ${log.out2}`}
                        {log.in3 && ` · In3 ${log.in3}`}
                        {log.out3 && ` · Out3 ${log.out3}`}
                      </p>
                    )}
                    {log.remarks && (
                      <p className="mt-1 truncate text-xs text-slate-500">{log.remarks}</p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {log.finalHours.toFixed(2)}h
                    </span>
                    <Pencil className="h-3.5 w-3.5 text-slate-400" />
                  </div>
                </button>
              ))
            )}
          </div>

          {/* Desktop / Tablet Full Punch Grid (md+) */}
          <section className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500">
                    <th className="px-3.5 py-3">Date</th>
                    <th className="px-3 py-3">ID</th>
                    <th className="px-3 py-3">Employee</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-2.5 py-3 font-mono">In 1</th>
                    <th className="px-2.5 py-3 font-mono">Out 1</th>
                    <th className="px-2.5 py-3 font-mono">In 2</th>
                    <th className="px-2.5 py-3 font-mono">Out 2</th>
                    <th className="px-2.5 py-3 font-mono">In 3</th>
                    <th className="px-2.5 py-3 font-mono">Out 3</th>
                    <th className="px-3 py-3 text-right">Final Hrs</th>
                    <th className="px-3.5 py-3">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLogs.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-4 py-10 text-center text-sm text-slate-500">
                        No attendance logs match your current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredLogs.slice(0, 250).map((log) => (
                      <tr
                        key={`${log.userId}_${log.date}`}
                        onDoubleClick={() => onSelectLog(log)}
                        onClick={() => onSelectLog(log)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap tabular-nums">
                          {log.date}{' '}
                          <span className="text-slate-400">{log.dayShort}</span>
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium text-slate-500 tabular-nums">
                          #{log.userId}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                          {log.employeeName}
                        </td>
                        <td className={`px-3 py-2.5 whitespace-nowrap ${statusTextClass(log.status)}`}>
                          {log.status}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-slate-700 tabular-nums">
                          {log.in1 || '—'}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-slate-700 tabular-nums">
                          {log.out1 || '—'}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-slate-700 tabular-nums">
                          {log.in2 || '—'}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-slate-700 tabular-nums">
                          {log.out2 || '—'}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-slate-700 tabular-nums">
                          {log.in3 || '—'}
                        </td>
                        <td className="px-2.5 py-2.5 font-mono text-slate-700 tabular-nums">
                          {log.out3 || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {log.finalHours.toFixed(2)}
                        </td>
                        <td className="max-w-[180px] truncate px-3.5 py-2.5 text-slate-500">
                          {log.remarks || (log.isManualOverride ? 'HR adjusted' : '')}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
