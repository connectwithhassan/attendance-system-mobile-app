'use strict';

const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { syncZKTecoDeviceNode } = require('./zkteco.cjs');

app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');

const CHROME_VERSION = process.versions.chrome || '134.0.0.0';
const CHROME_WIN_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;
const FIREFOX_WIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0';
const CHROME_MOBILE_UA = `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Mobile Safari/537.36`;

app.userAgentFallback = CHROME_WIN_UA;

// Preserve offline payroll data and Google Sign-In session when upgrading from legacy TMS Ultimate
try {
  const appDataRoot = app.getPath('appData');
  const currentUserData = app.getPath('userData');
  const legacyDirs = [
    path.join(appDataRoot, 'TMS Ultimate'),
    path.join(appDataRoot, 'tms-ultimate'),
  ];
  const sourceLegacy = legacyDirs.find((dir) => fs.existsSync(path.join(dir, 'Local Storage')));
  if (
    sourceLegacy &&
    path.resolve(sourceLegacy) !== path.resolve(currentUserData) &&
    !fs.existsSync(path.join(currentUserData, 'Local Storage'))
  ) {
    fs.mkdirSync(currentUserData, { recursive: true });
    for (const entry of ['Local Storage', 'Partitions', 'IndexedDB', 'Session Storage']) {
      const src = path.join(sourceLegacy, entry);
      const dst = path.join(currentUserData, entry);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        fs.cpSync(src, dst, { recursive: true });
      }
    }
  }
} catch {
  // Non-fatal: continue normally if migration cannot run
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

let staticServer = null;
let mainWindow = null;

function isAllowedUpdateUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host.endsWith('.github.com') ||
      host === 'api.github.com' ||
      host === 'githubusercontent.com' ||
      host.endsWith('.githubusercontent.com') ||
      host.endsWith('.blob.core.windows.net') ||
      host.endsWith('.amazonaws.com')
    );
  } catch {
    return false;
  }
}

function fetchJsonNode(url, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 6) {
      reject(new Error('Too many redirects.'));
      return;
    }
    if (!isAllowedUpdateUrl(url)) {
      reject(new Error('Blocked request to untrusted host.'));
      return;
    }
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'Attendify-Pro-Desktop-Updater',
          Accept: 'application/vnd.github+json',
          'Cache-Control': 'no-cache',
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (
          status === 301 ||
          status === 302 ||
          status === 303 ||
          status === 307 ||
          status === 308
        ) {
          const nextLoc = res.headers.location;
          res.resume();
          if (!nextLoc) {
            reject(new Error('Redirect missing Location header.'));
            return;
          }
          const nextUrl = new URL(nextLoc, url).toString();
          fetchJsonNode(nextUrl, redirectCount + 1).then(resolve).catch(reject);
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (status < 200 || status >= 300) {
            reject(new Error(`HTTP ${status}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('Invalid JSON response from GitHub.'));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('GitHub check timed out.')));
  });
}

function downloadFileAttempt(url, destPath, onProgress, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 6) {
      reject(new Error('Too many redirects while downloading update.'));
      return;
    }
    if (!isAllowedUpdateUrl(url)) {
      reject(new Error('Blocked update download from untrusted host.'));
      return;
    }

    let settled = false;
    const fail = (err, outStream) => {
      if (settled) return;
      settled = true;
      try {
        if (outStream) outStream.destroy();
      } catch {
        // ignore
      }
      fs.unlink(destPath, () => reject(err));
    };

    const req = https.get(
      url,
      { headers: { 'User-Agent': 'Attendify-Pro-Desktop-Updater', 'Cache-Control': 'no-cache' } },
      (res) => {
        const status = res.statusCode || 0;
        if (
          status === 301 ||
          status === 302 ||
          status === 303 ||
          status === 307 ||
          status === 308
        ) {
          const nextLoc = res.headers.location;
          res.resume();
          if (!nextLoc) {
            fail(new Error('Redirect missing Location header.'));
            return;
          }
          const nextUrl = new URL(nextLoc, url).toString();
          downloadFileAttempt(nextUrl, destPath, onProgress, redirectCount + 1)
            .then((r) => {
              if (!settled) {
                settled = true;
                resolve(r);
              }
            })
            .catch((e) => fail(e));
          return;
        }

        if (status !== 200) {
          res.resume();
          fail(new Error(`GitHub download failed with HTTP ${status}.`));
          return;
        }

        const totalBytes = Number(res.headers['content-length'] || '0') || 0;
        let downloadedBytes = 0;
        let lastPct = -1;
        let lastEmitMs = 0;

        const out = fs.createWriteStream(destPath);
        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          const now = Date.now();
          if (totalBytes > 0) {
            const percent = Math.min(100, Math.floor((downloadedBytes * 100) / totalBytes));
            if (percent !== lastPct || now - lastEmitMs >= 350) {
              lastPct = percent;
              lastEmitMs = now;
              onProgress({ percent, downloadedBytes, totalBytes });
            }
          } else {
            const pseudoPct = Math.min(95, Math.floor(downloadedBytes / (1024 * 1024)));
            if (pseudoPct !== lastPct || now - lastEmitMs >= 350) {
              lastPct = pseudoPct;
              lastEmitMs = now;
              onProgress({ percent: pseudoPct, downloadedBytes, totalBytes: 0 });
            }
          }
        });

        res.on('aborted', () => {
          fail(new Error('Download interrupted before completion.'), out);
        });
        res.on('error', (err) => fail(err, out));
        out.on('error', (err) => fail(err, out));

        res.pipe(out);
        out.on('finish', () => {
          if (settled) return;
          if (!res.complete || (totalBytes > 0 && downloadedBytes < totalBytes)) {
            fail(
              new Error(
                `Incomplete download (${Math.round(downloadedBytes / 1048576)}/${Math.round(
                  totalBytes / 1048576
                )} MB).`
              ),
              out
            );
            return;
          }
          onProgress({
            percent: 100,
            downloadedBytes,
            totalBytes: totalBytes || downloadedBytes,
          });
          out.close(() => {
            if (!settled) {
              settled = true;
              resolve({ destPath, downloadedBytes, totalBytes });
            }
          });
        });
      }
    );

    req.on('error', (err) => fail(err));
    req.setTimeout(45000, () => {
      req.destroy(new Error('Download stalled. Check your internet connection and retry.'));
    });
  });
}

async function downloadFileWithProgress(url, destPath, onProgress, maxRetries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await downloadFileAttempt(url, destPath, onProgress, 0);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        onProgress({ percent: 0, downloadedBytes: 0, totalBytes: 0 });
        await new Promise((r) => setTimeout(r, 1800));
      }
    }
  }
  throw lastErr || new Error('Update download failed.');
}

function startStaticDistServer(distDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];
      let relPath = decodeURIComponent(reqUrl);
      if (relPath === '/' || relPath === '') relPath = '/index.html';

      const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(distDir, normalized);

      if (!filePath.startsWith(distDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          resolve({ server, port: addr.port });
        });
      } else {
        reject(err);
      }
    });

    server.listen(18745, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function createMainWindow() {
  const distDir = path.join(__dirname, '..', 'dist');
  const iconPath = path.join(__dirname, '..', 'public', 'pwa-512x512.png');

  const { server, port } = await startStaticDistServer(distDir);
  staticServer = server;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'Attendify Pro — Payroll & Attendance System',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    backgroundColor: '#F8FAFC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.webContents.setUserAgent(CHROME_WIN_UA);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://localhost:${port}`);
}

let authSessionConfigured = false;
let activeAuthMode = 'firefox';

function getConfiguredAuthSession() {
  const authSession = session.fromPartition('persist:tms-google-auth');
  if (!authSessionConfigured) {
    authSessionConfigured = true;
    authSession.webRequest.onBeforeSendHeaders(
      {
        urls: [
          'https://*.google.com/*',
          'https://*.googleapis.com/*',
          'https://*.gstatic.com/*',
          'https://*.firebaseapp.com/*',
        ],
      },
      (details, callback) => {
        const headers = { ...details.requestHeaders };
        for (const key of Object.keys(headers)) {
          const lower = key.toLowerCase();
          if (
            lower.startsWith('sec-ch-ua') ||
            lower === 'x-requested-with' ||
            lower === 'user-agent'
          ) {
            delete headers[key];
          }
        }
        headers['User-Agent'] =
          activeAuthMode === 'mobile' ? CHROME_MOBILE_UA : FIREFOX_WIN_UA;
        callback({ requestHeaders: headers });
      }
    );
  }
  return authSession;
}

// IPC: Clean Native Google OIDC Sign-In window (strips Electron & sec-ch-ua fingerprints)
ipcMain.handle('auth:googleSignIn', async (_event, { authUrl, redirectUri }) => {
  if (
    typeof authUrl !== 'string' ||
    !authUrl.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')
  ) {
    throw new Error('Invalid Google Sign-In URL.');
  }
  const expectedPrefix = String(redirectUri || '').trim();
  if (!expectedPrefix.startsWith('https://')) {
    throw new Error('Invalid OAuth redirect URI.');
  }

  const authSession = getConfiguredAuthSession();
  activeAuthMode = 'firefox';
  authSession.setUserAgent(FIREFOX_WIN_UA);

  return new Promise((resolve, reject) => {
    let settled = false;
    let triedMobileFallback = false;

    const authWin = new BrowserWindow({
      width: 500,
      height: 680,
      parent: mainWindow || undefined,
      modal: Boolean(mainWindow),
      title: 'Sign in with Google — Attendify Pro',
      autoHideMenuBar: true,
      backgroundColor: '#FFFFFF',
      webPreferences: {
        session: authSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    authWin.webContents.setUserAgent(FIREFOX_WIN_UA);

    authWin.webContents.setWindowOpenHandler(({ url }) => {
      if (typeof url === 'string' && url.startsWith('https://accounts.google.com/')) {
        void authWin.loadURL(url, {
          userAgent: activeAuthMode === 'mobile' ? CHROME_MOBILE_UA : FIREFOX_WIN_UA,
        });
      } else if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    const finishSuccess = (idToken) => {
      if (settled) return;
      settled = true;
      if (!authWin.isDestroyed()) authWin.close();
      resolve({ idToken });
    };

    const finishError = (message) => {
      if (settled) return;
      settled = true;
      if (!authWin.isDestroyed()) authWin.close();
      reject(new Error(message));
    };

    const checkRejectedFallback = (rawUrl) => {
      if (settled || triedMobileFallback || !rawUrl) return;
      if (
        /accounts\.google\.com\/.*\/rejected/i.test(rawUrl) ||
        /\/signin\/rejected/i.test(rawUrl)
      ) {
        triedMobileFallback = true;
        activeAuthMode = 'mobile';
        authSession.setUserAgent(CHROME_MOBILE_UA);
        authWin.webContents.setUserAgent(CHROME_MOBILE_UA);
        void authWin.loadURL(authUrl, { userAgent: CHROME_MOBILE_UA });
      }
    };

    const inspectUrl = (rawUrl, event) => {
      if (settled || !rawUrl) return;
      if (!rawUrl.startsWith(expectedPrefix)) {
        checkRejectedFallback(rawUrl);
        return;
      }
      try {
        const u = new URL(rawUrl);
        const hashParams = new URLSearchParams(u.hash.startsWith('#') ? u.hash.slice(1) : u.hash);
        const idToken = hashParams.get('id_token') || u.searchParams.get('id_token');
        const err = hashParams.get('error') || u.searchParams.get('error');
        if (idToken) {
          if (event && typeof event.preventDefault === 'function') {
            event.preventDefault();
          }
          finishSuccess(idToken);
        } else if (err) {
          if (event && typeof event.preventDefault === 'function') {
            event.preventDefault();
          }
          finishError(err === 'access_denied' ? 'POPUP_CLOSED' : `Google sign-in error: ${err}`);
        }
      } catch {
        // wait for full redirect URL
      }
    };

    authWin.webContents.on('will-redirect', (event, url) => inspectUrl(url, event));
    authWin.webContents.on('did-redirect-navigation', (_event, url) => inspectUrl(url));
    authWin.webContents.on('will-navigate', (event, url) => inspectUrl(url, event));
    authWin.webContents.on('did-navigate', (_event, url) => inspectUrl(url));
    authWin.webContents.on('did-navigate-in-page', (_event, url) => inspectUrl(url));

    authWin.on('closed', () => {
      if (!settled) {
        settled = true;
        reject(new Error('POPUP_CLOSED'));
      }
    });

    void authWin.loadURL(authUrl, { userAgent: FIREFOX_WIN_UA });
  });
});

// IPC: Direct LAN TCP/UDP ZKTeco biometric sync
ipcMain.handle('zk:sync', async (_event, { ip, port }) => {
  return syncZKTecoDeviceNode(ip, port, 9000, 0);
});

// IPC: Native GitHub Releases check (prefers zero-rate-limit latest.json CDN, falls back to GitHub API)
ipcMain.handle('app:checkUpdate', async (_event, { repo }) => {
  const cleanRepo = String(repo || '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!cleanRepo || !cleanRepo.includes('/')) {
    throw new Error('Invalid GitHub repository slug.');
  }

  try {
    const manifest = await fetchJsonNode(
      `https://github.com/${cleanRepo}/releases/latest/download/latest.json`
    );
    if (manifest && typeof manifest === 'object' && manifest.version) {
      return { source: 'manifest', manifest };
    }
  } catch {
    // Fall back to GitHub Releases REST API
  }

  const release = await fetchJsonNode(
    `https://api.github.com/repos/${cleanRepo}/releases/latest`
  );
  return { source: 'api', release };
});

function psSingleQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

// IPC: In-App Windows Setup Auto-Updater (runs downloaded NSIS Setup into exact install dir and relaunches app)
ipcMain.handle('app:installUpdate', async (_event, { downloadUrl }) => {
  if (!isAllowedUpdateUrl(downloadUrl)) {
    throw new Error('Only official GitHub Releases HTTPS URLs are allowed for auto-update.');
  }

  const tempDir = app.getPath('temp');
  const downloadedExe = path.join(tempDir, `Attendify-Pro-Setup-update-${Date.now()}.exe`);

  const dl = await downloadFileWithProgress(downloadUrl, downloadedExe, (prog) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:updateProgress', prog);
    }
  });

  const stat = fs.statSync(downloadedExe);
  const header = Buffer.alloc(2);
  const fd = fs.openSync(downloadedExe, 'r');
  try {
    fs.readSync(fd, header, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (
    stat.size < 5 * 1024 * 1024 ||
    (dl.totalBytes > 0 && stat.size < dl.totalBytes) ||
    header.toString('ascii') !== 'MZ'
  ) {
    fs.unlinkSync(downloadedExe);
    throw new Error('Downloaded setup file is incomplete or invalid. Please retry.');
  }

  if (process.platform === 'win32') {
    const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
    const installedExe = process.execPath;
    const installDir = path.dirname(installedExe);
    const ps1Path = path.join(tempDir, `attendify-nsis-update-${Date.now()}.ps1`);
    const logPath = path.join(tempDir, 'attendify-pro-updater.log');

    const ps1Lines = [
      '$ErrorActionPreference = "SilentlyContinue"',
      `$installer = ${psSingleQuote(downloadedExe)}`,
      `$installedExe = ${psSingleQuote(installedExe)}`,
      `$installDir = ${psSingleQuote(installDir)}`,
      `$logFile = ${psSingleQuote(logPath)}`,
      `$appPid = ${Number(process.pid) || 0}`,
      'function Write-Log($m) { Add-Content -LiteralPath $logFile -Value ("[" + (Get-Date -Format "s") + "] " + $m) }',
      'Write-Log ("Updater started. Target=" + $installedExe + " Dir=" + $installDir)',
      '$asarPath = Join-Path $installDir "resources\\app.asar"',
      '$beforeVer = if (Test-Path -LiteralPath $installedExe) { (Get-Item -LiteralPath $installedExe).VersionInfo.ProductVersion } else { "" }',
      '$beforeAsar = if (Test-Path -LiteralPath $asarPath) { (Get-Item -LiteralPath $asarPath).LastWriteTimeUtc } else { [DateTime]::MinValue }',
      'for ($i = 0; $i -lt 16; $i++) {',
      '  $matching = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Id -eq $appPid -or ($_.Path -and $_.Path -ieq $installedExe) })',
      '  if ($matching.Count -eq 0) { break }',
      '  if ($i -ge 8) {',
      '    foreach ($p in $matching) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }',
      '  }',
      '  Start-Sleep -Milliseconds 500',
      '}',
      'Start-Sleep -Milliseconds 900',
    ];

    if (isPortable) {
      // Upgrading from legacy portable EXE -> launch interactive Setup Wizard so user installs cleanly
      ps1Lines.push(
        'Write-Log "Portable mode detected -> launching visible Setup Wizard"',
        'Start-Process -FilePath $installer'
      );
    } else {
      // NSIS requires /D=<dir> to be the VERY LAST unquoted argument (even when path has spaces)
      ps1Lines.push(
        '$psi = New-Object System.Diagnostics.ProcessStartInfo',
        '$psi.FileName = $installer',
        '$psi.Arguments = "/S --updated /D=" + $installDir',
        '$psi.UseShellExecute = $false',
        'Write-Log ("Running NSIS: " + $psi.Arguments)',
        '$proc = [System.Diagnostics.Process]::Start($psi)',
        '$exited = if ($proc) { $proc.WaitForExit(180000) } else { $false }',
        '$exitCode = if ($exited) { $proc.ExitCode } else { -1 }',
        'Start-Sleep -Milliseconds 1000',
        '$preferredExe = Join-Path $installDir "Attendify Pro.exe"',
        '$launchExe = if (Test-Path -LiteralPath $preferredExe) { $preferredExe } else { $installedExe }',
        '$afterVer = if (Test-Path -LiteralPath $launchExe) { (Get-Item -LiteralPath $launchExe).VersionInfo.ProductVersion } else { "" }',
        '$afterAsar = if (Test-Path -LiteralPath $asarPath) { (Get-Item -LiteralPath $asarPath).LastWriteTimeUtc } else { [DateTime]::MinValue }',
        '$wasUpdated = ($afterVer -and $afterVer -ne $beforeVer) -or ($afterAsar -gt $beforeAsar) -or ($launchExe -ine $installedExe)',
        'Write-Log ("NSIS finished. ExitCode=" + $exitCode + " BeforeVer=" + $beforeVer + " AfterVer=" + $afterVer + " Launch=" + $launchExe + " Updated=" + $wasUpdated)',
        'if ($exitCode -eq 0 -and $wasUpdated -and (Test-Path -LiteralPath $launchExe)) {',
        '  Remove-Item -LiteralPath $installer -Force -ErrorAction SilentlyContinue',
        '  Start-Process -FilePath $launchExe',
        '} else {',
        '  Write-Log "Silent upgrade did not update binary -> launching visible Setup Wizard"',
        '  Start-Process -FilePath $installer',
        '}'
      );
    }

    ps1Lines.push(
      'Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue'
    );

    fs.writeFileSync(ps1Path, ps1Lines.join('\r\n'), 'utf8');
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        ps1Path,
      ],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }
    );
    child.unref();

    setTimeout(() => {
      app.quit();
      setTimeout(() => app.exit(0), 1500);
    }, 500);

    return {
      ok: true,
      restarting: true,
      message: isPortable
        ? 'Setup downloaded. Launching Attendify Pro Setup Wizard...'
        : 'Update verified. Installing in-place and restarting Attendify Pro...',
    };
  }

  await shell.openPath(downloadedExe);
  return {
    ok: true,
    restarting: false,
    message: 'Setup downloaded and launched.',
  };
});

// IPC: Save Excel/PDF/JSON directly to Windows Downloads\Attendify_Pro\
ipcMain.handle('file:save', async (_event, { filename, mimeType, base64Data }) => {
  const safeName = String(filename || 'report.bin')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim();
  const downloadsDir = app.getPath('downloads');
  const outDir = path.join(downloadsDir, 'Attendify_Pro');
  fs.mkdirSync(outDir, { recursive: true });
  const targetPath = path.join(outDir, safeName);

  try {
    const buffer = Buffer.from(String(base64Data || ''), 'base64');
    fs.writeFileSync(targetPath, buffer);
    return {
      ok: true,
      filename: safeName,
      savedPath: targetPath,
      uri: targetPath,
      mimeType,
    };
  } catch (err) {
    if (err && (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')) {
      throw new Error(
        `File "${safeName}" is currently open in Excel or a PDF viewer. Please close it and click Retry.`
      );
    }
    throw new Error(err?.message || 'Failed to save file to Downloads\\Attendify_Pro.');
  }
});

ipcMain.handle('file:open', async (_event, { filePath }) => {
  if (!filePath) return;
  const errStr = await shell.openPath(String(filePath));
  if (errStr) throw new Error(errStr);
});

ipcMain.handle('file:showInFolder', async (_event, { filePath }) => {
  if (!filePath) return;
  shell.showItemInFolder(String(filePath));
});

ipcMain.handle('app:openExternal', async (_event, { url }) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
  }
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(createMainWindow);

  app.on('window-all-closed', () => {
    if (staticServer) {
      staticServer.close();
      staticServer = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
