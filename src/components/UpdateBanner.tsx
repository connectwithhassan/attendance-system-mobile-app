import React from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import type { AppUpdateInfo } from '../hooks/useAppUpdater';
import { isRunningInsideWindowsExe } from '../native/zktecoBridge';

interface UpdateBannerProps {
  currentVersion: string;
  updateInfo: AppUpdateInfo;
  canSelfUpdate: boolean;
  installing: boolean;
  downloadPercent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  installMessage: string | null;
  error?: string | null;
  onInstallNow: () => void;
  onDismiss: () => void;
}

function formatMbProgress(downloadedBytes?: number, totalBytes?: number): string {
  if (!downloadedBytes || downloadedBytes <= 0) return '';
  const dlMb = (downloadedBytes / 1048576).toFixed(1);
  if (totalBytes && totalBytes > 0) {
    const totMb = (totalBytes / 1048576).toFixed(1);
    return ` · ${dlMb} / ${totMb} MB`;
  }
  return ` · ${dlMb} MB`;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  currentVersion,
  updateInfo,
  canSelfUpdate,
  installing,
  downloadPercent,
  downloadedBytes,
  totalBytes,
  installMessage,
  error,
  onInstallNow,
  onDismiss,
}) => {
  const isWindows = isRunningInsideWindowsExe();
  const mbSuffix = formatMbProgress(downloadedBytes, totalBytes);

  return (
    <div
      role="region"
      aria-label="App update available"
      className="border-b border-teal-200 bg-teal-50 px-4 py-2.5 lg:px-8"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 text-xs text-teal-950 sm:text-sm">
          <span className="font-semibold">Update v{updateInfo.latestVersion} available</span>
          <span className="mx-1.5 text-teal-700" aria-hidden="true">·</span>
          <span className="text-teal-800">
            {installing
              ? `Downloading in-app update (${downloadPercent}%${mbSuffix})...`
              : installMessage ||
                `Installed v${currentVersion} — install directly inside the app while keeping all payroll data.`}
          </span>

          {installing && (
            <div className="mt-1.5 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-teal-200">
              <div
                className="h-full bg-teal-700 transition-all duration-200"
                style={{ width: `${Math.max(4, downloadPercent)}%` }}
              />
            </div>
          )}

          {error && !installing && (
            <p className="mt-1 text-xs font-medium text-amber-900">{error}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {canSelfUpdate ? (
            <button
              type="button"
              onClick={onInstallNow}
              disabled={installing}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {installing ? (
                <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {installing
                  ? `${downloadPercent}%`
                  : isWindows
                    ? 'Update & Restart'
                    : 'Update Now'}
              </span>
            </button>
          ) : (
            <a
              href={updateInfo.downloadUrl}
              download
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>Download v{updateInfo.latestVersion}</span>
            </a>
          )}
          <button
            type="button"
            onClick={onDismiss}
            disabled={installing}
            aria-label="Dismiss update banner"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-teal-800 hover:bg-teal-100 disabled:opacity-40 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
