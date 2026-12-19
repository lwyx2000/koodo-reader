package com.sos.booklibrary.eink;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** 颜色取自手机端 styles.css 的「纸色 · 墨色 · 赭石」主题，墨水屏上统一用实色。 */
final class Util {
    private Util() {}

    // 墨水屏灰阶有限，浅色容易发虚：底色尽量提亮，文字/线条整体加深，正文用纯黑。
    static final int PAPER = 0xFFFBF9F4;
    static final int PAPER_RAISED = 0xFFFFFFFF;
    static final int COVER = 0xFFDED5C2;
    static final int INK = 0xFF1A1815;
    static final int INK_STRONG = 0xFF000000;
    static final int MUTED = 0xFF4A453E;
    static final int FAINT = 0xFF6E675C;
    static final int LINE = 0xFFC8C1B4;
    static final int LINE_STRONG = 0xFFA89F90;
    static final int ACCENT = 0xFF8A4620;
    static final int ACCENT_STRONG = 0xFF6E3718;
    static final int ACCENT_SOFT = 0xFFEADBCB;
    static final int DANGER = 0xFF932C1C;
    static final int OK = 0xFF35664A;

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
        return e;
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
