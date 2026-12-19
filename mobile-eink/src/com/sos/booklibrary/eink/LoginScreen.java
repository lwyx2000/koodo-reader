package com.sos.booklibrary.eink;

import android.graphics.Bitmap;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** 登录页：服务器地址 + 账号密码，风格对齐手机端登录页（纸色底、居中 logo、圆角卡片）。 */
final class LoginScreen {
    private final MainActivity act;
    private final FrameLayout root;
    private final EditText serverEd;
    private final EditText userEd;
    private final EditText passEd;
    private final CheckBox rememberCb;
    private final TextView statusTv;
    private final TextView loginBtn;
    private boolean busy = false;

    LoginScreen(MainActivity act) {
        this.act = act;
        root = new FrameLayout(act);
        root.setBackgroundColor(Util.PAPER);

        ScrollView sv = new ScrollView(act);
        sv.setFillViewport(true);
        sv.setVerticalScrollBarEnabled(false);
        LinearLayout col = new LinearLayout(act);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(Util.dp(act, 36), Util.dp(act, 52), Util.dp(act, 36), Util.dp(act, 32));

        ImageView logo = new ImageView(act);
        Bitmap bm = Util.assetBitmap(act, "logo.png");
        if (bm != null) logo.setImageBitmap(bm);
        col.addView(logo, new LinearLayout.LayoutParams(Util.dp(act, 84), Util.dp(act, 84)));

        TextView appTitle = Util.text(act, "拾卷", 32, Util.INK_STRONG, true);
        appTitle.setGravity(Gravity.CENTER);
        col.addView(appTitle, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 12), 0, 0));

        TextView sub = Util.text(act, "电纸书版 · 书架与阅读", 14, Util.MUTED, false);
        sub.setGravity(Gravity.CENTER);
        col.addView(sub, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 4), 0, 0));

        // ---- 卡片 ----
        LinearLayout card = new LinearLayout(act);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(Util.round(Util.PAPER_RAISED, Util.LINE, 1, 16, act));
        card.setPadding(Util.dp(act, 22), Util.dp(act, 20), Util.dp(act, 22), Util.dp(act, 22));
        LinearLayout.LayoutParams cardLp = Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 30), 0, 0);
        col.addView(card, cardLp);

        card.addView(Util.text(act, "服务器地址", 12, Util.MUTED, false));
        serverEd = Util.edit(act, Prefs.DEFAULT_BASE, false);
        serverEd.setText(Prefs.base(act));
        card.addView(serverEd, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, Util.dp(act, 46), 0, Util.dp(act, 6), 0, 0));

        card.addView(Util.text(act, "账号", 12, Util.MUTED, false), Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 14), 0, 0));
        userEd = Util.edit(act, "输入账号", false);
        userEd.setText(Prefs.savedUsername(act));
        card.addView(userEd, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, Util.dp(act, 46), 0, Util.dp(act, 6), 0, 0));

        card.addView(Util.text(act, "密码", 12, Util.MUTED, false), Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 14), 0, 0));
        passEd = Util.edit(act, "输入密码", true);
        passEd.setText(Prefs.savedPassword(act));
        card.addView(passEd, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, Util.dp(act, 46), 0, Util.dp(act, 6), 0, 0));

        rememberCb = new CheckBox(act);
        rememberCb.setText("记住账号密码");
        rememberCb.setTextSize(14);
        rememberCb.setTextColor(Util.MUTED);
        rememberCb.setChecked(Prefs.remember(act));
        card.addView(rememberCb, Util.llp(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 10), 0, 0));

        loginBtn = Util.primaryButton(act, "登录");
        loginBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                Util.hideIme(act);
                doLogin();
            }
        });
        card.addView(loginBtn, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, Util.dp(act, 50), 0, Util.dp(act, 16), 0, 0));

        statusTv = Util.text(act, "", 13, Util.DANGER, false);
        statusTv.setGravity(Gravity.CENTER);
        card.addView(statusTv, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 10), 0, 0));

        // 这台机器没有物理返回键：给一个一眼能找到的「收起键盘」出口；点页面空白处也收
        View.OnClickListener hideKb = new View.OnClickListener() {
            public void onClick(View v) {
                Util.hideIme(act);
            }
        };
        TextView hideBtn = Util.chip(act, "收起键盘");
        hideBtn.setOnClickListener(hideKb);
        LinearLayout.LayoutParams hideLp = Util.llp(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 12), 0, 0);
        hideLp.gravity = Gravity.CENTER_HORIZONTAL;
        card.addView(hideBtn, hideLp);

        root.setClickable(true);
        root.setOnClickListener(hideKb);

        TextView tip = Util.text(act, "与手机端使用同一书库地址和账号", 12, Util.FAINT, false);
        tip.setGravity(Gravity.CENTER);
        col.addView(tip, Util.llp(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, Util.dp(act, 18), 0, 0));

        sv.addView(col, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(sv, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    View getView() {
        return root;
    }

    private void showStatus(String msg) {
        statusTv.setText(msg == null ? "" : msg);
    }

    void onShown() {
        // 被退出登录后回到这里时刷新一下预填内容
        serverEd.setText(Prefs.base(act));
        userEd.setText(Prefs.savedUsername(act));
        passEd.setText(Prefs.savedPassword(act));
        rememberCb.setChecked(Prefs.remember(act));
        showStatus("");
    }

    private void doLogin() {
        if (busy) return;
        Util.hideIme(act); // 无论校验失败、请求中还是成功切走，键盘都先收起
        String base = serverEd.getText().toString().trim();
        if (base.length() == 0) base = Prefs.DEFAULT_BASE;
        if (!base.startsWith("http://") && !base.startsWith("https://")) base = "http://" + base;
        final String user = userEd.getText().toString().trim();
        final String pass = passEd.getText().toString();
        if (user.length() == 0 || pass.length() == 0) {
            showStatus("请输入账号和密码");
            return;
        }
        Prefs.setBase(act, base);
        busy = true;
        loginBtn.setText("登录中…");
        loginBtn.setEnabled(false);
        showStatus("");
        JSONObject body = new JSONObject();
        try {
            body.put("username", user);
            body.put("password", pass);
        } catch (Exception e) {
            /* ignore */
        }
        Api.post(act, "/api/auth/login", body, new Api.Cb() {
            public void done(JSONObject json, Api.ApiError err) {
                busy = false;
                loginBtn.setText("登录");
                loginBtn.setEnabled(true);
                if (err != null) {
                    String m = err.getMessage();
                    if (err.status == 401) m = "账号或密码错误";
                    showStatus(m);
                    return;
                }
                String token = json == null ? "" : json.optString("token", "");
                JSONObject userObj = json == null ? null : json.optJSONObject("user");
                if (token.length() == 0) {
                    showStatus("登录失败：返回数据异常");
                    return;
                }
                Prefs.setAuth(act, token, userObj == null ? "{}" : userObj.toString());
                Prefs.saveCreds(act, rememberCb.isChecked(), user, pass);
                passEd.setText("");
                act.onLoggedIn();
            }
        });
    }
}
