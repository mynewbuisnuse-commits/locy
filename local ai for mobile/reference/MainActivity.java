// LOCY — this app was made by Abalayla (Ammar)
package com.locy.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

public class MainActivity extends Activity {

    static final int REQUEST_IMPORT_MODEL = 4401;
    static final int REQUEST_ALL_FILES_ACCESS = 4402;
    static final int REQUEST_STORAGE_PERMISSION = 4403;
    static final int REQUEST_PICK_TEXT_FILE = 4404;
    static final int REQUEST_NOTIFICATIONS = 4404;
    static final int REQUEST_REMINDERS = 4405;
    static final int REQUEST_PICK_PDF = 4406;

    static final String STUDY_LOCK_PREFS = "locy_study_lock";

    private static MainActivity current;
    private static final Deque<String> pendingScripts = new ArrayDeque<>();
    private static volatile boolean pageReady;
    private WebView webView;
    private LocalServer server;
    private boolean safeAreaOverrideSent;
    private boolean studyLockPinAttempted;
    private boolean restarting;
    private int lastImeBottom;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = this;
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        LlamaEngine.init();
        pageReady = false;
        if (!LlamaEngine.isBusy()) resetTransientWork();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#e9e0d0"));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setTextZoom(100);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        if (Build.VERSION.SDK_INT >= 33) {
            settings.setAlgorithmicDarkeningAllowed(false);
        } else if (Build.VERSION.SDK_INT >= 29) {
            settings.setForceDark(WebSettings.FORCE_DARK_OFF);
        }
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                boolean web = "http".equals(scheme) || "https".equals(scheme);
                if (web && !"127.0.0.1".equals(uri.getHost())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                    }
                    return true;
                }
                return false;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (safeAreaOverrideSent) injectSafeAreaOverride();
                pageReady = true;
                flushPendingScripts();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                pageReady = false;
                if (restarting) return true;
                restarting = true;
                try { view.destroy(); } catch (Exception ignored) {   }
                finish();
                startActivity(new Intent(MainActivity.this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK));
                return true;
            }
        });
        webView.addJavascriptInterface(new Bridge(), "LocyNative");
        FrameLayout root = new FrameLayout(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        applyInsets(root);
        setContentView(root);

        server = new LocalServer(this);
        try {
            int port = server.start();
            webView.loadUrl("http://127.0.0.1:" + port + "/index.html");
        } catch (Exception error) {
            webView.loadData(
                    "<html><body style='background:#0c0d10;color:#eee;font-family:sans-serif;padding:32px'>"
                            + "<h2>LOCY could not start its local interface.</h2><p>" + error.getMessage() + "</p>"
                            + "</body></html>", "text/html", "utf-8");
        }
    }

    private SharedPreferences studyLockPrefs() {
        return getSharedPreferences(STUDY_LOCK_PREFS, MODE_PRIVATE);
    }

    public boolean isStudyLockActive() {
        SharedPreferences prefs = studyLockPrefs();
        if (!prefs.getBoolean("active", false)) return false;
        long endsAt = prefs.getLong("endsAt", 0);
        if (endsAt <= 0 || endsAt <= System.currentTimeMillis()) {
            stopStudyLock();
            return false;
        }
        return true;
    }

    public long studyLockEndsAt() {
        return studyLockPrefs().getLong("endsAt", 0);
    }

    public String studyLockMode() {
        try {
            java.lang.reflect.Method method = android.content.Context.class.getMethod("getLockTaskModeState");
            return String.valueOf(method.invoke(this));
        } catch (Exception ignored) {
            return "0";
        }
    }

    public void startStudyLock(long minutes) {
        long safeMinutes = Math.max(1, minutes);
        long endsAt = System.currentTimeMillis() + safeMinutes * 60_000L;
        studyLockPrefs().edit()
                .putBoolean("active", true)
                .putLong("endsAt", endsAt)
                .apply();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemBarsLocked();
        studyLockPinAttempted = true;
        try {
            startLockTask();
        } catch (Exception ignored) {
        }
        ForegroundKeepAlive.start(this, "Focus lock", "Study lock is on", 0, 0);
    }

    public void stopStudyLock() {
        try {
            studyLockPrefs().edit()
                    .putBoolean("active", false)
                    .putLong("endsAt", 0)
                    .apply();
        } catch (Exception ignored) {
        }
        try {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Exception ignored) {
        }
        try {
            stopLockTask();
        } catch (Exception ignored) {
        }
        showSystemBarsLocked();
        ForegroundKeepAlive.stop(this);
    }

    private void hideSystemBarsLocked() {
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    private void showSystemBarsLocked() {
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) controller.show(WindowInsetsCompat.Type.systemBars());
    }

    private void reapplyStudyLockIfActive() {
        if (!isStudyLockActive()) return;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemBarsLocked();
        if (studyLockPinAttempted) return;
        studyLockPinAttempted = true;
        try {
            startLockTask();
        } catch (Exception ignored) {
        }
    }

    public void applyTheme(boolean dark, int backgroundColor) {
        runOnUiThread(() -> {
            Window window = getWindow();
            window.setBackgroundDrawable(new ColorDrawable(backgroundColor));
            if (webView != null) webView.setBackgroundColor(backgroundColor);
            WindowInsetsControllerCompat controller =
                    WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!dark);
                controller.setAppearanceLightNavigationBars(!dark);
            }
        });
    }

    private void applyInsets(View root) {
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int bottom = Math.max(bars.bottom, ime.bottom);
            view.setPadding(bars.left, bars.top, bars.right, bottom);
            try {
                if (isStudyLockActive()) hideSystemBarsLocked();
            } catch (Exception ignored) {
            }
            if (ime.bottom == 0 && lastImeBottom > 0 && webView != null) {
                webView.evaluateJavascript(
                        "(function(){var a=document.activeElement;"
                                + "if(a&&a.tagName==='TEXTAREA')a.blur();})()", null);
            }
            lastImeBottom = ime.bottom;
            if ((bars.top > 0 || bottom > 0 || bars.left > 0 || bars.right > 0) && !safeAreaOverrideSent) {
                safeAreaOverrideSent = true;
                injectSafeAreaOverride();
            }
            return WindowInsetsCompat.CONSUMED;
        });
    }

    private void injectSafeAreaOverride() {
        if (webView == null) return;
        webView.evaluateJavascript(
                "document.documentElement.style.setProperty('--safe-t','0px');"
                        + "document.documentElement.style.setProperty('--safe-b','0px');", null);
    }

    @Override
    public void onBackPressed() {
        if (isStudyLockActive()) return;
        if (webView != null) {
            webView.evaluateJavascript(
                    "(function(){ if (window.__locyBack) { return window.__locyBack() ? '1' : '0' } return '0' })()",
                    value -> {
                        if (value != null && value.contains("1")) return;
                        if (webView.canGoBack()) webView.goBack();
                        else moveTaskToBack(true);
                    });
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_ALL_FILES_ACCESS) {
            MainActivity.emit("runtime:event", new JSONObject());
            try {
                JSONObject payload = new JSONObject();
                payload.put("channel", "models");
                MainActivity.emit("models:changed", payload);
            } catch (Exception ignored) {
            }
            return;
        }
        if (requestCode == REQUEST_PICK_TEXT_FILE) {
            String requestId = NativeHost.pendingAttachId();
            NativeHost.setPendingAttachId(null);
            if (requestId == null) return;
            java.util.List<Uri> uris = new java.util.ArrayList<>();
            if (resultCode == RESULT_OK && data != null) {
                Uri single = data.getData();
                android.content.ClipData clip = data.getClipData();
                if (clip != null) {
                    for (int index = 0; index < Math.min(clip.getItemCount(), 8); index += 1) {
                        Uri itemUri = clip.getItemAt(index).getUri();
                        if (itemUri != null) uris.add(itemUri);
                    }
                } else if (single != null) {
                    uris.add(single);
                }
            }
            NativeHost.completeAttachPick(this, uris, requestId);
            return;
        }
        if (requestCode == REQUEST_PICK_PDF) {
            String requestId = NativeHost.pendingSourceId();
            NativeHost.setPendingSourceId(null);
            if (requestId == null) return;
            Uri uri = resultCode == RESULT_OK && data != null ? data.getData() : null;
            NativeHost.completeSourcePick(this, uri, requestId);
            return;
        }
        if (requestCode != REQUEST_IMPORT_MODEL) return;
        String requestId = NativeHost.pendingImportId();
        NativeHost.setPendingImportId(null);
        if (requestId == null) return;
        Uri uri = resultCode == RESULT_OK && data != null ? data.getData() : null;
        NativeHost.completeImport(this, uri, requestId);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_STORAGE_PERMISSION) {
            MainActivity.emit("runtime:event", new JSONObject());
        }
        if (requestCode == REQUEST_REMINDERS) {
            NativeHost.completeReminderPermission(this);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        try {
            reapplyStudyLockIfActive();
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        try {
            if (isStudyLockActive()) {
                startActivity(new Intent(this, MainActivity.class)
                        .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                                | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        Reminders.foreground = true;
    }

    @Override
    protected void onStop() {
        Reminders.foreground = false;
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        if (!isChangingConfigurations() && !restarting) resetTransientWork();
        if (server != null) server.stop();
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        if (current == this) current = null;
        super.onDestroy();
    }

    private void resetTransientWork() {
        try {
            LlamaEngine.stop();
        } catch (Exception ignored) {
        }
        ForegroundKeepAlive.stop(this);
        Reminders.cancelProgress(this);
    }

    static void resolve(String id, String json) {
        run("window.__locyResponse && window.__locyResponse(" + JSONObject.quote(id) + "," + JSONObject.quote(json) + ")");
    }

    static void reply(String id, boolean ok, Object value) {
        try {
            JSONObject envelope = new JSONObject();
            envelope.put("ok", ok);
            if (ok) envelope.put("value", value == null ? JSONObject.NULL : value);
            else envelope.put("error", value == null ? "The request failed." : String.valueOf(value));
            resolve(id, envelope.toString());
        } catch (Exception ignored) {
        }
    }

    static void emit(String channel, JSONObject payload) {
        run("window.__locyEmit && window.__locyEmit(" + JSONObject.quote(channel) + "," + JSONObject.quote(payload.toString()) + ")");
    }

    static void ensureNotificationPermission() {
        final MainActivity activity = current;
        if (activity == null || Build.VERSION.SDK_INT < 33) return;
        if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        activity.runOnUiThread(() -> {
            try {
                activity.requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQUEST_NOTIFICATIONS);
            } catch (Exception ignored) {
            }
        });
    }

    private static void run(final String script) {
        final MainActivity activity = current;
        if (activity == null || activity.webView == null || !pageReady) {
            enqueueScript(script);
            return;
        }
        activity.runOnUiThread(() -> {
            if (activity.webView != null) activity.webView.evaluateJavascript(script, null);
        });
    }

    private static void enqueueScript(String script) {
        synchronized (pendingScripts) {
            while (pendingScripts.size() >= 1000) pendingScripts.pollFirst();
            pendingScripts.addLast(script);
        }
    }

    private static void flushPendingScripts() {
        final MainActivity activity = current;
        if (activity == null || activity.webView == null) return;
        List<String> drained;
        synchronized (pendingScripts) {
            drained = new ArrayList<>(pendingScripts);
            pendingScripts.clear();
        }
        for (String script : drained) {
            try {
                activity.webView.evaluateJavascript(script, null);
            } catch (Exception ignored) {
            }
        }
    }

    public final class Bridge {
        private final NativeHost host = new NativeHost(MainActivity.this);

        @JavascriptInterface
        public void request(String id, String method, String payload) {
            host.request(id, method, payload);
        }

        @JavascriptInterface
        public String platform() {
            return "android";
        }

        @JavascriptInterface
        public void log(String level, String message) {
            if (message == null) message = "(null)";
            if (message.length() > 4000) message = message.substring(0, 4000) + "…";
            switch (level == null ? "info" : level) {
                case "error": android.util.Log.e("locy-web", message); break;
                case "warn":  android.util.Log.w("locy-web", message); break;
                case "debug": android.util.Log.d("locy-web", message); break;
                default:      android.util.Log.i("locy-web", message);
            }
        }
    }
}
