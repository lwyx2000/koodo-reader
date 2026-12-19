package com.sos.booklibrary.compat;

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
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebResourceResponse;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;
import org.xwalk.core.JavascriptInterface;
import org.xwalk.core.XWalkActivity;
import org.xwalk.core.XWalkResourceClient;
import org.xwalk.core.XWalkSettings;
import org.xwalk.core.XWalkView;
import org.xwalk.core.XWalkWebResourceRequest;
import org.xwalk.core.XWalkWebResourceResponse;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * 老设备专用界面：系统 WebView 还是 Chromium 30（Android 4.4）或太旧时，
 * 用内置的 Crosswalk（Chromium 53）内核打开同一份前端资源。
 * 与 Capacitor 的 MainActivity 暴露同一套 window.BookLibraryAndroid 桥。
 */
public class LegacyActivity extends XWalkActivity {
    private static final String LOCAL_PAGE = "http://localhost/index.html";

    private FrameLayout container;
    private XWalkView xview;
    private long lastBackAt = 0L;
    private long lastBackHandledAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyEdgeToEdge();
        container = new FrameLayout(this);
        container.setBackgroundColor(Color.WHITE);
        setContentView(container, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    @Override
    protected void onXWalkReady() {
        try {
            xview = new XWalkView(this, this);
            XWalkSettings st = xview.getSettings();
            st.setJavaScriptEnabled(true);
            st.setDomStorageEnabled(true);
            st.setDatabaseEnabled(true);
            st.setLoadsImagesAutomatically(true);
            st.setSupportZoom(false);
            st.setBuiltInZoomControls(false);
            st.setMediaPlaybackRequiresUserGesture(false);
            st.setAllowContentAccess(true);
            try {
                st.setAllowFileAccess(true);
            } catch (Throwable ignored) {
            }
            xview.setBackgroundColor(Color.WHITE);
            xview.setResourceClient(new XWalkResourceClient(xview) {
                @Override
                public XWalkWebResourceResponse shouldInterceptLoadRequest(XWalkView view, XWalkWebResourceRequest request) {
                    if (request == null) return null;
                    Uri uri = request.getUrl();
                    if (!WebEngineUtil.isLocalPage(uri)) return null;
                    InputStream in = WebEngineUtil.openAsset(LegacyActivity.this, uri);
                    if (in == null) return null;
                    String mime = WebEngineUtil.mimeFor(uri.getPath());
                    String enc = WebEngineUtil.isTextMime(mime) ? "utf-8" : null;
                    return createXWalkWebResourceResponse(mime, enc, in);
                }

                @Override
                public WebResourceResponse shouldInterceptLoadRequest(XWalkView view, String url) {
                    try {
                        Uri uri = Uri.parse(url);
                        if (!WebEngineUtil.isLocalPage(uri)) return null;
                        InputStream in = WebEngineUtil.openAsset(LegacyActivity.this, uri);
                        if (in == null) return null;
                        String mime = WebEngineUtil.mimeFor(uri.getPath());
                        String enc = WebEngineUtil.isTextMime(mime) ? "utf-8" : null;
                        return new WebResourceResponse(mime, enc, in);
                    } catch (Throwable ignored) {
                        return null;
                    }
                }

                @Override
                public boolean shouldOverrideUrlLoading(XWalkView view, String url) {
                    return handleNavigation(url);
                }
            });
            xview.addJavascriptInterface(this, "BookLibraryAndroid");
            container.addView(xview, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            xview.loadUrl(LOCAL_PAGE);
        } catch (Throwable t) {
            onXWalkFailed();
        }
    }

    @Override
    protected void onXWalkFailed() {
        try {
            Toast.makeText(this, "内置阅读内核加载失败，改用系统内核", Toast.LENGTH_LONG).show();
        } catch (Throwable ignored) {
        }
        try {
            startActivity(new Intent(this, MainActivity.class));
        } catch (Throwable ignored) {
        }
        finish();
    }

    /** 外部链接交给系统浏览器；本地页面、blob/data/about 等继续让页面自己加载。 */
    private boolean handleNavigation(String url) {
        if (url == null) return false;
        try {
            Uri uri = Uri.parse(url);
            if (WebEngineUtil.isLocalPage(uri)) return false;
            String scheme = uri.getScheme();
            if (scheme == null) return false;
            if (scheme.equals("file") || scheme.equals("about") || scheme.equals("data")
                    || scheme.equals("blob") || scheme.equals("javascript")) {
                return false;
            }
            openUrl(url);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void applyEdgeToEdge() {
        try {
            Window w = getWindow();
            if (Build.VERSION.SDK_INT >= 21) {
                w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                w.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                        | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
                w.setStatusBarColor(Color.TRANSPARENT);
                w.setNavigationBarColor(Color.TRANSPARENT);
            } else {
                w.addFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS
                        | WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
            }
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        try {
            if (xview != null) xview.onShow();
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onPause() {
        try {
            if (xview != null) xview.onHide();
        } catch (Throwable ignored) {
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        try {
            if (xview != null) xview.onDestroy();
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }

    /* ------------------------- 系统返回键 ------------------------- */

    @Override
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBackHandledAt < 350) return;
        lastBackHandledAt = now;
        if (xview == null) {
            super.onBackPressed();
            return;
        }
        try {
            xview.evaluateJavascript(
                    "(function(){try{return window.__handleBack?String(window.__handleBack()):'false'}catch(e){return 'false'}})()",
                    new ValueCallback<String>() {
                        @Override
                        public void onReceiveValue(String value) {
                            final boolean handled = value != null && value.contains("true");
                            runOnUiThread(new Runnable() {
                                @Override
                                public void run() {
                                    if (handled) return;
                                    if (System.currentTimeMillis() - lastBackAt < 2000) {
                                        finish();
                                    } else {
                                        lastBackAt = System.currentTimeMillis();
                                        Toast.makeText(LegacyActivity.this, "再按一次退出", Toast.LENGTH_SHORT).show();
                                    }
                                }
                            });
                        }
                    });
        } catch (Throwable t) {
            super.onBackPressed();
        }
    }

    /* ------------------------- JS 桥 ------------------------- */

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

    @JavascriptInterface
    public int statusBarHeight() {
        return systemBarHeight("status_bar_height");
    }

    @JavascriptInterface
    public int navigationBarHeight() {
        return systemBarHeight("navigation_bar_height");
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) {
                vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                vibrator.vibrate(ms);
            }
        } catch (Throwable ignored) {
        }
    }

    @JavascriptInterface
    public void openUrl(final String url) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Throwable ignored) {
                }
            }
        });
    }

    @JavascriptInterface
    public void setDarkMode(final boolean dark) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (Build.VERSION.SDK_INT < 23) return;
                    View d = getWindow().getDecorView();
                    int flags = d.getSystemUiVisibility();
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (!dark) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    d.setSystemUiVisibility(flags);
                } catch (Throwable ignored) {
                }
            }
        });
    }

    /**
     * 原生线程下载 APK，完成后回调 window.__booklibApkDownloaded({ok, path|error})。
     * 老设备内存小，不在 JS 里整包读进内存再转 base64。
     */
    @JavascriptInterface
    public void downloadApk(final String url, final String fileName, final String expectSha256) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                String result;
                try {
                    result = doDownload(url, fileName, expectSha256);
                } catch (Throwable t) {
                    String msg = t.getMessage();
                    if (msg == null || msg.length() == 0) msg = "下载失败";
                    try {
                        JSONObject o = new JSONObject();
                        o.put("ok", false);
                        o.put("error", msg);
                        result = o.toString();
                    } catch (Throwable e) {
                        result = "{\"ok\":false,\"error\":\"下载失败\"}";
                    }
                }
                notifyDownload(result);
            }
        }, "booklib-apk-download").start();
    }

    private String doDownload(String url, String fileName, String expectSha256) throws Exception {
        String name = fileName == null ? "" : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
        if (name.length() == 0) name = "update.apk";
        File dir = new File(getCacheDir(), "apk");
        if (!dir.exists() && !dir.mkdirs()) throw new Exception("无法创建缓存目录");
        File out = new File(dir, name);
        File part = new File(dir, name + ".part");
        if (part.exists()) part.delete();

        String current = url;
        HttpURLConnection conn = null;
        InputStream in = null;
        FileOutputStream fos = null;
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        long total = 0;
        try {
            for (int hop = 0; hop < 6; hop++) {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.connect();
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (loc == null) throw new Exception("下载跳转失败");
                    current = new URL(new URL(current), loc).toString();
                    continue;
                }
                if (code != 200) throw new Exception("下载失败 HTTP " + code);
                break;
            }
            if (conn == null) throw new Exception("下载失败");
            in = conn.getInputStream();
            fos = new FileOutputStream(part);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
                md.update(buf, 0, n);
                total += n;
            }
            fos.flush();
            fos.close();
            fos = null;
            in.close();
            in = null;
            if (total <= 0) throw new Exception("下载到的安装包为空");

            if (expectSha256 != null && expectSha256.length() > 0) {
                byte[] dig = md.digest();
                StringBuilder sb = new StringBuilder();
                for (byte b : dig) {
                    String h = Integer.toHexString((b & 0xff) | 0x100);
                    sb.append(h.substring(1));
                }
                if (!sb.toString().equalsIgnoreCase(expectSha256.trim())) {
                    part.delete();
                    throw new Exception("安装包校验失败，请重试");
                }
            }
            if (out.exists()) out.delete();
            if (!part.renameTo(out)) throw new Exception("保存安装包失败");

            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("path", out.getAbsolutePath());
            o.put("name", out.getName());
            return o.toString();
        } finally {
            try { if (fos != null) fos.close(); } catch (Throwable ignored) {}
            try { if (in != null) in.close(); } catch (Throwable ignored) {}
            try { if (conn != null) conn.disconnect(); } catch (Throwable ignored) {}
        }
    }

    private void notifyDownload(final String json) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (xview != null) {
                        xview.evaluateJavascript(
                                "window.__booklibApkDownloaded && window.__booklibApkDownloaded(" + json + ")", null);
                    }
                } catch (Throwable ignored) {
                }
            }
        });
    }

    @JavascriptInterface
    public String installApk(String raw) {
        if (raw == null || raw.isEmpty()) return "failed";
        try {
            if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:" + getPackageName()));
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(intent);
                        } catch (Throwable ignored) {
                        }
                    }
                });
                return "need-permission";
            }
        } catch (Throwable ignored) {
        }

        final File apk;
        try {
            Uri u = Uri.parse(raw);
            if ("file".equals(u.getScheme())) apk = new File(u.getPath());
            else if (u.getScheme() == null) apk = new File(raw);
            else return "failed";
        } catch (Throwable t) {
            return "failed";
        }
        if (apk == null || !apk.exists()) return "failed";

        final Uri apkUri;
        if (Build.VERSION.SDK_INT >= 24) {
            apkUri = new Uri.Builder()
                    .scheme("content")
                    .authority(getPackageName() + ApkProvider.AUTHORITY_SUFFIX)
                    .appendPath(apk.getName())
                    .build();
        } else {
            try {
                apk.setReadable(true, false);
            } catch (Throwable ignored) {
            }
            apkUri = Uri.fromFile(apk);
        }

        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        intent.setClipData(ClipData.newRawUri("", apkUri));
                    } catch (Throwable ignored) {
                    }
                    startActivity(intent);
                } catch (Throwable ignored) {
                }
            }
        });
        return "ok";
    }
}
