package com.shockwave.pdfium;

import java.util.HashMap;
import java.util.Map;

/**
 * 等价重写 barteksc/pdfium-android 1.9.0 的 PdfDocument 主类。
 * 官方版用 android.support.v4.util.ArrayMap（Android 4.4 系统没有该类），这里换成 HashMap；
 * 字段与方法签名与官方一致，供官方 PdfiumCore.class 通过 JNI 填充 mNativePagesPtr。
 * 内部类 Meta/Bookmark/Link 保持官方 .class（见 .tmp/pdfium/corecls），字段签名不变。
 */
public class PdfDocument {
    long mNativeDocPtr;
    android.os.ParcelFileDescriptor parcelFileDescriptor;
    final Map<Integer, Long> mNativePagesPtr = new HashMap<Integer, Long>();

    PdfDocument() {
    }

    public boolean hasPage(int index) {
        return mNativePagesPtr.containsKey(index);
    }
}
