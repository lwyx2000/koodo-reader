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
     * 输出用 RGB_565 纯黑白（省一半内存）。
     * invert=true 时输出白字黑底。
     * cropRect 为全书统一切边比例 {left,top,right,bottom}（0~1，right/bottom 是"距右/下的留白比例"），
     * 传 null 表示不切边。二值化用误差扩散抖动替代硬阈值+膨胀，边缘平滑无锯齿。
     */
    static Bitmap enhanceForEink(Bitmap src, int mode, boolean invert, float[] cropRect) {
        int w = src.getWidth(), h = src.getHeight(), n = w * h;
        int[] buf = new int[n];
        src.getPixels(buf, 0, w, 0, 0, w, h);
        for (int i = 0; i < n; i++) buf[i] = luminance(buf[i]);

        if (mode == MODE_ADAPTIVE) {
            applyAdaptive(buf, w, h);
        } else {
            int t = otsu(buf, n);
            dither(buf, w, h, t); // 误差扩散：纯黑白，但边缘视觉平滑
        }

        int[] box = resolveBox(cropRect, w, h);
        int left = box[0], top = box[1], right = box[2], bottom = box[3];
        int cw = right - left + 1, ch = bottom - top + 1;
        int black = invert ? 0xFFFFFFFF : 0xFF000000;
        int white = invert ? 0xFF000000 : 0xFFFFFFFF;
        Bitmap out = Bitmap.createBitmap(cw, ch, Bitmap.Config.RGB_565);
        int[] px = new int[cw * ch];
        for (int y = 0; y < ch; y++) {
            int s = (top + y) * w + left, d = y * cw;
            for (int x = 0; x < cw; x++) px[d + x] = buf[s + x] < 128 ? black : white;
        }
        out.setPixels(px, 0, cw, 0, 0, cw, ch);
        return out;
    }

    /** 把统一切边比例换算成像素框；cropRect=null 返回整页。 */
    private static int[] resolveBox(float[] cropRect, int w, int h) {
        if (cropRect == null || cropRect.length < 4) return new int[]{0, 0, w - 1, h - 1};
        int left = clamp(Math.round(cropRect[0] * w), 0, w - 1);
        int top = clamp(Math.round(cropRect[1] * h), 0, h - 1);
        int right = clamp(w - 1 - Math.round(cropRect[2] * w), left + 1, w - 1);
        int bottom = clamp(h - 1 - Math.round(cropRect[3] * h), top + 1, h - 1);
        return new int[]{left, top, right, bottom};
    }

    private static int clamp(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }
    private static int clamp255(int v) { return v < 0 ? 0 : (v > 255 ? 255 : v); }

    /**
     * Floyd-Steinberg 误差扩散抖动：把灰度量化成纯黑/白，同时把量化误差传给邻像素，
     * 边缘区域形成黑白点阵，视觉上平滑无硬锯齿——电子纸/打印的标准抗锯齿做法。
     */
    private static void dither(int[] g, int w, int h, int t) {
        for (int y = 0; y < h; y++) {
            int row = y * w;
            for (int x = 0; x < w; x++) {
                int i = row + x;
                int old = g[i];
                if (old >= 250) continue; // 纯白背景保持干净，不扩散噪点
                int nv = old >= t ? 255 : 0;
                g[i] = nv;
                int e = old - nv;
                if (x + 1 < w) g[i + 1] = clamp255(g[i + 1] + (e * 7) / 16);
                if (y + 1 < h) {
                    int nx = i + w;
                    if (x > 0) g[nx - 1] = clamp255(g[nx - 1] + (e * 3) / 16);
                    g[nx] = clamp255(g[nx] + (e * 5) / 16);
                    if (x + 1 < w) g[nx + 1] = clamp255(g[nx + 1] + e / 16);
                }
            }
        }
    }

    /**
     * 采样单页，返回归一化内容边界 {左留白%, 上留白%, 右留白%, 下留白%}（0~1）。
     * 供全书统一切边基准统计用；检测不可靠返回 null。
     */
    static float[] sampleBounds(Bitmap src) {
        int w = src.getWidth(), h = src.getHeight(), n = w * h;
        int[] g = new int[n];
        src.getPixels(g, 0, w, 0, 0, w, h);
        for (int i = 0; i < n; i++) g[i] = luminance(g[i]);
        int[] b = findContentBounds(g, w, h, 1);
        if (b == null) return null;
        return new float[]{
                b[0] / (float) w,
                b[1] / (float) h,
                (w - 1 - b[2]) / (float) w,
                (h - 1 - b[3]) / (float) h
        };
    }

    /**
     * 普通模式（未二值化）按统一框切边，保留原灰度像素。
     * cropRect=null 时返回 src 本身，调用方不要误回收。
     */
    static Bitmap cropForPlain(Bitmap src, float[] cropRect) {
        if (cropRect == null) return src;
        int w = src.getWidth(), h = src.getHeight(), n = w * h;
        int[] box = resolveBox(cropRect, w, h);
        int left = box[0], top = box[1], right = box[2], bottom = box[3];
        int cw = right - left + 1, ch = bottom - top + 1;
        int[] buf = new int[n];
        src.getPixels(buf, 0, w, 0, 0, w, h);
        Bitmap out = Bitmap.createBitmap(cw, ch, Bitmap.Config.RGB_565);
        int[] px = new int[cw * ch];
        for (int y = 0; y < ch; y++) {
            System.arraycopy(buf, (top + y) * w + left, px, y * cw, cw);
        }
        out.setPixels(px, 0, cw, 0, 0, cw, ch);
        return out;
    }

    /** 找内容包围盒。mode=0：值为 0 算内容（二值化后）；mode=1：灰度<200 算内容。
     *  用行/列投影避开孤立噪点，四周各留 0.5% 安全边距；内容区小于 40% 视为不可靠，返回 null。 */
    private static int[] findContentBounds(int[] vals, int w, int h, int mode) {
        int[] rowCnt = new int[h], colCnt = new int[w];
        for (int y = 0; y < h; y++) {
            int row = y * w;
            for (int x = 0; x < w; x++) {
                int v = vals[row + x];
                boolean ink = mode == 0 ? (v == 0) : (v < 200);
                if (ink) { rowCnt[y]++; colCnt[x]++; }
            }
        }
        int rowTh = Math.max(2, w / 150), colTh = Math.max(2, h / 150);
        int top = 0; while (top < h && rowCnt[top] < rowTh) top++;
        int bottom = h - 1; while (bottom > top && rowCnt[bottom] < rowTh) bottom--;
        int left = 0; while (left < w && colCnt[left] < colTh) left++;
        int right = w - 1; while (right > left && colCnt[right] < colTh) right--;
        int padX = Math.max(2, w / 200), padY = Math.max(2, h / 200);
        left = Math.max(0, left - padX); right = Math.min(w - 1, right + padX);
        top = Math.max(0, top - padY); bottom = Math.min(h - 1, bottom + padY);
        if (right - left < w * 2 / 5 || bottom - top < h * 2 / 5) return null;
        return new int[]{left, top, right, bottom};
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
