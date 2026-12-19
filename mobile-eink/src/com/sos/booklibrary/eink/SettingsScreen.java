package com.sos.booklibrary.eink;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.File;
import java.util.Locale;

/** 设置：账号 / 阅读（字号、行距）/ 本地缓存 / 关于。 */
final class SettingsScreen {
    private final MainActivity act;
    private final LinearLayout root;
    private final LinearLayout scrollCol;
    private TextView fontValue;
    private TextView lineValue;
    private TextView preview;
    private TextView nightValue;
    private TextView contrastValue;
    private TextView cropValue;
    private TextView cacheTv;
    private TextView accountTv;
    private TextView roleTv;
    private TextView serverTv;

    SettingsScreen(MainActivity act) {
        this.act = act;
        root = new LinearLayout(act);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Util.PAPER);

        // 顶栏
        LinearLayout top = new LinearLayout(act);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(Util.dp(act, 10), Util.dp(act, 10), Util.dp(act, 10), Util.dp(act, 10));
        TextView back = Util.chip(act, "‹ 返回");
        back.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                act.showShelf();
            }
        });
        top.addView(back);
        TextView title = Util.text(act, "设置", 18, Util.INK_STRONG, true);
        LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        tlp.weight = 1;
        tlp.leftMargin = Util.dp(act, 12);
        top.addView(title, tlp);
        root.addView(top);

        View divider = new View(act);
        divider.setBackgroundColor(Util.LINE);
        root.addView(divider, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, Math.max(1, Util.dp(act, 1))));

        ScrollView sv = new ScrollView(act);
        sv.setVerticalScrollBarEnabled(false);
        scrollCol = new LinearLayout(act);
        scrollCol.setOrientation(LinearLayout.VERTICAL);
        scrollCol.setPadding(Util.dp(act, 16), Util.dp(act, 14), Util.dp(act, 16), Util.dp(act, 28));
        sv.addView(scrollCol, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(sv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        buildAccountCard();
        buildReadingCard();
        buildStorageCard();
        buildAboutCard();
    }

    View getView() {
        return root;
    }

    private LinearLayout addCard(String heading) {
        LinearLayout card = new LinearLayout(act);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Util.round(Util.PAPER_RAISED, Util.LINE, 1, 14, act));
        card.setPadding(Util.dp(act, 18), Util.dp(act, 16), Util.dp(act, 18), Util.dp(act, 18));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = Util.dp(act, 14);
        scrollCol.addView(card, lp);
        TextView h = Util.text(act, heading, 13, Util.ACCENT, true);
        card.addView(h, Util.llp(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 0, 0, Util.dp(act, 8)));
        return card;
    }

    private TextView addRow(LinearLayout card, String label, String value, boolean first) {
        LinearLayout row = new LinearLayout(act);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, Util.dp(act, 9), 0, Util.dp(act, 9));
        TextView l = Util.text(act, label, 15, Util.INK, false);
        row.addView(l);
        TextView v = Util.text(act, value == null ? "" : value, 15, Util.MUTED, false);
        v.setGravity(Gravity.END);
        LinearLayout.LayoutParams vlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        vlp.weight = 1;
        vlp.leftMargin = Util.dp(act, 12);
        row.addView(v, vlp);
        card.addView(row, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, first ? 0 : Util.dp(act, 2), 0, 0));
        return v;
    }

    private void buildAccountCard() {
        LinearLayout card = addCard("账号");
        serverTv = addRow(card, "服务器", Prefs.base(act), true);
        accountTv = addRow(card, "账号", Prefs.displayName(act), false);
        roleTv = addRow(card, "角色", Prefs.isAdmin(act) ? "管理员" : "普通用户", false);

        TextView logout = Util.text(act, "退出登录", 15, Util.DANGER, false);
        logout.setGravity(Gravity.CENTER);
        logout.setPadding(0, Util.dp(act, 12), 0, Util.dp(act, 12));
        logout.setBackground(Util.round(Util.PAPER_RAISED, Util.DANGER, 1, 10, act));
        logout.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                new AlertDialog.Builder(act)
                        .setTitle("退出登录")
                        .setMessage("退出后需要重新输入账号密码，本机缓存的书籍和进度不会被删除。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("退出", new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int which) {
                                Prefs.clearAuth(act);
                                act.onLogout();
                            }
                        })
                        .show();
            }
        });
        LinearLayout.LayoutParams ll = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        ll.topMargin = Util.dp(act, 12);
        card.addView(logout, ll);
    }

    private void buildReadingCard() {
        LinearLayout card = addCard("阅读设置");

        // 字号
        LinearLayout r1 = new LinearLayout(act);
        r1.setOrientation(LinearLayout.HORIZONTAL);
        r1.setGravity(Gravity.CENTER_VERTICAL);
        r1.setPadding(0, Util.dp(act, 6), 0, Util.dp(act, 6));
        r1.addView(Util.text(act, "字号", 15, Util.INK, false));
        TextView minus1 = Util.chip(act, "－");
        minus1.setMinWidth(Util.dp(act, 48));
        r1.addView(minus1, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        fontValue = Util.text(act, "", 15, Util.INK_STRONG, true);
        fontValue.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams fv = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        fv.weight = 1;
        r1.addView(fontValue, fv);
        TextView plus1 = Util.chip(act, "＋");
        r1.addView(plus1);
        card.addView(r1, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        // 行距
        LinearLayout r2 = new LinearLayout(act);
        r2.setOrientation(LinearLayout.HORIZONTAL);
        r2.setGravity(Gravity.CENTER_VERTICAL);
        r2.setPadding(0, Util.dp(act, 6), 0, Util.dp(act, 6));
        r2.addView(Util.text(act, "行距", 15, Util.INK, false));
        TextView minus2 = Util.chip(act, "－");
        r2.addView(minus2);
        lineValue = Util.text(act, "", 15, Util.INK_STRONG, true);
        lineValue.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lv = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        lv.weight = 1;
        r2.addView(lineValue, lv);
        TextView plus2 = Util.chip(act, "＋");
        r2.addView(plus2);
        card.addView(r2, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        preview = Util.text(act, "　　这是一段预览文字。字号和行距会保存在本机，打开书籍立即生效，也会用于已打开的章节。", 15, Util.INK_STRONG, false);
        preview.setBackground(Util.round(Util.PAPER, Util.LINE, 1, 10, act));
        preview.setPadding(Util.dp(act, 14), Util.dp(act, 12), Util.dp(act, 14), Util.dp(act, 12));
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        plp.topMargin = Util.dp(act, 10);
        card.addView(preview, plp);

        // 反色模式（白字黑底）
        nightValue = addToggleRow(card, "反色模式（白字黑底）", new View.OnClickListener() {
            public void onClick(View v) {
                Prefs.setNightMode(act, !Prefs.nightMode(act));
                act.applyThemeAndRebuild();
            }
        });
        // PDF 自动切边（裁掉空白放大正文）
        cropValue = addToggleRow(card, "PDF 自动切边（放大正文）", new View.OnClickListener() {
            public void onClick(View v) {
                Prefs.setPdfAutoCrop(act, !Prefs.pdfAutoCrop(act));
                refreshReadingViews();
            }
        });
        // PDF 高对比增强
        contrastValue = addToggleRow(card, "PDF 高对比增强", new View.OnClickListener() {
            public void onClick(View v) {
                Prefs.setPdfHighContrast(act, !Prefs.pdfHighContrast(act));
                refreshReadingViews();
            }
        });

        minus1.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                changeFont(-2);
            }
        });
        plus1.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                changeFont(2);
            }
        });
        minus2.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                changeLine(-10);
            }
        });
        plus2.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                changeLine(10);
            }
        });
        refreshReadingViews();
    }

    /** 一行「标签 + 开/关」开关，点击整行触发 onToggle。 */
    private TextView addToggleRow(LinearLayout card, String label, View.OnClickListener onToggle) {
        LinearLayout row = new LinearLayout(act);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(0, Util.dp(act, 11), 0, Util.dp(act, 11));
        row.addView(Util.text(act, label, 15, Util.INK, false));
        TextView v = Util.text(act, "", 15, Util.ACCENT_STRONG, true);
        v.setGravity(Gravity.END);
        LinearLayout.LayoutParams vlp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT);
        vlp.weight = 1;
        vlp.leftMargin = Util.dp(act, 12);
        row.addView(v, vlp);
        row.setOnClickListener(onToggle);
        card.addView(row, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 4), 0, 0));
        return v;
    }

    private void changeFont(int delta) {
        int v = Prefs.fontSize(act) + delta;
        if (v < 20) v = 20;
        if (v > 44) v = 44;
        Prefs.setFontSize(act, v);
        refreshReadingViews();
    }

    private void changeLine(int delta) {
        int v = Prefs.lineMulPct(act) + delta;
        if (v < 120) v = 120;
        if (v > 230) v = 230;
        Prefs.setLineMulPct(act, v);
        refreshReadingViews();
    }

    private void refreshReadingViews() {
        int fs = Prefs.fontSize(act);
        fontValue.setText(String.valueOf(fs));
        lineValue.setText(String.format(Locale.US, "%.1f 倍", Prefs.lineMulPct(act) / 100f));
        preview.setTextSize(fs > 36 ? 24 : (fs < 22 ? 15 : fs));
        preview.setLineSpacing(0, Prefs.lineMulPct(act) / 100f);
        if (nightValue != null) nightValue.setText(Prefs.nightMode(act) ? "开" : "关");
        if (cropValue != null) cropValue.setText(Prefs.pdfAutoCrop(act) ? "开" : "关");
        if (contrastValue != null) contrastValue.setText(Prefs.pdfHighContrast(act) ? "开" : "关");
    }

    private void buildStorageCard() {
        LinearLayout card = addCard("本地缓存");
        cacheTv = Util.text(act, "", 14, Util.MUTED, false);
        card.addView(cacheTv, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 0, 0, Util.dp(act, 10)));

        TextView clear = Util.text(act, "清除已下载的书与封面缓存", 15, Util.DANGER, false);
        clear.setGravity(Gravity.CENTER);
        clear.setPadding(0, Util.dp(act, 12), 0, Util.dp(act, 12));
        clear.setBackground(Util.round(Util.PAPER_RAISED, Util.DANGER, 1, 10, act));
        clear.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                new AlertDialog.Builder(act)
                        .setTitle("清除缓存")
                        .setMessage("会删除已下载到本机的书籍文件和封面缓存，下次打开需要重新下载。阅读进度不受影响。")
                        .setNegativeButton("取消", null)
                        .setPositiveButton("清除", new DialogInterface.OnClickListener() {
                            public void onClick(DialogInterface d, int which) {
                                ImageLoader.deleteTree(new File(act.getFilesDir(), "books"));
                                ImageLoader.clearDisk(act);
                                refreshStorageView();
                                Util.toast(act, "已清除本地缓存");
                            }
                        })
                        .show();
            }
        });
        card.addView(clear, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        refreshStorageView();
    }

    private void refreshStorageView() {
        File booksDir = new File(act.getFilesDir(), "books");
        int count = 0;
        long bytes = 0;
        File[] kids = booksDir.listFiles();
        if (kids != null) {
            for (int i = 0; i < kids.length; i++) {
                File k = kids[i];
                if (k.isFile()) {
                    count++;
                    bytes += k.length();
                }
            }
        }
        long covers = ImageLoader.diskSize(act);
        cacheTv.setText(String.format(Locale.US, "已下载 %d 本书（%s）\n封面缓存 %s", count, Util.fmtSize(bytes), Util.fmtSize(covers)));
    }

    private void buildAboutCard() {
        LinearLayout card = addCard("关于");
        card.addView(Util.text(act, "拾卷电纸版 1.6.6", 16, Util.INK_STRONG, true));
        TextView desc = Util.text(act,
                "专为 Android 4.4 墨水屏设备（如 Leadpie X1）打造的原生简化版，界面沿用纸色 · 墨色 · 赭石。\n\n"
                        + "支持：书架与搜索、EPUB / TXT 阅读（含插图、目录、字号行距）、PDF 阅读（按页显示、左右滑翻页、跳页、墨水屏高对比增强、自动切边放大正文）、反色模式（白字黑底）、阅读进度与书库同步。\n\n"
                        + "PDF 为固定版面，不支持改字号；在阅读页底栏可切换切边、反色与高对比。不支持 MOBI / CBZ 等格式，以及导入、书库管理（请在手机端或电脑端操作）。\n\n"
                        + "提示：阅读时请保持系统为「普通 / 高清刷新」模式；A2 极速模式会由硬件强制黑白抖动，抵消软件的灰阶抗锯齿效果。",
                13, Util.MUTED, false);
        desc.setLineSpacing(Util.dp(act, 5), 1f);
        card.addView(desc, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 8), 0, 0));
    }

    void onShown() {
        accountTv.setText(Prefs.displayName(act));
        roleTv.setText(Prefs.isAdmin(act) ? "管理员" : "普通用户");
        serverTv.setText(Prefs.base(act));
        refreshReadingViews();
        refreshStorageView();
    }
}
