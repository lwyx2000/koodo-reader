package com.sos.booklibrary;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import androidx.core.content.FileProvider;

import com.getcapacitor.BridgeActivity;

import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        this.getBridge().getWebView().addJavascriptInterface(this, "BookLibraryAndroid");
    }

    @JavascriptInterface
    public void openUrl(String url) {
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
            } catch (Exception ignored) {
            }
        });
    }

    /**
     * Hands a downloaded APK to the system installer.
     * The web layer can only reach the app cache as a file:// path, and Android
     * 7+ blocks that (FileUriExposedException), so it is re-wrapped through the
     * FileProvider declared in the manifest. Returns "ok", "need-permission" or
     * "failed" so the UI can tell the user what actually happened.
     */
    @JavascriptInterface
    public String installApk(String uriString) {
        if (uriString == null || uriString.isEmpty()) {
            return "failed";
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getPackageManager().canRequestPackageInstalls()) {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
            return "need-permission";
        }
        final Uri apkUri = toContentUri(uriString);
        if (apkUri == null) {
            return "failed";
        }
        runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                intent.setClipData(ClipData.newRawUri("", apkUri));
                startActivity(intent);
            } catch (Exception ignored) {
            }
        });
        return "ok";
    }

    private Uri toContentUri(String raw) {
        try {
            Uri uri = Uri.parse(raw);
            if ("content".equals(uri.getScheme())) {
                return uri;
            }
            if ("file".equals(uri.getScheme()) && uri.getPath() != null) {
                File apk = new File(uri.getPath());
                return FileProvider.getUriForFile(
                        this, getPackageName() + ".fileprovider", apk);
            }
        } catch (Exception ignored) {
        }
        return null;
    }
}
