import React from 'react';
import { Download, X } from 'lucide-react';
import type { AppUpdateInfo } from '../hooks/useAppUpdater';
import { isRunningInsideWindowsExe } from '../native/zktecoBridge';

interface UpdateBannerProps {
  currentVersion: string;
  updateInfo: AppUpdateInfo;
  onDismiss: () => void;
}

export const UpdateBanner: React.FC<UpdateBannerProps> = ({
  currentVersion,
  updateInfo,
  onDismiss,
}) => {
  const isWindows = isRunningInsideWindowsExe();

  const handleWindowsDownload = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isWindows && window.tmsDesktop) {
      e.preventDefault();
      void window.tmsDesktop.openExternal(updateInfo.downloadUrl);
    }
  };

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
            Installed v{currentVersion} — download the latest {updateInfo.platformLabel} while keeping your payroll data synced.
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={updateInfo.downloadUrl}
            onClick={handleWindowsDownload}
            download
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span>Update {isWindows ? 'EXE' : 'APK'}</span>
          </a>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss update banner"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-teal-800 hover:bg-teal-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
