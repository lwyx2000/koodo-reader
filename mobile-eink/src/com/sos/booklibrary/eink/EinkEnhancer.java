package com.sos.booklibrary.eink;

import android.graphics.Bitmap;

/**
 * 墨水屏 PDF 文字增强（API 19 兼容，纯 Java int[] 运算，无 GPU / RenderScript）。
 *
 * 核心理念（Leadpie X1 等 16 级灰度电纸书）：
 *   极黑字芯(0) + 极白纸底(255) + 窄带灰阶抗锯齿 + 1:1 物理像素 —— 不用 1bit 抖动、不硬二值化。
 *
 * 流程：自适应底色估计 → 内容边界检测（跳过页眉/页脚/页码/装订黑线）→
 *       Soft Min-Filter 柔和加粗 → 自适应黑度拉伸 LUT（芯部压黑、纸底漂白、边缘窄灰阶）。
 */
final class EinkEnhancer {
    static final int MODE_OTSU = 0;      // 白底黑字文字版（默认，快）
    static final int MODE_ADAPTIVE = 1;  // 扫描件 / 阴影页（慢）

    private EinkEnhancer() {}

    /**
     * 原地增强 raw（写回同一张位图，不额外分配 out；822×1200 单张仅约 3.9MB）。
     * boldLevel: 0=标准(矢量字已很黑)，2=加黑，4=超黑(模糊扫描件)。
     * invert=true 时输出白字黑底。
     * 自动判别文字页/插图页：插图页跳过加粗与激进拉伸，避免插图变死黑。
     */
    static void enhanceForEink(Bitmap raw, int mode, int boldLevel, boolean invert) {
        int w = raw.getWidth(), h = raw.getHeight(), n = w * h;
        int[] px = new int[n];
        raw.getPixels(px, 0, w, 0, 0, w, h);
        int[] gray = new int[n];
        for (int i = 0; i < n; i++) gray[i] = luminance(px[i]);

        boolean imagePage = isImageHeavy(gray, n);
        int[] lut = buildLut(gray, n, imagePage, boldLevel);

        // 加粗只作用于文字页；插图页 boldLevel 视为 0
        int effBold = imagePage ? 0 : boldLevel;
        if (effBold > 0) softMin(gray, w, h, effBold);

        // 直接写回灰阶：文字页 LUT 只有 0/255（边缘窄灰阶），插图页保留 0~255 层次。
        // 反色在写回时按 255-g 翻转，字芯/纸底一并反相。
        for (int i = 0; i < n; i++) {
            int g = lut[gray[i]];
            if (invert) g = 255 - g;
            px[i] = 0xFF000000 | (g << 16) | (g << 8) | g;
        }
        raw.setPixels(px, 0, w, 0, 0, w, h);
    }

    /**
     * 构建 256 级 LUT：字芯压到 0、纸底漂到 255、中间保留窄带灰阶抗锯齿。
     * 文字页用 Otsu 求分界，加粗档位越高字芯上限越高（越黑越饱满）。
     */
    private static int[] buildLut(int[] gray, int n, boolean imagePage, int boldLevel) {
        int[] lut = new int[256];
        if (imagePage) {
            // 插图页：只做温和对比拉伸，保留灰阶层次，绝不死黑
            for (int g = 0; g < 256; g++) lut[g] = clamp((g - 128) * 112 / 100 + 128, 0, 255);
            return lut;
        }
        int t = otsu(gray, n);
        // 字芯上限：标准 160 / 加黑 168 / 超黑 175（用户可调档位）
        int blackCut = 160 + (boldLevel >= 4 ? 15 : (boldLevel >= 2 ? 8 : 0));
        if (blackCut > t + 70) blackCut = t + 70; // 浅色文字页防止整体压黑
        if (blackCut < t) blackCut = t;           // 不能低于分界，保证字芯够黑
        int whiteCut = Math.min(255, blackCut + 46); // 窄带灰阶宽度
        // 扫描件纸底略灰/发黄时，按亮部直方图峰值把漂白线往下挪一点（越暗的纸挪得越多），
        // 让纸面真正漂到 255；矢量 PDF 纸底峰值就是 255，基本不触发，不改变原有白底表现。
        int paper = paperPeak(gray, n);
        int whiten = clamp(paper - 38, 170, 228);
        if (whiten > blackCut + 20 && whiten < whiteCut) whiteCut = whiten;
        for (int g = 0; g < 256; g++) {
            if (g <= blackCut) lut[g] = 0;
            else if (g >= whiteCut) lut[g] = 255;
            else lut[g] = (g - blackCut) * 255 / (whiteCut - blackCut);
        }
        return lut;
    }

    /**
     * 柔和小半径加粗（Soft Min-Filter）：取 3×3 邻域最小值按 mix 比例混合，
     * 比硬膨胀柔和，笔画边缘不会长出方块锯齿。
     */
    private static void softMin(int[] g, int w, int h, int level) {
        int mix = level >= 4 ? 85 : (level >= 2 ? 62 : 40); // 百分制混合强度
        int[] tmp = new int[g.length];
        for (int y = 0; y < h; y++) {
            int row = y * w;
            for (int x = 0; x < w; x++) {
                int i = row + x;
                int mn = g[i];
                if (x > 0 && g[i - 1] < mn) mn = g[i - 1];
                if (x < w - 1 && g[i + 1] < mn) mn = g[i + 1];
                if (y > 0 && g[i - w] < mn) mn = g[i - w];
                if (y < h - 1 && g[i + w] < mn) mn = g[i + w];
                tmp[i] = (g[i] * (100 - mix) + mn * mix) / 100;
            }
        }
        System.arraycopy(tmp, 0, g, 0, g.length);
    }

    /** 判别插图页：中间调像素（非纯黑白）占比高视为插图。纯文字页抗锯齿中间调通常 < 12%。 */
    private static boolean isImageHeavy(int[] g, int n) {
        int mid = 0;
        for (int i = 0; i < n; i++) {
            int v = g[i];
            if (v > 24 && v < 232) mid++;
        }
        return mid * 100 > n * 16;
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
        int[] b = findContentBounds(g, w, h);
        if (b == null) return null;
        return new float[]{
                b[0] / (float) w,
                b[1] / (float) h,
                (w - 1 - b[2]) / (float) w,
                (h - 1 - b[3]) / (float) h
        };
    }

    /**
     * 自适应内容边界检测：
     *  1) 估算纸张底色，ink 阈值 = 底色 - 40（泛黄扫描件也稳）；
     *  2) 行投影阈值按行宽 2%，避免噪点/页眉横线卡死边界；
     *  3) 跳过上下 14% 区域内的孤立窄带（页码、页眉）——与正文之间有空白隔离带；
     *  4) 跳过左右边缘的装订黑线（贴边且连续高墨迹的列）；
     *  5) 内容区 < 40% 视为不可靠返回 null。
     */
    static int[] findContentBounds(int[] g, int w, int h) {
        int paper = estimatePaper(g, w, h);
        int inkTh = Math.max(40, paper - 40);

        int[] rowCnt = new int[h], colCnt = new int[w];
        for (int y = 0; y < h; y++) {
            int row = y * w;
            for (int x = 0; x < w; x++) {
                if (g[row + x] < inkTh) { rowCnt[y]++; colCnt[x]++; }
            }
        }

        int rowTh = Math.max(3, w * 2 / 100);  // 行宽 2%
        int colTh = Math.max(3, h * 2 / 100);
        boolean[] rowInk = new boolean[h];
        for (int y = 0; y < h; y++) rowInk[y] = rowCnt[y] >= rowTh;

        int topZoneEnd = h * 14 / 100;
        int botZoneStart = h - topZoneEnd;
        int narrow = Math.max(4, h / 100); // 孤立窄带最大高度
        int top = -1, bottom = -1;
        for (int y = 0; y < h; y++) {
            if (!rowInk[y]) continue;
            int run = 0;
            while (y + run < h && rowInk[y + run]) run++;
            // 顶部区域的孤立窄带（页码/页眉）跳过
            if (y < topZoneEnd && run < narrow) { y += run - 1; continue; }
            if (top < 0) top = y;
            bottom = y + run - 1;
            y += run - 1;
        }
        // 底部末尾孤立窄带（页码）跳过：回退到上一个正文段
        if (bottom >= botZoneStart) {
            int s = bottom;
            while (s > 0 && rowInk[s]) s--;
            if (bottom - s < narrow) {
                int e = s - 1;
                while (e > 0 && !rowInk[e]) e--;
                if (e > 0) {
                    int e2 = e;
                    while (e2 > 0 && rowInk[e2]) e2--;
                    bottom = e2;
                }
            }
        }
        if (top < 0 || bottom <= top) return null;

        // 列边界：跳过左右装订黑线（贴边且连续高墨迹）
        int left = -1, right = -1;
        int edgeZone = w * 8 / 100;
        for (int x = 0; x < w; x++) {
            boolean binding = colCnt[x] > h * 55 / 100 && (x < edgeZone || x >= w - edgeZone);
            if (binding || colCnt[x] < colTh) continue;
            if (left < 0) left = x;
            right = x;
        }
        if (left < 0 || right <= left) return null;

        int padX = Math.max(2, w / 200), padY = Math.max(2, h / 200);
        left = Math.max(0, left - padX); right = Math.min(w - 1, right + padX);
        top = Math.max(0, top - padY); bottom = Math.min(h - 1, bottom + padY);
        if (right - left < w * 2 / 5 || bottom - top < h * 2 / 5) return null;
        return new int[]{left, top, right, bottom};
    }

    /** 亮部（>=128）直方图峰值，取峰值±1 合并计数，近似纸张底色亮度。 */
    private static int paperPeak(int[] gray, int n) {
        int[] hist = new int[256];
        for (int i = 0; i < n; i++) hist[gray[i]]++;
        int best = 255, bestC = -1;
        for (int g = 128; g < 256; g++) {
            int c = hist[g] + (g > 0 ? hist[g - 1] : 0) + (g < 255 ? hist[g + 1] : 0);
            if (c > bestC) { bestC = c; best = g; }
        }
        return best;
    }

    /** 估算纸张底色：上/中/下三条水平带的亮度中位数，再取三者的中位数。 */    private static int estimatePaper(int[] g, int w, int h) {
        int[] band = new int[w];
        int[] med = new int[3];
        int[] ys = {h / 6, h / 2, h * 5 / 6};
        for (int b = 0; b < 3; b++) {
            System.arraycopy(g, ys[b] * w, band, 0, w);
            java.util.Arrays.sort(band);
            med[b] = band[w / 2];
        }
        java.util.Arrays.sort(med);
        return med[1];
    }

    private static int luminance(int px) {
        int r = (px >> 16) & 0xFF, gg = (px >> 8) & 0xFF, b = px & 0xFF;
        return (r * 299 + gg * 587 + b * 114 + 500) / 1000;
    }

    private static int clamp(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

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
}
