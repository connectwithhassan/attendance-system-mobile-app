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

export async function syncZKTecoDevice(
  ip: string,
  port: number
): Promise<ZkSyncResponse> {
  // 1. Inside Android APK: call native Java TCP/UDP socket plugin directly over office Wi-Fi!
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

  // 2. Web browser / LAN server fallback: call Express /api/zk/sync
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
        'Browser preview cannot reach private LAN IP directly. Install the Android APK on your office Wi-Fi or import attlog.dat / CSV files.',
    };
  }
}
