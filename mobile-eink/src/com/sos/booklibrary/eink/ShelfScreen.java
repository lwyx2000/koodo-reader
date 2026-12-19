package com.sos.booklibrary.eink;

import android.graphics.Bitmap;
import android.graphics.drawable.ColorDrawable;
import android.text.Editable;
import android.text.TextUtils;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.GridView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** 书架：顶部品牌栏 + 搜索 + 三列封面网格（只列电子书，实体书在手机端管理）。 */
final class ShelfScreen {
    private final MainActivity act;
    private final LinearLayout root;
    private final TextView statusTv;
    private final EditText searchEd;
    private final GridView grid;
    private final TextView emptyTv;
    private final TileAdapter adapter;
    private final List<Book> all = new ArrayList<Book>();
    private final List<Book> shown = new ArrayList<Book>();
    private final int tileW;
    private final int tileH;
    private boolean loading = false;
    private String filter = "";

    ShelfScreen(MainActivity act) {
        this.act = act;
        root = new LinearLayout(act);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Util.PAPER);

        // ---- 顶栏 ----
        LinearLayout header = new LinearLayout(act);
        header.setOrientation(LinearLayout.VERTICAL);
        header.setBackgroundColor(Util.PAPER);
        header.setPadding(Util.dp(act, 16), Util.dp(act, 12), Util.dp(act, 16), Util.dp(act, 8));

        LinearLayout row = new LinearLayout(act);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        ImageView logo = new ImageView(act);
        Bitmap lb = Util.assetBitmap(act, "logo.png");
        if (lb != null) logo.setImageBitmap(lb);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        row.addView(logo, new LinearLayout.LayoutParams(Util.dp(act, 38), Util.dp(act, 38)));

        LinearLayout brandCol = new LinearLayout(act);
        brandCol.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams bclp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        bclp.weight = 1;
        bclp.leftMargin = Util.dp(act, 10);
        brandCol.setGravity(Gravity.CENTER_VERTICAL);
        TextView appTitle = Util.text(act, "拾卷", 21, Util.INK_STRONG, true);
        brandCol.addView(appTitle);
        statusTv = Util.text(act, "个人藏书 · 阅读管理", 12, Util.MUTED, false);
        statusTv.setSingleLine(true);
        statusTv.setEllipsize(TextUtils.TruncateAt.END);
        brandCol.addView(statusTv);
        row.addView(brandCol, bclp);

        TextView syncBtn = Util.chip(act, "同步");
        syncBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                refreshFromNetwork(true);
            }
        });
        row.addView(syncBtn);

        header.addView(row);

        // 搜索框
        searchEd = Util.edit(act, "搜索书名 / 作者", false);
        searchEd.setTextSize(15);
        searchEd.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            public void onTextChanged(CharSequence s, int start, int before, int count) {
                filter = s == null ? "" : s.toString().trim().toLowerCase(Locale.US);
                applyFilter();
            }

            public void afterTextChanged(Editable s) {
            }
        });
        header.addView(searchEd, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, Util.dp(act, 42), 0, Util.dp(act, 10), 0, 0));
        root.addView(header, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        View divider = new View(act);
        divider.setBackgroundColor(Util.LINE);
        root.addView(divider, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Math.max(1, Util.dp(act, 1))));

        // ---- 网格 ----
        FrameLayout wrap = new FrameLayout(act);
        int screenW = act.getResources().getDisplayMetrics().widthPixels;
        int padH = Util.dp(act, 14);
        int spacing = Util.dp(act, 12);
        int cols = 3;
        int colW = (screenW - padH * 2 - spacing * (cols - 1)) / cols;
        tileW = colW;
        tileH = (int) (colW * 4f / 3f);

        grid = new GridView(act);
        grid.setNumColumns(cols);
        grid.setColumnWidth(colW);
        grid.setHorizontalSpacing(spacing);
        grid.setVerticalSpacing(Util.dp(act, 18));
        grid.setPadding(padH, Util.dp(act, 12), padH, Util.dp(act, 24));
        grid.setClipToPadding(false);
        grid.setStretchMode(GridView.NO_STRETCH);
        grid.setVerticalScrollBarEnabled(false);
        grid.setSelector(new ColorDrawable(0));
        adapter = new TileAdapter();
        grid.setAdapter(adapter);
        grid.setOnItemClickListener(new android.widget.AdapterView.OnItemClickListener() {
            public void onItemClick(android.widget.AdapterView<?> parent, View view, int position, long id) {
                if (position >= 0 && position < shown.size()) openBook(shown.get(position));
            }
        });
        grid.setOnItemLongClickListener(new android.widget.AdapterView.OnItemLongClickListener() {
            public boolean onItemLongClick(android.widget.AdapterView<?> parent, View view, int position, long id) {
                if (position >= 0 && position < shown.size()) showDetail(shown.get(position));
                return true;
            }
        });
        wrap.addView(grid, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        emptyTv = Util.text(act, "", 15, Util.MUTED, false);
        emptyTv.setGravity(Gravity.CENTER);
        emptyTv.setLineSpacing(Util.dp(act, 5), 1f);
        emptyTv.setPadding(Util.dp(act, 36), Util.dp(act, 60), Util.dp(act, 36), Util.dp(act, 36));
        wrap.addView(emptyTv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(wrap, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
    }

    View getView() {
        return root;
    }

    void reset() {
        all.clear();
        shown.clear();
        filter = "";
        searchEd.setText("");
        adapter.notifyDataSetChanged();
        showEmpty("正在加载书库…");
    }

    void onShown() {
        if (all.isEmpty()) {
            String cache = Prefs.booksCache(act);
            if (cache.length() > 0) {
                try {
                    loadFromJson(new JSONObject(cache));
                    statusTv.setText("离线 · 已载入缓存书目");
                } catch (Exception e) {
                    /* ignore */
                }
            }
        }
        refreshFromNetwork(false);
    }

    private void refreshFromNetwork(final boolean manual) {
        if (loading) return;
        if (Prefs.token(act).length() == 0) {
            act.showLogin();
            return;
        }
        loading = true;
        statusTv.setText("正在同步…");
        if (all.isEmpty()) showEmpty("正在加载书库…");
        Api.get(act, "/api/books?type=ebook", new Api.Cb() {
            public void done(JSONObject json, Api.ApiError err) {
                loading = false;
                if (err != null) {
                    if (err.status == 401) {
                        act.showLogin();
                        return;
                    }
                    if (all.isEmpty()) showEmpty("连不上书库\n" + err.getMessage() + "\n\n请检查 Wi-Fi 或服务器地址，点右上角「同步」重试");
                    statusTv.setText("离线 · 显示缓存");
                    if (manual) Util.toast(act, err.getMessage());
                    return;
                }
                if (json != null) {
                    Prefs.setBooksCache(act, json.toString());
                    loadFromJson(json);
                }
                statusTv.setText("已连接后端 · 电子书 " + all.size() + " 本");
                Api.flushProgress(act);
            }
        });
    }

    private void loadFromJson(JSONObject json) {
        if (json == null) return;
        JSONArray arr = json.optJSONArray("books");
        if (arr == null) return;
        List<Book> nb = new ArrayList<Book>();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o == null) continue;
            Book b = Book.from(o);
            if (b.id.length() == 0) continue;
            applyLocal(b);
            nb.add(b);
        }
        all.clear();
        all.addAll(nb);
        applyFilter();
    }

    /** 本地阅读器记的进度比服务端新（离线读过）时，以本地为准 */
    private void applyLocal(Book b) {
        JSONObject lp = Prefs.getProgress(act, b.id);
        if (lp == null) return;
        long t = lp.optLong("t", 0);
        long st = Util.parseIso(b.progressAt);
        if (t >= st) {
            b.progress = lp.optDouble("p", b.progress);
            b.progressLocation = lp.optString("l", b.progressLocation);
        }
    }

    private void applyFilter() {
        shown.clear();
        for (int i = 0; i < all.size(); i++) {
            Book b = all.get(i);
            if (filter.length() == 0) {
                shown.add(b);
            } else {
                String hay = (b.title + " " + b.author + " " + b.publisher).toLowerCase(Locale.US);
                if (hay.indexOf(filter) >= 0) shown.add(b);
            }
        }
        adapter.notifyDataSetChanged();
        if (shown.isEmpty()) {
            if (all.isEmpty()) {
                showEmpty(loading ? "正在加载书库…" : "书库还是空的\n先在手机端或电脑端导入电子书");
            } else {
                showEmpty("没有匹配「" + filter + "」的书");
            }
        } else {
            emptyTv.setVisibility(View.GONE);
            grid.setVisibility(View.VISIBLE);
        }
    }

    private void showEmpty(String text) {
        emptyTv.setText(text);
        emptyTv.setVisibility(View.VISIBLE);
        grid.setVisibility(View.INVISIBLE);
    }

    private void openBook(Book b) {
        if (b == null) return;
        String ext = b.ext();
        if (!"ebook".equals(b.type)) {
            Util.toast(act, "实体书请在手机端查看");
            return;
        }
        if (!ext.equals("epub") && !ext.equals("txt") && !ext.equals("pdf")) {
            Util.toast(act, "电纸版暂只支持 EPUB / TXT / PDF（这本是 ." + (ext.length() == 0 ? "未知格式" : ext) + "）");
            return;
        }
        if (b.filename.length() == 0) {
            Util.toast(act, "这本书没有关联电子文件");
            return;
        }
        act.openReader(b);
    }

    private void showDetail(final Book b) {
        StringBuilder sb = new StringBuilder();
        if (b.author.length() > 0) sb.append("作者：").append(b.author).append("\n");
        if (b.publisher.length() > 0) sb.append("出版社：").append(b.publisher).append("\n");
        if (b.series.length() > 0) sb.append("系列：").append(b.series).append("\n");
        if (b.status.length() > 0) sb.append("状态：").append(b.status).append("\n");
        sb.append(String.format(Locale.US, "进度：%.1f%%\n", b.progress));
        if (b.filename.length() > 0) sb.append("文件：").append(b.filename).append("\n");
        if (b.filesize > 0) sb.append("大小：").append(Util.fmtSize(b.filesize)).append("\n");
        if (b.summary.length() > 0) sb.append("\n").append(b.summary);
        try {
            new android.app.AlertDialog.Builder(act)
                    .setTitle(b.title)
                    .setMessage(sb.toString())
                    .setPositiveButton("关闭", null)
                    .show();
        } catch (Exception e) {
            /* ignore */
        }
    }

    /** 阅读器改了进度后，列表里的进度角标跟着刷新 */
    void bookUpdated(Book b) {
        adapter.notifyDataSetChanged();
    }

    // ---------------- 网格单元 ----------------

    private final class TileAdapter extends BaseAdapter {
        public int getCount() {
            return shown.size();
        }

        public Object getItem(int position) {
            return shown.get(position);
        }

        public long getItemId(int position) {
            return position;
        }

        public View getView(int position, View convertView, ViewGroup parent) {
            Tile t;
            if (convertView instanceof Tile) {
                t = (Tile) convertView;
            } else {
                t = new Tile();
            }
            t.bind(shown.get(position));
            return t;
        }
    }

    private final class Tile extends LinearLayout {
        final FrameLayout coverWrap;
        final TextView ph;
        final ImageView img;
        final TextView badge;
        final TextView fmt;
        final TextView titleTv;
        final TextView authorTv;
        String boundKey = "";

        Tile() {
            super(act);
            setOrientation(LinearLayout.VERTICAL);
            setPadding(0, 0, 0, 0);

            coverWrap = new FrameLayout(act);
            coverWrap.setBackground(Util.round(Util.COVER, 0, 0, 10, act));
            coverWrap.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, tileH));

            ph = Util.text(act, "", 15, Util.INK, false);
            ph.setGravity(Gravity.CENTER);
            ph.setPadding(Util.dp(act, 12), Util.dp(act, 12), Util.dp(act, 12), Util.dp(act, 12));
            ph.setMaxLines(6);
            ph.setEllipsize(TextUtils.TruncateAt.END);
            ph.setLineSpacing(Util.dp(act, 3), 1.1f);
            coverWrap.addView(ph, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            img = new ImageView(act);
            img.setScaleType(ImageView.ScaleType.CENTER_CROP);
            img.setVisibility(View.INVISIBLE);
            coverWrap.addView(img, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

            badge = Util.text(act, "", 10, Util.MUTED, true);
            badge.setBackground(Util.round(Util.PAPER_RAISED, Util.LINE, 1, 8, act));
            badge.setPadding(Util.dp(act, 6), Util.dp(act, 2), Util.dp(act, 6), Util.dp(act, 2));
            badge.setVisibility(View.GONE);
            FrameLayout.LayoutParams blp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            blp.gravity = Gravity.BOTTOM | Gravity.END;
            blp.rightMargin = Util.dp(act, 6);
            blp.bottomMargin = Util.dp(act, 6);
            coverWrap.addView(badge, blp);

            // 格式角标：像 web 版那样在封面上标出 EPUB / PDF / TXT。
            // 墨水屏彩色无意义，统一用深墨底 + 浅字，保证对比度。
            fmt = Util.text(act, "", 10, Util.PAPER_RAISED, true);
            fmt.setBackground(Util.round(Util.INK, 0, 0, 6, act));
            fmt.setPadding(Util.dp(act, 6), Util.dp(act, 2), Util.dp(act, 6), Util.dp(act, 2));
            fmt.setVisibility(View.GONE);
            FrameLayout.LayoutParams flp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            flp.gravity = Gravity.TOP | Gravity.START;
            flp.leftMargin = Util.dp(act, 6);
            flp.topMargin = Util.dp(act, 6);
            coverWrap.addView(fmt, flp);
            addView(coverWrap);

            titleTv = Util.text(act, "", 13, Util.INK_STRONG, false);
            titleTv.setMaxLines(2);
            titleTv.setEllipsize(TextUtils.TruncateAt.END);
            titleTv.setLineSpacing(Util.dp(act, 2), 1.05f);
            addView(titleTv, Util.llp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 7), 0, 0));

            authorTv = Util.text(act, "", 11, Util.MUTED, false);
            authorTv.setSingleLine(true);
            authorTv.setEllipsize(TextUtils.TruncateAt.END);
            addView(authorTv, Util.llp(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 2), 0, 0));
        }

        void bind(final Book b) {
            titleTv.setText(b.title);
            String au = b.author.length() > 0 ? b.author : (b.publisher.length() > 0 ? b.publisher : " ");
            authorTv.setText(au);
            ph.setText(b.title);
            String ext = b.ext();
            if (ext.length() > 0) {
                fmt.setText(ext.toUpperCase(Locale.US));
                fmt.setVisibility(View.VISIBLE);
            } else {
                fmt.setVisibility(View.GONE);
            }
            if (b.progress > 0.5) {
                badge.setVisibility(View.VISIBLE);
                badge.setText(String.format(Locale.US, "%.0f%%", b.progress));
            } else {
                badge.setVisibility(View.GONE);
            }
            final String key = b.id + "|" + b.coverUrl;
            if (key.equals(boundKey)) return;
            boundKey = key;
            img.setVisibility(View.INVISIBLE);
            img.setImageDrawable(null);
            if (b.coverUrl.length() == 0) return;
            final Tile self = this;
            ImageLoader.load(act, key, b.coverUrl, tileW, tileH, new ImageLoader.Cb() {
                public void loaded(String k, Bitmap bm) {
                    if (k.equals(self.boundKey) && bm != null && !bm.isRecycled()) {
                        self.img.setImageBitmap(bm);
                        self.img.setVisibility(View.VISIBLE);
                    }
                }
            });
        }
    }
}
