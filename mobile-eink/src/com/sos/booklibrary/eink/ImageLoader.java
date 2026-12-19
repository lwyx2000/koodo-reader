package com.sos.booklibrary.eink;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** 封面图加载：内存 + 磁盘缓存，按显示尺寸降采样，避免老设备爆内存。 */
final class ImageLoader {
    private ImageLoader() {}

    interface Cb {
        void loaded(String key, Bitmap bm);
    }

    private static final ExecutorService POOL = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final LruCache<String, Bitmap> MEM = new LruCache<String, Bitmap>(10 * 1024 * 1024) {
        protected int sizeOf(String k, Bitmap b) {
            return b.getRowBytes() * b.getHeight();
        }
    };

    static void load(final Context ctx, final String key, final String url, final int reqW, final int reqH, final Cb cb) {
        if (key == null || key.length() == 0 || url == null || url.length() == 0) return;
        final Bitmap hit = MEM.get(key);
        if (hit != null && !hit.isRecycled()) {
            cb.loaded(key, hit);
            return;
        }
        final Context c = ctx.getApplicationContext();
        POOL.execute(new Runnable() {
            public void run() {
                final Bitmap bm = loadFromDiskOrNet(c, key, url, reqW, reqH);
                if (bm != null) MEM.put(key, bm);
                MAIN.post(new Runnable() {
                    public void run() {
                        if (bm != null) cb.loaded(key, bm);
                    }
                });
            }
        });
    }

    private static Bitmap loadFromDiskOrNet(Context c, String key, String url, int reqW, int reqH) {
        try {
            File dir = new File(c.getCacheDir(), "covers");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, Util.md5(key) + ".img");
            if (!f.exists() || f.length() == 0) {
                HttpURLConnection conn = null;
                InputStream is = null;
                FileOutputStream fos = null;
                try {
                    String full = url.startsWith("http") ? url : Prefs.base(c) + url;
                    conn = (HttpURLConnection) new URL(full).openConnection();
                    conn.setConnectTimeout(8000);
                    conn.setReadTimeout(12000);
                    String tok = Prefs.token(c);
                    if (tok.length() > 0) conn.setRequestProperty("Authorization", "Bearer " + tok);
                    if (conn.getResponseCode() != 200) return null;
                    is = conn.getInputStream();
                    File tmp = new File(f.getAbsolutePath() + ".part");
                    fos = new FileOutputStream(tmp);
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) > 0) fos.write(buf, 0, n);
                    fos.close();
                    fos = null;
                    if (!tmp.renameTo(f)) return null;
                } finally {
                    if (is != null) try { is.close(); } catch (Exception e) { /* ignore */ }
                    if (fos != null) try { fos.close(); } catch (Exception e) { /* ignore */ }
                    if (conn != null) conn.disconnect();
                }
            }
            // 先从文件头读宽高，算采样率
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(f.getAbsolutePath(), bounds);
            int sample = 1;
            if (bounds.outWidth > 0 && bounds.outHeight > 0) {
                while (bounds.outWidth / (sample * 2) >= reqW && bounds.outHeight / (sample * 2) >= reqH) {
                    sample *= 2;
                }
            }
            BitmapFactory.Options opt = new BitmapFactory.Options();
            opt.inSampleSize = sample;
            opt.inPreferredConfig = Bitmap.Config.RGB_565;
            return BitmapFactory.decodeFile(f.getAbsolutePath(), opt);
        } catch (Throwable t) {
            return null;
        }
    }

    static void clearDisk(Context c) {
        File dir = new File(c.getCacheDir(), "covers");
        deleteTree(dir);
        MEM.evictAll();
    }

    static long diskSize(Context c) {
        return dirSize(new File(c.getCacheDir(), "covers"));
    }

    static long dirSize(File f) {
        if (f == null || !f.exists()) return 0;
        if (f.isFile()) return f.length();
        long n = 0;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) n += dirSize(k);
        return n;
    }

    static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        f.delete();
    }
}
