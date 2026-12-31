import { useCallback, useEffect, useState } from 'react';
import { isRunningInsideWindowsExe } from '../native/zktecoBridge';
import {
  checkUpdateNative,
  runInAppSelfUpdate,
  supportsInAppSelfUpdate,
} from '../native/appUpdaterBridge';

const REPO_STORAGE_KEY = 'tms_ultimate_github_repo';

export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || '1.0.0';
export const APP_BUILD: number = Number(import.meta.env.VITE_APP_BUILD || '0') || 0;
const EMBEDDED_REPO: string = (import.meta.env.VITE_GITHUB_REPO || '').trim();

export interface AppUpdateInfo {
  latestVersion: string;
  latestBuild: number;
  tagName: string;
  apkUrl: string;
  exeUrl: string;
  downloadUrl: string;
  platformLabel: 'Windows EXE' | 'Android APK';
  releaseUrl: string;
  publishedAt: string;
  notes: string;
  hasUpdate: boolean;
}

export type UpdateCheckStatus = 'idle' | 'checking' | 'available' | 'up-to-date' | 'error';

function parseSemverParts(v: string): [number, number, number] {
  const clean = v.replace(/^v/i, '').trim();
  const parts = clean.split('.').map((n) => parseInt(n, 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

function isRemoteNewer(
  remoteVersion: string,
  remoteBuild: number,
  localVersion: string,
  localBuild: number
): boolean {
  if (remoteBuild > 0 && localBuild > 0) {
    return remoteBuild > localBuild;
  }
  const [rMaj, rMin, rPat] = parseSemverParts(remoteVersion);
  const [lMaj, lMin, lPat] = parseSemverParts(localVersion);
  if (rMaj !== lMaj) return rMaj > lMaj;
  if (rMin !== lMin) return rMin > lMin;
  return rPat > lPat;
}

function sanitizeRepoSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

export function useAppUpdater() {
  const [repo, setRepoState] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(REPO_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // ignore storage errors
    }
    return EMBEDDED_REPO;
  });

  const [status, setStatus] = useState<UpdateCheckStatus>('idle');
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const [installing, setInstalling] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number>(0);
  const [downloadedBytes, setDownloadedBytes] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [installMessage, setInstallMessage] = useState<string | null>(null);

  const isWindows = isRunningInsideWindowsExe();
  const canSelfUpdate = supportsInAppSelfUpdate();

  const setRepo = useCallback((next: string) => {
    const clean = sanitizeRepoSlug(next);
    setRepoState(clean);
    try {
      if (clean) {
        localStorage.setItem(REPO_STORAGE_KEY, clean);
      } else {
        localStorage.removeItem(REPO_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const checkForUpdate = useCallback(
    async (explicitRepo?: string) => {
      const targetRepo = sanitizeRepoSlug(explicitRepo ?? repo);
      if (!targetRepo || !targetRepo.includes('/')) {
        setStatus('error');
        setError('Enter your GitHub repository as owner/repo (e.g., username/tms-ultimate).');
        return;
      }

      setStatus('checking');
      setError(null);

      try {
        let release: {
          tag_name?: string;
          html_url?: string;
          published_at?: string;
          body?: string;
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        } | null = null;
        let manifest: {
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
        } | null = null;

        // Inside Windows Desktop & Android APK, check via native HTTP (no CORS, automatic latest.json fallback on API rate-limit)
        const nativeRes = await checkUpdateNative(targetRepo);
        if (nativeRes) {
          if (nativeRes.source === 'api' && nativeRes.release) {
            release = nativeRes.release;
          } else if (nativeRes.source === 'manifest' && nativeRes.manifest) {
            manifest = nativeRes.manifest;
          }
        } else {
          const res = await fetch(`https://api.github.com/repos/${targetRepo}/releases/latest`, {
            headers: { Accept: 'application/vnd.github+json' },
            cache: 'no-store',
          });
          if (res.status === 404) {
            setStatus('error');
            setError(
              `GitHub returned 404 for "${targetRepo}". Make sure this GitHub repository is set to Public (GitHub Settings -> Danger Zone -> Change visibility -> Make public) and has a published Release.`
            );
            return;
          }
          if (!res.ok) {
            throw new Error(`GitHub API responded with HTTP ${res.status}`);
          }
          release = (await res.json()) as NonNullable<typeof release>;
        }

        const platformLabel = isWindows ? 'Windows EXE' : 'Android APK';

        if (manifest && !release) {
          const tagName = manifest.tag || `v${manifest.version || '1.0.0'}`;
          const latestVersion = (manifest.version || tagName).replace(/^v/i, '');
          const [, , patchNum] = parseSemverParts(latestVersion);
          const latestBuild = manifest.build || patchNum;
          const apkUrl =
            manifest.latestApkUrl ||
            manifest.apkUrl ||
            `https://github.com/${targetRepo}/releases/latest/download/Attendify-Pro-latest.apk`;
          const exeUrl =
            manifest.latestExeUrl ||
            manifest.exeUrl ||
            `https://github.com/${targetRepo}/releases/latest/download/Attendify-Pro-Setup-latest.exe`;
          const hasUpdate = isRemoteNewer(latestVersion, latestBuild, APP_VERSION, APP_BUILD);

          if (isWindows && hasUpdate && manifest.windowsReady === false) {
            setStatus('error');
            setError(
              `Release v${latestVersion} is currently building the Windows Setup on GitHub Actions. Wait ~2 minutes and click Check for Update again.`
            );
            return;
          }

          const info: AppUpdateInfo = {
            latestVersion,
            latestBuild,
            tagName,
            apkUrl,
            exeUrl,
            downloadUrl: isWindows ? exeUrl : apkUrl,
            platformLabel,
            releaseUrl: manifest.releaseUrl || `https://github.com/${targetRepo}/releases/latest`,
            publishedAt: manifest.publishedAt || new Date().toISOString(),
            notes: manifest.notes || `New ${platformLabel} release available.`,
            hasUpdate,
          };
          setUpdateInfo(info);
          setLastCheckedAt(new Date().toISOString());
          setStatus(hasUpdate ? 'available' : 'up-to-date');
          if (hasUpdate) setBannerDismissed(false);
          return;
        }

        if (!release) {
          throw new Error('Empty GitHub release response.');
        }

        const tagName = release.tag_name || 'v1.0.0';
        const latestVersion = tagName.replace(/^v/i, '');
        const [, , patchNum] = parseSemverParts(latestVersion);
        const latestBuild = patchNum;

        const assets = Array.isArray(release.assets) ? release.assets : [];
        const latestApkAsset =
          assets.find((a) => a.name === 'Attendify-Pro-latest.apk') ||
          assets.find((a) => a.name === 'TMS-Ultimate-latest.apk') ||
          assets.find((a) => a.name?.toLowerCase().endsWith('.apk'));
        const latestExeAsset =
          assets.find((a) => a.name === 'Attendify-Pro-Setup-latest.exe') ||
          assets.find((a) => a.name === 'TMS-Ultimate-Setup-latest.exe') ||
          assets.find((a) => a.name === 'TMS-Ultimate-latest.exe') ||
          assets.find((a) => a.name?.toLowerCase().endsWith('.exe'));

        const apkUrl =
          latestApkAsset?.browser_download_url ||
          `https://github.com/${targetRepo}/releases/latest/download/Attendify-Pro-latest.apk`;
        const exeUrl =
          latestExeAsset?.browser_download_url ||
          `https://github.com/${targetRepo}/releases/latest/download/Attendify-Pro-Setup-latest.exe`;

        const isNewer = isRemoteNewer(latestVersion, latestBuild, APP_VERSION, APP_BUILD);

        // On Windows, wait until build-windows-exe has actually attached the .exe asset to this release!
        if (isWindows && isNewer && !latestExeAsset) {
          setStatus('error');
          setError(
            `Release v${latestVersion} is currently building the Windows EXE on GitHub Actions. Wait ~2 minutes and click Check for Update again.`
          );
          return;
        }

        const info: AppUpdateInfo = {
          latestVersion,
          latestBuild,
          tagName,
          apkUrl,
          exeUrl,
          downloadUrl: isWindows ? exeUrl : apkUrl,
          platformLabel,
          releaseUrl: release.html_url || `https://github.com/${targetRepo}/releases/latest`,
          publishedAt: release.published_at || new Date().toISOString(),
          notes:
            (release.body || '').split('\n')[0]?.trim() ||
            `New ${platformLabel} release available.`,
          hasUpdate: isNewer,
        };

        setUpdateInfo(info);
        setLastCheckedAt(new Date().toISOString());
        setStatus(isNewer ? 'available' : 'up-to-date');
        if (isNewer) {
          setBannerDismissed(false);
        }
      } catch (err) {
        setStatus('error');
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('404')) {
          setError(
            `GitHub returned 404 for "${targetRepo}". Your GitHub repository is likely Private — open GitHub Settings -> Danger Zone -> Change visibility -> Make public so Windows & Android apps can auto-update.`
          );
        } else {
          setError(
            msg
              ? `Could not check GitHub Releases (${msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')}).`
              : 'Could not reach GitHub Releases. Verify internet connection and public repository access.'
          );
        }
      }
    },
    [repo, isWindows]
  );

  const installUpdateNow = useCallback(async () => {
    if (!updateInfo || installing) return;
    setInstalling(true);
    setDownloadPercent(0);
    setDownloadedBytes(0);
    setTotalBytes(0);
    setError(null);
    setInstallMessage(
      isWindows
        ? 'Downloading latest Windows update inside app...'
        : 'Downloading latest Android APK inside app...'
    );

    try {
      const res = await runInAppSelfUpdate(updateInfo.downloadUrl, (prog) => {
        setDownloadPercent(prog.percent);
        setDownloadedBytes(prog.downloadedBytes || 0);
        setTotalBytes(prog.totalBytes || 0);
      });
      setInstallMessage(res.message);
      if (res.ok && !res.restarting) {
        setDownloadPercent(100);
      }
    } catch (err) {
      setInstallMessage(null);
      const cleanMsg =
        err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
          : '';
      setError(
        cleanMsg
          ? `In-app update failed: ${cleanMsg}`
          : 'In-app update failed. Try again or download manually from GitHub Releases.'
      );
    } finally {
      setInstalling(false);
    }
  }, [updateInfo, installing, isWindows]);

  // Automatic background update check on launch and every 15 minutes
  useEffect(() => {
    if (!repo || !repo.includes('/')) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const timer = setTimeout(() => {
      void checkForUpdate(repo);
    }, 1500);
    const interval = setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void checkForUpdate(repo);
      }
    }, 15 * 60 * 1000);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [repo, checkForUpdate]);

  return {
    currentVersion: APP_VERSION,
    currentBuild: APP_BUILD,
    isWindows,
    canSelfUpdate,
    repo,
    setRepo,
    status,
    updateInfo,
    error,
    lastCheckedAt,
    installing,
    downloadPercent,
    downloadedBytes,
    totalBytes,
    installMessage,
    checkForUpdate,
    installUpdateNow,
    bannerDismissed,
    dismissBanner: () => setBannerDismissed(true),
  };
}
