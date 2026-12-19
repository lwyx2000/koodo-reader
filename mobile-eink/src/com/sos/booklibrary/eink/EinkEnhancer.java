package com.sos.booklibrary.eink;

import android.graphics.Bitmap;

/**
 * 墨水屏 PDF 文字增强：灰度 → 二值化(Otsu / Sauvola) → 膨胀加粗 → 纯黑白位图。
 * 纯 Java int[] 像素运算，API 19 兼容，不依赖 GPU / RenderScript。
 */
final class EinkEnhancer {
    static final int MODE_OTSU = 0;      // 白底黑字文字版（默认，快）
    static final int MODE_ADAPTIVE = 1;  // 扫描件 / 阴影页（慢）

    private EinkEnhancer() {}

    /**
     * 生成增强后的位图；src 不会被修改，调用方负责回收 src。
     * 输出用 RGB_565 纯黑白（二值化后只需 1bit 信息，省一半内存）。
     * invert=true 时输出白字黑底。
     */
    static Bitmap enhanceForEink(Bitmap src, int mode, int boldLevel, boolean invert) {
        int w = src.getWidth(), h = src.getHeight(), n = w * h;
        int[] buf = new int[n];
        src.getPixels(buf, 0, w, 0, 0, w, h);
        for (int i = 0; i < n; i++) buf[i] = luminance(buf[i]);

        if (mode == MODE_ADAPTIVE) {
            applyAdaptive(buf, w, h);
        } else {
            int t = otsu(buf, n);
            for (int i = 0; i < n; i++) buf[i] = buf[i] >= t ? 255 : 0;
        }
        if (boldLevel > 0) dilate(buf, w, h, boldLevel);

        int black = invert ? 0xFFFFFFFF : 0xFF000000;
        int white = invert ? 0xFF000000 : 0xFFFFFFFF;
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.RGB_565);
        for (int i = 0; i < n; i++) buf[i] = buf[i] == 0 ? black : white;
        out.setPixels(buf, 0, w, 0, 0, w, h);
        return out;
    }

    private static int luminance(int px) {
        int r = (px >> 16) & 0xFF, g = (px >> 8) & 0xFF, b = px & 0xFF;
        return (r * 299 + g * 587 + b * 114 + 500) / 1000;
    }

    /** 大津法全局阈值：只依赖 256 级直方图，O(N+256)。 */
    static int otsu(int[] gray, int len) {
        int[] hist = new int[256];
        for (int i = 0; i < len; i++) hist[gray[i]]++;
        long total = len, sumAll = 0;
        for (int t = 0; t < 256; t++) sumAll += (long) t * hist[t];
        long wB = 0, sumB = 0;
        float maxVar = -1f;
        int best = 127;
        for (int t = 0; t < 256; t++) {
            wB += hist[t];
            if (wB == 0) continue;
            long wF = total - wB;
            if (wF == 0) break;
            sumB += (long) t * hist[t];
            float mB = (float) sumB / wB;
            float mF = (float) (sumAll - sumB) / wF;
            float d = mB - mF;
            float var = (float) wB * wF * d * d;
            if (var > maxVar) { maxVar = var; best = t; }
        }
        return best;
    }

    /** Sauvola 局部自适应：先在 1/4 分辨率图上算阈值场，再双线性插值回全尺寸。 */
    private static void applyAdaptive(int[] gray, int w, int h) {
        int dw = Math.max(8, w / 4), dh = Math.max(8, h / 4);
        int[] small = new int[dw * dh];
        for (int sy = 0; sy < dh; sy++) {
            int y = Math.min(h - 1, sy * 4);
            for (int sx = 0; sx < dw; sx++) {
                small[sy * dw + sx] = gray[y * w + Math.min(w - 1, sx * 4)];
            }
        }
        int[] thr = sauvolaSmall(small, dw, dh, 9, 0.08f, 128f);
        for (int y = 0; y < h; y++) {
            float fy = y / 4f;
            int sy = (int) fy;
            float wy = fy - sy;
            if (sy >= dh - 1) { sy = dh - 2; wy = 1f; }
            for (int x = 0; x < w; x++) {
                float fx = x / 4f;
                int sx = (int) fx;
                float wx = fx - sx;
                if (sx >= dw - 1) { sx = dw - 2; wx = 1f; }
                int a = thr[sy * dw + sx], b = thr[sy * dw + sx + 1];
                int c = thr[(sy + 1) * dw + sx], d = thr[(sy + 1) * dw + sx + 1];
                float t = (a * (1 - wx) + b * wx) * (1 - wy) + (c * (1 - wx) + d * wx) * wy;
                gray[y * w + x] = gray[y * w + x] >= t ? 255 : 0;
            }
        }
    }

    /** 积分图加速的 Sauvola：T = m * (1 + k * (sigma/R - 1))。 */
    private static int[] sauvolaSmall(int[] g, int w, int h, int r, float k, float R) {
        int W = w + 1, H = h + 1;
        long[] sum = new long[W * H], sq = new long[W * H];
        for (int y = 1; y < H; y++) {
            long rowS = 0, rowQ = 0;
            for (int x = 1; x < W; x++) {
                int v = g[(y - 1) * w + (x - 1)];
                rowS += v;
                rowQ += (long) v * v;
                sum[y * W + x] = sum[(y - 1) * W + x] + rowS;
                sq[y * W + x] = sq[(y - 1) * W + x] + rowQ;
            }
        }
        int[] out = new int[w * h];
        for (int y = 0; y < h; y++) {
            int y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
            for (int x = 0; x < w; x++) {
                int x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
                int n = (y1 - y0 + 1) * (x1 - x0 + 1);
                long s = sum[(y1 + 1) * W + x1 + 1] - sum[y0 * W + x1 + 1]
                        - sum[(y1 + 1) * W + x0] + sum[y0 * W + x0];
                long q = sq[(y1 + 1) * W + x1 + 1] - sq[y0 * W + x1 + 1]
                        - sq[(y1 + 1) * W + x0] + sq[y0 * W + x0];
                float m = (float) s / n;
                float var = (float) q / n - m * m;
                if (var < 0f) var = 0f;
                float dev = (float) Math.sqrt(var);
                out[y * w + x] = (int) (m * (1f + k * (dev / R - 1f)));
            }
        }
        return out;
    }

    /** 形态学膨胀：level=1 十字形（温和），level=2 3x3 全向（更粗）。 */
    private static void dilate(int[] bin, int w, int h, int level) {
        boolean[] black = new boolean[w * h], dst = new boolean[w * h];
        for (int i = 0; i < bin.length; i++) black[i] = (bin[i] == 0);
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                int i = y * w + x;
                boolean b = black[i];
                if (!b) {
                    if (x > 0 && black[i - 1]) b = true;
                    else if (x < w - 1 && black[i + 1]) b = true;
                    else if (y > 0 && black[i - w]) b = true;
                    else if (y < h - 1 && black[i + w]) b = true;
                    if (!b && level >= 2) {
                        if (x > 0 && y > 0 && black[i - w - 1]) b = true;
                        else if (x < w - 1 && y > 0 && black[i - w + 1]) b = true;
                        else if (x > 0 && y < h - 1 && black[i + w - 1]) b = true;
                        else if (x < w - 1 && y < h - 1 && black[i + w + 1]) b = true;
                    }
                }
                dst[i] = b;
            }
        }
        for (int i = 0; i < bin.length; i++) bin[i] = dst[i] ? 0 : 255;
    }
}
