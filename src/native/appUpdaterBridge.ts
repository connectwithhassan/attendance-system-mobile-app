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

interface AppUpdaterNativePlugin {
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

export async function runInAppSelfUpdate(
  downloadUrl: string,
  onProgress: (progress: InAppUpdateProgress) => void
): Promise<InAppUpdateResult> {
  // 1. Windows Desktop EXE: downloads in-app, replaces portable EXE, and auto-restarts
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
