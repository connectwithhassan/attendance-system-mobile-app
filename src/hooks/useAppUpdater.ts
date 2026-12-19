import { useCallback, useEffect, useState } from 'react';
import { isRunningInsideWindowsExe } from '../native/zktecoBridge';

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

  const isWindows = isRunningInsideWindowsExe();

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
        const res = await fetch(`https://api.github.com/repos/${targetRepo}/releases/latest`, {
          headers: { Accept: 'application/vnd.github+json' },
        });

        if (res.status === 404) {
          setStatus('error');
          setError(
            'No GitHub Release found yet. Push to main so GitHub Actions builds and publishes the APK & EXE release.'
          );
          return;
        }
        if (!res.ok) {
          throw new Error(`GitHub API responded with HTTP ${res.status}`);
        }

        const release = (await res.json()) as {
          tag_name?: string;
          html_url?: string;
          published_at?: string;
          body?: string;
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        };

        const tagName = release.tag_name || 'v1.0.0';
        const latestVersion = tagName.replace(/^v/i, '');
        const [, , patchNum] = parseSemverParts(latestVersion);
        const latestBuild = patchNum;

        const assets = Array.isArray(release.assets) ? release.assets : [];
        const latestApkAsset =
          assets.find((a) => a.name === 'TMS-Ultimate-latest.apk') ||
          assets.find((a) => a.name?.toLowerCase().endsWith('.apk'));
        const latestExeAsset =
          assets.find((a) => a.name === 'TMS-Ultimate-latest.exe') ||
          assets.find((a) => a.name?.toLowerCase().endsWith('.exe'));

        const apkUrl =
          latestApkAsset?.browser_download_url ||
          `https://github.com/${targetRepo}/releases/latest/download/TMS-Ultimate-latest.apk`;
        const exeUrl =
          latestExeAsset?.browser_download_url ||
          `https://github.com/${targetRepo}/releases/latest/download/TMS-Ultimate-latest.exe`;

        const hasUpdate = isRemoteNewer(latestVersion, latestBuild, APP_VERSION, APP_BUILD);
        const platformLabel = isWindows ? 'Windows EXE' : 'Android APK';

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
          hasUpdate,
        };

        setUpdateInfo(info);
        setLastCheckedAt(new Date().toISOString());
        setStatus(hasUpdate ? 'available' : 'up-to-date');
        if (hasUpdate) {
          setBannerDismissed(false);
        }
      } catch (err) {
        setStatus('error');
        setError(
          err instanceof Error
            ? `Could not check GitHub Releases (${err.message}).`
            : 'Could not reach GitHub Releases. Verify internet connection and repository access.'
        );
      }
    },
    [repo, isWindows]
  );

  // Automatic background update check on launch when repository is configured
  useEffect(() => {
    if (!repo || !repo.includes('/')) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const timer = setTimeout(() => {
      void checkForUpdate(repo);
    }, 1800);
    return () => clearTimeout(timer);
  }, [repo, checkForUpdate]);

  return {
    currentVersion: APP_VERSION,
    currentBuild: APP_BUILD,
    isWindows,
    repo,
    setRepo,
    status,
    updateInfo,
    error,
    lastCheckedAt,
    checkForUpdate,
    bannerDismissed,
    dismissBanner: () => setBannerDismissed(true),
  };
}
