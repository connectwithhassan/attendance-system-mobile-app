package com.tmsultimate.payroll;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android in-app self-updater plugin.
 * Downloads the latest APK directly inside the app with live progress events
 * and launches Android's native Package Installer via FileProvider (no browser needed).
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private static boolean isAllowedDownloadUrl(String rawUrl) {
        if (rawUrl == null) return false;
        try {
            URL u = new URL(rawUrl);
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost().toLowerCase();
            return host.equals("github.com")
                || host.endsWith(".github.com")
                || host.equals("githubusercontent.com")
                || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String downloadUrl = call.getString("downloadUrl", "").trim();
        if (!isAllowedDownloadUrl(downloadUrl)) {
            call.reject("Invalid update download URL. Only official GitHub Releases HTTPS URLs are allowed.");
            return;
        }

        final Context ctx = getContext();

        // Android 8+ requires user to grant "Install unknown apps" permission once for this app
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !ctx.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(permIntent);
            } catch (Exception ignored) {
            }
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("needsPermission", true);
            res.put(
                "message",
                "Allow 'Install unknown apps' for TMS Ultimate in the screen that just opened, then tap Update Now again."
            );
            call.resolve(res);
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = downloadUrl;
                int redirects = 0;

                while (redirects < 6) {
                    if (!isAllowedDownloadUrl(currentUrl)) {
                        throw new IOException("Blocked redirect to untrusted host.");
                    }
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", "TMS-Ultimate-Android-Updater");
                    int status = conn.getResponseCode();
                    if (status == HttpURLConnection.HTTP_MOVED_TEMP
                        || status == HttpURLConnection.HTTP_MOVED_PERM
                        || status == HttpURLConnection.HTTP_SEE_OTHER
                        || status == 307
                        || status == 308) {
                        String nextLoc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (nextLoc == null || nextLoc.isEmpty()) {
                            throw new IOException("Redirect missing Location header.");
                        }
                        currentUrl = nextLoc;
                        redirects++;
                        continue;
                    }
                    if (status != HttpURLConnection.HTTP_OK) {
                        throw new IOException("GitHub download failed with HTTP " + status);
                    }
                    break;
                }

                if (conn == null) {
                    throw new IOException("Could not open download connection.");
                }

                long totalBytes = conn.getContentLengthLong();
                File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) {
                    dir = ctx.getCacheDir();
                }
                if (!dir.exists()) {
                    dir.mkdirs();
                }
                File apkFile = new File(dir, "TMS-Ultimate-update.apk");
                if (apkFile.exists()) {
                    apkFile.delete();
                }

                long downloaded = 0;
                int lastPercent = -1;
                byte[] buf = new byte[16384];

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(apkFile)) {
                    int read;
                    while ((read = in.read(buf)) != -1) {
                        out.write(buf, 0, read);
                        downloaded += read;
                        if (totalBytes > 0) {
                            int pct = (int) Math.min(100, (downloaded * 100L) / totalBytes);
                            if (pct != lastPercent) {
                                lastPercent = pct;
                                JSObject prog = new JSObject();
                                prog.put("percent", pct);
                                prog.put("downloadedBytes", downloaded);
                                prog.put("totalBytes", totalBytes);
                                notifyListeners("updateProgress", prog);
                            }
                        }
                    }
                    out.flush();
                }

                if (apkFile.length() < 500_000) {
                    throw new IOException("Downloaded APK file is incomplete. Please retry.");
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject done = new JSObject();
                done.put("ok", true);
                done.put("needsPermission", false);
                done.put("message", "Update downloaded. Tap Update on the installer prompt to finish.");
                call.resolve(done);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "In-app APK update failed.");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }
}
