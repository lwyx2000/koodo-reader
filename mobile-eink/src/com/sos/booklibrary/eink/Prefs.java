package com.sos.booklibrary.eink;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/** 本地偏好：服务器地址、登录态、书目缓存、阅读设置、进度与待同步队列。 */
final class Prefs {
    private Prefs() {}

    static final String DEFAULT_BASE = "http://192.168.3.53:8102";
    private static final String FILE = "booklib_eink";

    static SharedPreferences sp(Context c) {
        return c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String base(Context c) {
        String v = sp(c).getString("base", "");
        return v == null || v.length() == 0 ? DEFAULT_BASE : v;
    }

    static void setBase(Context c, String v) {
        if (v != null) v = v.trim();
        if (v == null || v.length() == 0) v = DEFAULT_BASE;
        while (v.endsWith("/")) v = v.substring(0, v.length() - 1);
        sp(c).edit().putString("base", v).apply();
    }

    static String token(Context c) {
        String v = sp(c).getString("token", "");
        return v == null ? "" : v;
    }

    static void setAuth(Context c, String token, String userJson) {
        sp(c).edit()
                .putString("token", token == null ? "" : token)
                .putString("user", userJson == null ? "" : userJson)
                .apply();
    }

    static void clearAuth(Context c) {
        sp(c).edit().remove("token").apply();
    }

    static String userJson(Context c) {
        String v = sp(c).getString("user", "");
        return v == null ? "" : v;
    }

    static JSONObject user(Context c) {
        try {
            return new JSONObject(userJson(c));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static String displayName(Context c) {
        JSONObject u = user(c);
        String d = u.optString("display_name", "");
        if (d.length() > 0) return d;
        String n = u.optString("username", "");
        return n.length() > 0 ? n : "未登录";
    }

    static boolean isAdmin(Context c) {
        return "admin".equals(user(c).optString("role", ""));
    }

    // ---- 记住账号密码 ----
    static boolean remember(Context c) {
        return sp(c).getBoolean("remember", true);
    }

    static void setRemember(Context c, boolean v) {
        sp(c).edit().putBoolean("remember", v).apply();
    }

    static String savedUsername(Context c) {
        return sp(c).getString("r_user", "");
    }

    static String savedPassword(Context c) {
        return sp(c).getString("r_pass", "");
    }

    static void saveCreds(Context c, boolean remember, String username, String password) {
        SharedPreferences.Editor e = sp(c).edit().putBoolean("remember", remember);
        if (remember) e.putString("r_user", username).putString("r_pass", password);
        else e.remove("r_user").remove("r_pass");
        e.apply();
    }

    // ---- 书目缓存 ----
    static String booksCache(Context c) {
        String v = sp(c).getString("books_cache", "");
        return v == null ? "" : v;
    }

    static void setBooksCache(Context c, String json) {
        sp(c).edit().putString("books_cache", json == null ? "" : json).apply();
    }

    // ---- 阅读设置 ----
    static int fontSize(Context c) {
        int v = sp(c).getInt("font_size", 26);
        if (v < 20 || v > 44) v = 26;
        return v;
    }

    static void setFontSize(Context c, int v) {
        sp(c).edit().putInt("font_size", v).apply();
    }

    /** 行距倍数，存成百分比（160 = 1.6 倍） */
    static int lineMulPct(Context c) {
        int v = sp(c).getInt("line_mul", 160);
        if (v < 120 || v > 230) v = 160;
        return v;
    }

    static void setLineMulPct(Context c, int v) {
        sp(c).edit().putInt("line_mul", v).apply();
    }

    /** 反色模式：白字黑底，默认关（纸色黑字）。 */
    static boolean nightMode(Context c) {
        return sp(c).getBoolean("night_mode", false);
    }

    static void setNightMode(Context c, boolean v) {
        sp(c).edit().putBoolean("night_mode", v).apply();
    }

    /** PDF 墨水屏高对比增强：默认开，关闭时显示原始渲染。 */
    static boolean pdfHighContrast(Context c) {
        return sp(c).getBoolean("pdf_high_contrast", true);
    }

    static void setPdfHighContrast(Context c, boolean v) {
        sp(c).edit().putBoolean("pdf_high_contrast", v).apply();
    }

    /** PDF 自动切边（裁掉四周空白放大正文）：默认开。 */
    static boolean pdfAutoCrop(Context c) {
        return sp(c).getBoolean("pdf_auto_crop", true);
    }

    static void setPdfAutoCrop(Context c, boolean v) {
        sp(c).edit().putBoolean("pdf_auto_crop", v).apply();
    }

    // ---- 阅读进度（本地） ----
    static JSONObject progressMap(Context c) {
        try {
            return new JSONObject(sp(c).getString("progress_map", "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static JSONObject getProgress(Context c, String bookId) {
        JSONObject o = progressMap(c).optJSONObject(bookId);
        return o;
    }

    static void saveProgress(Context c, String bookId, double pct, String loc) {
        JSONObject map = progressMap(c);
        try {
            JSONObject o = new JSONObject();
            o.put("p", pct);
            o.put("l", loc == null ? "" : loc);
            o.put("t", System.currentTimeMillis());
            map.put(bookId, o);
            sp(c).edit().putString("progress_map", map.toString()).apply();
        } catch (Exception e) {
            /* ignore */
        }
    }

    // ---- 待上报的进度队列（离线时保留，下次同步补推） ----
    static JSONArray pending(Context c) {
        try {
            return new JSONArray(sp(c).getString("pending", "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    static void setPending(Context c, JSONArray a) {
        sp(c).edit().putString("pending", a == null ? "[]" : a.toString()).apply();
    }

    static void enqueueProgress(Context c, String bookId, double pct, String loc) {
        JSONArray q = pending(c);
        JSONArray out = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject it = q.optJSONObject(i);
            if (it == null) continue;
            if (!bookId.equals(it.optString("book_id"))) out.put(it);
        }
        try {
            JSONObject it = new JSONObject();
            it.put("book_id", bookId);
            it.put("percentage", pct);
            if (loc != null && loc.length() > 0) it.put("location", loc);
            it.put("updated_at", Util.nowIso());
            out.put(it);
        } catch (Exception e) {
            /* ignore */
        }
        setPending(c, out);
    }
}
