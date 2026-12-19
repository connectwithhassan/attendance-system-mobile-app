import React, { useState } from 'react';
import { Clock, RotateCcw, X } from 'lucide-react';
import type { ComputedDailyLog, DayOverrideMode, ManualAdjustment } from '../types';
import { formatMinutesToHHMM, parseTimeToMinutes } from '../engine/payrollEngine';

interface DayAdjustmentSheetProps {
  log: ComputedDailyLog;
  shiftHours: number;
  existingAdjustment?: ManualAdjustment;
  onSave: (adjustment: ManualAdjustment | null) => void;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{ value: DayOverrideMode; label: string }> = [
  { value: 'MANUAL_PUNCHES', label: 'Fix Punches' },
  { value: 'WFH', label: 'WFH' },
  { value: 'PAID_LEAVE', label: 'Paid Leave' },
  { value: 'UNPAID_LEAVE', label: 'Unpaid Leave' },
];

export const DayAdjustmentSheet: React.FC<DayAdjustmentSheetProps> = ({
  log,
  shiftHours,
  existingAdjustment,
  onSave,
  onClose,
}) => {
  const initialMode: DayOverrideMode =
    existingAdjustment && existingAdjustment.mode !== 'NONE'
      ? existingAdjustment.mode
      : 'MANUAL_PUNCHES';

  const [mode, setMode] = useState<DayOverrideMode>(initialMode);
  const [slots, setSlots] = useState<string[]>(() => {
    const base =
      existingAdjustment?.mode === 'MANUAL_PUNCHES'
        ? existingAdjustment.punches
        : log.rawPunches;
    return [
      base[0] ?? '',
      base[1] ?? '',
      base[2] ?? '',
      base[3] ?? '',
      base[4] ?? '',
      base[5] ?? '',
    ];
  });
  const [reason, setReason] = useState<string>(existingAdjustment?.reason ?? log.remarks ?? '');

  const handleSlotChange = (index: number, value: string) => {
    setSlots((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
  };

  const handleAutoFillCheckout = () => {
    // Auto-fill checkout relative to actual In punch (supports flexible shifts like 09:00–17:30 or 14:00–22:30)
    const filled = slots.filter(Boolean);
    const totalShiftMins =
      shiftHours >= 8 ? Math.round((shiftHours + 0.5) * 60) : Math.round(shiftHours * 60);
    if (filled.length % 2 === 1 && filled.length < 6) {
      const lastIn = filled[filled.length - 1];
      const mins = parseTimeToMinutes(lastIn);
      if (mins !== null) {
        const outTime = formatMinutesToHHMM(mins + totalShiftMins);
        const next = [...slots];
        next[filled.length] = outTime;
        setSlots(next);
        setMode('MANUAL_PUNCHES');
        if (!reason.trim()) {
          setReason('Missing check-out fixed by HR');
        }
      }
    } else if (filled.length === 0) {
      const outTime = formatMinutesToHHMM(9 * 60 + totalShiftMins);
      setSlots(['09:00', outTime, '', '', '', '']);
      setMode('MANUAL_PUNCHES');
      if (!reason.trim()) {
        setReason('Manual full shift entry');
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPunches = slots.map((s) => s.trim()).filter(Boolean);

    onSave({
      userId: log.userId,
      date: log.date,
      mode,
      punches: mode === 'MANUAL_PUNCHES' ? cleanedPunches : [],
      reason: reason.trim(),
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  const slotLabels = ['In 1', 'Out 1', 'In 2', 'Out 2', 'In 3', 'Out 3'];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 border-b border-slate-200 bg-white px-5 pt-3 pb-4">
          <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300 sm:hidden" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-semibold text-slate-900">
                Adjust Attendance Log
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                <span className="font-mono font-medium text-slate-700">#{log.userId}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{log.employeeName}</span>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono">{log.date} ({log.dayShort})</span>
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close adjustment sheet"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-5">
          {/* Segmented Mode Control */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-2">
              Adjustment Type
            </label>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 sm:grid-cols-4">
              {MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setMode(opt.value)}
                  className={`min-h-[40px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    mode === opt.value
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {mode === 'MANUAL_PUNCHES' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  Biometric Punch Pairs (In 1 – Out 3)
                </span>
                <button
                  type="button"
                  onClick={handleAutoFillCheckout}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-50 px-3 text-xs font-medium text-teal-800 hover:bg-teal-100 whitespace-nowrap cursor-pointer"
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>Auto-Fill Out (+{shiftHours}h)</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {slotLabels.map((label, idx) => (
                  <div key={label}>
                    <label
                      htmlFor={`punch-slot-${idx}`}
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      {label}
                    </label>
                    <input
                      id={`punch-slot-${idx}`}
                      type="time"
                      value={slots[idx]}
                      onChange={(e) => handleSlotChange(idx, e.target.value)}
                      className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-500">
                Leave unused slots blank. Adding more than 2 punches automatically classifies the day as Present (Multiple Punches).
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-700">
              {mode === 'WFH' && (
                <span>
                  Marks this date as <strong>Work From Home</strong>, crediting full effective shift hours and counting toward daily allowance.
                </span>
              )}
              {mode === 'PAID_LEAVE' && (
                <span>
                  Marks this date as <strong>Approved Paid Leave</strong>, crediting full effective shift hours and daily allowance.
                </span>
              )}
              {mode === 'UNPAID_LEAVE' && (
                <span>
                  Marks this date as <strong>Unpaid Leave</strong> (0 work hours credited, excluded from daily allowance).
                </span>
              )}
            </div>
          )}

          <div>
            <label htmlFor="adj-reason" className="mb-1.5 block text-xs font-medium text-slate-600">
              Reason / HR Remarks
            </label>
            <input
              id="adj-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Forgot biometric check-out, Client site visit, Sick leave"
              className="h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {existingAdjustment ? (
              <button
                type="button"
                onClick={() => {
                  onSave(null);
                  onClose();
                }}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Revert to Device Log</span>
              </button>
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
                className="h-11 flex-1 rounded-xl bg-teal-700 px-5 text-sm font-medium text-white hover:bg-teal-800 sm:flex-none cursor-pointer"
              >
                Save Adjustment
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
