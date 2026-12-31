package com.tmsultimate.payroll;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native Android file exporter that saves Excel (.xlsx), PDF (.pdf), and JSON backups
 * directly into the public Downloads/Attendify_Pro folder and supports one-tap Open & Share.
 */
@CapacitorPlugin(name = "FileExport")
public class FileExportPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void saveFile(PluginCall call) {
        final String filename = call.getString("filename", "report.pdf");
        final String mimeType = call.getString("mimeType", "application/octet-stream");
        final String base64Data = call.getString("base64Data", "");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("File data is empty.");
            return;
        }

        executor.execute(() -> {
            try {
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                JSObject result = writeToDownloads(filename, mimeType, bytes);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to save file: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        final String uriStr = call.getString("uri", "");
        final String mimeType = call.getString("mimeType", "*/*");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing file URI.");
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mimeType);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(intent, "Open Report");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("No app found to open this file: " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareFile(PluginCall call) {
        final String uriStr = call.getString("uri", "");
        final String mimeType = call.getString("mimeType", "*/*");
        final String title = call.getString("title", "Share Attendify Pro Report");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing file URI.");
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(intent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to share file: " + e.getMessage());
        }
    }

    private JSObject writeToDownloads(String filename, String mimeType, byte[] bytes) throws IOException {
        String safeName = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
        JSObject result = new JSObject();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContext().getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
            values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
            values.put(
                MediaStore.Downloads.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + "/Attendify_Pro"
            );
            values.put(MediaStore.Downloads.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("Could not create entry in Android Downloads folder.");
            }

            try (OutputStream out = resolver.openOutputStream(uri)) {
                if (out == null) {
                    throw new IOException("Could not open output stream for Downloads file.");
                }
                out.write(bytes);
                out.flush();
            }

            ContentValues finish = new ContentValues();
            finish.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(uri, finish, null, null);

            result.put("ok", true);
            result.put("filename", safeName);
            result.put("savedPath", "Downloads/Attendify_Pro/" + safeName);
            result.put("uri", uri.toString());
            result.put("mimeType", mimeType);
            return result;
        }

        // Android 8 / 9 fallback
        File baseDir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (baseDir == null) {
            baseDir = getContext().getFilesDir();
        }
        File outDir = new File(baseDir, "Attendify_Pro");
        if (!outDir.exists()) {
            outDir.mkdirs();
        }
        File outFile = new File(outDir, safeName);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(bytes);
            fos.flush();
        }

        result.put("ok", true);
        result.put("filename", safeName);
        result.put("savedPath", outFile.getAbsolutePath());
        result.put("uri", Uri.fromFile(outFile).toString());
        result.put("mimeType", mimeType);
        return result;
    }
}
