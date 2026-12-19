package com.sos.booklibrary.eink;

import android.app.Activity;
import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** 颜色取自手机端 styles.css 的「纸色 · 墨色 · 赭石」主题，墨水屏上统一用实色。
 *  支持反色主题：所有颜色改为运行时读取，调用 applyTheme() 后新建的界面自动生效。 */
final class Util {
    private Util() {}

    // 日间（纸色底 / 黑字）
    private static final int PAPER_DAY = 0xFFFBF9F4;
    private static final int PAPER_RAISED_DAY = 0xFFFFFFFF;
    private static final int COVER_DAY = 0xFFDED5C2;
    private static final int INK_DAY = 0xFF1A1815;
    private static final int INK_STRONG_DAY = 0xFF000000;
    private static final int MUTED_DAY = 0xFF4A453E;
    private static final int FAINT_DAY = 0xFF6E675C;
    private static final int LINE_DAY = 0xFFC8C1B4;
    private static final int LINE_STRONG_DAY = 0xFFA89F90;
    private static final int ACCENT_DAY = 0xFF8A4620;
    private static final int ACCENT_STRONG_DAY = 0xFF6E3718;
    private static final int ACCENT_SOFT_DAY = 0xFFEADBCB;
    private static final int DANGER_DAY = 0xFF932C1C;
    private static final int OK_DAY = 0xFF35664A;

    // 反色（黑底 / 白字）—— 墨水屏上对比度更高，笔画更实
    private static final int PAPER_NIGHT = 0xFF000000;
    private static final int PAPER_RAISED_NIGHT = 0xFF0A0A0A;
    private static final int COVER_NIGHT = 0xFF1C1C1C;
    private static final int INK_NIGHT = 0xFFE8E8E8;
    private static final int INK_STRONG_NIGHT = 0xFFFFFFFF;
    private static final int MUTED_NIGHT = 0xFFBFBFBF;
    private static final int FAINT_NIGHT = 0xFF9A9A9A;
    private static final int LINE_NIGHT = 0xFF4A4A4A;
    private static final int LINE_STRONG_NIGHT = 0xFF7A7A7A;
    private static final int ACCENT_NIGHT = 0xFFD8A06A;
    private static final int ACCENT_STRONG_NIGHT = 0xFFE8BC8A;
    private static final int ACCENT_SOFT_NIGHT = 0xFF2A2118;
    private static final int DANGER_NIGHT = 0xFFE08A76;
    private static final int OK_NIGHT = 0xFF7FB494;

    // 当前主题颜色（非 final，随 applyTheme 切换）
    static int PAPER = PAPER_DAY;
    static int PAPER_RAISED = PAPER_RAISED_DAY;
    static int COVER = COVER_DAY;
    static int INK = INK_DAY;
    static int INK_STRONG = INK_STRONG_DAY;
    static int MUTED = MUTED_DAY;
    static int FAINT = FAINT_DAY;
    static int LINE = LINE_DAY;
    static int LINE_STRONG = LINE_STRONG_DAY;
    static int ACCENT = ACCENT_DAY;
    static int ACCENT_STRONG = ACCENT_STRONG_DAY;
    static int ACCENT_SOFT = ACCENT_SOFT_DAY;
    static int DANGER = DANGER_DAY;
    static int OK = OK_DAY;

    static boolean isNight = false;

    /** 切换主题。注意：已有的 View 颜色不会自动刷新，需要重建界面；阅读器各自读取。 */
    static void applyTheme(boolean night) {
        isNight = night;
        PAPER = night ? PAPER_NIGHT : PAPER_DAY;
        PAPER_RAISED = night ? PAPER_RAISED_NIGHT : PAPER_RAISED_DAY;
        COVER = night ? COVER_NIGHT : COVER_DAY;
        INK = night ? INK_NIGHT : INK_DAY;
        INK_STRONG = night ? INK_STRONG_NIGHT : INK_STRONG_DAY;
        MUTED = night ? MUTED_NIGHT : MUTED_DAY;
        FAINT = night ? FAINT_NIGHT : FAINT_DAY;
        LINE = night ? LINE_NIGHT : LINE_DAY;
        LINE_STRONG = night ? LINE_STRONG_NIGHT : LINE_STRONG_DAY;
        ACCENT = night ? ACCENT_NIGHT : ACCENT_DAY;
        ACCENT_STRONG = night ? ACCENT_STRONG_NIGHT : ACCENT_STRONG_DAY;
        ACCENT_SOFT = night ? ACCENT_SOFT_NIGHT : ACCENT_SOFT_DAY;
        DANGER = night ? DANGER_NIGHT : DANGER_DAY;
        OK = night ? OK_NIGHT : OK_DAY;
    }

    static int dp(Context c, float v) {
        float d = c.getResources().getDisplayMetrics().density;
        return (int) (v * d + 0.5f);
    }

    static float sp(Context c, float v) {
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, c.getResources().getDisplayMetrics());
    }

    static GradientDrawable round(int fill, int strokeColor, float strokeDp, float radiusDp, Context c) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.RECTANGLE);
        g.setColor(fill);
        if (strokeDp > 0) g.setStroke(Math.max(1, dp(c, strokeDp)), strokeColor);
        g.setCornerRadius(dp(c, radiusDp));
        return g;
    }

    static TextView text(Context c, CharSequence s, float sizeSp, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(sizeSp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setLineSpacing(dp(c, 2), 1f);
        return t;
    }

    /** 顶栏/底栏的小药丸按钮（沿用手机端 .icon-btn / .strip-link 的描边风格） */
    static TextView chip(Context c, String label) {
        TextView t = text(c, label, 14, INK, false);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(c, 14), dp(c, 8), dp(c, 14), dp(c, 8));
        t.setBackground(round(PAPER_RAISED, LINE_STRONG, 1, 18, c));
        t.setMinHeight(dp(c, 36));
        return t;
    }

    static TextView primaryButton(Context c, String label) {
        TextView t = text(c, label, 17, 0xFFFFFFFF, true);
        t.setGravity(Gravity.CENTER);
        t.setBackground(round(ACCENT, 0, 0, 12, c));
        t.setMinHeight(dp(c, 50));
        return t;
    }

    static EditText edit(Context c, String hint, boolean password) {
        EditText e = new EditText(c);
        e.setHint(hint);
        e.setHintTextColor(FAINT);
        e.setTextColor(INK_STRONG);
        e.setTextSize(16);
        e.setSingleLine(true);
        e.setPadding(dp(c, 14), dp(c, 11), dp(c, 14), dp(c, 11));
        e.setBackground(round(PAPER, LINE_STRONG, 1, 10, c));
        e.setInputType(InputType.TYPE_CLASS_TEXT
                | (password ? InputType.TYPE_TEXT_VARIATION_PASSWORD : 0));
        if (password) e.setTypeface(Typeface.DEFAULT);
        // 电纸书没有物理返回键：键盘右下角给「完成」，按了就收键盘，不让回车只换行/无动作
        e.setImeOptions(EditorInfo.IME_ACTION_DONE);
        e.setOnEditorActionListener(new TextView.OnEditorActionListener() {
            public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                boolean done = actionId == EditorInfo.IME_ACTION_DONE
                        || actionId == EditorInfo.IME_NULL
                        || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                        && event.getAction() == KeyEvent.ACTION_DOWN);
                if (!done) return false;
                android.content.Context ctx = v.getContext();
                if (ctx instanceof Activity) hideIme((Activity) ctx, v);
                else hideIme((Activity) null, v);
                return true; // 消费掉，不再换行
            }
        });
        return e;
    }

    /**
     * 收起软键盘。anyViewInWindow 传输入框自己（弹窗里的输入框最稳，用它的 windowToken）；
     * 传 null 时取 Activity 当前焦点 View。这台机器没有返回键，没有这一步键盘就收不起来。
     */
    static void hideIme(Activity act, View anyViewInWindow) {
        try {
            View v = anyViewInWindow != null ? anyViewInWindow : (act != null ? act.getCurrentFocus() : null);
            if (v == null && act != null) v = new View(act);
            if (v == null) return;
            android.content.Context ctx = act != null ? act : v.getContext();
            InputMethodManager imm = (InputMethodManager) ctx.getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm == null) return;
            imm.hideSoftInputFromWindow(v.getWindowToken(), 0);
            if (v instanceof EditText) {
                try { ((EditText) v).clearFocus(); } catch (Throwable ignore) { /* ignore */ }
            }
        } catch (Throwable ignore) {
            /* 收键盘失败不影响页面操作 */
        }
    }

    static void hideIme(Activity act) {
        hideIme(act, null);
    }

    static LinearLayout.LayoutParams llp(int w, int h) {
        return new LinearLayout.LayoutParams(w, h);
    }

    static LinearLayout.LayoutParams llp(int w, int h, int l, int t, int r, int b) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.leftMargin = l;
        p.topMargin = t;
        p.rightMargin = r;
        p.bottomMargin = b;
        return p;
    }

    static android.graphics.Bitmap assetBitmap(Context c, String name) {
        java.io.InputStream is = null;
        try {
            is = c.getAssets().open(name);
            return android.graphics.BitmapFactory.decodeStream(is);
        } catch (Exception e) {
            return null;
        } finally {
            if (is != null) try { is.close(); } catch (Exception e) { /* ignore */ }
        }
    }

    static void toast(Context c, String m) {
        try {
            android.widget.Toast.makeText(c, m, android.widget.Toast.LENGTH_SHORT).show();
        } catch (Exception e) {
            /* ignore */
        }
    }

    static String str(JSONObject o, String k) {
        if (o == null || !o.has(k) || o.isNull(k)) return "";
        return String.valueOf(o.opt(k));
    }

    static String nowIso() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    static long parseIso(String s) {
        if (s == null || s.length() < 19) return 0;
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            return f.parse(s.substring(0, 19)).getTime();
        } catch (Exception e) {
            return 0;
        }
    }

    static String fmtSize(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format(Locale.US, "%.1f KB", bytes / 1024.0);
        if (bytes < 1024L * 1024 * 1024) return String.format(Locale.US, "%.1f MB", bytes / 1048576.0);
        return String.format(Locale.US, "%.2f GB", bytes / 1073741824.0);
    }

    static String md5(String s) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("MD5");
            byte[] d = md.digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < d.length; i++) sb.append(String.format(Locale.US, "%02x", d[i] & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return Integer.toHexString(s.hashCode());
        }
    }
}
