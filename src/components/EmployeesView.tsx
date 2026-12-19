import React, { useMemo, useState } from 'react';
import { ChevronRight, Plus, Search } from 'lucide-react';
import type { EmployeeProfile } from '../types';
import { getPolicyWeeklyOffCount } from '../engine/payrollEngine';
import { formatMoney } from '../exporters/reportExporters';

interface EmployeesViewProps {
  employees: EmployeeProfile[];
  currency: string;
  onAddNew: () => void;
  onEdit: (emp: EmployeeProfile) => void;
}

export const EmployeesView: React.FC<EmployeesViewProps> = ({
  employees,
  currency,
  onAddNew,
  onEdit,
}) => {
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('all');

  const sortedEmployees = useMemo(
    () => [...employees].sort((a, b) => a.userId - b.userId),
    [employees]
  );

  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department).filter(Boolean));
    return Array.from(set).sort();
  }, [employees]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedEmployees.filter((emp) => {
      if (department !== 'all' && emp.department !== department) return false;
      if (!q) return true;
      return `${emp.userId} ${emp.name} ${emp.department} ${emp.designation}`
        .toLowerCase()
        .includes(q);
    });
  }, [sortedEmployees, department, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, name, role..."
              className="h-11 w-full rounded-xl border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none sm:w-64"
            />
          </div>
          <select
            aria-label="Filter by department"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:border-teal-600 focus:outline-none"
          >
            <option value="all">All Departments ({employees.length})</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={onAddNew}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Add Employee</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-800">No employees found</p>
          <p className="mt-1 text-xs text-slate-500">
            Add an employee profile or import a ZKTeco punch log to populate profiles automatically.
          </p>
          <button
            type="button"
            onClick={onAddNew}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Create First Profile</span>
          </button>
        </div>
      ) : (
        <>
          {/* Mobile Tap Rows (< md) */}
          <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white md:hidden">
            {filtered.map((emp) => {
              const policyOffs = getPolicyWeeklyOffCount(emp.weeklyOffDay);
              return (
                <button
                  key={emp.userId}
                  type="button"
                  onClick={() => onEdit(emp)}
                  className="flex min-h-[72px] w-full items-center justify-between gap-3 p-4 text-left active:bg-slate-50 cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-teal-700 tabular-nums">
                        #{emp.userId}
                      </span>
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {emp.name}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {emp.department} · {emp.designation}
                    </p>
                    <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                      {emp.shiftHours}h shift · {policyOffs} off{policyOffs > 1 ? 's' : ''} ({emp.weeklyOffDay}) · Cap {formatMoney(emp.fixedSalaryCap, currency)}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>
              );
            })}
          </div>

          {/* Desktop Table (md+) */}
          <section className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="px-4 py-3">User ID</th>
                    <th className="px-4 py-3">Employee</th>
                    <th className="px-4 py-3">Department &amp; Role</th>
                    <th className="px-3 py-3 text-right">Shift Hrs</th>
                    <th className="px-3 py-3">Weekly Off Policy</th>
                    <th className="px-3 py-3 text-right">Salary Cap</th>
                    <th className="px-3 py-3 text-right">Bonus</th>
                    <th className="px-3 py-3 text-right">Fine / Loan</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((emp) => {
                    const policyOffs = getPolicyWeeklyOffCount(emp.weeklyOffDay);
                    return (
                      <tr
                        key={emp.userId}
                        onClick={() => onEdit(emp)}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-teal-700 tabular-nums">
                          #{emp.userId}
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">{emp.name}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <span className="font-medium text-slate-800">{emp.department}</span>
                          <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                          <span>{emp.designation}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs text-slate-800 tabular-nums">
                          {emp.shiftHours}h
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600">
                          <span className="font-mono font-semibold text-slate-800">{policyOffs}</span>
                          <span className="mx-1.5 text-slate-400" aria-hidden="true">·</span>
                          <span>{emp.weeklyOffDay}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {formatMoney(emp.fixedSalaryCap, currency)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs text-emerald-700 tabular-nums">
                          {emp.bonus > 0 ? `+${emp.bonus.toLocaleString()}` : '—'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs text-rose-700 tabular-nums">
                          {emp.fine + emp.loan > 0
                            ? `-${(emp.fine + emp.loan).toLocaleString()}`
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-right text-xs font-medium text-teal-700">
                          Edit
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
