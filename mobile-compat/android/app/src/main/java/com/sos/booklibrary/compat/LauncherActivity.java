package com.sos.booklibrary.compat;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;

/**
 * 启动分流：
 * - Android 4.4（系统 WebView 是 Chromium 30）以及系统 WebView 低于 Chrome 64 的设备：
 *   走内置 Crosswalk 内核的 {@link LegacyActivity}（前端对应 legacy SystemJS 包）。
 * - 其余设备：走原来的 Capacitor 壳 {@link MainActivity}。
 */
public class LauncherActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean legacy;
        try {
            legacy = Build.VERSION.SDK_INT < 21 || WebEngineUtil.systemWebViewChromeMajor(this) < 64;
        } catch (Throwable t) {
            legacy = Build.VERSION.SDK_INT < 21;
        }
        Intent next = new Intent(this, legacy ? LegacyActivity.class : MainActivity.class);
        try {
            if (getIntent() != null) {
                next.setAction(getIntent().getAction());
                if (getIntent().getExtras() != null) next.putExtras(getIntent());
            }
        } catch (Throwable ignored) {
        }
        next.addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION);
        try {
            startActivity(next);
        } catch (Throwable ignored) {
        }
        overridePendingTransition(0, 0);
        finish();
    }
}
