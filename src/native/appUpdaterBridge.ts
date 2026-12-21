import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isRunningInsideWindowsExe } from './zktecoBridge';

export interface InAppUpdateProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface InAppUpdateResult {
  ok: boolean;
  needsPermission?: boolean;
  restarting?: boolean;
  message: string;
}

export interface NativeUpdateCheckResponse {
  source: 'api' | 'manifest';
  release?: {
    tag_name?: string;
    html_url?: string;
    published_at?: string;
    body?: string;
    assets?: Array<{ name?: string; browser_download_url?: string }>;
  };
  manifest?: {
    version?: string;
    build?: number;
    tag?: string;
    apkReady?: boolean;
    windowsReady?: boolean;
    apkUrl?: string;
    latestApkUrl?: string;
    exeUrl?: string;
    latestExeUrl?: string;
    releaseUrl?: string;
    notes?: string;
    publishedAt?: string;
  };
}

interface AppUpdaterNativePlugin {
  checkUpdate(options: { repo: string }): Promise<NativeUpdateCheckResponse>;
  downloadAndInstall(options: { downloadUrl: string }): Promise<InAppUpdateResult>;
  addListener(
    eventName: 'updateProgress',
    listenerFunc: (progress: InAppUpdateProgress) => void
  ): Promise<PluginListenerHandle>;
}

const AppUpdaterNative = registerPlugin<AppUpdaterNativePlugin>('AppUpdater');

export function supportsInAppSelfUpdate(): boolean {
  return isRunningInsideWindowsExe() || Capacitor.isNativePlatform();
}

export async function checkUpdateNative(repo: string): Promise<NativeUpdateCheckResponse | null> {
  if (isRunningInsideWindowsExe() && window.tmsDesktop?.checkUpdate) {
    return window.tmsDesktop.checkUpdate(repo);
  }
  if (Capacitor.isNativePlatform()) {
    return AppUpdaterNative.checkUpdate({ repo });
  }
  return null;
}

export async function runInAppSelfUpdate(
  downloadUrl: string,
  onProgress: (progress: InAppUpdateProgress) => void
): Promise<InAppUpdateResult> {
  // 1. Windows Desktop Setup: downloads in-app, runs silent NSIS upgrade, and auto-restarts
  if (isRunningInsideWindowsExe() && window.tmsDesktop) {
    const unsubscribe = window.tmsDesktop.onUpdateProgress(onProgress);
    try {
      return await window.tmsDesktop.installUpdate(downloadUrl);
    } finally {
      unsubscribe();
    }
  }

  // 2. Android APK: downloads in-app and launches native Android Package Installer via FileProvider
  if (Capacitor.isNativePlatform()) {
    let listener: PluginListenerHandle | null = null;
    try {
      listener = await AppUpdaterNative.addListener('updateProgress', onProgress);
      return await AppUpdaterNative.downloadAndInstall({ downloadUrl });
    } finally {
      if (listener) {
        await listener.remove();
      }
    }
  }

  // 3. Web fallback
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return {
    ok: true,
    message: 'Started download in browser.',
  };
}
