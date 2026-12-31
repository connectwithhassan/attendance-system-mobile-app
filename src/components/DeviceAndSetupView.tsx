import React, { useRef, useState } from 'react';
import {
  CalendarPlus,
  Check,
  Clock,
  Cloud,
  CloudOff,
  Download,
  ImagePlus,
  LogOut,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import type { EmployeeProfile, OfficialHoliday, PayrollPolicy, RawPunch } from '../types';
import type { AppUpdateInfo, UpdateCheckStatus } from '../hooks/useAppUpdater';
import type { CloudSyncController } from '../hooks/useFirestoreSync';
import { parseAttendanceImportFile } from '../engine/payrollEngine';
import {
  isRunningInsideAndroidApk,
  isRunningInsideWindowsExe,
  syncZKTecoDevice,
  type ZkDevicePunch,
  type ZkDeviceUser,
} from '../native/zktecoBridge';
import {
  analyzeCompanyLogoFile,
  BRAND_THEME_PRESETS,
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SURFACE,
  deriveDarkSurfaceFromColor,
  isValidHexColor,
  normalizeAccessiblePrimary,
} from '../utils/brandTheme';
import { PWAInstallButton } from './PWAControls';

interface DeviceAndSetupViewProps {
  employees: EmployeeProfile[];
  holidays: OfficialHoliday[];
  policy: PayrollPolicy;
  month: string;
  cloudSync: CloudSyncController;
  updater: {
    currentVersion: string;
    currentBuild: number;
    isWindows: boolean;
    canSelfUpdate: boolean;
    repo: string;
    setRepo: (next: string) => void;
    status: UpdateCheckStatus;
    updateInfo: AppUpdateInfo | null;
    error: string | null;
    installing: boolean;
    downloadPercent: number;
    downloadedBytes?: number;
    totalBytes?: number;
    installMessage: string | null;
    checkForUpdate: (explicitRepo?: string) => Promise<void>;
    installUpdateNow: () => Promise<void>;
  };
  onUpdatePolicy: (patch: Partial<PayrollPolicy>) => void;
  onDeviceSyncSuccess: (users: ZkDeviceUser[], punches: ZkDevicePunch[]) => void;
  onImportPunches: (punches: RawPunch[], detectedUserIds: number[], label: string) => void;
  onAddManualPunch: (userId: number, date: string, time: string) => void;
  onAddHoliday: (date: string, name: string) => void;
  onDeleteHoliday: (id: string) => void;
  onExportSettingsJson: () => void;
  onExportHolidaysJson: () => void;
  onImportSettingsJson: (jsonText: string) => void;
  onImportHolidaysJson: (jsonText: string) => void;
  onReloadSampleData: () => void;
}

export const DeviceAndSetupView: React.FC<DeviceAndSetupViewProps> = ({
  employees,
  holidays,
  policy,
  month,
  cloudSync,
  updater,
  onUpdatePolicy,
  onDeviceSyncSuccess,
  onImportPunches,
  onAddManualPunch,
  onAddHoliday,
  onDeleteHoliday,
  onExportSettingsJson,
  onExportHolidaysJson,
  onImportSettingsJson,
  onImportHolidaysJson,
  onReloadSampleData,
}) => {
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const isNativeAndroid = isRunningInsideAndroidApk();
  const isWindowsDesktop = isRunningInsideWindowsExe();

  // Manual quick punch form
  const [punchUserId, setPunchUserId] = useState<string>(
    String(employees[0]?.userId ?? 1)
  );
  const [punchDate, setPunchDate] = useState<string>(`${month}-01`);
  const [punchTime, setPunchTime] = useState<string>('09:00');

  // Holiday form
  const [holDate, setHolDate] = useState<string>(`${month}-14`);
  const [holName, setHolName] = useState<string>('');

  const punchFileRef = useRef<HTMLInputElement>(null);
  const settingsFileRef = useRef<HTMLInputElement>(null);
  const holidaysFileRef = useRef<HTMLInputElement>(null);
  const logoFileRef = useRef<HTMLInputElement>(null);

  // Company Logo & Auto Theme state
  const [logoProcessing, setLogoProcessing] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [swatchTarget, setSwatchTarget] = useState<'primary' | 'surface'>('primary');

  const activePrimary = isValidHexColor(policy.brandPrimaryColor)
    ? policy.brandPrimaryColor.toUpperCase()
    : DEFAULT_BRAND_PRIMARY;
  const activeSurface = isValidHexColor(policy.brandSurfaceColor)
    ? policy.brandSurfaceColor.toUpperCase()
    : DEFAULT_BRAND_SURFACE;

  const sortedHolidays = [...holidays].sort((a, b) => a.date.localeCompare(b.date));

  const handleTestZkConnect = async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const data = await syncZKTecoDevice(policy.deviceIp, policy.devicePort);
      if (data.ok && (Array.isArray(data.users) || Array.isArray(data.punches))) {
        onDeviceSyncSuccess(data.users ?? [], data.punches ?? []);
      }
      setSyncMessage({
        ok: Boolean(data.ok),
        text: data.message || 'Device sync completed.',
      });
    } catch (err) {
      setSyncMessage({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'Device unreachable. Confirm phone is on office Wi-Fi or import attlog.dat / CSV.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handlePunchFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseAttendanceImportFile(text, 'import');
    if (parsed.punches.length === 0) {
      setSyncMessage({
        ok: false,
        text: `No valid ZKTeco or CSV punches found in "${file.name}". Expected tab-separated attlog.dat or "UserID,YYYY-MM-DD HH:MM" CSV.`,
      });
    } else {
      onImportPunches(parsed.punches, parsed.detectedUserIds, file.name);
      setSyncMessage({
        ok: true,
        text: `Imported ${parsed.punches.length} biometric punches across ${parsed.detectedUserIds.length} User IDs from "${file.name}".`,
      });
    }
    e.target.value = '';
  };

  const handleQuickPunchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const uid = Number(punchUserId);
    if (!Number.isFinite(uid) || uid <= 0 || !punchDate || !punchTime) return;
    onAddManualPunch(uid, punchDate, punchTime);
  };

  const handleHolidaySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!holDate || !holName.trim()) return;
    onAddHoliday(holDate, holName.trim());
    setHolName('');
  };

  const handleLogoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoProcessing(true);
    setLogoError(null);
    try {
      const result = await analyzeCompanyLogoFile(file);
      onUpdatePolicy({
        companyLogoDataUrl: result.logoDataUrl,
        logoExtractedColors: result.extractedColors,
        brandPrimaryColor: result.primaryColor,
        brandSurfaceColor: result.surfaceColor,
      });
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Could not load logo image.');
    } finally {
      setLogoProcessing(false);
      e.target.value = '';
    }
  };

  const handleApplyLogoSwatch = (rawHex: string) => {
    if (swatchTarget === 'primary') {
      onUpdatePolicy({ brandPrimaryColor: normalizeAccessiblePrimary(rawHex) });
    } else {
      onUpdatePolicy({ brandSurfaceColor: deriveDarkSurfaceFromColor(rawHex) });
    }
  };

  const handleAutoMatchFromLogo = () => {
    const colors = policy.logoExtractedColors;
    if (!colors || colors.length === 0) return;
    const nextPrimary = normalizeAccessiblePrimary(colors[0]);
    const nextSurface = deriveDarkSurfaceFromColor(colors[1] || colors[0]);
    onUpdatePolicy({
      brandPrimaryColor: nextPrimary,
      brandSurfaceColor: nextSurface,
    });
  };

  const handleResetDefaultTheme = () => {
    onUpdatePolicy({
      brandPrimaryColor: DEFAULT_BRAND_PRIMARY,
      brandSurfaceColor: DEFAULT_BRAND_SURFACE,
    });
  };

  return (
    <div className="space-y-6">
      {/* 0. PC <-> Phone Real-Time Cloud Sync (Firebase Firestore) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900">
              PC &amp; Phone Live Cloud Sync
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {cloudSync.user
                ? `${cloudSync.user.email || 'Signed in'} · ${
                    cloudSync.status === 'syncing'
                      ? 'Syncing changes...'
                      : cloudSync.status === 'connecting'
                        ? 'Connecting to cloud...'
                        : cloudSync.status === 'error'
                          ? 'Sync attention needed'
                          : 'Synced across PC & Android'
                  }`
                : 'Sign in with the same Google account on Windows (.exe) and Android (.apk) to sync all employees, punches, adjustments, and holidays automatically.'}
            </p>
          </div>
          {cloudSync.user ? (
            <Cloud className="hidden h-5 w-5 shrink-0 text-teal-700 sm:block" />
          ) : (
            <CloudOff className="hidden h-5 w-5 shrink-0 text-slate-400 sm:block" />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!cloudSync.user ? (
            <button
              type="button"
              onClick={() => void cloudSync.signInWithGoogle()}
              disabled={cloudSync.status === 'connecting'}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <Cloud className="h-4 w-4 shrink-0" />
              <span>
                {cloudSync.status === 'connecting'
                  ? 'Signing in...'
                  : 'Sign in with Google to Sync'}
              </span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void cloudSync.pushLocalToCloud()}
                disabled={cloudSync.status === 'syncing'}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw
                  className={`h-4 w-4 shrink-0 ${
                    cloudSync.status === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
                <span>
                  {cloudSync.status === 'syncing' ? 'Syncing...' : 'Sync Local Data Now'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void cloudSync.signOutUser()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span>Sign Out</span>
              </button>
            </>
          )}
        </div>

        {cloudSync.error && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {cloudSync.error}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* 1. ZKTeco Biometric Device Sync & USB Import */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                ZKTeco Biometric Sync
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {isWindowsDesktop
                  ? 'Direct Windows PC LAN socket (TCP/UDP Port 4370) · Syncs to your phone via cloud'
                  : isNativeAndroid
                    ? 'Direct Android Wi-Fi socket (TCP/UDP Port 4370) · Or import USB attlog.dat / CSV'
                    : 'Connect over LAN TCP/UDP (Port 4370) or import ZKTeco USB attlog.dat / CSV'}
              </p>
            </div>
            <Wifi className="h-5 w-5 shrink-0 text-teal-700" />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label htmlFor="zk-ip" className="mb-1 block text-xs font-medium text-slate-600">
                Device IP Address
              </label>
              <input
                id="zk-ip"
                type="text"
                value={policy.deviceIp}
                onChange={(e) => onUpdatePolicy({ deviceIp: e.target.value })}
                placeholder="192.168.0.194"
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="zk-port" className="mb-1 block text-xs font-medium text-slate-600">
                Port
              </label>
              <input
                id="zk-port"
                type="number"
                value={policy.devicePort}
                onChange={(e) =>
                  onUpdatePolicy({ devicePort: Number(e.target.value) || 4370 })
                }
                className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={handleTestZkConnect}
              disabled={syncing}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Connecting...' : 'Sync Device'}</span>
            </button>

            <button
              type="button"
              onClick={() => punchFileRef.current?.click()}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              <Upload className="h-4 w-4 shrink-0 text-teal-700" />
              <span>Import attlog.dat / CSV</span>
            </button>
            <input
              ref={punchFileRef}
              type="file"
              accept=".dat,.txt,.csv,.json"
              onChange={handlePunchFileSelected}
              className="hidden"
            />
          </div>

          {syncMessage && (
            <div
              className={`rounded-xl border p-3 text-xs leading-relaxed ${
                syncMessage.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {syncMessage.text}
            </div>
          )}

          {/* Manual Quick Punch Entry */}
          <form
            onSubmit={handleQuickPunchSubmit}
            className="space-y-3 border-t border-slate-100 pt-4"
          >
            <p className="text-xs font-semibold text-slate-700">Quick Manual Punch Entry</p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <select
                aria-label="Select employee for punch"
                value={punchUserId}
                onChange={(e) => setPunchUserId(e.target.value)}
                className="h-11 rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              >
                {[...employees]
                  .sort((a, b) => a.userId - b.userId)
                  .map((emp) => (
                    <option key={emp.userId} value={String(emp.userId)}>
                      #{emp.userId} {emp.name}
                    </option>
                  ))}
              </select>
              <input
                type="date"
                aria-label="Punch date"
                value={punchDate}
                onChange={(e) => setPunchDate(e.target.value)}
                className="h-11 rounded-xl border border-slate-200 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <input
                type="time"
                aria-label="Punch time"
                value={punchTime}
                onChange={(e) => setPunchTime(e.target.value)}
                className="h-11 rounded-xl border border-slate-200 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-medium text-white hover:bg-teal-800 cursor-pointer"
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Record Punch</span>
            </button>
          </form>
        </section>

        {/* 2. Official Holiday Manager (holidays.json) */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Official Holiday Manager
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Full-year official holidays credited with full shift hours (holidays.json)
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onExportHolidaysJson}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export</span>
              </button>
              <button
                type="button"
                onClick={() => holidaysFileRef.current?.click()}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Import</span>
              </button>
              <input
                ref={holidaysFileRef}
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportHolidaysJson(await f.text());
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>
          </div>

          <form onSubmit={handleHolidaySubmit} className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <input
              type="date"
              aria-label="Holiday date"
              value={holDate}
              onChange={(e) => setHolDate(e.target.value)}
              className="h-11 rounded-xl border border-slate-200 px-3 font-mono text-xs text-slate-900 sm:col-span-4 focus:border-teal-600 focus:outline-none"
              required
            />
            <input
              type="text"
              aria-label="Holiday name"
              value={holName}
              onChange={(e) => setHolName(e.target.value)}
              placeholder="e.g., Eid-ul-Fitr, Independence Day"
              className="h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 sm:col-span-5 focus:border-teal-600 focus:outline-none"
              required
            />
            <button
              type="submit"
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800 sm:col-span-3 cursor-pointer"
            >
              <CalendarPlus className="h-4 w-4" />
              <span>Add</span>
            </button>
          </form>

          <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
            {sortedHolidays.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No official holidays configured yet.
              </p>
            ) : (
              sortedHolidays.map((h) => (
                <div
                  key={h.id}
                  className="flex min-h-[48px] items-center justify-between gap-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-900">{h.name}</p>
                    <p className="font-mono text-xs text-slate-500">{h.date}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteHoliday(h.id)}
                    aria-label={`Remove ${h.name}`}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* 2.5. Company Logo & Automatic Color Theme */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Company Logo &amp; Auto Color Theme
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Upload your company logo to automatically pick brand colors and theme the entire app &amp; PDF slips
            </p>
          </div>
          <Palette className="hidden h-5 w-5 shrink-0 text-teal-700 sm:block" />
        </div>

        {/* Logo Upload + Live Brand Preview */}
        <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center">
          <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-xs">
            {policy.companyLogoDataUrl ? (
              <img
                src={policy.companyLogoDataUrl}
                alt={policy.companyName || 'Company Logo'}
                className="max-h-full max-w-full object-contain"
              />
            ) : (
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 font-display text-xl font-bold text-white">
                {(policy.companyName || 'A').trim().charAt(0).toUpperCase() || 'A'}
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <div>
              <p className="text-sm font-semibold text-slate-900 truncate">
                {policy.companyName?.trim() || 'Attendify Pro'}
              </p>
              <p className="text-xs text-slate-500">
                {policy.companyLogoDataUrl
                  ? 'Logo active in sidebar, header, and PDF attendance/salary slips'
                  : 'PNG, JPG, WebP, or SVG · Colors are detected automatically on upload'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => logoFileRef.current?.click()}
                disabled={logoProcessing}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 shrink-0" />
                <span>
                  {logoProcessing
                    ? 'Picking Colors...'
                    : policy.companyLogoDataUrl
                      ? 'Change Logo & Auto-Theme'
                      : 'Upload Logo & Pick Colors'}
                </span>
              </button>
              <input
                ref={logoFileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={handleLogoFileSelected}
                className="hidden"
              />

              {policy.companyLogoDataUrl && (
                <>
                  {policy.logoExtractedColors && policy.logoExtractedColors.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAutoMatchFromLogo}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                      <span>Auto-Match Logo</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePolicy({
                        companyLogoDataUrl: undefined,
                        logoExtractedColors: undefined,
                      })
                    }
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-medium text-rose-700 hover:bg-rose-50 whitespace-nowrap cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove Logo</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {logoError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {logoError}
          </div>
        )}

        {/* Extracted Colors from Uploaded Logo */}
        {policy.logoExtractedColors && policy.logoExtractedColors.length > 0 && (
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700">
                Colors Picked from Your Logo (Tap any color to apply)
              </p>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSwatchTarget('primary')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    swatchTarget === 'primary'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Apply to Accent
                </button>
                <button
                  type="button"
                  onClick={() => setSwatchTarget('surface')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    swatchTarget === 'surface'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Apply to Dark Header
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {policy.logoExtractedColors.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => handleApplyLogoSwatch(hex)}
                  title={`Apply ${hex} to ${swatchTarget === 'primary' ? 'Primary Accent' : 'Dark Header'}`}
                  className="group flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-700 hover:border-slate-400 hover:bg-slate-50 cursor-pointer"
                >
                  <span
                    className="h-5 w-5 rounded-md border border-black/10 shrink-0"
                    style={{ backgroundColor: hex }}
                  />
                  <span>{hex}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Manual Color Pickers & Curated Presets */}
        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 lg:grid-cols-12">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-5">
            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5 cursor-pointer hover:bg-slate-50">
              <div className="min-w-0">
                <span className="block text-xs font-medium text-slate-700">Primary Accent</span>
                <span className="font-mono text-xs text-slate-500">{activePrimary}</span>
              </div>
              <input
                type="color"
                aria-label="Primary accent color"
                value={activePrimary}
                onChange={(e) =>
                  onUpdatePolicy({ brandPrimaryColor: e.target.value.toUpperCase() })
                }
                className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5"
              />
            </label>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5 cursor-pointer hover:bg-slate-50">
              <div className="min-w-0">
                <span className="block text-xs font-medium text-slate-700">Dark Header</span>
                <span className="font-mono text-xs text-slate-500">{activeSurface}</span>
              </div>
              <input
                type="color"
                aria-label="Dark header and sidebar color"
                value={activeSurface}
                onChange={(e) =>
                  onUpdatePolicy({ brandSurfaceColor: e.target.value.toUpperCase() })
                }
                className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5"
              />
            </label>
          </div>

          <div className="space-y-2 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600">Quick Color Patterns</span>
              <button
                type="button"
                onClick={handleResetDefaultTheme}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Default</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {BRAND_THEME_PRESETS.map((preset) => {
                const isSelected =
                  activePrimary === preset.primary.toUpperCase() &&
                  activeSurface === preset.surface.toUpperCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onUpdatePolicy({
                        brandPrimaryColor: preset.primary,
                        brandSurfaceColor: preset.surface,
                      })
                    }
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="h-4 w-4 shrink-0 rounded-md border border-black/10"
                        style={{ backgroundColor: preset.primary }}
                      />
                      <span
                        className="h-4 w-4 shrink-0 rounded-md border border-black/10"
                        style={{ backgroundColor: preset.surface }}
                      />
                      <span className="truncate">{preset.name}</span>
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-teal-700" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Payroll Policy, Offline JSON Storage & Android PWA Install */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Payroll Policy &amp; Local Database
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Flexible shift timings (e.g. 9:00–5:30 or 2:00–10:00) · Max 8 hrs/day allowed for 8h &amp; 4h staff · Break included on 8h shifts
            </p>
          </div>
          <PWAInstallButton />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="pol-company" className="mb-1 block text-xs font-medium text-slate-600">
              Company Name (Reports Header)
            </label>
            <input
              id="pol-company"
              type="text"
              value={policy.companyName}
              onChange={(e) => onUpdatePolicy({ companyName: e.target.value })}
              className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="pol-currency" className="mb-1 block text-xs font-medium text-slate-600">
              Currency Code
            </label>
            <input
              id="pol-currency"
              type="text"
              value={policy.currencySymbol}
              onChange={(e) =>
                onUpdatePolicy({ currencySymbol: e.target.value.toUpperCase().slice(0, 6) })
              }
              className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="pol-break" className="mb-1 block text-xs font-medium text-slate-600">
              8h Shift Break Time (hrs)
            </label>
            <input
              id="pol-break"
              type="number"
              step="0.25"
              min={0}
              max={3}
              value={policy.breakDeductionHours}
              onChange={(e) =>
                onUpdatePolicy({ breakDeductionHours: Math.max(0, Number(e.target.value) || 0) })
              }
              className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <label className="flex h-11 w-full items-center justify-between rounded-xl border border-slate-200 px-3.5 text-sm text-slate-800 cursor-pointer">
              <span>Include Break (8h)</span>
              <input
                type="checkbox"
                checked={policy.breakDeductionEnabled}
                onChange={(e) => onUpdatePolicy({ breakDeductionEnabled: e.target.checked })}
                className="h-4 w-4 accent-teal-700"
              />
            </label>
          </div>
          <div className="flex items-end sm:col-span-2 lg:col-span-4">
            <label className="flex h-11 w-full items-center justify-between rounded-xl border border-slate-200 px-3.5 text-sm text-slate-800 cursor-pointer">
              <span>Max 8 Hours/Day Cap (8h staff max 8h/day · 4h staff can work up to 8h/day max)</span>
              <input
                type="checkbox"
                checked={policy.strictOfficeWindow}
                onChange={(e) => onUpdatePolicy({ strictOfficeWindow: e.target.checked })}
                className="h-4 w-4 accent-teal-700"
              />
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={onExportSettingsJson}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="h-4 w-4 text-teal-700" />
            <span>Backup user_settings.json</span>
          </button>

          <button
            type="button"
            onClick={() => settingsFileRef.current?.click()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="h-4 w-4 text-slate-600" />
            <span>Restore user_settings.json</span>
          </button>
          <input
            ref={settingsFileRef}
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) onImportSettingsJson(await f.text());
              e.target.value = '';
            }}
            className="hidden"
          />

          <button
            type="button"
            onClick={onReloadSampleData}
            className="ml-auto inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 px-4 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Reset Sample Month Data</span>
          </button>
        </div>
      </section>

      {/* 4. Android APK & Windows EXE Auto-Update (GitHub Releases) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Windows EXE &amp; Android APK Auto-Update
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Installed v{updater.currentVersion}
              {updater.currentBuild > 0 ? ` · Build #${updater.currentBuild}` : ''} ·{' '}
              {isWindowsDesktop ? 'Windows Desktop' : isNativeAndroid ? 'Android App' : 'Web Preview'} · Checks GitHub Releases on launch
            </p>
          </div>
          {isWindowsDesktop ? (
            <Monitor className="hidden h-5 w-5 text-teal-700 sm:block" />
          ) : (
            <Smartphone className="hidden h-5 w-5 text-teal-700 sm:block" />
          )}
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label htmlFor="gh-repo" className="mb-1 block text-xs font-medium text-slate-600">
              GitHub Repository (owner/repo)
            </label>
            <input
              id="gh-repo"
              type="text"
              value={updater.repo}
              onChange={(e) => updater.setRepo(e.target.value)}
              placeholder="e.g., connectwithhassan/attendance-system-mobile-app"
              className="h-11 w-full rounded-xl border border-slate-200 px-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => void updater.checkForUpdate()}
            disabled={updater.status === 'checking'}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${updater.status === 'checking' ? 'animate-spin' : ''}`}
            />
            <span>{updater.status === 'checking' ? 'Checking...' : 'Check for Update'}</span>
          </button>
        </div>

        {updater.updateInfo && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {updater.canSelfUpdate && (
                <button
                  type="button"
                  onClick={() => void updater.installUpdateNow()}
                  disabled={updater.installing}
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {updater.installing ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>
                    {updater.installing
                      ? `Downloading ${updater.downloadPercent}%...`
                      : isWindowsDesktop
                        ? `Install v${updater.updateInfo.latestVersion} & Restart`
                        : `Install APK v${updater.updateInfo.latestVersion} In-App`}
                  </span>
                </button>
              )}

              <a
                href={updater.updateInfo.exeUrl}
                onClick={(e) => {
                  if (isWindowsDesktop && window.tmsDesktop && updater.updateInfo) {
                    e.preventDefault();
                    void window.tmsDesktop.openExternal(updater.updateInfo.exeUrl);
                  }
                }}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Monitor className="h-4 w-4 text-teal-700" />
                <span>Windows EXE v{updater.updateInfo.latestVersion}</span>
              </a>

              <a
                href={updater.updateInfo.apkUrl}
                onClick={(e) => {
                  if (isWindowsDesktop && window.tmsDesktop && updater.updateInfo) {
                    e.preventDefault();
                    void window.tmsDesktop.openExternal(updater.updateInfo.apkUrl);
                  }
                }}
                download
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-4 w-4 text-teal-700" />
                <span>Android APK v{updater.updateInfo.latestVersion}</span>
              </a>
            </div>

            {updater.installing && (
              <div className="space-y-1.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-teal-700 transition-all duration-200"
                    style={{ width: `${Math.max(4, updater.downloadPercent)}%` }}
                  />
                </div>
                <p className="font-mono text-xs text-slate-600 tabular-nums">
                  {updater.downloadPercent}% downloaded inside app
                  {updater.downloadedBytes && updater.downloadedBytes > 0
                    ? updater.totalBytes && updater.totalBytes > 0
                      ? ` · ${(updater.downloadedBytes / 1048576).toFixed(1)} / ${(updater.totalBytes / 1048576).toFixed(1)} MB`
                      : ` · ${(updater.downloadedBytes / 1048576).toFixed(1)} MB`
                    : ''}
                </p>
              </div>
            )}

            {updater.installMessage && !updater.installing && (
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
                {updater.installMessage}
              </div>
            )}
          </div>
        )}

        {updater.status === 'available' && updater.updateInfo && !updater.installMessage && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
            New {updater.updateInfo.platformLabel} <strong>v{updater.updateInfo.latestVersion}</strong> is ready. Tap Install above to download and update directly inside the app.
          </div>
        )}

        {updater.status === 'up-to-date' && updater.updateInfo && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            Up to date · Running latest release v{updater.updateInfo.latestVersion}.
          </div>
        )}

        {updater.error && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            {updater.error}
          </div>
        )}
      </section>
    </div>
  );
};
