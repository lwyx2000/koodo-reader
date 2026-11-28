#!/usr/bin/env python3
"""Book library API: ebooks + physical books, offline-first sync, ISBN lookup.

Standard library only. Data and ebook files live in DATA_DIR (host bind mount).
"""
import json
import mimetypes
import os
import re
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DATA_DIR = os.environ.get("DATA_DIR", "/data")
# Metadata (SQLite + covers) is kept out of DATA_DIR so a file-listing reader
# (e.g. Koodo) sharing the same ebook folder won't mistake library.db/covers for books.
META_DIR = os.environ.get("META_DIR", DATA_DIR)
COVER_DIR = os.path.join(META_DIR, "covers")
os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(META_DIR, exist_ok=True)
os.makedirs(COVER_DIR, exist_ok=True)

DB_PATH = os.path.join(META_DIR, "library.db")
DB_LOCK = threading.Lock()
db = sqlite3.connect(DB_PATH, check_same_thread=False)
db.row_factory = sqlite3.Row
db.execute("PRAGMA journal_mode=WAL")
db.execute("PRAGMA synchronous=NORMAL")
db.executescript(
    """
    CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK(type IN ('ebook','physical')),
        title TEXT NOT NULL,
        author TEXT,
        publisher TEXT,
        isbn TEXT,
        year INTEGER,
        pages INTEGER,
        cover_url TEXT,
        summary TEXT,
        filename TEXT,
        filesize INTEGER,
        status TEXT,
        tags TEXT,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_books_type ON books(type, deleted);
    CREATE INDEX IF NOT EXISTS idx_books_updated ON books(updated_at);
    CREATE TABLE IF NOT EXISTS isbn_cache (
        isbn TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        fetched_at TEXT NOT NULL
    );
    """
)
db.commit()

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36"


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def row_to_book(row):
    if row is None:
        return None
    d = dict(row)
    d["deleted"] = bool(d["deleted"])
    try:
        d["tags"] = json.loads(d["tags"] or "[]")
    except Exception:
        d["tags"] = []
    return d


def fetch_text(url, timeout=12, referer=None):
    headers = {"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9"}
    if referer:
        headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def clean_isbn(value):
    v = re.sub(r"[^0-9Xx]", "", str(value or ""))
    return v.upper()


def lookup_public_isbn(isbn):
    """GitHub 开源项目 conanxin/book-id-search 的公开检索接口，免费无 key。只接受精确 ISBN 命中。"""
    url = "https://books.conanxin.com/api/search?q=" + urllib.parse.quote(isbn)
    data = json.loads(fetch_text(url, timeout=10).decode("utf-8", "ignore"))
    for item in data.get("items", []):
        match = item.get("match") or {}
        if str(item.get("isbn") or "") == isbn and match.get("type") == "exact_isbn":
            return {
                "title": item.get("title"),
                "author": item.get("author"),
                "publisher": item.get("publisher"),
                "year": item.get("year"),
                "pages": item.get("pages"),
                "isbn": isbn,
                "summary": None,
                "cover_url": None,
                "source": "book-id-search",
            }
    return None


def lookup_douban(isbn):
    """豆瓣 ISBN 页面兜底，解析 JSON-LD / og meta / #info。接口非官方，失败时返回 None。"""
    html = fetch_text("https://book.douban.com/isbn/" + isbn, timeout=12).decode("utf-8", "ignore")
    result = {"isbn": isbn, "source": "douban"}

    m = re.search(r'property="og:title"\s+content="([^"]+)"', html)
    result["title"] = m.group(1).strip() if m else None

    m = re.search(r'<script type="application/ld\+json">(.*?)</script>', html, re.S)
    if m:
        try:
            obj = json.loads(m.group(1))
            authors = obj.get("author") or []
            if isinstance(authors, list):
                names = [a.get("name") for a in authors if isinstance(a, dict) and a.get("name")]
                result["author"] = "、".join(names) or None
        except Exception:
            pass

    info = re.search(r'<div id="info"(.*?)</div>', html, re.S)
    if info:
        s = info.group(1)
        patterns = {
            "publisher": r'<span class="pl">出版社:</span>\s*<a[^>]*>([^<]+)',
            "pubdate": r'<span class="pl">出版时间:</span>\s*([^<]+)',
            "pages": r'<span class="pl">页数:</span>\s*([0-9]+)',
        }
        for key, pat in patterns.items():
            mm = re.search(pat, s)
            if mm:
                val = re.sub(r"\s+", " ", mm.group(1)).strip()
                if key == "pubdate":
                    ym = re.search(r"(19|20)\d{2}", val)
                    result["year"] = int(ym.group(0)) if ym else None
                elif key == "pages":
                    result["pages"] = int(val)
                else:
                    result[key] = val

    m = re.search(r'property="og:description"\s+content="([^"]+)"', html)
    result["summary"] = m.group(1).strip() if m else None

    m = re.search(r'property="og:image"\s+content="([^"]+)"', html)
    if m and "book-default" not in m.group(1):
        cover_remote = m.group(1)
        try:
            raw = fetch_text(cover_remote, timeout=10, referer="https://book.douban.com/")
            cover_name = isbn + ".jpg"
            with open(os.path.join(COVER_DIR, cover_name), "wb") as f:
                f.write(raw)
            result["cover_url"] = "/api/covers/" + cover_name
        except Exception:
            result["cover_url"] = None
    return result


def get_isbn_meta(isbn):
    isbn = clean_isbn(isbn)
    if len(isbn) not in (10, 13):
        return {"error": "invalid isbn"}
    with DB_LOCK:
        row = db.execute("SELECT data FROM isbn_cache WHERE isbn=?", (isbn,)).fetchone()
    if row:
        d = json.loads(row["data"])
        d["cached"] = True
        return d

    meta = None
    errors = []
    for fn in (lookup_public_isbn, lookup_douban):
        try:
            meta = fn(isbn)
            if meta and meta.get("title"):
                break
        except Exception as e:
            errors.append(str(e))
            meta = None
    if not meta:
        return {"error": "not found", "isbn": isbn, "detail": "; ".join(errors)[:300]}

    meta["isbn"] = isbn
    meta["fetched_at"] = now_iso()
    meta["cached"] = False
    with DB_LOCK:
        db.execute(
            "INSERT OR REPLACE INTO isbn_cache(isbn,data,fetched_at) VALUES(?,?,?)",
            (isbn, json.dumps(meta, ensure_ascii=False), meta["fetched_at"]),
        )
        db.commit()
    return meta


def safe_path(filename):
    name = urllib.parse.unquote(filename)
    name = os.path.basename(name.replace("\\", "/"))
    if not name or name in (".", ".."):
        return None
    return os.path.join(DATA_DIR, name)


def send_json(handler, code, obj):
    body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


class Handler(BaseHTTPRequestHandler):
    server_version = "BookLibrary/1.0"

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args), flush=True)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.end_headers()

    def read_json(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path == "/api/health":
            return send_json(self, 200, {"ok": True, "time": now_iso()})

        if path == "/api/books":
            book_type = (query.get("type") or ["all"])[0]
            since = (query.get("since") or [""])[0]
            where, args = ["deleted=0"], []
            if book_type in ("ebook", "physical"):
                where.append("type=?")
                args.append(book_type)
            if since:
                where.append("updated_at>?")
                args.append(since)
            sql = "SELECT * FROM books WHERE " + " AND ".join(where) + " ORDER BY updated_at DESC"
            with DB_LOCK:
                rows = db.execute(sql, args).fetchall()
            return send_json(self, 200, {"books": [row_to_book(r) for r in rows], "serverTime": now_iso()})

        if path.startswith("/api/isbn/"):
            return send_json(self, 200, get_isbn_meta(path[len("/api/isbn/"):]))

        if path.startswith("/api/covers/"):
            name = os.path.basename(urllib.parse.unquote(path[len("/api/covers/"):]))
            fp = os.path.join(COVER_DIR, name)
            return self.send_file(fp, download=False)

        if path.startswith("/api/files/"):
            fp = safe_path(path[len("/api/files/"):])
            if not fp:
                return send_json(self, 400, {"error": "bad filename"})
            return self.send_file(fp, download="download" in query)

        if path == "/":
            return send_json(self, 200, {"name": "book-library-api", "docs": ["/api/health", "/api/books", "/api/isbn/{isbn}", "/api/files/{filename}"]})

        return send_json(self, 404, {"error": "not found"})

    def send_file(self, fp, download=False):
        if not os.path.isfile(fp):
            return send_json(self, 404, {"error": "file not found"})
        size = os.path.getsize(fp)
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if fp.endswith(".mjs"):
            ctype = "application/javascript"
        start, end = 0, size - 1
        status = 200
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", "bytes */%d" % size)
                    self.end_headers()
                    return
                status = 206
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        if download:
            name = urllib.parse.quote(os.path.basename(fp))
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + name)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        with open(fp, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(65536, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/books" or path == "/api/sync":
            body = self.read_json()
            changes = body.get("changes") if path == "/api/sync" else [{"op": "upsert", "book": body}]
            if not isinstance(changes, list):
                return send_json(self, 400, {"error": "changes must be a list"})
            applied = []
            with DB_LOCK:
                for ch in changes:
                    op = ch.get("op") or "upsert"
                    b = ch.get("book") or {}
                    bid = b.get("id") or str(uuid.uuid4())
                    ts = b.get("updated_at") or now_iso()
                    existing = db.execute("SELECT updated_at FROM books WHERE id=?", (bid,)).fetchone()
                    if op == "delete":
                        if not existing:
                            db.execute(
                                "INSERT INTO books(id,type,title,created_at,updated_at,deleted) VALUES(?,?,?,?,?,1)",
                                (bid, b.get("type") or "ebook", b.get("title") or "(deleted)", ts, ts),
                            )
                        else:
                            db.execute("UPDATE books SET deleted=1,updated_at=? WHERE id=?", (ts, bid))
                        applied.append(bid)
                        continue
                    if existing and existing["updated_at"] and existing["updated_at"] > ts:
                        continue  # 服务端更新，忽略旧客户端
                    tags = b.get("tags") or []
                    fields = {
                        "type": b.get("type") if b.get("type") in ("ebook", "physical") else "ebook",
                        "title": b.get("title") or "未命名",
                        "author": b.get("author"),
                        "publisher": b.get("publisher"),
                        "isbn": clean_isbn(b.get("isbn")) if b.get("isbn") else None,
                        "year": b.get("year"),
                        "pages": b.get("pages"),
                        "cover_url": b.get("cover_url"),
                        "summary": b.get("summary"),
                        "filename": b.get("filename"),
                        "filesize": b.get("filesize"),
                        "status": b.get("status"),
                        "tags": json.dumps(tags, ensure_ascii=False),
                        "note": b.get("note"),
                        "updated_at": ts,
                        "deleted": 0,
                    }
                    cols = ",".join(fields.keys())
                    marks = ",".join("?" for _ in fields)
                    vals = list(fields.values())
                    if existing:
                        sets = ",".join(k + "=?" for k in fields)
                        db.execute("UPDATE books SET " + sets + " WHERE id=?", vals + [bid])
                    else:
                        db.execute(
                            "INSERT INTO books(id," + cols + ",created_at) VALUES(?," + marks + ",?)",
                            [bid] + vals + [ts],
                        )
                    applied.append(bid)
                db.commit()
            since = (body.get("since") or "") if path == "/api/sync" else ""
            where, args = (["updated_at>?"], [since]) if since else (["1=1"], [])
            with DB_LOCK:
                rows = db.execute("SELECT * FROM books WHERE " + " AND ".join(where) + " ORDER BY updated_at", args).fetchall()
            return send_json(self, 200, {"applied": applied, "books": [row_to_book(r) for r in rows], "serverTime": now_iso()})

        if path.startswith("/api/upload/"):
            name = os.path.basename(urllib.parse.unquote(path[len("/api/upload/"):]))
            if not name or name in (".", ".."):
                return send_json(self, 400, {"error": "bad filename"})
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > 500 * 1024 * 1024:
                return send_json(self, 413, {"error": "file too large"})
            fp = os.path.join(DATA_DIR, name)
            received = 0
            with open(fp, "wb") as f:
                while received < n:
                    chunk = self.rfile.read(min(65536, n - received))
                    if not chunk:
                        break
                    f.write(chunk)
                    received += len(chunk)
            return send_json(self, 200, {"filename": name, "size": received})

        return send_json(self, 404, {"error": "not found"})

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.startswith("/api/books/"):
            bid = parsed.path[len("/api/books/"):]
            ts = now_iso()
            with DB_LOCK:
                db.execute("UPDATE books SET deleted=1,updated_at=? WHERE id=?", (ts, bid))
                db.commit()
            return send_json(self, 200, {"id": bid, "deleted": True, "updated_at": ts})
        return send_json(self, 404, {"error": "not found"})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8102"))
    print("Book library API listening on %d, DATA_DIR=%s" % (port, DATA_DIR), flush=True)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
