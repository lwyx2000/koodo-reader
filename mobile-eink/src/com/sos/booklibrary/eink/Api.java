package com.sos.booklibrary.eink;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 轻量 HTTP 客户端：HttpURLConnection + org.json（都是 4.4 系统自带的），
 * 回调统一切回主线程。
 */
final class Api {
    private Api() {}

    static final class ApiError extends Exception {
        final int status;

        ApiError(int status, String msg) {
            super(msg);
            this.status = status;
        }
    }

    interface Cb {
        void done(JSONObject json, ApiError err);
    }

    interface DlCb {
        void onProgress(int pct);

        void onDone(boolean ok, String err);
    }

    private static final ExecutorService POOL = Executors.newFixedThreadPool(3);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean flushing = false;

    private static void runOnMain(Runnable r) {
        MAIN.post(r);
    }

    static String enc(String s) {
        try {
            return URLEncoder.encode(s == null ? "" : s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return s == null ? "" : s;
        }
    }

    static void get(Context ctx, String path, Cb cb) {
        call(ctx, "GET", path, null, cb);
    }

    static void post(Context ctx, String path, JSONObject body, Cb cb) {
        call(ctx, "POST", path, body, cb);
    }

    private static void call(final Context app, final String method, final String path,
                             final JSONObject body, final Cb cb) {
        final Context c = app.getApplicationContext();
        POOL.execute(new Runnable() {
            public void run() {
                JSONObject json = null;
                ApiError err = null;
                HttpURLConnection conn = null;
                try {
                    String url = path.startsWith("http") ? path : Prefs.base(c) + path;
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(25000);
                    conn.setRequestMethod(method);
                    conn.setUseCaches(false);
                    String tok = Prefs.token(c);
                    if (tok.length() > 0) conn.setRequestProperty("Authorization", "Bearer " + tok);
                    if (body != null) {
                        conn.setDoOutput(true);
                        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        byte[] out = body.toString().getBytes("UTF-8");
                        conn.setFixedLengthStreamingMode(out.length);
                        OutputStream os = conn.getOutputStream();
                        os.write(out);
                        os.flush();
                        os.close();
                    }
                    int code = conn.getResponseCode();
                    InputStream is = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    String text = readAll(is);
                    if (code >= 200 && code < 300) {
                        json = text.length() == 0 ? new JSONObject() : new JSONObject(text);
                    } else {
                        String msg = "";
                        try {
                            msg = new JSONObject(text).optString("error", "");
                        } catch (Exception e) {
                            /* ignore */
                        }
                        if (msg.length() == 0) msg = "请求失败（HTTP " + code + "）";
                        if (code == 401 && !path.equals("/api/auth/login")) Prefs.clearAuth(c);
                        err = new ApiError(code, msg);
                    }
                } catch (Exception e) {
                    String m = e.getMessage();
                    if (m == null || m.length() == 0) m = e.getClass().getSimpleName();
                    err = new ApiError(0, "网络连接失败：" + m);
                } finally {
                    if (conn != null) conn.disconnect();
                }
                final JSONObject fj = json;
                final ApiError fe = err;
                runOnMain(new Runnable() {
                    public void run() {
                        if (cb != null) cb.done(fj, fe);
                    }
                });
            }
        });
    }

    static String readAll(InputStream is) throws Exception {
        if (is == null) return "";
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        is.close();
        return new String(bo.toByteArray(), "UTF-8");
    }

    /** 文件下载（书籍、APK 等），带百分比回调；先写 .part 再改名，避免半截文件。 */
    static void download(final Context app, final String pathOrUrl, final File outFile, final DlCb cb) {
        final Context c = app.getApplicationContext();
        POOL.execute(new Runnable() {
            public void run() {
                HttpURLConnection conn = null;
                InputStream is = null;
                FileOutputStream fos = null;
                try {
                    String url = pathOrUrl.startsWith("http") ? pathOrUrl : Prefs.base(c) + pathOrUrl;
                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(30000);
                    conn.setUseCaches(false);
                    String tok = Prefs.token(c);
                    if (tok.length() > 0) conn.setRequestProperty("Authorization", "Bearer " + tok);
                    int code = conn.getResponseCode();
                    if (code != 200) throw new Exception("HTTP " + code);
                    int total = conn.getContentLength();
                    is = conn.getInputStream();
                    File dir = outFile.getParentFile();
                    if (dir != null) dir.mkdirs();
                    File tmp = new File(outFile.getAbsolutePath() + ".part");
                    fos = new FileOutputStream(tmp);
                    byte[] buf = new byte[16384];
                    int n;
                    long got = 0;
                    int lastPct = -1;
                    while ((n = is.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                        got += n;
                        if (total > 0) {
                            int pct = (int) (got * 100 / total);
                            if (pct != lastPct) {
                                lastPct = pct;
                                final int fp = pct;
                                runOnMain(new Runnable() {
                                    public void run() {
                                        cb.onProgress(fp);
                                    }
                                });
                            }
                        }
                    }
                    fos.close();
                    fos = null;
                    if (total > 0 && got != total) throw new Exception("下载不完整");
                    if (outFile.exists()) outFile.delete();
                    if (!tmp.renameTo(outFile)) throw new Exception("写入文件失败");
                    runOnMain(new Runnable() {
                        public void run() {
                            cb.onDone(true, null);
                        }
                    });
                } catch (Exception e) {
                    if (fos != null) try { fos.close(); } catch (Exception e2) { /* ignore */ }
                    String m = e.getMessage();
                    if (m == null || m.length() == 0) m = "下载失败";
                    final String fm = m;
                    runOnMain(new Runnable() {
                        public void run() {
                            cb.onDone(false, fm);
                        }
                    });
                } finally {
                    if (is != null) try { is.close(); } catch (Exception e3) { /* ignore */ }
                    if (conn != null) conn.disconnect();
                }
            }
        });
    }

    /** 把待上报的阅读进度补推到服务端；成功后从队列移除 */
    static synchronized void flushProgress(Context app) {
        if (flushing) return;
        final Context c = app.getApplicationContext();
        final JSONArray pend = Prefs.pending(c);
        if (pend.length() == 0) return;
        flushing = true;
        JSONObject body = new JSONObject();
        try {
            body.put("items", pend);
        } catch (Exception e) {
            flushing = false;
            return;
        }
        call(c, "POST", "/api/progress", body, new Cb() {
            public void done(JSONObject json, ApiError err) {
                if (err == null && json != null) {
                    JSONArray applied = json.optJSONArray("applied");
                    JSONArray now = Prefs.pending(c);
                    JSONArray keep = new JSONArray();
                    for (int i = 0; i < now.length(); i++) {
                        JSONObject it = now.optJSONObject(i);
                        if (it == null) continue;
                        String bid = it.optString("book_id");
                        boolean ok = false;
                        if (applied != null) {
                            for (int j = 0; j < applied.length(); j++) {
                                if (bid.equals(applied.optString(j))) {
                                    ok = true;
                                    break;
                                }
                            }
                        }
                        if (!ok) keep.put(it);
                    }
                    Prefs.setPending(c, keep);
                }
                flushing = false;
            }
        });
    }
}
