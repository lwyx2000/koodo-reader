package com.sos.booklibrary.eink;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ImageSpan;
import android.util.Xml;

import org.xmlpull.v1.XmlPullParser;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * 电纸版内置的极简电子书解析：EPUB（ZIP + OPF + NCX/Nav）和 TXT。
 * 只做「正文 + 插图 + 目录」，不依赖 WebView / JS 引擎，4.4 上也能跑。
 */
abstract class BookContent {
    String title = "";

    abstract int chapterCount();

    abstract String chapterTitle(int i);

    abstract int chapterStart(int i);

    abstract int chapterLength(int i);

    abstract int totalChars();

    /** 章节正文（可含 ImageSpan 插图）；会在后台线程调用 */
    abstract CharSequence chapterBody(int i, int contentWidth, int maxHeight, Context ctx, List<Bitmap> outBitmaps);

    void close() {
    }

    // ---------------- 通用工具 ----------------

    static final Set<String> BLOCK = new HashSet<String>(Arrays.asList(
            "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "ul", "ol", "tr",
            "table", "blockquote", "section", "article", "header", "footer", "figure",
            "figcaption", "aside", "nav", "dt", "dd", "pre", "hr", "main", "tbody", "thead"
    ));

    static String local(String name) {
        if (name == null) return "";
        int c = name.indexOf(':');
        return (c >= 0 ? name.substring(c + 1) : name).toLowerCase(Locale.US);
    }

    static String decodeBytes(byte[] raw, String encHint) {
        if (raw == null) return "";
        int off = 0;
        if (raw.length >= 3 && (raw[0] & 0xff) == 0xEF && (raw[1] & 0xff) == 0xBB && (raw[2] & 0xff) == 0xBF) off = 3;
        String cs = encHint;
        if (cs == null && raw.length >= 2 && (raw[0] & 0xff) == 0xFF && (raw[1] & 0xff) == 0xFE) cs = "UTF-16LE";
        if (cs == null && raw.length >= 2 && (raw[0] & 0xff) == 0xFE && (raw[1] & 0xff) == 0xFF) cs = "UTF-16BE";
        if (cs != null) {
            try {
                return decodeStrict(raw, off, cs);
            } catch (Exception e) {
                /* 继续尝试 */
            }
        }
        try {
            return decodeStrict(raw, off, "UTF-8");
        } catch (Exception e) {
            /* 继续尝试 */
        }
        try {
            return new String(raw, off, raw.length - off, "GB18030");
        } catch (Exception e) {
            return new String(raw, off, raw.length - off);
        }
    }

    static String decodeStrict(byte[] raw, int off, String cs) throws Exception {
        CharsetDecoder dec = Charset.forName(cs).newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
        return dec.decode(ByteBuffer.wrap(raw, off, raw.length - off)).toString();
    }

    static String dirOf(String path) {
        int s = path == null ? -1 : path.lastIndexOf('/');
        return s > 0 ? path.substring(0, s) : "";
    }

    static String percentDecode(String s) {
        if (s == null || s.indexOf('%') < 0) return s == null ? "" : s;
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        int i = 0;
        while (i < s.length()) {
            char c = s.charAt(i);
            if (c == '%' && i + 2 < s.length()) {
                int hi = Character.digit(s.charAt(i + 1), 16);
                int lo = Character.digit(s.charAt(i + 2), 16);
                if (hi >= 0 && lo >= 0) {
                    bo.write((hi << 4) | lo);
                    i += 3;
                    continue;
                }
            }
            try {
                byte[] b = String.valueOf(c).getBytes("UTF-8");
                bo.write(b, 0, b.length);
            } catch (Exception e) {
                bo.write(c);
            }
            i++;
        }
        try {
            return new String(bo.toByteArray(), "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }

    /** 把 rel（相对 baseFile 所在目录）解析成 ZIP 内的规范路径 */
    static String resolvePath(String baseFile, String rel) {
        if (rel == null) return null;
        rel = rel.trim();
        int hash = rel.indexOf('#');
        if (hash >= 0) rel = rel.substring(0, hash);
        int q = rel.indexOf('?');
        if (q >= 0) rel = rel.substring(0, q);
        rel = percentDecode(rel);
        if (rel.length() == 0) return null;
        String combined;
        if (rel.startsWith("/")) {
            combined = rel.substring(1);
        } else {
            String dir = dirOf(baseFile);
            combined = dir.length() == 0 ? rel : dir + "/" + rel;
        }
        String[] parts = combined.split("/");
        ArrayList<String> out = new ArrayList<String>();
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i];
            if (p.length() == 0 || p.equals(".")) continue;
            if (p.equals("..")) {
                if (out.size() > 0) out.remove(out.size() - 1);
                continue;
            }
            out.add(p);
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < out.size(); i++) {
            if (i > 0) sb.append('/');
            sb.append(out.get(i));
        }
        return sb.toString();
    }

    static String decodeEntities(String s) {
        if (s == null || s.indexOf('&') < 0) return s;
        StringBuilder sb = new StringBuilder(s.length());
        int i = 0, n = s.length();
        while (i < n) {
            char c = s.charAt(i);
            if (c != '&') {
                sb.append(c);
                i++;
                continue;
            }
            int semi = s.indexOf(';', i + 1);
            if (semi < 0 || semi - i > 10) {
                sb.append(c);
                i++;
                continue;
            }
            String ent = s.substring(i + 1, semi);
            String rep = null;
            if (ent.equals("amp")) rep = "&";
            else if (ent.equals("lt")) rep = "<";
            else if (ent.equals("gt")) rep = ">";
            else if (ent.equals("quot")) rep = "\"";
            else if (ent.equals("apos")) rep = "'";
            else if (ent.equals("nbsp")) rep = " ";
            else if (ent.equals("mdash")) rep = "—";
            else if (ent.equals("ndash")) rep = "–";
            else if (ent.equals("hellip")) rep = "…";
            else if (ent.equals("ldquo")) rep = "“";
            else if (ent.equals("rdquo")) rep = "”";
            else if (ent.equals("lsquo")) rep = "‘";
            else if (ent.equals("rsquo")) rep = "’";
            else if (ent.equals("middot")) rep = "·";
            else if (ent.equals("copy")) rep = "©";
            else if (ent.length() > 1 && ent.charAt(0) == '#') {
                try {
                    int cp = (ent.charAt(1) == 'x' || ent.charAt(1) == 'X')
                            ? Integer.parseInt(ent.substring(2), 16)
                            : Integer.parseInt(ent.substring(1));
                    if (cp >= 0 && cp <= 0x10FFFF) rep = new String(Character.toChars(cp));
                } catch (Exception e) {
                    rep = null;
                }
            }
            if (rep != null) {
                sb.append(rep);
                i = semi + 1;
            } else {
                sb.append(c);
                i++;
            }
        }
        return sb.toString();
    }

    static String cleanText(String html) {
        if (html == null) return "";
        String s = html.replaceAll("(?is)<[^>]+>", " ");
        s = decodeEntities(s);
        s = s.replace('\u00a0', ' ');
        s = s.replaceAll("\\s+", " ").trim();
        return s;
    }

    static String attr(String tag, String name) {
        String lower = tag.toLowerCase(Locale.US);
        String ln = name.toLowerCase(Locale.US);
        int i = 0;
        while (true) {
            int idx = lower.indexOf(ln, i);
            if (idx < 0) return "";
            if (idx > 0) {
                char b = lower.charAt(idx - 1);
                if (!(Character.isWhitespace(b) || b == '/')) {
                    i = idx + 1;
                    continue;
                }
            }
            int after = idx + ln.length();
            while (after < tag.length() && Character.isWhitespace(tag.charAt(after))) after++;
            if (after >= tag.length() || tag.charAt(after) != '=') {
                i = idx + 1;
                continue;
            }
            after++;
            while (after < tag.length() && Character.isWhitespace(tag.charAt(after))) after++;
            if (after >= tag.length()) return "";
            char q = tag.charAt(after);
            if (q == '"' || q == '\'') {
                int end = tag.indexOf(q, after + 1);
                if (end < 0) return "";
                return decodeEntities(tag.substring(after + 1, end));
            }
            int end = after;
            while (end < tag.length() && !Character.isWhitespace(tag.charAt(end)) && tag.charAt(end) != '/' && tag.charAt(end) != '>') end++;
            return decodeEntities(tag.substring(after, end));
        }
    }

    // ---------------- HTML → 可排版文本（与插图占位） ----------------

    static final class HtmlBuilder {
        final SpannableStringBuilder sb = new SpannableStringBuilder();
        boolean atLineStart = true;
        boolean pendingSpace = false;

        void newline() {
            pendingSpace = false;
            int len = sb.length();
            while (len > 0 && (sb.charAt(len - 1) == ' ' || sb.charAt(len - 1) == '\u3000')) {
                sb.delete(len - 1, len);
                len = sb.length();
            }
            if (len == 0) return;
            if (sb.charAt(len - 1) == '\n') {
                atLineStart = true;
                return;
            }
            sb.append('\n');
            atLineStart = true;
        }

        void text(String s) {
            if (s == null) return;
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                // 全角空格也算空白：不少 EPUB 正文每段前面自带「　　」，这里统一由排版再加缩进
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\u00a0' || c == '\u3000' || c == '\f') {
                    pendingSpace = true;
                    continue;
                }
                if (pendingSpace && !atLineStart) sb.append(' ');
                pendingSpace = false;
                if (atLineStart) {
                    sb.append('\u3000');
                    sb.append('\u3000');
                    atLineStart = false;
                }
                sb.append(c);
            }
        }

        void space() {
            pendingSpace = true;
        }

        void image(Drawable d, int w, int h) {
            if (!atLineStart) newline();
            pendingSpace = false;
            int pos = sb.length();
            sb.append('\uFFFC');
            if (d != null) {
                d.setBounds(0, 0, Math.max(0, w), Math.max(0, h));
                sb.setSpan(new ImageSpan(d, ImageSpan.ALIGN_BOTTOM), pos, pos + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            sb.append('\n');
            atLineStart = true;
            pendingSpace = false;
        }

        void finish() {
            newline();
        }
    }

    static CharSequence buildHtml(String html, String chapterPath, ZipFile zip, Map<String, String> entryNames,
                                  int contentWidth, int maxHeight, Context ctx, boolean withImages, List<Bitmap> outBitmaps) {
        HtmlBuilder b = new HtmlBuilder();
        String lowerHtml = html.toLowerCase(Locale.US);
        int n = html.length();
        int i = 0;
        while (i < n) {
            char c = html.charAt(i);
            if (c != '<') {
                int lt = html.indexOf('<', i);
                if (lt < 0) lt = n;
                b.text(decodeEntities(html.substring(i, lt)));
                i = lt;
                continue;
            }
            if (html.startsWith("<!--", i)) {
                int e = html.indexOf("-->", i + 4);
                i = e < 0 ? n : e + 3;
                continue;
            }
            int gt = html.indexOf('>', i + 1);
            if (gt < 0) break;
            String raw = html.substring(i + 1, gt);
            i = gt + 1;
            String t = raw.trim();
            if (t.length() == 0 || t.charAt(0) == '!' || t.charAt(0) == '?') continue;
            boolean closing = t.charAt(0) == '/';
            if (closing) t = t.substring(1).trim();
            int sp = 0;
            while (sp < t.length() && !Character.isWhitespace(t.charAt(sp)) && t.charAt(sp) != '/') sp++;
            String name = t.substring(0, sp).toLowerCase(Locale.US);
            int colon = name.indexOf(':');
            if (colon >= 0) name = name.substring(colon + 1);

            if (!closing && (name.equals("script") || name.equals("style") || name.equals("head"))) {
                int close = lowerHtml.indexOf("</" + name, i);
                if (close < 0) {
                    i = n;
                } else {
                    int end = html.indexOf('>', close);
                    i = end < 0 ? n : end + 1;
                }
                continue;
            }
            if (name.equals("img") || (name.equals("image") && !closing)) {
                if (closing) continue;
                String src = attr(t, "src");
                if (src.length() == 0) src = attr(t, "data-src");
                if (src.length() == 0) src = attr(t, "xlink:href");
                if (src.length() == 0) src = attr(t, "href");
                if (src.length() == 0) continue;
                String path = resolvePath(chapterPath, src);
                boolean placed = false;
                if (withImages && contentWidth > 0 && ctx != null && path != null) {
                    Bitmap bm = decodeZipImage(zip, entryNames, path, contentWidth, maxHeight);
                    if (bm != null) {
                        BitmapDrawable d = new BitmapDrawable(ctx.getResources(), bm);
                        b.image(d, bm.getWidth(), bm.getHeight());
                        if (outBitmaps != null) outBitmaps.add(bm);
                        placed = true;
                    }
                }
                if (!placed) {
                    // 占位空图：普通模式下也走同一分支，保证两种模式字符偏移完全一致
                    b.image(new ColorDrawable(0x00000000), 0, 0);
                }
                continue;
            }
            if (name.equals("br")) {
                b.newline();
                continue;
            }
            if (name.equals("td") || name.equals("th")) {
                b.space();
                continue;
            }
            if (BLOCK.contains(name)) {
                b.newline();
            }
        }
        b.finish();
        return b.sb;
    }

    static Bitmap decodeZipImage(ZipFile zip, Map<String, String> entryNames, String path, int maxW, int maxH) {
        if (path == null || zip == null) return null;
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".svg") || lower.endsWith(".svgz")) return null;
        try {
            ZipEntry e = findEntry(zip, entryNames, path);
            if (e == null) return null;
            InputStream is = zip.getInputStream(e);
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeStream(is, null, o);
            is.close();
            if (o.outWidth <= 0 || o.outHeight <= 0) return null;
            int sample = 1;
            while (o.outWidth / (sample * 2) >= maxW && sample < 16) sample *= 2;
            BitmapFactory.Options o2 = new BitmapFactory.Options();
            o2.inSampleSize = sample;
            o2.inPreferredConfig = Bitmap.Config.RGB_565;
            is = zip.getInputStream(e);
            Bitmap bm = BitmapFactory.decodeStream(is, null, o2);
            is.close();
            if (bm == null) return null;
            if (bm.getWidth() > maxW && bm.getWidth() > 0) {
                int h = Math.max(1, (int) ((long) bm.getHeight() * maxW / bm.getWidth()));
                Bitmap s = Bitmap.createScaledBitmap(bm, maxW, h, true);
                if (s != bm) bm.recycle();
                bm = s;
            }
            // 太长的图（长条漫画等）再按一页高度收一下，避免一张图跨页截断
            if (maxH > 0 && bm.getHeight() > maxH && bm.getHeight() > 0) {
                int w2 = Math.max(1, (int) ((long) bm.getWidth() * maxH / bm.getHeight()));
                Bitmap s2 = Bitmap.createScaledBitmap(bm, w2, maxH, true);
                if (s2 != bm) bm.recycle();
                bm = s2;
            }
            return bm;
        } catch (Throwable t) {
            return null;
        }
    }

    static ZipEntry findEntry(ZipFile zip, Map<String, String> entryNames, String path) {
        if (path == null) return null;
        String actual = entryNames.get(path.toLowerCase(Locale.US));
        if (actual == null) actual = path;
        ZipEntry e = zip.getEntry(actual);
        if (e == null) e = zip.getEntry(path);
        return e;
    }

    static byte[] readAll(InputStream is) throws Exception {
        if (is == null) return null;
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
        is.close();
        return bo.toByteArray();
    }

    static byte[] readFile(File f) throws Exception {
        FileInputStream in = new FileInputStream(f);
        try {
            return readAll(in);
        } finally {
            try { in.close(); } catch (Exception e) { /* ignore */ }
        }
    }
}

/** EPUB：ZIP 内 container.xml → OPF（manifest/spine）→ NCX / Nav 目录 → 各章 XHTML 文本 + 插图 */
final class EpubContent extends BookContent {
    private ZipFile zip;
    private final Map<String, String> entryNames = new HashMap<String, String>();
    private final List<Item> items = new ArrayList<Item>();
    private final Map<String, String> tocTitles = new HashMap<String, String>();
    private String[] titles;
    private int[] lengths;
    private int[] starts;

    private static final class Item {
        String path;
        String rawHtml;
        int len;
    }

    private static final class MItem {
        String href;
        String mediaType;
        String properties;

        MItem(String href, String mediaType, String properties) {
            this.href = href;
            this.mediaType = mediaType;
            this.properties = properties;
        }
    }

    static EpubContent open(File f) throws Exception {
        EpubContent b = new EpubContent();
        b.zip = new ZipFile(f);
        java.util.Enumeration<? extends ZipEntry> en = b.zip.entries();
        while (en.hasMoreElements()) {
            ZipEntry e = en.nextElement();
            if (!e.isDirectory()) b.entryNames.put(e.getName().toLowerCase(Locale.US), e.getName());
        }
        // 1. container.xml → OPF 路径
        String opfPath = null;
        ZipEntry ce = findEntry(b.zip, b.entryNames, "META-INF/container.xml");
        if (ce != null) {
            String xml = new String(readAll(b.zip.getInputStream(ce)), "UTF-8");
            Matcher m = Pattern.compile("full-path\\s*=\\s*\"([^\"]+)\"").matcher(xml);
            if (m.find()) opfPath = resolvePath("", m.group(1));
        }
        if (opfPath == null) throw new Exception("不是有效的 EPUB（缺少 OPF 描述）");

        // 2. 解析 OPF
        Map<String, MItem> manifest = new HashMap<String, MItem>();
        List<String> spineIds = new ArrayList<String>();
        String bookTitle = "";
        String ncxId = null;
        String navPath = null;
        ZipEntry oe = findEntry(b.zip, b.entryNames, opfPath);
        if (oe == null) throw new Exception("EPUB 缺少 OPF 文件");
        InputStream oin = b.zip.getInputStream(oe);
        try {
            XmlPullParser p = Xml.newPullParser();
            p.setInput(oin, "UTF-8");
            int ev = p.getEventType();
            while (ev != XmlPullParser.END_DOCUMENT) {
                if (ev == XmlPullParser.START_TAG) {
                    String tag = local(p.getName());
                    if (tag.equals("item")) {
                        String id = p.getAttributeValue(null, "id");
                        String href = p.getAttributeValue(null, "href");
                        String mt = p.getAttributeValue(null, "media-type");
                        String props = p.getAttributeValue(null, "properties");
                        if (id != null && href != null) {
                            manifest.put(id, new MItem(href, mt == null ? "" : mt, props == null ? "" : props));
                        }
                        if (props != null && props.indexOf("nav") >= 0 && href != null) {
                            navPath = resolvePath(opfPath, href);
                        }
                    } else if (tag.equals("itemref")) {
                        String idref = p.getAttributeValue(null, "idref");
                        if (idref != null) spineIds.add(idref);
                    } else if (tag.equals("spine")) {
                        ncxId = p.getAttributeValue(null, "toc");
                    } else if (tag.equals("title") && bookTitle.length() == 0) {
                        String tx = p.nextText();
                        if (tx != null) bookTitle = tx.trim();
                    }
                }
                ev = p.next();
            }
        } finally {
            try { oin.close(); } catch (Exception e) { /* ignore */ }
        }
        b.title = bookTitle;

        // 3. 目录标题（NCX 优先，其次 EPUB3 nav 文档）
        if (ncxId != null && manifest.containsKey(ncxId)) {
            MItem ncx = manifest.get(ncxId);
            String ncxPath = resolvePath(opfPath, ncx.href);
            b.parseNcx(ncxPath);
        } else {
            for (Map.Entry<String, MItem> e : manifest.entrySet()) {
                MItem mi = e.getValue();
                if (mi.mediaType.indexOf("dtbncx") >= 0) {
                    b.parseNcx(resolvePath(opfPath, mi.href));
                    break;
                }
            }
        }
        if (b.tocTitles.isEmpty() && navPath != null) b.parseNav(navPath);

        // 4. spine → 章节列表
        for (int k = 0; k < spineIds.size(); k++) {
            MItem mi = manifest.get(spineIds.get(k));
            if (mi == null) continue;
            String path = resolvePath(opfPath, mi.href);
            if (path == null) continue;
            String actual = b.entryNames.get(path.toLowerCase(Locale.US));
            if (actual == null) actual = path;
            ZipEntry ze = b.zip.getEntry(actual);
            if (ze == null) continue;
            Item it = new Item();
            it.path = actual;
            String lm = mi.mediaType.toLowerCase(Locale.US);
            String lp = actual.toLowerCase(Locale.US);
            boolean isHtml = lm.indexOf("html") >= 0 || lm.indexOf("xhtml") >= 0
                    || lp.endsWith(".xhtml") || lp.endsWith(".html") || lp.endsWith(".htm");
            boolean isImage = lm.startsWith("image/") || lp.endsWith(".jpg") || lp.endsWith(".jpeg")
                    || lp.endsWith(".png") || lp.endsWith(".gif") || lp.endsWith(".webp") || lp.endsWith(".bmp");
            if (isHtml) {
                byte[] raw = readAll(b.zip.getInputStream(ze));
                String enc = sniffCharset(raw);
                it.rawHtml = decodeBytes(raw, enc);
            } else if (isImage) {
                it.rawHtml = null;
            } else {
                continue; // 跳过 css / 字体等
            }
            b.items.add(it);
        }
        if (b.items.isEmpty()) throw new Exception("EPUB 里没有可读章节");

        // 5. 标题、长度、起始偏移（算长度这一步会把每章正文过一遍，只算字符）
        int count = b.items.size();
        b.titles = new String[count];
        b.lengths = new int[count];
        b.starts = new int[count];
        int acc = 0;
        for (int k = 0; k < count; k++) {
            Item it = b.items.get(k);
            String tt = b.tocTitles.get(it.path);
            if (tt != null && tt.length() > 0) {
                b.titles[k] = tt;
            } else {
                String heading = "";
                if (it.rawHtml != null) {
                    Matcher m = Pattern.compile("(?is)<h[1-3][^>]*>(.*?)</h[1-3]>").matcher(it.rawHtml);
                    if (m.find()) heading = cleanText(m.group(1));
                }
                b.titles[k] = heading.length() > 0 ? heading : ("第" + (k + 1) + "章");
            }
            int len;
            if (it.rawHtml != null) {
                len = buildHtml(it.rawHtml, it.path, b.zip, b.entryNames, 0, 0, null, false, null).length();
            } else {
                len = 1;
            }
            if (len < 0) len = 0;
            b.lengths[k] = len;
            b.starts[k] = acc;
            acc += len;
        }
        return b;
    }

    private static String sniffCharset(byte[] raw) {
        if (raw == null) return null;
        int limit = Math.min(raw.length, 600);
        String head = new String(raw, 0, limit);
        Matcher m = Pattern.compile("(?i)encoding\\s*=\\s*\"([^\"]+)\"").matcher(head);
        if (m.find()) return m.group(1).trim();
        m = Pattern.compile("(?i)charset\\s*=\\s*\"?([A-Za-z0-9_\\-]+)").matcher(head);
        if (m.find()) return m.group(1).trim();
        return null;
    }

    private void parseNcx(String ncxPath) {
        if (ncxPath == null) return;
        try {
            ZipEntry e = findEntry(zip, entryNames, ncxPath);
            if (e == null) return;
            InputStream in = zip.getInputStream(e);
            XmlPullParser p = Xml.newPullParser();
            p.setInput(in, "UTF-8");
            String pending = null;
            int ev = p.getEventType();
            while (ev != XmlPullParser.END_DOCUMENT) {
                if (ev == XmlPullParser.START_TAG) {
                    String tag = local(p.getName());
                    if (tag.equals("text") && pending == null) {
                        try {
                            String tx = p.nextText();
                            if (tx != null) pending = tx.trim();
                        } catch (Exception ex) {
                            pending = null;
                        }
                    } else if (tag.equals("content")) {
                        String src = p.getAttributeValue(null, "src");
                        if (src != null && pending != null && pending.length() > 0) {
                            String path = resolvePath(ncxPath, src);
                            if (path != null) {
                                String actual = entryNames.get(path.toLowerCase(Locale.US));
                                tocTitles.put(actual != null ? actual : path, pending);
                            }
                        }
                        pending = null;
                    }
                }
                ev = p.next();
            }
            try { in.close(); } catch (Exception ex) { /* ignore */ }
        } catch (Exception ex) {
            /* 目录解析失败不影响正文 */
        }
    }

    private void parseNav(String navPath) {
        try {
            ZipEntry e = findEntry(zip, entryNames, navPath);
            if (e == null) return;
            String html = new String(readAll(zip.getInputStream(e)), "UTF-8");
            Matcher m = Pattern.compile("(?is)<a[^>]*href\\s*=\\s*\"([^\"]+)\"[^>]*>(.*?)</a>").matcher(html);
            while (m.find()) {
                String title = cleanText(m.group(2));
                if (title.length() == 0) continue;
                String path = resolvePath(navPath, m.group(1));
                if (path == null) continue;
                String actual = entryNames.get(path.toLowerCase(Locale.US));
                String key = actual != null ? actual : path;
                if (!tocTitles.containsKey(key)) tocTitles.put(key, title);
            }
        } catch (Exception ex) {
            /* ignore */
        }
    }

    int chapterCount() {
        return items.size();
    }

    String chapterTitle(int i) {
        return titles[i];
    }

    int chapterStart(int i) {
        return starts[i];
    }

    int chapterLength(int i) {
        return lengths[i];
    }

    int totalChars() {
        if (lengths.length == 0) return 0;
        return starts[lengths.length - 1] + lengths[lengths.length - 1];
    }

    CharSequence chapterBody(int i, int contentWidth, int maxHeight, Context ctx, List<Bitmap> outBitmaps) {
        Item it = items.get(i);
        if (it.rawHtml != null) {
            return buildHtml(it.rawHtml, it.path, zip, entryNames, contentWidth, maxHeight, ctx, true, outBitmaps);
        }
        HtmlBuilder b = new HtmlBuilder();
        Bitmap bm = decodeZipImage(zip, entryNames, it.path, contentWidth, maxHeight);
        if (bm != null) {
            BitmapDrawable d = new BitmapDrawable(ctx.getResources(), bm);
            b.image(d, bm.getWidth(), bm.getHeight());
            if (outBitmaps != null) outBitmaps.add(bm);
        } else {
            b.image(new ColorDrawable(0x00000000), 0, 0);
        }
        return b.sb;
    }

    void close() {
        try {
            if (zip != null) zip.close();
        } catch (Exception e) {
            /* ignore */
        }
    }
}

/** TXT：自动识别 UTF-8 / UTF-16 / GB18030，按「第X章/节/回」切章，切不出来就按 ~3500 字分节 */
final class TxtContent extends BookContent {
    private String[] titles;
    private String[] bodies;
    private int[] starts;
    private int[] lengths;

    static TxtContent open(File f) throws Exception {
        TxtContent t = new TxtContent();
        byte[] raw = readFile(f);
        String text = decodeBytes(raw, null);
        text = text.replace("\r\n", "\n").replace('\r', '\n');
        // 去掉常见 BOM 残留
        if (text.length() > 0 && text.charAt(0) == '\uFEFF') text = text.substring(1);

        Pattern pat = Pattern.compile("(?m)^[ \\t\\u3000]*(第[0-9０-９零〇一二两三四五六七八九十百千万]+[章节回卷集部篇][^\\n]{0,30})[ \\t\\u3000]*$");
        Matcher m = pat.matcher(text);
        List<Integer> pos = new ArrayList<Integer>();
        List<String> head = new ArrayList<String>();
        while (m.find()) {
            pos.add(m.start());
            head.add(m.group(1).trim());
        }
        List<String> tt = new ArrayList<String>();
        List<String> bb = new ArrayList<String>();
        if (pos.size() >= 2) {
            if (pos.get(0) > 0) {
                String pre = text.substring(0, pos.get(0)).trim();
                if (pre.length() > 0) {
                    tt.add("前言");
                    bb.add(pre);
                }
            }
            for (int i = 0; i < pos.size(); i++) {
                int s = pos.get(i);
                int e = i + 1 < pos.size() ? pos.get(i + 1) : text.length();
                tt.add(head.get(i));
                bb.add(text.substring(s, e).trim());
            }
        } else {
            // 没有章节标记：按段落边界每 ~3500 字切一节
            int chunk = 3500;
            int s = 0;
            int idx = 1;
            while (s < text.length()) {
                int e = Math.min(text.length(), s + chunk);
                if (e < text.length()) {
                    int nl = text.lastIndexOf('\n', e);
                    if (nl > s + 500) e = nl;
                }
                String part = text.substring(s, e).trim();
                if (part.length() > 0) {
                    tt.add("第 " + idx + " 节");
                    bb.add(part);
                    idx++;
                }
                s = e;
            }
        }
        int n = tt.size();
        if (n == 0) throw new Exception("文件内容为空");
        t.titles = new String[n];
        t.bodies = new String[n];
        t.starts = new int[n];
        t.lengths = new int[n];
        int acc = 0;
        for (int i = 0; i < n; i++) {
            String body = indentParagraphs(bb.get(i));
            t.titles[i] = tt.get(i);
            t.bodies[i] = body;
            t.starts[i] = acc;
            t.lengths[i] = body.length();
            acc += body.length();
        }
        return t;
    }

    private static String indentParagraphs(String s) {
        String[] lines = s.split("\n", -1);
        StringBuilder sb = new StringBuilder(s.length() + 64);
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i].trim();
            while (line.length() > 0 && (line.charAt(0) == '\u3000' || line.charAt(0) == ' ')) {
                line = line.substring(1);
            }
            if (line.length() == 0) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append('\u3000').append('\u3000').append(line);
        }
        return sb.toString();
    }

    int chapterCount() {
        return titles.length;
    }

    String chapterTitle(int i) {
        return titles[i];
    }

    int chapterStart(int i) {
        return starts[i];
    }

    int chapterLength(int i) {
        return lengths[i];
    }

    int totalChars() {
        if (lengths.length == 0) return 0;
        return starts[lengths.length - 1] + lengths[lengths.length - 1];
    }

    CharSequence chapterBody(int i, int contentWidth, int maxHeight, Context ctx, List<Bitmap> outBitmaps) {
        return bodies[i];
    }
}
