package com.sos.booklibrary.eink;

import android.app.Activity;
import android.content.Context;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 电纸版唯一 Activity：登录 / 书架 / 设置 / 阅读四屏切换，全原生控件。
 *  书架与设置共用一个常驻底部导航（电子书 / 我的），登录和阅读时隐藏。 */
public class MainActivity extends Activity {
    private static final int SCREEN_LOGIN = 0;
    private static final int SCREEN_SHELF = 1;
    private static final int SCREEN_SETTINGS = 2;
    private static final int SCREEN_READER = 3;

    private LinearLayout root;
    private FrameLayout content;
    private LinearLayout navBar;
    private TextView tabBooks;
    private TextView tabMe;

    private LoginScreen login;
    private ShelfScreen shelf;
    private SettingsScreen settings;
    private ReaderScreen reader;
    private PdfReaderScreen pdfReader;
    private int showing = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Util.applyTheme(Prefs.nightMode(this));
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Util.PAPER);
        setContentView(root);

        content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        buildNavBar();
        root.addView(navBar, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        login = new LoginScreen(this);
        shelf = new ShelfScreen(this);
        settings = new SettingsScreen(this);

        if (Prefs.token(this).length() > 0) showShelf();
        else showLogin();
    }

    /** 底部只有两个入口：电子书（书架）与我的（设置）。 */
    private void buildNavBar() {
        navBar = new LinearLayout(this);
        navBar.setOrientation(LinearLayout.HORIZONTAL);
        navBar.setBackgroundColor(Util.PAPER_RAISED);

        tabBooks = navTab("电子书");
        tabBooks.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) { showShelf(); }
        });
        tabMe = navTab("我的");
        tabMe.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) { showSettings(); }
        });
        navBar.addView(tabBooks, new LinearLayout.LayoutParams(0, Util.dp(this, 54), 1f));
        // 竖直分隔线：宽度必须是固定 1dp。之前用 MATCH_PARENT 宽度，在横向
        // LinearLayout 里会占满整行，把后面两个 tab 完全挤出屏幕，所以看不到导航。
        View divider = new View(this);
        divider.setBackgroundColor(Util.LINE);
        navBar.addView(divider, new LinearLayout.LayoutParams(
                Math.max(1, Util.dp(this, 1)), Util.dp(this, 30)));
        navBar.addView(tabMe, new LinearLayout.LayoutParams(0, Util.dp(this, 54), 1f));
    }

    private TextView navTab(String label) {
        TextView t = Util.text(this, label, 15, Util.MUTED, false);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private void highlightNav(int tab) {
        tabBooks.setTextColor(tab == 1 ? Util.ACCENT_STRONG : Util.MUTED);
        tabBooks.setTypeface(tab == 1 ? android.graphics.Typeface.DEFAULT_BOLD : android.graphics.Typeface.DEFAULT);
        tabMe.setTextColor(tab == 2 ? Util.ACCENT_STRONG : Util.MUTED);
        tabMe.setTypeface(tab == 2 ? android.graphics.Typeface.DEFAULT_BOLD : android.graphics.Typeface.DEFAULT);
    }

    private void setNavVisible(boolean visible) {
        navBar.setVisibility(visible ? View.VISIBLE : View.GONE);
    }

    private void setScreen(View v) {
        content.removeAllViews();
        content.addView(v, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    void showLogin() {
        showing = SCREEN_LOGIN;
        setNavVisible(false);
        setScreen(login.getView());
        login.onShown();
    }

    void showShelf() {
        showing = SCREEN_SHELF;
        setNavVisible(true);
        highlightNav(1);
        setScreen(shelf.getView());
        shelf.onShown();
    }

    void showSettings() {
        showing = SCREEN_SETTINGS;
        setNavVisible(true);
        highlightNav(2);
        setScreen(settings.getView());
        settings.onShown();
    }

    void onLoggedIn() {
        shelf.reset();
        showShelf();
    }

    void onLogout() {
        destroyReaders();
        shelf.reset();
        showLogin();
    }

    private void destroyReaders() {
        if (reader != null) { reader.destroy(); reader = null; }
        if (pdfReader != null) { pdfReader.destroy(); pdfReader = null; }
    }

    void openReader(Book b) {
        destroyReaders();
        showing = SCREEN_READER;
        setNavVisible(false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if ("pdf".equals(b.ext())) {
            pdfReader = new PdfReaderScreen(this, b);
            setScreen(pdfReader);
            pdfReader.open();
        } else {
            reader = new ReaderScreen(this, b);
            setScreen(reader);
            reader.open();
        }
    }

    void closeReader() {
        destroyReaders();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        showShelf();
    }

    void onProgress(Book b) {
        if (shelf != null) shelf.bookUpdated(b);
    }

    /** 主题切换后重建所有界面（颜色是构造时读取的，必须重建）。阅读中会按已保存的进度续读。 */
    void applyThemeAndRebuild() {
        Util.applyTheme(Prefs.nightMode(this));
        root.setBackgroundColor(Util.PAPER);
        navBar.setBackgroundColor(Util.PAPER_RAISED);
        login = new LoginScreen(this);
        shelf = new ShelfScreen(this);
        settings = new SettingsScreen(this);
        if (reader != null || pdfReader != null) {
            Book b = reader != null ? reader.book : pdfReader.book;
            openReader(b);
        } else if (showing == SCREEN_SETTINGS) {
            showSettings();
        } else if (showing == SCREEN_LOGIN) {
            showLogin();
        } else {
            showShelf();
        }
    }

    /**
     * 兜底收起键盘：点输入框以外的任何地方就收（电纸书没有物理返回键，键盘不能只靠切 App 消失）。
     * 弹窗里的输入框走各自的按钮/关闭回调，不进这里。
     */
    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (ev.getAction() == MotionEvent.ACTION_DOWN) {
            View focus = getCurrentFocus();
            if (focus instanceof EditText) {
                Rect r = new Rect();
                focus.getGlobalVisibleRect(r);
                if (!r.contains((int) ev.getRawX(), (int) ev.getRawY())) {
                    Util.hideIme(this, focus);
                }
            }
        }
        return super.dispatchTouchEvent(ev);
    }

    @Override
    protected void onPause() {
        super.onPause();
        Util.hideIme(this);
        if (reader != null) reader.onPauseSave();
        if (pdfReader != null) pdfReader.onPauseSave();
    }

    @Override
    public void onBackPressed() {
        if (showing == SCREEN_READER) {
            if (reader != null) { reader.requestClose(); return; }
            if (pdfReader != null) { pdfReader.requestClose(); return; }
        }
        if (showing == SCREEN_SETTINGS) {
            showShelf();
            return;
        }
        super.onBackPressed();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (showing == SCREEN_READER && (reader != null || pdfReader != null)) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_VOLUME_UP
                    || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
                    || code == KeyEvent.KEYCODE_PAGE_DOWN || code == KeyEvent.KEYCODE_PAGE_UP
                    || code == KeyEvent.KEYCODE_SPACE) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    boolean next = code == KeyEvent.KEYCODE_VOLUME_DOWN || code == KeyEvent.KEYCODE_DPAD_RIGHT
                            || code == KeyEvent.KEYCODE_PAGE_DOWN || code == KeyEvent.KEYCODE_SPACE;
                    if (reader != null) { if (next) reader.nextPage(); else reader.prevPage(); }
                    else if (pdfReader != null) { if (next) pdfReader.nextPage(); else pdfReader.prevPage(); }
                }
                return true;
            }
            if (code == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) return true;
                if (reader != null) reader.requestClose();
                else if (pdfReader != null) pdfReader.requestClose();
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
