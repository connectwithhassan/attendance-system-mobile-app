package com.tmsultimate.payroll;

import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Message;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
    @SuppressLint("SetJavaScriptEnabled")
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ZKTecoPlugin.class);
        registerPlugin(FileExportPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        // Properly apply Android 15/16 edge-to-edge system bar insets so status bar never overlaps header
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.WHITE);
        getWindow().setNavigationBarColor(Color.WHITE);

        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(true);
            insetsController.setAppearanceLightNavigationBars(true);
        }

        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }

        configureInAppGoogleAuthPopups();
    }

    /**
     * Enables real window.opener in-app popups inside Capacitor Android WebView so Firebase
     * Google Sign-In (signInWithPopup) completes smoothly without opening external Chrome.
     */
    @SuppressLint("SetJavaScriptEnabled")
    private void configureInAppGoogleAuthPopups() {
        if (getBridge() == null || getBridge().getWebView() == null) return;

        final WebView mainWebView = getBridge().getWebView();
        final WebSettings mainSettings = mainWebView.getSettings();

        // Present standard Android Chrome Mobile User-Agent so Google OAuth allows in-app sign-in
        final String cleanUa = sanitizeUserAgent(mainSettings.getUserAgentString());
        mainSettings.setUserAgentString(cleanUa);
        mainSettings.setSupportMultipleWindows(true);
        mainSettings.setJavaScriptCanOpenWindowsAutomatically(true);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(mainWebView, true);

        mainWebView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override
            public boolean onCreateWindow(
                WebView view,
                boolean isDialog,
                boolean isUserGesture,
                Message resultMsg
            ) {
                final Dialog popupDialog = new Dialog(
                    MainActivity.this,
                    android.R.style.Theme_DeviceDefault_Light_NoActionBar_Fullscreen
                );

                LinearLayout root = new LinearLayout(MainActivity.this);
                root.setOrientation(LinearLayout.VERTICAL);
                root.setBackgroundColor(Color.WHITE);
                ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
                    Insets bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                    return WindowInsetsCompat.CONSUMED;
                });

                // Minimal header with Close button so user can cancel Google Sign-In cleanly
                LinearLayout topBar = new LinearLayout(MainActivity.this);
                topBar.setOrientation(LinearLayout.HORIZONTAL);
                topBar.setGravity(Gravity.CENTER_VERTICAL);
                topBar.setBackgroundColor(Color.parseColor("#0F172A"));
                int padH = dpToPx(16);
                int padV = dpToPx(12);
                topBar.setPadding(padH, padV, padH, padV);

                TextView title = new TextView(MainActivity.this);
                title.setText("Google Sign-In — TMS Ultimate");
                title.setTextColor(Color.WHITE);
                title.setTextSize(15);
                LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
                    0,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    1f
                );
                topBar.addView(title, titleLp);

                TextView closeBtn = new TextView(MainActivity.this);
                closeBtn.setText("Close");
                closeBtn.setTextColor(Color.parseColor("#5EEAD4"));
                closeBtn.setTextSize(14);
                closeBtn.setPadding(dpToPx(12), dpToPx(6), dpToPx(4), dpToPx(6));
                topBar.addView(closeBtn);

                final WebView popupWebView = new WebView(MainActivity.this);
                WebSettings popupSettings = popupWebView.getSettings();
                popupSettings.setJavaScriptEnabled(true);
                popupSettings.setDomStorageEnabled(true);
                popupSettings.setJavaScriptCanOpenWindowsAutomatically(true);
                popupSettings.setSupportMultipleWindows(false);
                popupSettings.setUserAgentString(cleanUa);

                CookieManager cm = CookieManager.getInstance();
                cm.setAcceptCookie(true);
                cm.setAcceptThirdPartyCookies(popupWebView, true);

                final Runnable dismissSafely = () -> {
                    try {
                        if (popupDialog.isShowing()) {
                            popupDialog.dismiss();
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        popupWebView.stopLoading();
                        popupWebView.destroy();
                    } catch (Exception ignored) {
                    }
                };

                closeBtn.setOnClickListener(v -> dismissSafely.run());

                popupWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView wv, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        String host = uri != null && uri.getHost() != null
                            ? uri.getHost().toLowerCase()
                            : "";
                        if (isInAppAuthHost(host)) {
                            return false;
                        }
                        // Non-auth external links (e.g., GitHub releases) open in system browser
                        try {
                            Intent ext = new Intent(Intent.ACTION_VIEW, uri);
                            ext.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(ext);
                        } catch (Exception ignored) {
                        }
                        dismissSafely.run();
                        return true;
                    }
                });

                popupWebView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onCloseWindow(WebView window) {
                        dismissSafely.run();
                    }
                });

                FrameLayout webContainer = new FrameLayout(MainActivity.this);
                webContainer.addView(
                    popupWebView,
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
                    new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        0,
                        1f
                    )
                );

                popupDialog.setContentView(root);
                popupDialog.setCancelable(true);
                popupDialog.setOnDismissListener(d -> {
                    try {
                        popupWebView.stopLoading();
                        popupWebView.destroy();
                    } catch (Exception ignored) {
                    }
                });
                popupDialog.show();

                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popupWebView);
                resultMsg.sendToTarget();
                return true;
            }
        });
    }

    private static String sanitizeUserAgent(String ua) {
        if (ua == null || ua.isEmpty()) {
            return "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
        }
        return ua.replace("; wv", "").replace("Version/4.0 ", "");
    }

    private static boolean isInAppAuthHost(String host) {
        return host.equals("accounts.google.com")
            || host.endsWith(".google.com")
            || host.equals("google.com")
            || host.endsWith(".firebaseapp.com")
            || host.endsWith(".googleusercontent.com")
            || host.endsWith(".gstatic.com")
            || host.endsWith(".run.app")
            || host.equals("localhost")
            || host.equals("127.0.0.1");
    }

    private int dpToPx(int dp) {
        float density = getResources().getDisplayMetrics().density;
        return Math.round(dp * density);
    }
}
