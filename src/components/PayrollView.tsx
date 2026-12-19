import React, { useState } from 'react';
import { ChevronDown, ChevronUp, FileSpreadsheet, FileText, Pencil } from 'lucide-react';
import type { ComputedEmployeeReport, EmployeeProfile, PayrollPolicy } from '../types';
import { formatMoney } from '../exporters/reportExporters';

interface PayrollViewProps {
  reports: ComputedEmployeeReport[];
  policy: PayrollPolicy;
  onExportPayrollExcel: () => void;
  onExportAllSlipsPdf: () => void;
  onExportSingleSlipPdf: (report: ComputedEmployeeReport) => void;
  onEditEmployee: (emp: EmployeeProfile) => void;
}

export const PayrollView: React.FC<PayrollViewProps> = ({
  reports,
  policy,
  onExportPayrollExcel,
  onExportAllSlipsPdf,
  onExportSingleSlipPdf,
  onEditEmployee,
}) => {
  const [expandedUserId, setExpandedUserId] = useState<number | null>(
    reports[0]?.employee.userId ?? null
  );

  const cur = policy.currencySymbol;
  const totalCap = reports.reduce((s, r) => s + r.employee.fixedSalaryCap, 0);
  const totalGross = reports.reduce((s, r) => s + r.grossSalary, 0);
  const totalBonus = reports.reduce((s, r) => s + r.bonus, 0);
  const totalDeductions = reports.reduce((s, r) => s + r.fine + r.loan, 0);
  const totalNet = reports.reduce((s, r) => s + r.netSalary, 0);

  return (
    <div className="space-y-5">
      {/* Header & Exports */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Monthly Payroll Sheet (70/30 Split &amp; Cap)
          </h2>
          <p className="text-xs text-slate-500">
            70% Basic earned by final hours · 30% Daily Allowance earned by payable working days · Capped at Fixed Salary
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportPayrollExcel}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            <span>Salary Sheet (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={onExportAllSlipsPdf}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap cursor-pointer"
          >
            <FileText className="h-4 w-4" />
            <span>All Salary Slips (.pdf)</span>
          </button>
        </div>
      </div>

      {/* Totals Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Total Salary Cap</p>
          <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {formatMoney(totalCap, cur)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Gross (Capped)</p>
          <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {formatMoney(totalGross, cur)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Bonus / Ded.</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
            <span className="text-emerald-700">+{totalBonus.toLocaleString()}</span>
            <span className="mx-1 text-slate-400">/</span>
            <span className="text-rose-700">-{totalDeductions.toLocaleString()}</span>
          </p>
        </div>
        <div className="rounded-2xl bg-slate-900 p-4 text-white">
          <p className="text-xs text-slate-400">Net Disbursement</p>
          <p className="mt-1 font-mono text-lg font-bold tabular-nums">
            {formatMoney(totalNet, cur)}
          </p>
        </div>
      </div>

      {/* Employee Payroll Cards (Expandable on Mobile & Desktop) */}
      <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {reports.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No employee records available to compute payroll.
          </div>
        ) : (
          reports.map((r) => {
            const isOpen = expandedUserId === r.employee.userId;
            return (
              <div key={r.employee.userId}>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedUserId(isOpen ? null : r.employee.userId)
                  }
                  className="flex min-h-[68px] w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-slate-50 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums">
                        #{r.employee.userId}
                      </span>
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {r.employee.name}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      <span>{r.employee.department}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{r.attendancePct.toFixed(1)}% att.</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {r.finalWorkHours.toFixed(1)}h / {r.allowedHours.toFixed(0)}h
                      </span>
                      {r.missingOutDays > 0 && (
                        <>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className="font-medium text-amber-700">
                            {r.missingOutDays} Missing Out
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatMoney(r.netSalary, cur)}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                        Cap {Math.round(r.employee.fixedSalaryCap).toLocaleString()}
                      </p>
                    </div>
                    {isOpen ? (
                      <ChevronUp className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-slate-100 bg-slate-50/80 px-4 py-4 sm:px-5">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <div className="space-y-1.5 text-xs">
                        <p className="font-semibold text-slate-800">Hours &amp; Policy</p>
                        <div className="flex justify-between text-slate-600">
                          <span>Shift / Weekly Offs</span>
                          <span className="font-mono text-slate-900 tabular-nums">
                            {r.employee.shiftHours}h · {r.policyWeeklyOffs} off{r.policyWeeklyOffs > 1 ? 's' : ''}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Working / Payable Days</span>
                          <span className="font-mono text-slate-900 tabular-nums">
                            {r.workingDays} / {r.payableAllowanceDays}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Machine / Break / Holiday</span>
                          <span className="font-mono text-slate-900 tabular-nums">
                            {r.totalMachineHours.toFixed(1)}h / -{r.totalBreakDeduction.toFixed(1)}h / +{r.totalHolidayCredit.toFixed(1)}h
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        <p className="font-semibold text-slate-800">70/30 Earnings Split</p>
                        <div className="flex justify-between text-slate-600">
                          <span>Basic Earned (70%)</span>
                          <span className="font-mono text-slate-900 tabular-nums">
                            {formatMoney(r.earnedBasic, cur)}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Daily Allowance (30%)</span>
                          <span className="font-mono text-slate-900 tabular-nums">
                            {formatMoney(r.earnedAllowance, cur)}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Gross {r.isCapped ? '(Capped at Max)' : '(Within Cap)'}</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatMoney(r.grossSalary, cur)}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1.5 text-xs">
                        <p className="font-semibold text-slate-800">Adjustments &amp; Net</p>
                        <div className="flex justify-between text-slate-600">
                          <span>Bonus</span>
                          <span className="font-mono text-emerald-700 tabular-nums">
                            + {formatMoney(r.bonus, cur)}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Fine / Loan</span>
                          <span className="font-mono text-rose-700 tabular-nums">
                            - {formatMoney(r.fine + r.loan, cur)}
                          </span>
                        </div>
                        <div className="flex justify-between border-t border-slate-200 pt-1.5 font-semibold text-slate-900">
                          <span>Net Payable</span>
                          <span className="font-mono text-teal-800 tabular-nums">
                            {formatMoney(r.netSalary, cur)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 pt-3">
                      <button
                        type="button"
                        onClick={() => onEditEmployee(r.employee)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Edit Bonus / Fine / Loan</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onExportSingleSlipPdf(r)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        <span>Download Slip PDF</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
