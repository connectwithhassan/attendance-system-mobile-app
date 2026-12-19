'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { syncZKTecoDeviceNode } = require('./zkteco.cjs');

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
      host === 'githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

function downloadFileWithProgress(url, destPath, onProgress, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 6) {
      reject(new Error('Too many redirects while downloading update.'));
      return;
    }
    if (!isAllowedUpdateUrl(url)) {
      reject(new Error('Blocked update download from untrusted host.'));
      return;
    }

    const req = https.get(
      url,
      { headers: { 'User-Agent': 'TMS-Ultimate-Desktop-Updater' } },
      (res) => {
        const status = res.statusCode || 0;
        if (
          status === 301 ||
          status === 302 ||
          status === 303 ||
          status === 307 ||
          status === 308
        ) {
          const nextUrl = res.headers.location;
          res.resume();
          if (!nextUrl) {
            reject(new Error('Redirect missing Location header.'));
            return;
          }
          downloadFileWithProgress(nextUrl, destPath, onProgress, redirectCount + 1)
            .then(resolve)
            .catch(reject);
          return;
        }

        if (status !== 200) {
          res.resume();
          reject(new Error(`GitHub download failed with HTTP ${status}.`));
          return;
        }

        const totalBytes = Number(res.headers['content-length'] || '0') || 0;
        let downloadedBytes = 0;
        let lastPct = -1;

        const out = fs.createWriteStream(destPath);
        res.on('data', (chunk) => {
          downloadedBytes += chunk.length;
          if (totalBytes > 0) {
            const percent = Math.min(100, Math.floor((downloadedBytes * 100) / totalBytes));
            if (percent !== lastPct) {
              lastPct = percent;
              onProgress({ percent, downloadedBytes, totalBytes });
            }
          }
        });

        res.pipe(out);
        out.on('finish', () => {
          out.close(() => resolve(destPath));
        });
        out.on('error', (err) => {
          fs.unlink(destPath, () => reject(err));
        });
      }
    );

    req.on('error', (err) => reject(err));
    req.setTimeout(30000, () => {
      req.destroy(new Error('Download timed out. Check your internet connection and retry.'));
    });
  });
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

function isAuthPopupUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.google.com') ||
      host.endsWith('.googleusercontent.com') ||
      host === 'localhost' ||
      host === '127.0.0.1'
    );
  } catch {
    return false;
  }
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
    title: 'TMS Ultimate — Payroll & Attendance System',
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

  // Remove "Electron/x.y.z" from User-Agent so Google OAuth popup works smoothly
  const cleanUa = mainWindow.webContents
    .getUserAgent()
    .replace(/\sElectron\/[^\s]+/g, '');
  mainWindow.webContents.setUserAgent(cleanUa);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWin) => {
    childWin.webContents.setUserAgent(cleanUa);
  });

  await mainWindow.loadURL(`http://localhost:${port}`);
}

// IPC: Direct LAN TCP/UDP ZKTeco biometric sync
ipcMain.handle('zk:sync', async (_event, { ip, port }) => {
  return syncZKTecoDeviceNode(ip, port, 9000, 0);
});

// IPC: In-App Windows EXE Self-Update (downloads, replaces portable EXE, relaunches automatically)
ipcMain.handle('app:installUpdate', async (_event, { downloadUrl }) => {
  if (!isAllowedUpdateUrl(downloadUrl)) {
    throw new Error('Only official GitHub Releases HTTPS URLs are allowed for auto-update.');
  }

  const tempDir = app.getPath('temp');
  const downloadedExe = path.join(tempDir, `TMS-Ultimate-update-${Date.now()}.exe`);

  await downloadFileWithProgress(downloadUrl, downloadedExe, (prog) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('app:updateProgress', prog);
    }
  });

  // Verify downloaded binary is a real Windows PE executable ("MZ" header + > 5 MB)
  const stat = fs.statSync(downloadedExe);
  const header = Buffer.alloc(2);
  const fd = fs.openSync(downloadedExe, 'r');
  try {
    fs.readSync(fd, header, 0, 2, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (stat.size < 5 * 1024 * 1024 || header.toString('ascii') !== 'MZ') {
    fs.unlinkSync(downloadedExe);
    throw new Error('Downloaded update file is incomplete or invalid. Please retry.');
  }

  // electron-builder sets PORTABLE_EXECUTABLE_FILE to the exact path of the user's running .exe
  const currentExe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  if (process.platform === 'win32' && currentExe.toLowerCase().endsWith('.exe')) {
    const batPath = path.join(tempDir, `tms-self-update-${Date.now()}.cmd`);
    const batContent = [
      '@echo off',
      'timeout /t 2 /nobreak > nul',
      ':retry',
      `move /y "${downloadedExe}" "${currentExe}" > nul 2>&1`,
      'if errorlevel 1 (',
      '  timeout /t 1 /nobreak > nul',
      '  goto retry',
      ')',
      `start "" "${currentExe}"`,
      'del "%~f0"',
    ].join('\r\n');

    fs.writeFileSync(batPath, batContent, 'utf8');
    const child = spawn('cmd.exe', ['/c', batPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();

    setTimeout(() => {
      app.quit();
    }, 350);

    return {
      ok: true,
      restarting: true,
      message: 'Update downloaded. Restarting TMS Ultimate with the latest version...',
    };
  }

  // Fallback for non-portable execution: launch downloaded EXE directly
  await shell.openPath(downloadedExe);
  return {
    ok: true,
    restarting: false,
    message: 'Update downloaded and launched.',
  };
});

// IPC: Save Excel/PDF/JSON directly to Windows Downloads\TMS_Ultimate\
ipcMain.handle('file:save', async (_event, { filename, mimeType, base64Data }) => {
  const safeName = String(filename || 'report.bin')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim();
  const downloadsDir = app.getPath('downloads');
  const outDir = path.join(downloadsDir, 'TMS_Ultimate');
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
    throw new Error(err?.message || 'Failed to save file to Downloads\\TMS_Ultimate.');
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
