import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  CalendarCheck2,
  FileSpreadsheet,
  LayoutDashboard,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type {
  ComputedDailyLog,
  ComputedEmployeeReport,
  EmployeeProfile,
  ManualAdjustment,
  OfficialHoliday,
  PayrollPolicy,
  RawPunch,
  TMSStoreState,
  UserSettingsJsonExport,
} from './types';
import { createSampleDataset, loadStore, saveStore } from './data/storage';
import { computeMonthlyReports, getAdjustmentKey } from './engine/payrollEngine';
import {
  exportAttendanceExcel,
  exportAttendancePdf,
  exportHolidaysJson,
  exportPayrollExcel,
  exportSalarySlipsPdf,
  exportUserSettingsJson,
  formatMonthLabel,
} from './exporters/reportExporters';
import { OverviewView } from './components/OverviewView';
import { AttendanceView } from './components/AttendanceView';
import { EmployeesView } from './components/EmployeesView';
import { PayrollView } from './components/PayrollView';
import { DeviceAndSetupView } from './components/DeviceAndSetupView';
import { DayAdjustmentSheet } from './components/DayAdjustmentSheet';
import { EmployeeEditorSheet } from './components/EmployeeEditorSheet';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { UpdateBanner } from './components/UpdateBanner';
import { useAppUpdater } from './hooks/useAppUpdater';
import type { ZkDevicePunch, ZkDeviceUser } from './native/zktecoBridge';
import {
  openSavedAndroidFile,
  shareSavedAndroidFile,
  type SavedExportResult,
} from './native/fileExportBridge';
import type { DayOfWeekName } from './types';

type NavTab = 'overview' | 'attendance' | 'employees' | 'payroll' | 'sync';

interface ExportRetryState {
  label: string;
  errorMessage: string;
  retryFn: () => void;
}

const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', mobileLabel: 'Overview', icon: LayoutDashboard },
  { id: 'attendance', label: 'Attendance Logs', mobileLabel: 'Attendance', icon: CalendarCheck2 },
  { id: 'employees', label: 'Employees', mobileLabel: 'Staff', icon: Users },
  { id: 'payroll', label: 'Payroll & Slips', mobileLabel: 'Payroll', icon: Banknote },
  { id: 'sync', label: 'Device & Setup', mobileLabel: 'Setup', icon: SlidersHorizontal },
];

export default function App() {
  const [store, setStore] = useState<TMSStoreState>(() => loadStore());
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedLog, setSelectedLog] = useState<ComputedDailyLog | null>(null);
  const [editingEmployee, setEditingEmployee] = useState<{
    open: boolean;
    employee: EmployeeProfile | null;
  }>({ open: false, employee: null });
  const [toast, setToast] = useState<{
    message: string;
    savedFile?: SavedExportResult;
  } | null>(null);
  const [exportRetry, setExportRetry] = useState<ExportRetryState | null>(null);
  const updater = useAppUpdater();

  const showToast = (message: string, savedFile?: SavedExportResult) => {
    setToast({ message, savedFile });
  };

  useEffect(() => {
    saveStore(store);
  }, [store]);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.savedFile?.isNative ? 8000 : 3500;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  const reports = useMemo(
    () =>
      computeMonthlyReports(
        store.employees,
        store.punches,
        store.adjustments,
        store.holidays,
        store.policy,
        store.selectedMonth
      ),
    [
      store.employees,
      store.punches,
      store.adjustments,
      store.holidays,
      store.policy,
      store.selectedMonth,
    ]
  );

  const missingOutTotal = useMemo(
    () => reports.reduce((sum, r) => sum + r.missingOutDays, 0),
    [reports]
  );

  // Guarded exporter with Retry/Cancel protection if file save fails
  const runProtectedExport = async (
    label: string,
    fn: () => Promise<SavedExportResult>
  ) => {
    try {
      const saved = await fn();
      setExportRetry(null);
      showToast(`Saved to ${saved.savedPath}`, saved);
    } catch (err) {
      setExportRetry({
        label,
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Could not save the report file. Close any locked file or allow downloads and retry.',
        retryFn: () => {
          void runProtectedExport(label, fn);
        },
      });
    }
  };

  const handleExportAction = (kind: 'att_xlsx' | 'att_pdf' | 'pay_xlsx' | 'pay_pdf') => {
    if (reports.length === 0) {
      showToast('Add at least one employee before exporting reports.');
      return;
    }
    if (kind === 'att_xlsx') {
      void runProtectedExport('Attendance Workbook (.xlsx)', () =>
        exportAttendanceExcel(reports, store.policy, store.selectedMonth)
      );
    } else if (kind === 'att_pdf') {
      void runProtectedExport('Attendance Report (.pdf)', () =>
        exportAttendancePdf(reports, store.policy, store.selectedMonth)
      );
    } else if (kind === 'pay_xlsx') {
      void runProtectedExport('Payroll Sheet (.xlsx)', () =>
        exportPayrollExcel(reports, store.policy, store.selectedMonth)
      );
    } else {
      void runProtectedExport('Individual Salary Slips (.pdf)', () =>
        exportSalarySlipsPdf(reports, store.policy, store.selectedMonth)
      );
    }
  };

  const handleExportSingleSlip = (report: ComputedEmployeeReport) => {
    void runProtectedExport(`Salary Slip — ${report.employee.name}`, () =>
      exportSalarySlipsPdf([report], store.policy, store.selectedMonth)
    );
  };

  const handleSaveAdjustment = (adj: ManualAdjustment | null) => {
    if (!selectedLog) return;
    const key = getAdjustmentKey(selectedLog.userId, selectedLog.date);
    setStore((prev) => {
      const nextAdjustments = { ...prev.adjustments };
      if (!adj) {
        delete nextAdjustments[key];
      } else {
        nextAdjustments[key] = adj;
      }
      return { ...prev, adjustments: nextAdjustments };
    });
    showToast(adj ? `Saved adjustment for ${selectedLog.date}` : `Reverted ${selectedLog.date} to device log`);
  };

  const handleSaveEmployee = (profile: EmployeeProfile, originalUserId?: number) => {
    setStore((prev) => {
      const exists =
        originalUserId !== undefined
          ? prev.employees.some((e) => e.userId === originalUserId)
          : prev.employees.some((e) => e.userId === profile.userId);

      const nextEmployees = exists
        ? prev.employees.map((e) =>
            e.userId === (originalUserId ?? profile.userId) ? profile : e
          )
        : [...prev.employees, profile];

      nextEmployees.sort((a, b) => a.userId - b.userId);

      // Keep punches synced if User ID was renamed
      const nextPunches =
        originalUserId !== undefined && originalUserId !== profile.userId
          ? prev.punches.map((p) =>
              p.userId === originalUserId ? { ...p, userId: profile.userId } : p
            )
          : prev.punches;

      return {
        ...prev,
        employees: nextEmployees,
        punches: nextPunches,
      };
    });
    showToast(`Saved profile for #${profile.userId} ${profile.name}`);
  };

  const handleDeleteEmployee = (userId: number) => {
    setStore((prev) => ({
      ...prev,
      employees: prev.employees.filter((e) => e.userId !== userId),
      punches: prev.punches.filter((p) => p.userId !== userId),
    }));
    showToast(`Removed employee #${userId}`);
  };

  const handleUpdatePolicy = (patch: Partial<PayrollPolicy>) => {
    setStore((prev) => ({
      ...prev,
      policy: { ...prev.policy, ...patch },
    }));
  };

  const handleImportPunches = (
    incoming: RawPunch[],
    detectedUserIds: number[],
    sourceLabel: string
  ) => {
    setStore((prev) => {
      const existingIds = new Set(prev.employees.map((e) => e.userId));
      const newEmployees: EmployeeProfile[] = [];
      for (const uid of detectedUserIds) {
        if (!existingIds.has(uid)) {
          newEmployees.push({
            userId: uid,
            name: `Employee #${uid}`,
            department: 'General',
            designation: 'Staff',
            shiftHours: 8,
            fixedSalaryCap: 75000,
            weeklyOffDay: 'Sunday',
            bonus: 0,
            fine: 0,
            loan: 0,
          });
        }
      }

      const mergedEmployees = [...prev.employees, ...newEmployees].sort(
        (a, b) => a.userId - b.userId
      );

      // Deduplicate exact same userId + timestamp
      const seen = new Set(prev.punches.map((p) => `${p.userId}_${p.timestamp}`));
      const uniqueIncoming = incoming.filter((p) => {
        const k = `${p.userId}_${p.timestamp}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });

      // Automatically jump to the month of imported punches if present
      const firstImportedMonth = incoming[0]?.timestamp.slice(0, 7);

      return {
        ...prev,
        employees: mergedEmployees,
        punches: [...prev.punches, ...uniqueIncoming],
        selectedMonth: firstImportedMonth || prev.selectedMonth,
        lastSyncAt: new Date().toISOString(),
      };
    });
    showToast(`Loaded ${incoming.length} punches from ${sourceLabel}`);
  };

  const handleAddManualPunch = (userId: number, date: string, time: string) => {
    const newPunch: RawPunch = {
      id: `man_${Date.now()}`,
      userId,
      timestamp: `${date}T${time}`,
      source: 'manual',
    };
    setStore((prev) => ({
      ...prev,
      punches: [...prev.punches, newPunch],
    }));
    showToast(`Recorded punch #${userId} · ${date} ${time}`);
  };

  const handleAddHoliday = (date: string, name: string) => {
    const newHol: OfficialHoliday = {
      id: `hol_${Date.now()}`,
      date,
      name,
    };
    setStore((prev) => ({
      ...prev,
      holidays: [...prev.holidays, newHol],
    }));
    showToast(`Added official holiday: ${name}`);
  };

  const handleDeleteHoliday = (id: string) => {
    setStore((prev) => ({
      ...prev,
      holidays: prev.holidays.filter((h) => h.id !== id),
    }));
    showToast('Holiday removed');
  };

  const handleDeviceSyncSuccess = (users: ZkDeviceUser[], devicePunches: ZkDevicePunch[]) => {
    setStore((prev) => {
      const existingById = new Map<number, EmployeeProfile>(
        prev.employees.map((e) => [e.userId, e])
      );

      // Merge real device users while keeping existing HR profile settings
      const syncedEmployees: EmployeeProfile[] = [];
      const seenUserIds = new Set<number>();

      for (const u of users) {
        if (!u || !Number.isFinite(u.userId) || u.userId <= 0 || seenUserIds.has(u.userId)) {
          continue;
        }
        seenUserIds.add(u.userId);
        const existing = existingById.get(u.userId);
        if (existing) {
          syncedEmployees.push({
            ...existing,
            name: u.name?.trim() || existing.name,
          });
        } else {
          syncedEmployees.push({
            userId: u.userId,
            name: u.name?.trim() || `Employee #${u.userId}`,
            department: 'General',
            designation: 'Employee',
            shiftHours: 8,
            fixedSalaryCap: 0,
            weeklyOffDay: 'None',
            bonus: 0,
            fine: 0,
            loan: 0,
          });
        }
      }

      // Also include any user IDs that appeared only in attendance logs
      for (const p of devicePunches) {
        if (Number.isFinite(p.userId) && p.userId > 0 && !seenUserIds.has(p.userId)) {
          seenUserIds.add(p.userId);
          const existing = existingById.get(p.userId);
          syncedEmployees.push(
            existing ?? {
              userId: p.userId,
              name: `Employee #${p.userId}`,
              department: 'General',
              designation: 'Employee',
              shiftHours: 8,
              fixedSalaryCap: 0,
              weeklyOffDay: 'None',
              bonus: 0,
              fine: 0,
              loan: 0,
            }
          );
        }
      }

      const finalEmployees =
        syncedEmployees.length > 0
          ? syncedEmployees.sort((a, b) => a.userId - b.userId)
          : prev.employees;

      const convertedPunches: RawPunch[] = devicePunches.map((p, idx) => ({
        id: `zk_dev_${p.userId}_${p.timestamp}_${idx}`,
        userId: p.userId,
        timestamp: p.timestamp.slice(0, 16), // YYYY-MM-DDTHH:mm
        source: 'zkteco',
      }));

      // Preserve manual punches while replacing old device/sample punches with fresh machine data
      const manualPunches = prev.punches.filter((p) => p.source === 'manual');
      const finalPunches =
        convertedPunches.length > 0 ? [...convertedPunches, ...manualPunches] : prev.punches;

      return {
        ...prev,
        employees: finalEmployees,
        punches: finalPunches,
        lastSyncAt: new Date().toISOString(),
      };
    });
    showToast(`Synced ${users.length} employees & ${devicePunches.length} punches from ZKTeco`);
  };

  const handleImportSettingsJson = (jsonText: string) => {
    try {
      const parsed = JSON.parse(jsonText) as
        | Partial<UserSettingsJsonExport>
        | Record<string, Record<string, unknown>>;

      // Format A: TMS Android backup JSON ({ employees: [...], adjustments, policy })
      if (Array.isArray((parsed as Partial<UserSettingsJsonExport>).employees)) {
        const p = parsed as Partial<UserSettingsJsonExport>;
        setStore((prev) => ({
          ...prev,
          employees: [...p.employees!].sort((a, b) => a.userId - b.userId),
          adjustments: p.adjustments ?? prev.adjustments,
          policy: p.policy ? { ...prev.policy, ...p.policy } : prev.policy,
        }));
        showToast(`Restored ${p.employees!.length} employee profiles from user_settings.json`);
        return;
      }

      // Format B: Python Desktop TMS Ultimate user_settings.json ({ "1": { department, shift_hrs, salary, off_day, bonus, fine, loan, manual_entries } })
      const entries = Object.entries(parsed as Record<string, Record<string, unknown>>).filter(
        ([k, v]) => /^\d+$/.test(k) && v && typeof v === 'object'
      );
      if (entries.length === 0) {
        throw new Error('Unrecognized user_settings.json format');
      }

      setStore((prev) => {
        const byId = new Map(prev.employees.map((e) => [e.userId, e]));
        const nextAdjustments = { ...prev.adjustments };

        for (const [uidStr, sd] of entries) {
          const uid = Number(uidStr);
          const existing = byId.get(uid);
          const offDayRaw = String(sd.off_day ?? existing?.weeklyOffDay ?? 'None') as DayOfWeekName;
          byId.set(uid, {
            userId: uid,
            name: existing?.name || String(sd.name ?? `Employee #${uid}`),
            department: String(sd.department ?? existing?.department ?? 'General'),
            designation: String(sd.designation ?? existing?.designation ?? 'Employee'),
            shiftHours: Number(sd.shift_hrs ?? existing?.shiftHours ?? 8) || 8,
            fixedSalaryCap: Number(sd.salary ?? existing?.fixedSalaryCap ?? 0) || 0,
            weeklyOffDay: offDayRaw,
            bonus: Number(sd.bonus ?? existing?.bonus ?? 0) || 0,
            fine: Number(sd.fine ?? existing?.fine ?? 0) || 0,
            loan: Number(sd.loan ?? existing?.loan ?? 0) || 0,
          });

          const manualEntries = sd.manual_entries as Record<string, Record<string, string>> | undefined;
          if (manualEntries && typeof manualEntries === 'object') {
            for (const [dt, mv] of Object.entries(manualEntries)) {
              const key = getAdjustmentKey(uid, dt);
              if (mv.type === 'Fixed' && mv.val) {
                const parts = mv.val.split('-').map((s) => s.trim()).filter(Boolean);
                nextAdjustments[key] = {
                  userId: uid,
                  date: dt,
                  mode: 'MANUAL_PUNCHES',
                  punches: parts,
                  reason: 'Imported desktop fixed checkout',
                  updatedAt: new Date().toISOString(),
                };
              } else if (mv.type === 'WFH') {
                nextAdjustments[key] = {
                  userId: uid,
                  date: dt,
                  mode: 'WFH',
                  punches: [],
                  reason: `WFH ${mv.start || ''}-${mv.end || ''}`.trim(),
                  updatedAt: new Date().toISOString(),
                };
              } else if (mv.type === 'Leave') {
                nextAdjustments[key] = {
                  userId: uid,
                  date: dt,
                  mode: 'PAID_LEAVE',
                  punches: [],
                  reason: mv.reason || 'Approved Leave',
                  updatedAt: new Date().toISOString(),
                };
              }
            }
          }
        }

        return {
          ...prev,
          employees: Array.from(byId.values()).sort((a, b) => a.userId - b.userId),
          adjustments: nextAdjustments,
        };
      });
      showToast(`Imported ${entries.length} desktop profiles from user_settings.json`);
    } catch {
      showToast('Could not parse user_settings.json file.');
    }
  };

  const handleImportHolidaysJson = (jsonText: string) => {
    try {
      const parsed = JSON.parse(jsonText);
      if (!Array.isArray(parsed)) throw new Error('Expected JSON array');
      const cleaned: OfficialHoliday[] = parsed
        .map((item, idx) => {
          // Support Python desktop ["2026-08-14", ...] OR object [{ date, name }]
          if (typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.trim())) {
            return {
              id: `hol_imp_${Date.now()}_${idx}`,
              date: item.trim(),
              name: 'Official Holiday',
            };
          }
          if (item && typeof item.date === 'string') {
            return {
              id: item.id || `hol_imp_${Date.now()}_${idx}`,
              date: item.date,
              name: typeof item.name === 'string' && item.name ? item.name : 'Official Holiday',
            };
          }
          return null;
        })
        .filter((h): h is OfficialHoliday => h !== null);
      setStore((prev) => ({ ...prev, holidays: cleaned }));
      showToast(`Imported ${cleaned.length} holidays from holidays.json`);
    } catch {
      showToast('Could not parse holidays.json file.');
    }
  };

  const handleMonthChange = (nextMonth: string) => {
    setStore((prev) => {
      // If user switches to a month with zero punches and zero manual adjustments, preserve their employees & holidays
      return { ...prev, selectedMonth: nextMonth };
    });
  };

  const handleReloadSampleData = () => {
    const fresh = createSampleDataset(store.selectedMonth);
    setStore(fresh);
    showToast(`Loaded sample ZKTeco attendance for ${formatMonthLabel(store.selectedMonth)}`);
  };

  const activeNavMeta = NAV_ITEMS.find((i) => i.id === activeTab)!;
  const selectedEmployeeForLog = selectedLog
    ? store.employees.find((e) => e.userId === selectedLog.userId)
    : undefined;

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <div className="flex min-h-dvh">
        {/* Desktop Sidebar (lg+) */}
        <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white">
          <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-6">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 font-display text-sm font-bold text-white">
              T
            </div>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              TMS Ultimate
            </span>
          </div>

          <nav className="flex-1 space-y-1 p-4" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className={`h-4 w-4 ${active ? 'text-teal-400' : 'text-slate-400'}`} />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'attendance' && missingOutTotal > 0 && (
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        active ? 'text-amber-300' : 'text-amber-700'
                      }`}
                    >
                      {missingOutTotal}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-slate-200 p-4 space-y-3">
            <PWAInstallButton compact />
            <p className="text-xs text-slate-500 leading-relaxed">
              Offline Payroll Engine · ZKTeco Port {store.policy.devicePort}
            </p>
          </div>
        </aside>

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Compact Top App Bar (Mobile 54px / Desktop 64px) */}
          <header className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 pt-safe backdrop-blur-md lg:h-16 lg:gap-8 lg:px-8">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 font-display text-xs font-bold text-white lg:hidden">
                T
              </div>
              <span className="font-display text-base font-bold tracking-tight text-slate-900 truncate whitespace-nowrap lg:text-lg">
                <span className="lg:hidden">TMS Ultimate</span>
                <span className="hidden lg:inline">{activeNavMeta.label}</span>
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                type="month"
                aria-label="Select payroll month"
                value={store.selectedMonth}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="h-9 w-[142px] rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs font-medium text-slate-800 focus:border-teal-600 focus:bg-white focus:outline-none sm:h-10 sm:w-auto sm:px-3"
              />
              <button
                type="button"
                onClick={() => handleExportAction('pay_xlsx')}
                className="hidden sm:inline-flex h-10 items-center gap-2 rounded-xl bg-teal-700 px-4 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>Export Payroll</span>
              </button>
            </div>
          </header>

          {updater.updateInfo?.hasUpdate && !updater.bannerDismissed && (
            <UpdateBanner
              currentVersion={updater.currentVersion}
              updateInfo={updater.updateInfo}
              onDismiss={updater.dismissBanner}
            />
          )}

          {/* Scrollable Content Viewport */}
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-5 pb-24 sm:px-6 lg:px-8 lg:py-7">
            {activeTab === 'overview' && (
              <OverviewView
                reports={reports}
                holidays={store.holidays}
                policy={store.policy}
                month={store.selectedMonth}
                lastSyncAt={store.lastSyncAt}
                onNavigate={setActiveTab}
                onQuickFixLog={(log) => setSelectedLog(log)}
                onExportAction={handleExportAction}
              />
            )}

            {activeTab === 'attendance' && (
              <AttendanceView
                reports={reports}
                onSelectLog={(log) => setSelectedLog(log)}
                onExportExcel={() => handleExportAction('att_xlsx')}
                onExportPdf={() => handleExportAction('att_pdf')}
              />
            )}

            {activeTab === 'employees' && (
              <EmployeesView
                employees={store.employees}
                currency={store.policy.currencySymbol}
                onAddNew={() => setEditingEmployee({ open: true, employee: null })}
                onEdit={(emp) => setEditingEmployee({ open: true, employee: emp })}
              />
            )}

            {activeTab === 'payroll' && (
              <PayrollView
                reports={reports}
                policy={store.policy}
                onExportPayrollExcel={() => handleExportAction('pay_xlsx')}
                onExportAllSlipsPdf={() => handleExportAction('pay_pdf')}
                onExportSingleSlipPdf={handleExportSingleSlip}
                onEditEmployee={(emp) => setEditingEmployee({ open: true, employee: emp })}
              />
            )}

            {activeTab === 'sync' && (
              <DeviceAndSetupView
                employees={store.employees}
                holidays={store.holidays}
                policy={store.policy}
                month={store.selectedMonth}
                updater={updater}
                onUpdatePolicy={handleUpdatePolicy}
                onDeviceSyncSuccess={handleDeviceSyncSuccess}
                onImportPunches={handleImportPunches}
                onAddManualPunch={handleAddManualPunch}
                onAddHoliday={handleAddHoliday}
                onDeleteHoliday={handleDeleteHoliday}
                onExportSettingsJson={() => {
                  void runProtectedExport('user_settings.json', () =>
                    exportUserSettingsJson(store.employees, store.adjustments, store.policy)
                  );
                }}
                onExportHolidaysJson={() => {
                  void runProtectedExport('holidays.json', () =>
                    exportHolidaysJson(store.holidays)
                  );
                }}
                onImportSettingsJson={handleImportSettingsJson}
                onImportHolidaysJson={handleImportHolidaysJson}
                onReloadSampleData={handleReloadSampleData}
              />
            )}
          </main>
        </div>
      </div>

      {/* Android Mobile Fixed Thumb-Zone Bottom Tab Bar (< lg) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed right-0 bottom-0 left-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe lg:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative flex h-full min-h-[44px] flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-teal-700' : 'text-slate-500'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
                <span className="text-[11px] font-medium tracking-tight whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Day Manual Adjustment Bottom Sheet */}
      {selectedLog && (
        <DayAdjustmentSheet
          log={selectedLog}
          shiftHours={selectedEmployeeForLog?.shiftHours ?? 8}
          existingAdjustment={
            store.adjustments[getAdjustmentKey(selectedLog.userId, selectedLog.date)]
          }
          onSave={handleSaveAdjustment}
          onClose={() => setSelectedLog(null)}
        />
      )}

      {/* Employee Profile Editor Bottom Sheet */}
      {editingEmployee.open && (
        <EmployeeEditorSheet
          employee={editingEmployee.employee}
          existingIds={store.employees.map((e) => e.userId)}
          currency={store.policy.currencySymbol}
          onSave={handleSaveEmployee}
          onDelete={handleDeleteEmployee}
          onClose={() => setEditingEmployee({ open: false, employee: null })}
        />
      )}

      {/* File Lock / Export Protection Retry/Cancel Dialog */}
      {exportRetry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={() => setExportRetry(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Export Interrupted
                </h3>
                <p className="mt-1 text-sm text-slate-600">{exportRetry.label}</p>
                <p className="mt-2 text-xs text-slate-500">{exportRetry.errorMessage}</p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setExportRetry(null)}
                className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={exportRetry.retryFn}
                className="h-11 rounded-xl bg-teal-700 px-5 text-sm font-medium text-white hover:bg-teal-800 cursor-pointer"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-blocking Toast with Android Open / Share buttons */}
      {toast && (
        <div
          role="status"
          className="fixed right-4 bottom-20 left-4 z-50 flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-slate-900 px-4 py-3 text-xs font-medium text-white shadow-lg sm:left-auto sm:max-w-md lg:bottom-6"
        >
          <span className="min-w-0 flex-1 break-all">{toast.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            {toast.savedFile?.isNative && toast.savedFile.uri && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (toast.savedFile?.uri) {
                      void openSavedAndroidFile(toast.savedFile.uri, toast.savedFile.mimeType);
                    }
                  }}
                  className="rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-500 cursor-pointer"
                >
                  Open
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (toast.savedFile?.uri) {
                      void shareSavedAndroidFile(
                        toast.savedFile.uri,
                        toast.savedFile.mimeType,
                        toast.savedFile.filename
                      );
                    }
                  }}
                  className="rounded-lg bg-slate-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-600 cursor-pointer"
                >
                  Share
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
