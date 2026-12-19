import { Capacitor, registerPlugin } from '@capacitor/core';

export interface ZkDeviceUser {
  userId: number;
  name: string;
}

export interface ZkDevicePunch {
  userId: number;
  timestamp: string; // YYYY-MM-DDTHH:mm:ss
}

export interface ZkSyncResponse {
  ok: boolean;
  ip?: string;
  port?: number;
  protocol?: string;
  latencyMs?: number;
  users?: ZkDeviceUser[];
  punches?: ZkDevicePunch[];
  message: string;
}

export interface TmsDesktopBridge {
  isElectron: boolean;
  platform: string;
  syncDevice: (ip: string, port?: number) => Promise<ZkSyncResponse>;
  saveFile: (
    filename: string,
    mimeType: string,
    base64Data: string
  ) => Promise<{
    ok: boolean;
    filename: string;
    savedPath: string;
    uri?: string;
    mimeType: string;
  }>;
  openFile: (filePath: string) => Promise<void>;
  showInFolder: (filePath: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  googleSignIn?: (authUrl: string, redirectUri: string) => Promise<{ idToken: string }>;
  checkUpdate?: (repo: string) => Promise<{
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
      apkUrl?: string;
      latestApkUrl?: string;
      exeUrl?: string;
      latestExeUrl?: string;
      releaseUrl?: string;
      notes?: string;
      publishedAt?: string;
    };
  }>;
  installUpdate: (downloadUrl: string) => Promise<{
    ok: boolean;
    restarting?: boolean;
    message: string;
  }>;
  onUpdateProgress: (
    callback: (progress: { percent: number; downloadedBytes: number; totalBytes: number }) => void
  ) => () => void;
}

declare global {
  interface Window {
    tmsDesktop?: TmsDesktopBridge;
  }
}

interface ZKTecoNativePlugin {
  syncDevice(options: {
    ip: string;
    port?: number;
    timeoutMs?: number;
    password?: number;
  }): Promise<ZkSyncResponse>;
}

const ZKTecoNative = registerPlugin<ZKTecoNativePlugin>('ZKTeco');

export function isRunningInsideAndroidApk(): boolean {
  return Capacitor.isNativePlatform();
}

export function isRunningInsideWindowsExe(): boolean {
  return typeof window !== 'undefined' && Boolean(window.tmsDesktop?.isElectron);
}

export async function syncZKTecoDevice(
  ip: string,
  port: number
): Promise<ZkSyncResponse> {
  // 1. Inside Windows Desktop EXE (Electron): native Node.js TCP/UDP LAN socket!
  if (isRunningInsideWindowsExe() && window.tmsDesktop) {
    try {
      return await window.tmsDesktop.syncDevice(ip.trim(), port);
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Windows PC ZKTeco error: ${err.message}`
            : 'Windows PC ZKTeco native sync failed.',
      };
    }
  }

  // 2. Inside Android APK: call native Java TCP/UDP socket plugin directly over office Wi-Fi!
  if (Capacitor.isNativePlatform()) {
    try {
      return await ZKTecoNative.syncDevice({
        ip: ip.trim(),
        port,
        timeoutMs: 10000,
        password: 0,
      });
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Android ZKTeco socket error: ${err.message}`
            : 'Android ZKTeco native sync failed.',
      };
    }
  }

  // 3. Web browser / LAN server fallback: call Express /api/zk/sync
  try {
    const res = await fetch('/api/zk/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: ip.trim(), port }),
    });
    const data = (await res.json()) as ZkSyncResponse;
    return data;
  } catch {
    return {
      ok: false,
      message:
        'Browser preview cannot reach private LAN IP directly. Use the Windows EXE or Android APK on your office network, or import attlog.dat / CSV files.',
    };
  }
}
