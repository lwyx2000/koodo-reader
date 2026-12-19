package com.sos.booklibrary.compat;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebSettings;

import java.io.InputStream;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 旧设备（Android 4.4 等系统 WebView 还是 Chromium 30）用的公共工具：
 * 判断系统 WebView 是否够新，以及把本地页面请求映射到 assets/public。
 */
final class WebEngineUtil {
    private WebEngineUtil() {}

    /** 系统 WebView 的 Chrome 主版本号；老 WebKit 内核返回 0。 */
    static int systemWebViewChromeMajor(Context ctx) {
        try {
            String ua = WebSettings.getDefaultUserAgent(ctx);
            if (ua == null) return 0;
            Matcher m = Pattern.compile("Chrome/(\\d+)").matcher(ua);
            if (m.find()) return Integer.parseInt(m.group(1));
        } catch (Throwable ignored) {
        }
        return 0;
    }

    /** 本地页面统一走 http://localhost（和 Capacitor 的本地源一致），由 shouldInterceptRequest 从 assets 返回。 */
    static boolean isLocalPage(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost();
        return "localhost".equals(host) || "127.0.0.1".equals(host);
    }

    static String assetPathFor(Uri uri) {
        String path = uri.getPath();
        if (path == null || path.length() == 0 || "/".equals(path)) path = "/index.html";
        while (path.startsWith("/")) path = path.substring(1);
        if (path.contains("..")) return null;
        return "public/" + path;
    }

    static String mimeFor(String path) {
        String p = path == null ? "" : path.toLowerCase(Locale.US);
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".map")) return "application/json";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".gif")) return "image/gif";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".otf")) return "font/otf";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".txt")) return "text/plain";
        return "application/octet-stream";
    }

    static boolean isTextMime(String mime) {
        return mime.startsWith("text/")
                || mime.equals("application/javascript")
                || mime.equals("application/json")
                || mime.equals("image/svg+xml");
    }

    static InputStream openAsset(Context ctx, Uri uri) {
        String path = assetPathFor(uri);
        if (path == null) return null;
        try {
            return ctx.getAssets().open(path);
        } catch (Throwable ignored) {
            return null;
        }
    }
}
