package com.tmsultimate.payroll;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native Android Google OIDC Sign-In dialog plugin.
 * Opens accounts.google.com inside an in-app modal WebView with standard Android Chrome UA,
 * intercepts the redirect back to Firebase's auth handler, and returns the Google id_token
 * directly to signInWithCredential() — avoiding external Chrome & unauthorized-domain issues.
 */
@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {
    private static final String CHROME_MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36";

    @SuppressLint("SetJavaScriptEnabled")
    @PluginMethod
    public void signIn(PluginCall call) {
        final String authUrl = call.getString("authUrl", "").trim();
        final String redirectUri = call.getString("redirectUri", "").trim();

        if (!authUrl.startsWith("https://accounts.google.com/o/oauth2/v2/auth?")) {
            call.reject("Invalid Google OAuth URL.");
            return;
        }
        if (!redirectUri.startsWith("https://")) {
            call.reject("Invalid OAuth redirect URI.");
            return;
        }

        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable.");
            return;
        }

        activity.runOnUiThread(() -> {
            final AtomicBoolean settled = new AtomicBoolean(false);
            final Dialog dialog = new Dialog(
                activity,
                android.R.style.Theme_DeviceDefault_Light_NoActionBar_Fullscreen
            );

            LinearLayout root = new LinearLayout(activity);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
                Insets bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });

            LinearLayout topBar = new LinearLayout(activity);
            topBar.setOrientation(LinearLayout.HORIZONTAL);
            topBar.setGravity(Gravity.CENTER_VERTICAL);
            topBar.setBackgroundColor(Color.parseColor("#0F172A"));
            int padH = dpToPx(activity, 16);
            int padV = dpToPx(activity, 12);
            topBar.setPadding(padH, padV, padH, padV);

            TextView title = new TextView(activity);
            title.setText("Sign in with Google — Attendify Pro");
            title.setTextColor(Color.WHITE);
            title.setTextSize(15);
            topBar.addView(
                title,
                new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            );

            TextView closeBtn = new TextView(activity);
            closeBtn.setText("Close");
            closeBtn.setTextColor(Color.parseColor("#5EEAD4"));
            closeBtn.setTextSize(14);
            closeBtn.setPadding(dpToPx(activity, 12), dpToPx(activity, 6), dpToPx(activity, 4), dpToPx(activity, 6));
            topBar.addView(closeBtn);

            final WebView webView = new WebView(activity);
            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setUserAgentString(CHROME_MOBILE_UA);

            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            cm.setAcceptThirdPartyCookies(webView, true);

            final Runnable cleanup = () -> {
                try {
                    if (dialog.isShowing()) dialog.dismiss();
                } catch (Exception ignored) {
                }
                try {
                    webView.stopLoading();
                    webView.destroy();
                } catch (Exception ignored) {
                }
            };

            final java.util.function.Function<String, Boolean> tryHandleRedirect = (url) -> {
                if (url == null || !url.startsWith(redirectUri)) return false;
                if (settled.get()) return true;

                String idToken = extractParam(url, "id_token");
                String err = extractParam(url, "error");
                if (idToken != null && !idToken.isEmpty()) {
                    if (settled.compareAndSet(false, true)) {
                        cleanup.run();
                        JSObject res = new JSObject();
                        res.put("idToken", idToken);
                        call.resolve(res);
                    }
                    return true;
                }
                if (err != null && !err.isEmpty()) {
                    if (settled.compareAndSet(false, true)) {
                        cleanup.run();
                        call.reject("access_denied".equals(err) ? "POPUP_CLOSED" : ("Google sign-in error: " + err));
                    }
                    return true;
                }
                return true;
            };

            closeBtn.setOnClickListener(v -> {
                if (settled.compareAndSet(false, true)) {
                    cleanup.run();
                    call.reject("POPUP_CLOSED");
                }
            });

            webView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri u = request.getUrl();
                    if (u != null && tryHandleRedirect.apply(u.toString())) {
                        return true;
                    }
                    return false;
                }

                @Override
                public void onPageStarted(WebView view, String url, Bitmap favicon) {
                    if (tryHandleRedirect.apply(url)) {
                        view.stopLoading();
                        return;
                    }
                    super.onPageStarted(view, url, favicon);
                }
            });

            FrameLayout webContainer = new FrameLayout(activity);
            webContainer.addView(
                webView,
                new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );

            root.addView(
                topBar,
                new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            );
            root.addView(
                webContainer,
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
            );

            dialog.setContentView(root);
            dialog.setCancelable(true);
            dialog.setOnDismissListener(d -> {
                if (settled.compareAndSet(false, true)) {
                    try {
                        webView.stopLoading();
                        webView.destroy();
                    } catch (Exception ignored) {
                    }
                    call.reject("POPUP_CLOSED");
                }
            });

            dialog.show();
            webView.loadUrl(authUrl);
        });
    }

    private static String extractParam(String rawUrl, String key) {
        try {
            int hashIdx = rawUrl.indexOf('#');
            if (hashIdx >= 0 && hashIdx + 1 < rawUrl.length()) {
                String v = findInQuery(rawUrl.substring(hashIdx + 1), key);
                if (v != null) return v;
            }
            int qIdx = rawUrl.indexOf('?');
            if (qIdx >= 0 && qIdx + 1 < rawUrl.length()) {
                String q = hashIdx > qIdx ? rawUrl.substring(qIdx + 1, hashIdx) : rawUrl.substring(qIdx + 1);
                return findInQuery(q, key);
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static String findInQuery(String query, String key) {
        String[] pairs = query.split("&");
        for (String pair : pairs) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                String k = pair.substring(0, eq);
                if (key.equals(k)) {
                    try {
                        return URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8.name());
                    } catch (Exception e) {
                        return pair.substring(eq + 1);
                    }
                }
            }
        }
        return null;
    }

    private static int dpToPx(Activity activity, int dp) {
        return Math.round(dp * activity.getResources().getDisplayMetrics().density);
    }
}
