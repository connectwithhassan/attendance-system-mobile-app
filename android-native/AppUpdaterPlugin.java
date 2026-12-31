package com.tmsultimate.payroll;

import android.app.Activity;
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

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android in-app self-updater plugin.
 * Checks GitHub Releases natively (bypassing CORS & API rate limits via latest.json fallback),
 * downloads the latest APK directly inside the app with live progress events, verifies APK ZIP
 * integrity, and launches Android's native Package Installer via FileProvider.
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
                || host.equals("api.github.com")
                || host.equals("githubusercontent.com")
                || host.endsWith(".githubusercontent.com")
                || host.endsWith(".blob.core.windows.net")
                || host.endsWith(".amazonaws.com");
        } catch (Exception e) {
            return false;
        }
    }

    private static HttpURLConnection openWithRedirects(String initialUrl, String acceptHeader, int readTimeoutMs)
        throws IOException {
        String currentUrl = initialUrl;
        int redirects = 0;

        while (redirects < 8) {
            if (!isAllowedDownloadUrl(currentUrl)) {
                throw new IOException("Blocked redirect to untrusted host.");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(readTimeoutMs);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("User-Agent", "Attendify-Pro-Android-Updater");
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (acceptHeader != null && !acceptHeader.isEmpty()) {
                conn.setRequestProperty("Accept", acceptHeader);
            }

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
                currentUrl = new URL(new URL(currentUrl), nextLoc).toString();
                redirects++;
                continue;
            }
            if (status != HttpURLConnection.HTTP_OK) {
                conn.disconnect();
                throw new IOException("HTTP " + status);
            }
            return conn;
        }
        throw new IOException("Too many redirects while contacting GitHub.");
    }

    private static String fetchJsonString(String url) throws IOException {
        HttpURLConnection conn = openWithRedirects(url, "application/vnd.github+json", 15000);
        try (InputStream in = conn.getInputStream();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        } finally {
            conn.disconnect();
        }
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        final String rawRepo = call.getString("repo", "").trim();
        final String cleanRepo = rawRepo
            .replaceFirst("(?i)^https?://github\\.com/", "")
            .replaceFirst("(?i)\\.git$", "")
            .replaceAll("^/+|/+$", "");
        if (cleanRepo.isEmpty() || !cleanRepo.contains("/")) {
            call.reject("Invalid GitHub repository slug.");
            return;
        }

        executor.execute(() -> {
            try {
                try {
                    String manifestJson = fetchJsonString(
                        "https://github.com/" + cleanRepo + "/releases/latest/download/latest.json"
                    );
                    JSObject parsedManifest = new JSObject(manifestJson);
                    if (parsedManifest.has("version")) {
                        JSObject res = new JSObject();
                        res.put("source", "manifest");
                        res.put("manifest", parsedManifest);
                        call.resolve(res);
                        return;
                    }
                } catch (Exception ignored) {
                    // Fall back to GitHub REST API
                }

                String apiJson = fetchJsonString(
                    "https://api.github.com/repos/" + cleanRepo + "/releases/latest"
                );
                JSObject res = new JSObject();
                res.put("source", "api");
                res.put("release", new JSObject(apiJson));
                call.resolve(res);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Failed to check GitHub Releases.");
            }
        });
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
                "Allow 'Install unknown apps' for Attendify Pro in the screen that just opened, then tap Update Now again."
            );
            call.resolve(res);
            return;
        }

        executor.execute(() -> {
            File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) {
                dir = ctx.getCacheDir();
            }
            if (!dir.exists()) {
                dir.mkdirs();
            }
            File apkFile = new File(dir, "Attendify-Pro-update.apk");

            Exception lastError = null;
            boolean downloadedOk = false;

            for (int attempt = 0; attempt < 2 && !downloadedOk; attempt++) {
                HttpURLConnection conn = null;
                try {
                    if (apkFile.exists()) {
                        apkFile.delete();
                    }
                    conn = openWithRedirects(downloadUrl, null, 45000);
                    long totalBytes = conn.getContentLengthLong();
                    long downloaded = 0;
                    int lastPercent = -1;
                    byte[] buf = new byte[16384];

                    try (InputStream in = conn.getInputStream();
                         FileOutputStream out = new FileOutputStream(apkFile)) {
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            out.write(buf, 0, read);
                            downloaded += read;
                            int pct;
                            if (totalBytes > 0) {
                                pct = (int) Math.min(100, (downloaded * 100L) / totalBytes);
                            } else {
                                pct = (int) Math.min(95, downloaded / (256 * 1024));
                            }
                            if (pct != lastPercent) {
                                lastPercent = pct;
                                JSObject prog = new JSObject();
                                prog.put("percent", pct);
                                prog.put("downloadedBytes", downloaded);
                                prog.put("totalBytes", Math.max(totalBytes, 0L));
                                notifyListeners("updateProgress", prog);
                            }
                        }
                        out.flush();
                    }

                    if (totalBytes > 0 && downloaded < totalBytes) {
                        throw new IOException("Incomplete APK download. Retrying...");
                    }

                    // Verify APK integrity (size >= 500 KB and valid ZIP/APK magic bytes 'PK')
                    boolean validApk = apkFile.length() >= 500_000;
                    if (validApk) {
                        byte[] magic = new byte[2];
                        try (FileInputStream fis = new FileInputStream(apkFile)) {
                            int readMagic = fis.read(magic);
                            validApk = (readMagic == 2 && magic[0] == 0x50 && magic[1] == 0x4B);
                        }
                    }
                    if (!validApk) {
                        apkFile.delete();
                        throw new IOException("Downloaded APK file is incomplete or invalid. Verify the GitHub repo is Public and retry.");
                    }

                    downloadedOk = true;
                } catch (Exception e) {
                    lastError = e;
                    if (apkFile.exists()) {
                        apkFile.delete();
                    }
                    if (attempt == 0) {
                        try {
                            Thread.sleep(1500);
                        } catch (InterruptedException ignored) {
                        }
                    }
                } finally {
                    if (conn != null) {
                        conn.disconnect();
                    }
                }
            }

            if (!downloadedOk) {
                call.reject(
                    lastError != null && lastError.getMessage() != null
                        ? lastError.getMessage()
                        : "In-app APK update failed."
                );
                return;
            }

            try {
                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

                Activity activity = getActivity();
                if (activity != null && !activity.isFinishing()) {
                    activity.runOnUiThread(() -> {
                        try {
                            activity.startActivity(installIntent);
                        } catch (Exception ex) {
                            ctx.startActivity(installIntent);
                        }
                    });
                } else {
                    ctx.startActivity(installIntent);
                }

                JSObject done = new JSObject();
                done.put("ok", true);
                done.put("needsPermission", false);
                done.put("message", "Update downloaded. Tap Update on the installer prompt to finish.");
                call.resolve(done);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "Could not open Android Package Installer.");
            }
        });
    }
}
