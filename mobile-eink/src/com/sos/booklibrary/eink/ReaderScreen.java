package com.sos.booklibrary.eink;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.text.Layout;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 电纸版阅读器：纯 Canvas + StaticLayout 分页绘制（不依赖 WebView / pdf.js），
 * 只支持 EPUB / TXT，支持插图、目录、字号、进度保存与跨端同步。
 */
final class ReaderScreen extends FrameLayout {
    private static final int ST_LOADING = 0;
    private static final int ST_READY = 1;
    private static final int ST_ERROR = 2;


    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    private final MainActivity act;
    final Book book;

    private final PageView pageView;
    private final LinearLayout topBar;
    private final LinearLayout bottomBar;
    private final TextView tvProgress;

    private final Handler ui = new Handler(Looper.getMainLooper());

    private int state = ST_LOADING;
    private String stateMsg = "正在加载…";
    private boolean destroyed = false;

    private BookContent content;
    private int chapterIdx = 0;
    private boolean loadingChapter = false;

    // 当前章节的排版结果
    private SpannableStringBuilder curDoc;
    private int curBodyStart = 0;
    private StaticLayout layout;
    private int[] pageStarts;
    private int pageIdx = 0;
    private int pageHeight = 0;
    private final List<Bitmap> chapterBitmaps = new ArrayList<Bitmap>();

    // 视图还没量好尺寸时暂存
    private SpannableStringBuilder pendingDoc;
    private int pendingOff;
    private int pendingMode;
    private boolean pendingHas = false;

    private final int sidePad;
    private final int topPad;
    private final int bottomPad;

    private boolean chromeVisible = true;
    private double lastPct = 0;

    private final Runnable saveTask = new Runnable() {
        public void run() {
            saveProgressNow(false);
        }
    };

    ReaderScreen(MainActivity act, Book book) {
        super(act);
        this.act = act;
        this.book = book;
        setBackgroundColor(Util.PAPER);
        sidePad = Util.dp(act, 36);
        topPad = Util.dp(act, 22);
        bottomPad = Util.dp(act, 54);

        pageView = new PageView(act);
        addView(pageView, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        // ---- 顶栏 ----
        topBar = new LinearLayout(act);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Util.PAPER_RAISED);
        topBar.setPadding(Util.dp(act, 10), Util.dp(act, 8), Util.dp(act, 10), Util.dp(act, 8));

        TextView back = Util.chip(act, "‹ 返回");
        back.setOnClickListener(new OnClickListener() {
            public void onClick(View v) {
                requestClose();
            }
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

        TextView tocTop = Util.chip(act, "目录");
        tocTop.setOnClickListener(new OnClickListener() {
            public void onClick(View v) {
                showToc();
            }
        });
        topBar.addView(tocTop);

        FrameLayout.LayoutParams topLp = new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT);
        topLp.gravity = Gravity.TOP;
        addView(topBar, topLp);

        // ---- 底栏 ----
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
        String[] labels = {"上一章", "目录", "字号", "反色", "下一章"};
        for (int i = 0; i < labels.length; i++) {
            final int idx = i;
            TextView b = Util.text(act, labels[i], 15, Util.INK, false);
            b.setGravity(Gravity.CENTER);
            b.setPadding(0, Util.dp(act, 12), 0, Util.dp(act, 12));
            b.setOnClickListener(new OnClickListener() {
                public void onClick(View v) {
                    if (idx == 0) goChapter(-1);
                    else if (idx == 1) showToc();
                    else if (idx == 2) showFontDialog();
                    else if (idx == 3) {
                        Prefs.setNightMode(act, !Prefs.nightMode(act));
                        act.applyThemeAndRebuild();
                    } else goChapter(1);
                }
            });
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT);
            blp.weight = 1;
            row.addView(b, blp);
        }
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

        final String ext = book.ext();
        final File dir = new File(act.getFilesDir(), "books");
        final File file = new File(dir, book.id + "." + (ext.length() == 0 ? "bin" : ext));
        if (file.exists() && file.length() > 0) {
            startLoadContent(file, ext);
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
                if (!ok) {
                    setError("下载失败：" + err);
                    return;
                }
                startLoadContent(file, ext);
            }
        });
    }

    private void startLoadContent(final File file, final String ext) {
        state = ST_LOADING;
        stateMsg = "正在加载…";
        pageView.invalidate();
        WORKER.execute(new Runnable() {
            public void run() {
                try {
                    final BookContent c = "epub".equals(ext) ? EpubContent.open(file) : TxtContent.open(file);
                    ui.post(new Runnable() {
                        public void run() {
                            if (destroyed) {
                                try { c.close(); } catch (Exception e) { /* ignore */ }
                                return;
                            }
                            content = c;
                            state = ST_READY;
                            resolveStart();
                        }
                    });
                } catch (final Throwable t) {
                    ui.post(new Runnable() {
                        public void run() {
                            if (destroyed) return;
                            String m = t.getMessage();
                            if (m == null || m.length() == 0) m = t.getClass().getSimpleName();
                            setError("打不开这本书：" + m);
                        }
                    });
                }
            }
        });
    }

    private void setError(String msg) {
        state = ST_ERROR;
        stateMsg = msg;
        pageView.invalidate();
    }

    /** 起点：本地进度比服务端新就用本地，location 用 "eink:章:章内偏移"，其它来源按百分比折算 */
    private void resolveStart() {
        if (content == null) return;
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
        int n = content.chapterCount();
        if (n <= 0) {
            setError("这本书没有可读内容");
            return;
        }
        int ch = 0;
        int off = 0;
        boolean located = false;
        if (loc != null && loc.startsWith("eink:")) {
            String[] parts = loc.split(":");
            try {
                int c = Integer.parseInt(parts[1]);
                int o = Integer.parseInt(parts[2]);
                if (c >= 0 && c < n) {
                    ch = c;
                    int len = content.chapterLength(c);
                    off = Math.max(0, Math.min(len, o));
                    located = true;
                }
            } catch (Exception e) {
                /* 退回百分比 */
            }
        }
        if (!located) {
            if (Double.isNaN(pct) || pct < 0) pct = 0;
            if (pct > 100) pct = 100;
            int total = Math.max(1, content.totalChars());
            int global = (int) Math.round(pct / 100.0 * total);
            int acc = 0;
            for (int i = 0; i < n; i++) {
                int len = content.chapterLength(i);
                if (global < acc + len || i == n - 1) {
                    ch = i;
                    off = Math.max(0, Math.min(len, global - acc));
                    break;
                }
                acc += len;
            }
        }
        loadChapter(ch, off);
    }

    // ---------------- 章节加载与排版 ----------------

    /** bodyOff < 0：-1 表示新章节第一页，-2 表示新章节最后一页 */
    private void loadChapter(final int idx, final int bodyOff) {
        if (state != ST_READY || content == null) return;
        if (idx < 0 || idx >= content.chapterCount()) return;
        if (loadingChapter) return;
        ui.removeCallbacks(saveTask);
        saveProgressNow(false); // 先记住旧章节当前页，再切到新章节
        loadingChapter = true;
        pendingLoad = false;
        chapterIdx = idx;
        layout = null;
        pageStarts = null;
        pageView.invalidate();
        final int mode = bodyOff < 0 ? (bodyOff == -2 ? 2 : 1) : 0;
        final int off = Math.max(0, bodyOff);
        final int cw = pageView.getWidth() > 0 ? pageView.getWidth() - sidePad * 2 : 0;
        final int maxImgH = pageView.getHeight() > 0 ? Math.max(120, pageView.getHeight() - topPad - bottomPad - 30) : 0;
        if (cw <= 0) {
            // 视图还没量好：先记下来，稍后重试（不能只等 onSizeChanged，内容加载完时视图可能早已量过）
            loadingChapter = false;
            pendingLoad = true;
            pendingLoadIdx = idx;
            pendingLoadOff = off;
            pendingLoadMode = mode;
            pageView.invalidate();
            pageView.postDelayed(retryPendingLoad, 60);
            return;
        }
        tvProgress.setText("正在排版…");
        WORKER.execute(new Runnable() {
            public void run() {
                final List<Bitmap> bms = new ArrayList<Bitmap>();
                CharSequence body = null;
                try {
                    body = content.chapterBody(idx, cw, maxImgH, act, bms);
                } catch (Throwable t) {
                    body = "";
                }
                final SpannableStringBuilder doc = new SpannableStringBuilder();
                String tt = content.chapterTitle(idx);
                if (tt == null) tt = "";
                int tp = doc.length();
                doc.append(tt);
                if (tt.length() > 0) {
                    doc.setSpan(new RelativeSizeSpan(1.3f), tp, tp + tt.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                    doc.setSpan(new StyleSpan(Typeface.BOLD), tp, tp + tt.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                }
                doc.append("\n\n");
                final int bodyStart = doc.length();
                doc.append(body == null ? "" : body);
                final SpannableStringBuilder fdoc = doc;
                final int fbodyStart = bodyStart;
                ui.post(new Runnable() {
                    public void run() {
                        loadingChapter = false;
                        if (destroyed) {
                            recycle(bms);
                            return;
                        }
                        recycle(chapterBitmaps);
                        chapterBitmaps.addAll(bms);
                        curDoc = fdoc;
                        curBodyStart = fbodyStart;
                        layout = null;
                        pageStarts = null;
                        buildLayout(off, mode);
                    }
                });
            }
        });
    }

    private boolean pendingLoad = false;
    private int pendingLoadIdx = 0;
    private int pendingLoadOff = 0;
    private int pendingLoadMode = 1;
    private final Runnable retryPendingLoad = new Runnable() {
        public void run() {
            if (destroyed) return;
            if (pendingLoad && !loadingChapter && state == ST_READY) {
                if (pageView.getWidth() > 0) onPageViewSized();
                else pageView.postDelayed(retryPendingLoad, 60);
            }
        }
    };

    private void buildLayout(int off, int mode) {
        if (curDoc == null) return;
        int w = pageView.getWidth();
        int h = pageView.getHeight();
        if (w <= 0 || h <= 0) {
            pendingDoc = curDoc;
            pendingOff = off;
            pendingMode = mode;
            pendingHas = true;
            return;
        }
        int cw = w - sidePad * 2;
        int ph = h - topPad - bottomPad;
        if (cw < 50 || ph < 50) {
            pendingDoc = curDoc;
            pendingOff = off;
            pendingMode = mode;
            pendingHas = true;
            return;
        }
        TextPaint tp = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        tp.setTextSize(Util.sp(act, Prefs.fontSize(act)));
        tp.setColor(Util.INK_STRONG);
        tp.setTypeface(Typeface.DEFAULT);
        float mul = Prefs.lineMulPct(act) / 100f;
        StaticLayout sl = new StaticLayout(curDoc, tp, cw, Layout.Alignment.ALIGN_NORMAL, mul, 0f, false);
        pageHeight = ph;
        layout = sl;

        int lines = sl.getLineCount();
        ArrayList<Integer> st = new ArrayList<Integer>();
        int i = 0;
        while (i < lines) {
            st.add(i);
            int y0 = sl.getLineTop(i);
            int k = i;
            while (k + 1 < lines && sl.getLineBottom(k + 1) - y0 <= ph) k++;
            i = k + 1;
        }
        if (st.isEmpty()) st.add(0);
        pageStarts = new int[st.size()];
        for (int k = 0; k < st.size(); k++) pageStarts[k] = st.get(k);

        if (mode == 1) {
            pageIdx = 0;
        } else if (mode == 2) {
            pageIdx = pageStarts.length - 1;
        } else {
            int target = curBodyStart + Math.max(0, off);
            int len = curDoc.length();
            if (target > len) target = len;
            int line = sl.getLineForOffset(target);
            int p = 0;
            for (int k = 0; k < pageStarts.length; k++) {
                if (pageStarts[k] <= line) p = k;
                else break;
            }
            pageIdx = p;
        }
        if (pageIdx < 0) pageIdx = 0;
        if (pageIdx >= pageStarts.length) pageIdx = pageStarts.length - 1;
        pageView.invalidate();
        updateProgressViews();
        scheduleSave();
    }

    private void onPageViewSized() {
        if (pendingLoad && state == ST_READY) {
            pendingLoad = false;
            int idx = pendingLoadIdx, off = pendingLoadOff;
            loadingChapter = false;
            loadChapter(idx, pendingLoadMode == 2 ? -2 : (pendingLoadMode == 1 ? -1 : off));
            return;
        }
        if (pendingHas && pendingDoc != null) {
            SpannableStringBuilder d = pendingDoc;
            int o = pendingOff, m = pendingMode;
            pendingHas = false;
            pendingDoc = null;
            curDoc = d;
            buildLayout(o, m);
            return;
        }
        if (state == ST_READY && curDoc != null && !loadingChapter) {
            int off = currentBodyOffset();
            buildLayout(off, 0);
        }
    }

    private int currentBodyOffset() {
        if (layout == null || pageStarts == null || curDoc == null) return 0;
        int p = Math.max(0, Math.min(pageIdx, pageStarts.length - 1));
        int off = layout.getLineStart(pageStarts[p]) - curBodyStart;
        if (off < 0) off = 0;
        int max = curDoc.length() - curBodyStart;
        if (off > max) off = Math.max(0, max);
        return off;
    }

    private void recycle(List<Bitmap> list) {
        for (int i = 0; i < list.size(); i++) {
            Bitmap b = list.get(i);
            try {
                if (b != null && !b.isRecycled()) b.recycle();
            } catch (Exception e) {
                /* ignore */
            }
        }
        list.clear();
    }

    // ---------------- 翻页与进度 ----------------

    void nextPage() {
        if (state != ST_READY || layout == null || pageStarts == null || loadingChapter) return;
        if (pageIdx + 1 < pageStarts.length) {
            pageIdx++;
            afterTurn();
        } else if (chapterIdx + 1 < content.chapterCount()) {
            loadChapter(chapterIdx + 1, -1);
        } else {
            toast("已经是最后一页");
        }
    }

    void prevPage() {
        if (state != ST_READY || layout == null || pageStarts == null || loadingChapter) return;
        if (pageIdx > 0) {
            pageIdx--;
            afterTurn();
        } else if (chapterIdx > 0) {
            loadChapter(chapterIdx - 1, -2);
        } else {
            toast("已经是第一页");
        }
    }

    private void afterTurn() {
        pageView.invalidate();
        updateProgressViews();
        scheduleSave();
    }

    private void goChapter(int delta) {
        if (state != ST_READY || content == null || loadingChapter) return;
        int idx = chapterIdx + delta;
        if (idx < 0) {
            toast("已经是第一章");
            return;
        }
        if (idx >= content.chapterCount()) {
            toast("已经是最后一章");
            return;
        }
        loadChapter(idx, delta > 0 ? -1 : -2);
    }

    private void updateProgressViews() {
        if (content == null || layout == null || pageStarts == null) return;
        int total = content.totalChars();
        double pct = 0;
        if (total > 0) {
            int global = content.chapterStart(chapterIdx) + currentBodyOffset();
            pct = Math.min(100, Math.max(0, global * 100.0 / total));
        } else if (chapterIdx >= 0 && content.chapterCount() > 0) {
            pct = (chapterIdx + 1) * 100.0 / content.chapterCount();
        }
        lastPct = pct;
        tvProgress.setText(String.format(Locale.US, "%.1f%% · 第 %d/%d 章 · 第 %d/%d 页",
                pct, chapterIdx + 1, content.chapterCount(), pageIdx + 1, pageStarts.length));
    }

    private void scheduleSave() {
        ui.removeCallbacks(saveTask);
        ui.postDelayed(saveTask, 1200);
    }

    private void saveProgressNow(boolean push) {
        if (loadingChapter) return;
        if (state != ST_READY || content == null || layout == null || pageStarts == null) return;
        int off = currentBodyOffset();
        int global = content.chapterStart(chapterIdx) + off;
        int total = content.totalChars();
        double pct = total > 0 ? Math.min(100, Math.max(0, global * 100.0 / total)) : 0;
        pct = Math.round(pct * 100) / 100.0;
        String loc = "eink:" + chapterIdx + ":" + off;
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
        recycle(chapterBitmaps);
        layout = null;
        pageStarts = null;
        curDoc = null;
        if (content != null) {
            try { content.close(); } catch (Exception e) { /* ignore */ }
            content = null;
        }
    }

    // ---------------- 目录 / 字号 ----------------

    private void showToc() {
        if (content == null) return;
        final int n = content.chapterCount();
        if (n <= 0) return;
        final String[] items = new String[n];
        for (int i = 0; i < n; i++) items[i] = content.chapterTitle(i);
        try {
            new AlertDialog.Builder(act)
                    .setTitle("目录")
                    .setItems(items, new DialogInterface.OnClickListener() {
                        public void onClick(DialogInterface d, int which) {
                            loadChapter(which, -1);
                        }
                    })
                    .show();
        } catch (Exception e) {
            toast("目录打开失败");
        }
    }

    private void showFontDialog() {
        final int[] sizes = {22, 26, 30, 36};
        final String[] labels = {"小（22）", "标准（26）", "大（30）", "特大（36）"};
        int cur = 1;
        int now = Prefs.fontSize(act);
        for (int i = 0; i < sizes.length; i++) if (sizes[i] == now) cur = i;
        new AlertDialog.Builder(act)
                .setTitle("字号")
                .setSingleChoiceItems(labels, cur, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface d, int which) {
                        Prefs.setFontSize(act, sizes[which]);
                        d.dismiss();
                        relayoutKeepingPosition();
                    }
                })
                .show();
    }

    private void relayoutKeepingPosition() {
        if (curDoc == null) return;
        int off = currentBodyOffset();
        buildLayout(off, 0);
    }

    private void toast(String m) {
        try {
            Toast.makeText(act, m, Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            /* ignore */
        }
    }

    // ---------------- 页面绘制与手势 ----------------

    private final class PageView extends View {
        private final Paint footLeft;
        private final Paint footRight;
        private final Paint centerPaint;
        private float downX;
        private float downY;
        private boolean tracking = false;

        PageView(MainActivity c) {
            super(c);
            setFocusable(true);
            setClickable(true);
            setBackgroundColor(Util.PAPER);
            footLeft = new Paint(Paint.ANTI_ALIAS_FLAG);
            footLeft.setTextSize(Util.sp(c, 13));
            footLeft.setColor(Util.FAINT);
            footLeft.setTypeface(Typeface.DEFAULT);
            footRight = new Paint(Paint.ANTI_ALIAS_FLAG);
            footRight.setTextSize(Util.sp(c, 13));
            footRight.setColor(Util.FAINT);
            footRight.setTextAlign(Paint.Align.RIGHT);
            centerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            centerPaint.setTextSize(Util.sp(c, 18));
            centerPaint.setColor(Util.MUTED);
            centerPaint.setTextAlign(Paint.Align.CENTER);
        }

        @Override
        protected void onSizeChanged(int w, int h, int oldw, int oldh) {
            super.onSizeChanged(w, h, oldw, oldh);
            if (w > 0 && h > 0 && (w != oldw || h != oldh)) {
                post(new Runnable() {
                    public void run() {
                        onPageViewSized();
                    }
                });
            }
        }

        @Override
        protected void onDraw(Canvas canvas) {
            int w = getWidth();
            int h = getHeight();
            canvas.drawColor(Util.PAPER);
            if (state != ST_READY) {
                String msg = stateMsg == null ? "正在加载…" : stateMsg;
                String[] lines = msg.split("\n");
                float lh = Util.sp(act, 22);
                float y = h / 2f - (lines.length - 1) * lh / 2f;
                for (int i = 0; i < lines.length; i++) {
                    canvas.drawText(lines[i], w / 2f, y, centerPaint);
                    y += lh;
                }
                return;
            }
            if (layout == null || pageStarts == null || content == null) {
                canvas.drawText("正在加载…", w / 2f, h / 2f, centerPaint);
                return;
            }
            int p = Math.max(0, Math.min(pageIdx, pageStarts.length - 1));
            int clipTop = topPad;
            int clipBottom = topPad + pageHeight;
            canvas.save();
            canvas.clipRect(sidePad, clipTop, w - sidePad, clipBottom);
            canvas.translate(sidePad, clipTop - layout.getLineTop(pageStarts[p]));
            layout.draw(canvas);
            canvas.restore();

            float fy = h - Util.dp(act, 20);
            String left = String.format(Locale.US, "%.1f%% · 第 %d/%d 章", lastPct, chapterIdx + 1, content.chapterCount());
            String right = (p + 1) + " / " + pageStarts.length;
            canvas.drawText(left, sidePad, fy, footLeft);
            canvas.drawText(right, w - sidePad, fy, footRight);
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            int action = e.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                downX = e.getX();
                downY = e.getY();
                tracking = true;
                return true;
            }
            if (action == MotionEvent.ACTION_UP && tracking) {
                tracking = false;
                float dx = e.getX() - downX;
                float dy = e.getY() - downY;
                float slop = Util.dp(act, 24);
                if (Math.abs(dx) > Util.dp(act, 56) && Math.abs(dx) > Math.abs(dy) * 1.5f) {
                    if (dx < 0) nextPage();
                    else prevPage();
                } else if (Math.abs(dx) < slop && Math.abs(dy) < slop) {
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

    private void toggleChrome() {
        chromeVisible = !chromeVisible;
        topBar.setVisibility(chromeVisible ? VISIBLE : GONE);
        bottomBar.setVisibility(chromeVisible ? VISIBLE : GONE);
    }
}
