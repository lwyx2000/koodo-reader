package com.sos.booklibrary.eink;

import android.content.DialogInterface;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.shockwave.pdfium.PdfDocument;
import com.shockwave.pdfium.PdfiumCore;
import com.shockwave.pdfium.util.Size;

import org.json.JSONObject;

import java.io.File;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 电纸版 PDF 阅读器：用 PDFium（原生 .so，纯 CPU 渲染，不依赖 WebView/GPU）
 * 一页一页渲染成 Bitmap，左右滑翻页。PDF 是固定版面，不支持改字号/夜间模式。
 */
final class PdfReaderScreen extends FrameLayout {
    private static final int ST_LOADING = 0;
    private static final int ST_READY = 1;
    private static final int ST_ERROR = 2;
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    private final MainActivity act;
    final Book book;

    private final PdfView pageView;
    private final LinearLayout topBar;
    private final LinearLayout bottomBar;
    private final TextView tvProgress;
    // 切边/反色/对比三个开关按钮（显示当前状态，避免"点了没反应/还原"的错觉）
    private final TextView[] toggleBtns = new TextView[3];

    private final Handler ui = new Handler(Looper.getMainLooper());

    private int state = ST_LOADING;
    private String stateMsg = "正在加载…";
    private boolean destroyed = false;

    private PdfiumCore core;
    private PdfDocument doc;
    private ParcelFileDescriptor fd;
    private int pageCount = 0;
    private int pageIdx = 0;
    private Bitmap pageBitmap;
    private boolean rendering = false;
    // 全书统一切边框 {左,上,右,下 留白比例}；采样多页取中位数，避免个别大图页把边界撑大
    private volatile float[] cropRect = null;
    private boolean cropComputed = false;

    private final int sidePad;
    private final int topPad;
    private final int bottomPad;

    private boolean chromeVisible = true;

    private final Runnable saveTask = new Runnable() {
        public void run() {
            saveProgressNow(false);
        }
    };

    PdfReaderScreen(MainActivity act, Book book) {
        super(act);
        this.act = act;
        this.book = book;
        setBackgroundColor(Util.PAPER);
        sidePad = Util.dp(act, 24);
        topPad = Util.dp(act, 22);
        bottomPad = Util.dp(act, 54);

        pageView = new PdfView(act);
        addView(pageView, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        // 顶栏：返回 / 书名 / 跳页
        topBar = new LinearLayout(act);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Util.PAPER_RAISED);
        topBar.setPadding(Util.dp(act, 10), Util.dp(act, 8), Util.dp(act, 10), Util.dp(act, 8));
        TextView back = Util.chip(act, "‹ 返回");
        back.setOnClickListener(new OnClickListener() {
            public void onClick(View v) { requestClose(); }
        });
        topBar.addView(back);
        TextView title = Util.text(act, book.title, 16, Util.INK_STRONG, true);
        title.setSingleLine(true);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tlp = Util.llp(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        tlp.weight = 1;
        tlp.leftMargin = Util.dp(act, 10);
        tlp.rightMargin = Util.dp(act, 10);
        topBar.addView(title, tlp);
        TextView jump = Util.chip(act, "跳页");
        jump.setOnClickListener(new OnClickListener() {
            public void onClick(View v) { showJumpDialog(); }
        });
        topBar.addView(jump);
        FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        topLp.gravity = Gravity.TOP;
        addView(topBar, topLp);

        // 底栏：进度 / 上一页 下一页
        bottomBar = new LinearLayout(act);
        bottomBar.setOrientation(LinearLayout.VERTICAL);
        bottomBar.setBackgroundColor(Util.PAPER_RAISED);
        View divider = new View(act);
        divider.setBackgroundColor(Util.LINE);
        bottomBar.addView(divider, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, Math.max(1, Util.dp(act, 1))));
        tvProgress = Util.text(act, "", 12, Util.MUTED, false);
        tvProgress.setGravity(Gravity.CENTER);
        tvProgress.setPadding(0, Util.dp(act, 7), 0, Util.dp(act, 3));
        bottomBar.addView(tvProgress, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
        LinearLayout row = new LinearLayout(act);
        row.setOrientation(LinearLayout.HORIZONTAL);
        String[] labels = {"上一页", "切边", "反色", "对比", "下一页"};
        for (int i = 0; i < labels.length; i++) {
            final int idx = i;
            TextView b = Util.text(act, labels[i], 15, Util.INK, false);
            if (i >= 1 && i <= 3) toggleBtns[i - 1] = b; // 切边/反色/对比，用于显示开关状态
            b.setGravity(Gravity.CENTER);
            b.setPadding(0, Util.dp(act, 12), 0, Util.dp(act, 12));
            b.setOnClickListener(new OnClickListener() {
                public void onClick(View v) {
                    if (idx == 0) prevPage();
                    else if (idx == 1) {
                        Prefs.setPdfAutoCrop(act, !Prefs.pdfAutoCrop(act));
                        refreshToggleLabels();
                        renderCurrentPage();
                    } else if (idx == 2) {
                        Prefs.setNightMode(act, !Prefs.nightMode(act));
                        act.applyThemeAndRebuild();
                    } else if (idx == 3) {
                        Prefs.setPdfHighContrast(act, !Prefs.pdfHighContrast(act));
                        refreshToggleLabels();
                        renderCurrentPage();
                    } else nextPage();
                }
            });
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT);
            blp.weight = 1;
            row.addView(b, blp);
        }
        refreshToggleLabels();
        bottomBar.addView(row, new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT));
        FrameLayout.LayoutParams botLp = new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        botLp.gravity = Gravity.BOTTOM;
        addView(bottomBar, botLp);
    }

    // ---------------- 打开 / 下载 / 加载 ----------------

    void open() {
        state = ST_LOADING;
        stateMsg = "正在准备…";
        pageView.invalidate();
        File dir = new File(act.getFilesDir(), "books");
        final File file = new File(dir, book.id + ".pdf");
        if (file.exists() && file.length() > 0) {
            startLoad(file);
            return;
        }
        stateMsg = "正在下载《" + book.title + "》…";
        pageView.invalidate();
        String url = "/api/files/" + Api.enc(book.filename) + "?token=" + Api.enc(Prefs.token(act));
        Api.download(act, url, file, new Api.DlCb() {
            public void onProgress(int pct) {
                if (destroyed || state != ST_LOADING) return;
                stateMsg = "正在下载《" + book.title + "》… " + pct + "%";
                pageView.invalidate();
            }
            public void onDone(boolean ok, String err) {
                if (destroyed) return;
                if (!ok) { setError("下载失败：" + err); return; }
                startLoad(file);
            }
        });
    }

    private void startLoad(final File file) {
        state = ST_LOADING;
        stateMsg = "正在打开 PDF…";
        pageView.invalidate();
        WORKER.execute(new Runnable() {
            public void run() {
                try {
                    final PdfiumCore c = new PdfiumCore(act);
                    final ParcelFileDescriptor pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                    final PdfDocument d = c.newDocument(pfd);
                    final int n = c.getPageCount(d);
                    if (n <= 0) throw new Exception("这个 PDF 没有页面");
                    ui.post(new Runnable() {
                        public void run() {
                            if (destroyed) { closeDoc(c, d, pfd); return; }
                            core = c;
                            doc = d;
                            fd = pfd;
                            pageCount = n;
                            state = ST_READY;
                            pageView.invalidate();
                            computeGlobalCrop();   // 后台采样全书，算统一切边基准
                            resolveStart();
                        }
                    });
                } catch (final Throwable t) {
                    ui.post(new Runnable() {
                        public void run() {
                            if (destroyed) return;
                            String m = t.getMessage();
                            if (m == null || m.length() == 0) m = t.getClass().getSimpleName();
                            setError("打不开 PDF：" + m);
                        }
                    });
                }
            }
        });
    }

    /**
     * 后台采样全书若干页，统计"大多数页面文字范围"作为统一切边基准。
     * 取各页边界的中位数——个别含大图的页边界异常大，中位数不受其影响。
     * 采样用小尺寸位图、页索引均匀分布，避免只采样到开头几页。
     */
    private void computeGlobalCrop() {
        WORKER.execute(new Runnable() {
            public void run() {
                if (destroyed || core == null || doc == null || pageCount <= 0) return;
                final int SAMPLE = 12;
                int count = Math.min(SAMPLE, pageCount);
                float[] lefts = new float[count], tops = new float[count],
                        rights = new float[count], bottoms = new float[count];
                int ok = 0;
                for (int k = 0; k < count; k++) {
                    if (destroyed) return;
                    int idx = count == 1 ? 0 : Math.round(k * (pageCount - 1) / (float) (count - 1));
                    Bitmap small = null;
                    try {
                        Size sz = core.getPageSize(doc, idx);
                        int sw = 360;
                        int sh = Math.max(1, Math.round(sw * (float) sz.getHeight() / sz.getWidth()));
                        if (sh > 640) { sh = 640; sw = Math.max(1, Math.round(sh * (float) sz.getWidth() / sz.getHeight())); }
                        small = Bitmap.createBitmap(sw, sh, Bitmap.Config.RGB_565);
                        core.openPage(doc, idx);
                        core.renderPageBitmap(doc, small, idx, 0, 0, sw, sh);
                        float[] b = EinkEnhancer.sampleBounds(small);
                        if (b != null) {
                            lefts[ok] = b[0]; tops[ok] = b[1]; rights[ok] = b[2]; bottoms[ok] = b[3];
                            ok++;
                        }
                    } catch (Throwable ignored) {
                    } finally {
                        if (small != null) small.recycle();
                    }
                }
                if (destroyed || ok == 0) return;
                float[] med = new float[]{
                        median(lefts, ok), median(tops, ok), median(rights, ok), median(bottoms, ok)
                };
                // 统一框再四周各放宽 1%，避免个别页文字比中位数略宽被切到
                for (int i = 0; i < 4; i++) med[i] = Math.max(0f, med[i] - 0.01f);
                final float[] result = med;
                ui.post(new Runnable() {
                    public void run() {
                        if (destroyed) return;
                        cropRect = result;
                        cropComputed = true;
                        renderCurrentPage(); // 用统一基准重渲染当前页
                    }
                });
            }
        });
    }

    private static float median(float[] arr, int len) {
        float[] c = new float[len];
        System.arraycopy(arr, 0, c, 0, len);
        java.util.Arrays.sort(c);
        if ((len & 1) == 1) return c[len / 2];
        return (c[len / 2 - 1] + c[len / 2]) / 2f;
    }

    /** 起点：优先本地进度里的页码，其次服务端进度（einkpdf:页 或 百分比折算） */
    private void resolveStart() {
        JSONObject lp = Prefs.getProgress(act, book.id);
        long localAt = lp != null ? lp.optLong("t", 0) : 0;
        long serverAt = Util.parseIso(book.progressAt);
        String loc;
        double pct;
        if (lp != null && (serverAt == 0 || localAt >= serverAt)) {
            loc = lp.optString("l", "");
            pct = lp.optDouble("p", 0);
        } else {
            loc = book.progressLocation;
            pct = book.progress;
        }
        int page = 0;
        if (loc != null && loc.startsWith("einkpdf:")) {
            try { page = Integer.parseInt(loc.substring(8)); } catch (Exception e) { page = 0; }
        } else if (!(loc != null && loc.startsWith("eink:")) && pct > 0) {
            page = (int) Math.round(pct / 100.0 * (pageCount - 1));
        }
        pageIdx = Math.max(0, Math.min(pageCount - 1, page));
        renderCurrentPage();
    }

    private void setError(String msg) {
        state = ST_ERROR;
        stateMsg = msg;
        pageView.invalidate();
    }

    // ---------------- 渲染 ----------------

    private void renderCurrentPage() {
        if (core == null || doc == null || state != ST_READY || rendering) return;
        final int availW = Math.max(120, pageView.getWidth() - sidePad * 2);
        final int availH = Math.max(120, pageView.getHeight() - topPad - bottomPad);
        if (pageView.getWidth() <= 0 || pageView.getHeight() <= 0) {
            // 视图还没量好，等尺寸确定
            pageView.post(new Runnable() {
                public void run() { renderCurrentPage(); }
            });
            return;
        }
        rendering = true;
        final int idx = pageIdx;
        WORKER.execute(new Runnable() {
            public void run() {
                Bitmap bm = null;
                try {
                    Size size = core.getPageSize(doc, idx);
                    boolean hc = Prefs.pdfHighContrast(act);
                    boolean invert = Prefs.nightMode(act);
                    // 切边只在开关打开、且全书基准已算好时才用；否则整页显示
                    float[] crop = (Prefs.pdfAutoCrop(act) && cropComputed) ? cropRect : null;
                    // 关键：renderPageBitmap 依赖 mNativePagesPtr 里已有该页指针，
                    // 必须先把页面加载进 native 层，否则 ptr.longValue() 抛 NPE，
                    // 库内部吞掉异常只打 "mContext may be null"，页面就一直出不来。
                    core.openPage(doc, idx);
                    final Bitmap[] holder = new Bitmap[1];
                    final boolean[] needInvert = new boolean[1];
                    // 1:1 物理像素直出：把显示区尺寸传进去，渲染器直接按此尺寸渲染裁剪区，
                    // 输出位图就等于屏幕上要显示的像素数，onDraw 无需再缩放。
                    renderPageInto(size, availW, availH, idx, hc, invert, crop, holder, needInvert);
                    final Bitmap fbm = holder[0];
                    bm = fbm;
                    ui.post(new Runnable() {
                        public void run() {
                            if (!destroyed && idx == pageIdx) {
                                if (pageBitmap != null && pageBitmap != fbm) pageBitmap.recycle();
                                pageBitmap = fbm;
                                // 关键：位图渲染好后必须主动请求重绘。之前只赋值不 invalidate，
                                // 界面会一直停在「正在渲染第 X 页」，直到用户点返回/翻页触发
                                // afterTurn() 里的 invalidate 才画出来——看起来就像卡住。
                                pageView.invalidate();
                            } else if (fbm != null) {
                                fbm.recycle();
                            }
                        }
                    });
                } catch (final Throwable t) {
                    if (bm != null) bm.recycle();
                    ui.post(new Runnable() {
                        public void run() {
                            if (!destroyed) setError("渲染第 " + (idx + 1) + " 页失败：" + String.valueOf(t.getMessage()));
                        }
                    });
                } finally {
                    rendering = false;
                }
            }
        });
    }

    /**
     * 1:1 物理像素直出：cropRect 反推内容框（页面坐标），让 PDFium 直接把裁剪区
     * 渲染到"显示区物理像素"大小的位图，onDraw 无需再缩放，彻底消除插值模糊。
     *
     * PDFium 的 renderPageBitmap(..., startX, startY, sizeX, sizeY, aa) 参数含义：
     *   startX/startY/sizeX/sizeY 是 PDF 页面坐标（point），描述渲染的源矩形；
     *   PDFium 把这个源矩形等比铺满目标 bitmap。
     * 因此：源矩形取内容框，bitmap 尺寸取显示区像素（按内容框宽高比 contain），
     * 二者宽高比一致 → 1:1 映射，无拉伸。
     *
     * hc 决定增强档位（0 标准 / 2 加黑），invert 在增强时烘焙进位图。
     */
    private void renderPageInto(Size size, int availW, int availH, int idx, boolean hc, boolean invert,
                                float[] crop, Bitmap[] holder, boolean[] needInvert) {
        int pageWpt = size.getWidth(), pageHpt = size.getHeight(); // 页面 point 尺寸

        // 内容框（页面坐标 point）。crop 为四边留白比例 {l,t,r,b}
        float sxPt = 0f, syPt = 0f, exPt = pageWpt, eyPt = pageHpt;
        if (crop != null) {
            sxPt = pageWpt * crop[0];
            syPt = pageHpt * crop[1];
            exPt = pageWpt * (1f - crop[2]);
            eyPt = pageHpt * (1f - crop[3]);
            if (exPt - sxPt < pageWpt * 0.2f || eyPt - syPt < pageHpt * 0.2f) {
                sxPt = 0f; syPt = 0f; exPt = pageWpt; eyPt = pageHpt; // 框异常，退回整页
            }
        }
        int srcX = Math.max(0, Math.round(sxPt));
        int srcY = Math.max(0, Math.round(syPt));
        int srcW = Math.max(1, Math.min(pageWpt, Math.round(exPt)) - srcX);
        int srcH = Math.max(1, Math.min(pageHpt, Math.round(eyPt)) - srcY);

        // 输出位图 = 内容框按显示区 contain 后的物理像素尺寸（1:1 目标）
        float fit = Math.min((float) availW / srcW, (float) availH / srcH);
        int outW = Math.max(1, Math.round(srcW * fit));
        int outH = Math.max(1, Math.round(srcH * fit));
        // 显存护栏：单张最长边 2000，正常 822×1200 远低于此
        final int MAX_EDGE = 2000;
        if (outW > MAX_EDGE || outH > MAX_EDGE) {
            float k = MAX_EDGE / (float) Math.max(outW, outH);
            outW = Math.max(1, Math.round(outW * k));
            outH = Math.max(1, Math.round(outH * k));
        }

        Bitmap raw = null;
        try {
            raw = Bitmap.createBitmap(outW, outH, Bitmap.Config.ARGB_8888);
            // PDFium 把 (srcX,srcY,srcW,srcH) 源矩形渲染到整张 raw；raw 尺寸按内容框比例，
            // 源矩形比例一致 → 1:1，输出即显示像素，onDraw 整数坐标贴图。
            core.renderPageBitmap(doc, raw, idx, srcX, srcY, srcW, srcH, true);
            // 原地增强：文字页 LUT 压黑漂白+窄灰阶，插图页保层次；反色烘焙进位图
            int boldLevel = hc ? 2 : 0;
            EinkEnhancer.enhanceForEink(raw, EinkEnhancer.MODE_OTSU, boldLevel, invert);
            holder[0] = raw;
            needInvert[0] = false; // 反色已在增强时烘焙，onDraw 不再用 ColorMatrix
            raw = null; // 所有权交给 holder
        } catch (OutOfMemoryError oom) {
            // 极端降级：缩小到 70% 重试一次，仍失败则报错由上层处理
            if (raw != null) { try { raw.recycle(); } catch (Exception e) { /* ignore */ } raw = null; }
            int lowW = Math.max(1, outW * 7 / 10), lowH = Math.max(1, outH * 7 / 10);
            Bitmap low = Bitmap.createBitmap(lowW, lowH, Bitmap.Config.ARGB_8888);
            core.renderPageBitmap(doc, low, idx, srcX, srcY, srcW, srcH, false);
            EinkEnhancer.enhanceForEink(low, EinkEnhancer.MODE_OTSU, 0, invert);
            holder[0] = low;
            needInvert[0] = false;
        } finally {
            if (raw != null) raw.recycle();
        }
    }

    // ---------------- 翻页与进度 ----------------

    void nextPage() {
        if (state != ST_READY || rendering) return;
        if (pageIdx + 1 < pageCount) {
            pageIdx++;
            afterTurn();
        } else {
            Util.toast(act, "已经是最后一页");
        }
    }

    void prevPage() {
        if (state != ST_READY || rendering) return;
        if (pageIdx > 0) {
            pageIdx--;
            afterTurn();
        } else {
            Util.toast(act, "已经是第一页");
        }
    }

    private void afterTurn() {
        pageView.invalidate();
        updateProgressViews();
        ui.removeCallbacks(saveTask);
        ui.postDelayed(saveTask, 1200);
        renderCurrentPage();
    }

    private void updateProgressViews() {
        if (pageCount <= 0) return;
        double pct = pageIdx * 100.0 / Math.max(1, pageCount - 1);
        tvProgress.setText(String.format(Locale.US, "%.1f%% · 第 %d/%d 页",
                pct, pageIdx + 1, pageCount));
    }

    private void saveProgressNow(boolean push) {
        if (state != ST_READY || pageCount <= 0) return;
        double pct = Math.round(pageIdx * 100.0 / Math.max(1, pageCount - 1) * 100) / 100.0;
        String loc = "einkpdf:" + pageIdx;
        book.progress = pct;
        book.progressLocation = loc;
        book.progressAt = Util.nowIso();
        Prefs.saveProgress(act, book.id, pct, loc);
        if (push) {
            Prefs.enqueueProgress(act, book.id, pct, loc);
            Api.flushProgress(act);
        }
        act.onProgress(book);
    }

    void onPauseSave() {
        ui.removeCallbacks(saveTask);
        saveProgressNow(true);
    }

    void requestClose() {
        ui.removeCallbacks(saveTask);
        saveProgressNow(true);
        act.closeReader();
    }

    void destroy() {
        destroyed = true;
        ui.removeCallbacksAndMessages(null);
        if (pageBitmap != null) {
            pageBitmap.recycle();
            pageBitmap = null;
        }
        closeDoc(core, doc, fd);
        core = null;
        doc = null;
        fd = null;
    }

    private static void closeDoc(PdfiumCore c, PdfDocument d, ParcelFileDescriptor pfd) {
        try { if (c != null && d != null) c.closeDocument(d); } catch (Exception e) { /* ignore */ }
        try { if (pfd != null) pfd.close(); } catch (Exception e) { /* ignore */ }
    }

    private void showJumpDialog() {
        if (state != ST_READY) return;
        final android.widget.EditText et = new android.widget.EditText(act);
        et.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
        et.setHint("页码 1-" + pageCount);
        et.setText(String.valueOf(pageIdx + 1));
        new android.app.AlertDialog.Builder(act)
                .setTitle("跳到指定页")
                .setView(et)
                .setPositiveButton("前往", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int w) {
                        try {
                            int p = Integer.parseInt(et.getText().toString()) - 1;
                            if (p < 0) p = 0;
                            if (p >= pageCount) p = pageCount - 1;
                            if (p != pageIdx) { pageIdx = p; afterTurn(); }
                        } catch (Exception e) {
                            Util.toast(act, "请输入数字页码");
                        }
                    }
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void toggleChrome() {
        chromeVisible = !chromeVisible;
        topBar.setVisibility(chromeVisible ? VISIBLE : GONE);
        bottomBar.setVisibility(chromeVisible ? VISIBLE : GONE);
        pageView.invalidate();
    }

    /** 开关按钮显示"✓"标示当前是否开启，切边/反色/对比一眼可见。 */
    private void refreshToggleLabels() {
        if (toggleBtns[0] != null) toggleBtns[0].setText(Prefs.pdfAutoCrop(act) ? "切边✓" : "切边");
        if (toggleBtns[1] != null) toggleBtns[1].setText(Prefs.nightMode(act) ? "反色✓" : "反色");
        if (toggleBtns[2] != null) toggleBtns[2].setText(Prefs.pdfHighContrast(act) ? "对比✓" : "对比");
    }

    // ---------------- 绘制 ----------------

    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint footPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    // 1:1 物理像素贴图：关滤波（不插值）、关 dither（防 Android 4.4 在某些表面自动抖动）
    private final Paint bmpPaint = new Paint();
    private boolean paintsReady = false;

    private void ensurePaints() {
        if (paintsReady) return;
        paintsReady = true;
        bmpPaint.setFilterBitmap(false);
        bmpPaint.setDither(false);
        textPaint.setColor(Util.INK_STRONG);
        textPaint.setTextSize(Util.dp(act, 16));
        textPaint.setTextAlign(Paint.Align.CENTER);
        footPaint.setColor(Util.MUTED);
        footPaint.setTextSize(Util.dp(act, 12));
    }

    private final class PdfView extends View {
        private float downX, downY;
        private boolean tracking;

        PdfView(MainActivity a) { super(a); }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            ensurePaints();
            int w = getWidth(), h = getHeight();
            boolean inv = Prefs.nightMode(act);
            // 背景铺纯白/纯黑（反色时），避免位图周围露出底色的灰边
            canvas.drawColor(inv ? 0xFF000000 : 0xFFFFFFFF);
            if (state != ST_READY) {
                textPaint.setColor(inv ? 0xFFFFFFFF : Util.INK);
                canvas.drawText(stateMsg, w / 2f, h / 2f, textPaint);
                return;
            }
            if (pageBitmap == null || pageBitmap.isRecycled()) {
                textPaint.setColor(inv ? 0xFFFFFFFF : Util.INK);
                canvas.drawText("正在渲染第 " + (pageIdx + 1) + " 页…", w / 2f, h / 2f, textPaint);
                return;
            }
            int availW = w - sidePad * 2;
            int availH = h - topPad - bottomPad;
            // 位图已是按显示区 contain 出的物理像素尺寸，这里只做居中偏移。
            // 必须用整数坐标：任何 .5 像素偏移都会触发 Canvas 亚像素插值导致发虚。
            int left = (w - pageBitmap.getWidth()) >> 1;
            int top = topPad + ((availH - pageBitmap.getHeight()) >> 1);
            canvas.drawBitmap(pageBitmap, left, top, bmpPaint);
            updateProgressViews();
            float fy = h - Util.dp(act, 20);
            String foot = String.format(Locale.US, "第 %d/%d 页 · 左滑下一页 右滑上一页", pageIdx + 1, pageCount);
            footPaint.setTextAlign(Paint.Align.CENTER);
            canvas.drawText(foot, w / 2f, fy, footPaint);
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            int action = e.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                downX = e.getX(); downY = e.getY(); tracking = true; return true;
            }
            if (action == MotionEvent.ACTION_UP && tracking) {
                tracking = false;
                float dx = e.getX() - downX;
                float dy = e.getY() - downY;
                if (Math.abs(dx) > Util.dp(act, 56) && Math.abs(dx) > Math.abs(dy) * 1.5f) {
                    if (dx < 0) nextPage(); else prevPage();
                } else if (Math.abs(dx) < Util.dp(act, 24) && Math.abs(dy) < Util.dp(act, 24)) {
                    float x = e.getX();
                    if (x < getWidth() * 0.3f) prevPage();
                    else if (x > getWidth() * 0.7f) nextPage();
                    else toggleChrome();
                }
                return true;
            }
            if (action == MotionEvent.ACTION_CANCEL) tracking = false;
            return true;
        }
    }
}
