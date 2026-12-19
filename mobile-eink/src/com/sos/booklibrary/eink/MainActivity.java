package com.sos.booklibrary.eink;

import android.app.Activity;
import android.content.Context;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;

/** 电纸版唯一 Activity：登录 / 书架 / 设置 / 阅读四屏切换，全原生控件。 */
public class MainActivity extends Activity {
    private static final int SCREEN_LOGIN = 0;
    private static final int SCREEN_SHELF = 1;
    private static final int SCREEN_SETTINGS = 2;
    private static final int SCREEN_READER = 3;

    private FrameLayout root;
    private LoginScreen login;
    private ShelfScreen shelf;
    private SettingsScreen settings;
    private ReaderScreen reader;
    private PdfReaderScreen pdfReader;
    private int showing = -1;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        root = new FrameLayout(this);
        root.setBackgroundColor(Util.PAPER);
        setContentView(root);

        login = new LoginScreen(this);
        shelf = new ShelfScreen(this);
        settings = new SettingsScreen(this);

        if (Prefs.token(this).length() > 0) showShelf();
        else showLogin();
    }

    private void setScreen(View v) {
        root.removeAllViews();
        root.addView(v, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }

    void showLogin() {
        showing = SCREEN_LOGIN;
        setScreen(login.getView());
        login.onShown();
    }

    void showShelf() {
        showing = SCREEN_SHELF;
        setScreen(shelf.getView());
        shelf.onShown();
    }

    void showSettings() {
        showing = SCREEN_SETTINGS;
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

    @Override
    protected void onPause() {
        super.onPause();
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
