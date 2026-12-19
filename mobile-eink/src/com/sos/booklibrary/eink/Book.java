package com.sos.booklibrary.eink;

import org.json.JSONObject;

import java.util.Locale;

/** 书目录里的一本书（字段对齐服务端 /api/books 返回的 JSON）。 */
final class Book {
    String id = "";
    String type = "";
    String title = "";
    String author = "";
    String publisher = "";
    String filename = "";
    String coverUrl = "";
    String status = "";
    String summary = "";
    String isbn = "";
    String series = "";
    long filesize = 0;
    double progress = 0;
    String progressAt = "";
    String progressLocation = "";

    static Book from(JSONObject o) {
        Book b = new Book();
        if (o == null) return b;
        b.id = Util.str(o, "id");
        b.type = Util.str(o, "type");
        b.title = Util.str(o, "title");
        b.author = Util.str(o, "author");
        b.publisher = Util.str(o, "publisher");
        b.filename = Util.str(o, "filename");
        b.coverUrl = Util.str(o, "cover_url");
        b.status = Util.str(o, "status");
        b.summary = Util.str(o, "summary");
        b.isbn = Util.str(o, "isbn");
        b.series = Util.str(o, "series");
        b.filesize = o.optLong("filesize", 0);
        double p = o.optDouble("progress", 0);
        b.progress = Double.isNaN(p) ? 0 : Math.max(0, Math.min(100, p));
        b.progressAt = Util.str(o, "progress_at");
        b.progressLocation = Util.str(o, "progress_location");
        if (b.title.length() == 0) b.title = b.filename;
        return b;
    }

    String ext() {
        int i = filename.lastIndexOf('.');
        return i >= 0 ? filename.substring(i + 1).toLowerCase(Locale.US) : "";
    }
}
