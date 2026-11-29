package com.sos.booklibrary;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;

import java.io.File;

public class MainActivity extends BridgeActivity {
    private long lastBackAt = 0L;
    private long lastBackHandledAt = 0L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Draw edge-to-edge on every Android version: the web layer pads itself with
        // the real insets reported by statusBarHeight()/navigationBarHeight(), so the
        // paper background reaches the screen edges without covering the status icons.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        this.getBridge().getWebView().addJavascriptInterface(this, "BookLibraryAndroid");
        clearStaleWebCache();
    }

    /**
     * WebView 会把本地 index.html / JS 放进去做 HTTP 缓存，覆盖安装后偶尔仍在跑
     * 上一版的前端代码：界面上是旧功能，还会一直提示「发现新版本」要装同一个版本。
     * 每次 APK 版本号变化就清一次缓存，保证界面和安装的包一致。
     */
    private void clearStaleWebCache() {
        try {
            long code;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                code = getPackageManager().getPackageInfo(getPackageName(), 0).getLongVersionCode();
            } else {
                code = getPackageManager().getPackageInfo(getPackageName(), 0).versionCode;
            }
            android.content.SharedPreferences sp = getSharedPreferences("booklib", MODE_PRIVATE);
            if (sp.getLong("webAssetsVersion", -1L) == code) {
                return;
            }
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                webView.clearCache(true);
                webView.clearHistory();
            }
            sp.edit().putLong("webAssetsVersion", code).apply();
        } catch (Exception ignored) {
        }
    }

    private int systemBarHeight(String resName) {
        try {
            int id = getResources().getIdentifier(resName, "dimen", "android");
            int px = id > 0 ? getResources().getDimensionPixelSize(id) : 0;
            float density = getResources().getDisplayMetrics().density;
            return density > 0 ? Math.round(px / density) : 0;
        } catch (Exception e) {
            return 0;
        }
    }

    /**
     * Real status bar height in CSS pixels. The WebView is laid out full-screen, so
     * the web layer needs this to keep the top bar clear of the camera cutout and
     * the system battery/time indicators.
     */
    @JavascriptInterface
    public int statusBarHeight() {
        return systemBarHeight("status_bar_height");
    }

    /** Navigation bar / gesture bar height in CSS pixels. */
    @JavascriptInterface
    public int navigationBarHeight() {
        return systemBarHeight("navigation_bar_height");
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) {
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vibrator.vibrate(ms);
            }
        } catch (Exception ignored) {
        }
    }

    /**
     * System back goes to the web layer first (close sheet / detail / clear search),
     * and only exits the app when the web layer says it is already on the root tab.
     */
    @Override
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBackHandledAt < 350) {
            return;
        }
        lastBackHandledAt = now;

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{return window.__handleBack?String(window.__handleBack()):'false'}catch(e){return 'false'}})()",
                value -> {
                    boolean handled = value != null && value.contains("true");
                    if (handled) {
                        return;
                    }
                    if (System.currentTimeMillis() - lastBackAt < 2000) {
                        finish();
                    } else {
                        lastBackAt = System.currentTimeMillis();
                        Toast.makeText(MainActivity.this, "再按一次退出", Toast.LENGTH_SHORT).show();
                    }
                });
    }

    @JavascriptInterface
    public void openUrl(String url) {
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception ignored) {
            }
        });
    }

    /**
     * Hands a downloaded APK to the system installer.
     * The web layer can only reach the app cache as a file:// path, and Android
     * 7+ blocks that (FileUriExposedException), so it is re-wrapped through the
     * FileProvider declared in the manifest. Returns "ok", "need-permission" or
     * "failed" so the UI can tell the user what actually happened.
     */
    @JavascriptInterface
    public String installApk(String uriString) {
        if (uriString == null || uriString.isEmpty()) {
            return "failed";
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getPackageManager().canRequestPackageInstalls()) {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
            return "need-permission";
        }
        final Uri apkUri = toContentUri(uriString);
        if (apkUri == null) {
            return "failed";
        }
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                intent.setClipData(ClipData.newRawUri("", apkUri));
                startActivity(intent);
            } catch (Exception ignored) {
            }
        });
        return "ok";
    }

    private Uri toContentUri(String raw) {
        try {
            Uri uri = Uri.parse(raw);
            if ("content".equals(uri.getScheme())) {
                return uri;
            }
            if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                File apk = new File(uri.getPath());
                return FileProvider.getUriForFile(
                        this, getPackageName() + ".fileprovider", apk);
            }
        } catch (Exception ignored) {
        }
        return null;
    }
}
