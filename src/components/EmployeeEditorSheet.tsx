import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { DayOfWeekName, EmployeeProfile } from '../types';
import { getPolicyWeeklyOffCount } from '../engine/payrollEngine';

interface EmployeeEditorSheetProps {
  employee: EmployeeProfile | null; // null => create new
  existingIds: number[];
  currency: string;
  onSave: (profile: EmployeeProfile, originalUserId?: number) => void;
  onDelete?: (userId: number) => void;
  onClose: () => void;
}

const WEEKLY_OFF_OPTIONS: DayOfWeekName[] = [
  'Sunday',
  'None',
  'Saturday',
  'Friday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
];

export const EmployeeEditorSheet: React.FC<EmployeeEditorSheetProps> = ({
  employee,
  existingIds,
  currency,
  onSave,
  onDelete,
  onClose,
}) => {
  const nextSuggestedId = existingIds.length > 0 ? Math.max(...existingIds) + 1 : 1;

  const [userId, setUserId] = useState<string>(String(employee?.userId ?? nextSuggestedId));
  const [name, setName] = useState<string>(employee?.name ?? '');
  const [department, setDepartment] = useState<string>(employee?.department ?? 'Operations');
  const [designation, setDesignation] = useState<string>(employee?.designation ?? 'Staff Member');
  const [shiftHours, setShiftHours] = useState<string>(String(employee?.shiftHours ?? 8));
  const [fixedSalaryCap, setFixedSalaryCap] = useState<string>(
    String(employee?.fixedSalaryCap ?? 80000)
  );
  const [weeklyOffDay, setWeeklyOffDay] = useState<DayOfWeekName>(
    employee?.weeklyOffDay ?? 'Sunday'
  );
  const [bonus, setBonus] = useState<string>(String(employee?.bonus ?? 0));
  const [fine, setFine] = useState<string>(String(employee?.fine ?? 0));
  const [loan, setLoan] = useState<string>(String(employee?.loan ?? 0));
  const [error, setError] = useState<string>('');
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  const policyOffCount = getPolicyWeeklyOffCount(weeklyOffDay);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedId = Math.floor(Number(userId));
    if (!Number.isFinite(parsedId) || parsedId <= 0) {
      setError('User ID must be a positive number (matching ZKTeco device ID).');
      return;
    }
    const isDuplicate =
      existingIds.includes(parsedId) && (!employee || employee.userId !== parsedId);
    if (isDuplicate) {
      setError(`User ID #${parsedId} already exists. Please choose a unique numeric ID.`);
      return;
    }
    if (!name.trim()) {
      setError('Employee name is required.');
      return;
    }
    const parsedShift = Number(shiftHours);
    if (!Number.isFinite(parsedShift) || parsedShift <= 0 || parsedShift > 24) {
      setError('Shift hours must be between 1 and 24 (e.g., 8 or 7.25).');
      return;
    }
    const parsedCap = Number(fixedSalaryCap);
    if (!Number.isFinite(parsedCap) || parsedCap < 0) {
      setError('Fixed Salary Cap must be a valid non-negative amount.');
      return;
    }

    onSave(
      {
        userId: parsedId,
        name: name.trim(),
        department: department.trim() || 'General',
        designation: designation.trim() || 'Employee',
        shiftHours: parsedShift,
        fixedSalaryCap: parsedCap,
        weeklyOffDay,
        bonus: Math.max(0, Number(bonus) || 0),
        fine: Math.max(0, Number(fine) || 0),
        loan: Math.max(0, Number(loan) || 0),
      },
      employee?.userId
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-5 pt-3 pb-4">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-900">
                {employee ? `Edit Employee #${employee.userId}` : 'Add Employee Profile'}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Saved locally in user_settings.json format · Auto-sorted by User ID
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close employee editor"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="emp-uid" className="mb-1 block text-xs font-medium text-slate-600">
                ZKTeco User ID
              </label>
              <input
                id="emp-uid"
                type="number"
                min={1}
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="emp-name" className="mb-1 block text-xs font-medium text-slate-600">
                Full Name
              </label>
              <input
                id="emp-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Ahmed Raza"
                className="h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="emp-dept" className="mb-1 block text-xs font-medium text-slate-600">
                Department
              </label>
              <input
                id="emp-dept"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="emp-desig" className="mb-1 block text-xs font-medium text-slate-600">
                Designation
              </label>
              <input
                id="emp-desig"
                type="text"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="emp-shift" className="text-xs font-medium text-slate-600">
                  Shift Hours
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setShiftHours('8')}
                    className={`rounded-md px-2 py-0.5 font-mono cursor-pointer ${
                      shiftHours === '8'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    8h
                  </button>
                  <button
                    type="button"
                    onClick={() => setShiftHours('4')}
                    className={`rounded-md px-2 py-0.5 font-mono cursor-pointer ${
                      shiftHours === '4'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    4h
                  </button>
                  <button
                    type="button"
                    onClick={() => setShiftHours('7.25')}
                    className={`rounded-md px-2 py-0.5 font-mono cursor-pointer ${
                      shiftHours === '7.25'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    7.25h
                  </button>
                </div>
              </div>
              <input
                id="emp-shift"
                type="number"
                step="0.25"
                min={1}
                max={24}
                value={shiftHours}
                onChange={(e) => setShiftHours(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="emp-off" className="mb-1 block text-xs font-medium text-slate-600">
                Weekly Off Day · Policy Shows {policyOffCount} Off{policyOffCount > 1 ? 's' : ''}
              </label>
              <select
                id="emp-off"
                value={weeklyOffDay}
                onChange={(e) => setWeeklyOffDay(e.target.value as DayOfWeekName)}
                className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                {WEEKLY_OFF_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d === 'Sunday' || d === 'None'
                      ? `${d} (1 Weekly Off — Sunday)`
                      : `Sunday + ${d} (2 Weekly Offs)`}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-4">
            <label htmlFor="emp-cap" className="mb-1 block text-xs font-medium text-slate-600">
              Fixed Monthly Salary Cap ({currency}) — 70% Basic / 30% Daily Allowance
            </label>
            <input
              id="emp-cap"
              type="number"
              min={0}
              step={500}
              value={fixedSalaryCap}
              onChange={(e) => setFixedSalaryCap(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-200 px-3.5 font-mono text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="emp-bonus" className="mb-1 block text-xs font-medium text-slate-600">
                Bonus (+)
              </label>
              <input
                id="emp-bonus"
                type="number"
                min={0}
                value={bonus}
                onChange={(e) => setBonus(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-emerald-800 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="emp-fine" className="mb-1 block text-xs font-medium text-slate-600">
                Fine (-)
              </label>
              <input
                id="emp-fine"
                type="number"
                min={0}
                value={fine}
                onChange={(e) => setFine(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-rose-800 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="emp-loan" className="mb-1 block text-xs font-medium text-slate-600">
                Loan (-)
              </label>
              <input
                id="emp-loan"
                type="number"
                min={0}
                value={loan}
                onChange={(e) => setLoan(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-amber-800 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {employee && onDelete ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onDelete(employee.userId);
                      onClose();
                    }}
                    className="h-11 rounded-xl bg-rose-600 px-4 text-xs font-medium text-white hover:bg-rose-700 cursor-pointer"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-11 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-600 cursor-pointer"
                  >
                    Keep
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-200 px-3.5 text-sm font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Delete</span>
                </button>
              )
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-11 flex-1 rounded-xl border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:flex-none cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-11 flex-1 rounded-xl bg-slate-900 px-5 text-sm font-medium text-white hover:bg-slate-800 sm:flex-none cursor-pointer"
              >
                {employee ? 'Update Profile' : 'Add Employee'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
