#!/usr/bin/env python3
"""Book library API: ebooks + physical books, offline-first sync, ISBN lookup.

Standard library only. Data and ebook files live in DATA_DIR (host bind mount).
"""
import hashlib
import html
import json
import mimetypes
import os
import posixpath
import re
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
import uuid
import zipfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from string import Template
from xml.etree import ElementTree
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


def _mount_host_path(path):
    """容器内路径 → 宿主机真实路径。

    bind mount 在 /proc/self/mountinfo 里长这样：
        1234 1200 0:50 /mnt/mydatac/ebook /data rw,...
    第 4 段是宿主机路径（root），第 5 段是容器内挂载点。取最长匹配的前缀，
    再把剩余部分拼回去；不是挂载点（root 为 /）就返回 None。
    """
    try:
        real = os.path.abspath(path)
        with open("/proc/self/mountinfo", "r", encoding="utf-8", errors="replace") as fp:
            lines = fp.readlines()
    except OSError:
        return None
    best = None
    for line in lines:
        parts = line.split()
        if len(parts) < 5:
            continue
        root, mount_point = parts[3], parts[4]
        if real == mount_point or real.startswith(mount_point.rstrip("/") + "/"):
            if best is None or len(mount_point) > len(best[1]):
                best = (root, mount_point)
    if not best:
        return None
    root, mount_point = best
    if root in ("", "/"):
        return None
    rest = real[len(mount_point):].lstrip("/")
    return os.path.join(root.rstrip("/"), rest) if rest else root


def host_path(base_dir, env_key, rel=""):
    """展示给用户的服务端路径。

    优先级：compose 里显式声明的宿主机目录（最可靠）>
    bind mount 反查（root 有时只是设备内相对路径，仅作兜底）> 容器内绝对路径。
    """
    root = os.environ.get(env_key) or _mount_host_path(base_dir) or os.path.abspath(base_dir)
    return os.path.join(root, rel) if rel else root
APK_DIR = os.environ.get("APK_DIR", os.path.join(META_DIR, "apk"))
APK_FILENAME = "book-library-debug.apk"
APP_VERSION_FILE = os.path.join(APK_DIR, "version.json")
os.makedirs(APK_DIR, exist_ok=True)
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
    CREATE TABLE IF NOT EXISTS progress (
        book_id TEXT PRIMARY KEY,
        percentage REAL NOT NULL DEFAULT 0,
        location TEXT,
        updated_at TEXT NOT NULL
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


def active_books():
    with DB_LOCK:
        rows = db.execute("SELECT * FROM books WHERE deleted=0").fetchall()
    return [row_to_book(r) for r in rows]


def find_duplicate(isbn=None, filename=None, filesize=None, title=None,
                   author=None, book_type=None):
    """找书库里已经有的同一本书。

    判定顺序（命中即返回）：ISBN > 文件名 > 书名+文件大小 > 书名+作者（实体书）。
    只匹配未删除的记录；返回原始行，调用方自己转 dict。
    """
    isbn = clean_isbn(isbn) if isbn else ""
    title = (title or "").strip()
    author = (author or "").strip()
    try:
        filesize = int(filesize) if filesize not in (None, "") else None
    except (TypeError, ValueError):
        filesize = None
    sql = "SELECT * FROM books WHERE deleted=0 AND "
    with DB_LOCK:
        if isbn:
            row = db.execute(sql + "isbn=? LIMIT 1", (isbn,)).fetchone()
            if row:
                return row
        if filename:
            row = db.execute(sql + "filename=? LIMIT 1", (filename,)).fetchone()
            if row:
                return row
        if title and filesize:
            row = db.execute(
                sql + "lower(trim(title))=lower(trim(?)) AND filesize=? LIMIT 1",
                (title, filesize),
            ).fetchone()
            if row:
                return row
        if title and book_type == "physical":
            extra, args = "", [title]
            if author:
                extra = " AND lower(trim(coalesce(author,'')))=lower(trim(?))"
                args.append(author)
            row = db.execute(
                sql + "type='physical' AND lower(trim(title))=lower(trim(?))" + extra + " LIMIT 1",
                args,
            ).fetchone()
            if row:
                return row
    return None


def apply_changes(changes):
    """把一批 upsert / delete 落到 books 表，返回成功应用的 id 列表。"""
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
    return applied


def attach_progress(books):
    """把阅读进度并到书目上（progress 0-100 / progress_at / progress_location）。

    进度单独一张表，因为它是高频写入的，混进 books 会让 updated_at 一直变，
    导致同步时把书目标记成「有更新」并反复推送。
    """
    if not books:
        return books
    ids = [b["id"] for b in books]
    result = {}
    with DB_LOCK:
        for i in range(0, len(ids), 400):
            chunk = ids[i:i + 400]
            marks = ",".join("?" for _ in chunk)
            rows = db.execute(
                "SELECT book_id,percentage,location,updated_at FROM progress WHERE book_id IN (" + marks + ")",
                chunk,
            ).fetchall()
            for row in rows:
                result[row["book_id"]] = dict(row)
    for book in books:
        p = result.get(book["id"])
        book["progress"] = round(float(p["percentage"]), 2) if p else 0
        book["progress_at"] = p["updated_at"] if p else None
        book["progress_location"] = p["location"] if p else None
    return books


def compute_stats(books):
    now = datetime.now(timezone.utc)
    cutoff30 = (now - timedelta(days=30)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    cutoff7 = (now - timedelta(days=7)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    by_type = Counter()
    by_status = Counter()
    by_tag = Counter()
    by_month = Counter()
    total_size = 0
    ebook_size = 0
    ebook_with_file = 0
    with_isbn = 0
    with_cover = 0
    recent7 = 0
    recent30 = 0
    in_progress = 0
    finished = 0

    for book in books:
        by_type[book.get("type") or "unknown"] += 1
        by_status[book.get("status") or "未标记"] += 1
        pct = float(book.get("progress") or 0)
        if pct > 0:
            if pct >= 99:
                finished += 1
            else:
                in_progress += 1
        for tag in book.get("tags") or []:
            tag = str(tag).strip()
            if tag:
                by_tag[tag] += 1
        created = book.get("created_at") or ""
        if created >= cutoff30:
            recent30 += 1
        if created >= cutoff7:
            recent7 += 1
        if len(created) >= 7:
            by_month[created[:7]] += 1
        size = int(book.get("filesize") or 0)
        total_size += size
        if book.get("type") == "ebook":
            ebook_size += size
            if book.get("filename"):
                ebook_with_file += 1
        if book.get("isbn"):
            with_isbn += 1
        if book.get("cover_url"):
            with_cover += 1

    monthly = []
    for offset in range(5, -1, -1):
        year = now.year
        month = now.month - offset
        while month <= 0:
            month += 12
            year -= 1
        key = "%04d-%02d" % (year, month)
        monthly.append({"month": key, "count": by_month.get(key, 0)})

    return {
        "total": len(books),
        "ebook": by_type.get("ebook", 0),
        "physical": by_type.get("physical", 0),
        "reading": by_status.get("在读", 0),
        "byType": {"ebook": by_type.get("ebook", 0), "physical": by_type.get("physical", 0)},
        "byStatus": dict(by_status.most_common()),
        "byTag": dict(by_tag.most_common(20)),
        "monthly": monthly,
        "recent7": recent7,
        "recent30": recent30,
        "totalBytes": total_size,
        "ebookBytes": ebook_size,
        "ebookWithFile": ebook_with_file,
        "withIsbn": with_isbn,
        "withCover": with_cover,
        "inProgress": in_progress,
        "finished": finished,
        "generatedAt": now_iso(),
    }


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_app_version():
    info = {"version": "1.0.0", "versionCode": 1, "filename": APK_FILENAME, "notes": []}
    try:
        with open(APP_VERSION_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            info.update(data)
    except Exception:
        pass
    filename = os.path.basename(str(info.get("filename") or APK_FILENAME))
    fp = os.path.join(APK_DIR, filename)
    if os.path.isfile(fp):
        st = os.stat(fp)
        info.update({
            "filename": filename,
            "available": True,
            "downloadUrl": "/download/" + urllib.parse.quote(filename),
            "size": st.st_size,
            "sha256": sha256_file(fp),
            "updatedAt": datetime.fromtimestamp(st.st_mtime, timezone.utc)
                .isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        })
    else:
        info.update({
            "filename": filename,
            "available": False,
            "downloadUrl": None,
            "size": 0,
            "sha256": None,
        })
    return info


def render_download_page(stats, info):
    e = html.escape
    notes = info.get("notes") or []
    if isinstance(notes, str):
        notes = [notes]
    notes_html = "".join("<li>%s</li>" % e(str(n)) for n in notes) or "<li>暂无更新说明</li>"
    if info.get("available"):
        link_html = '<a class="btn primary" href="%s" download>下载 APK · %s</a>' % (
            e(str(info.get("downloadUrl") or "")),
            e(str(info.get("version") or "")),
        )
        size_text = "%.1f MB" % ((int(info.get("size") or 0)) / 1024 / 1024)
    else:
        link_html = '<span class="btn disabled">APK 尚未上传</span>'
        size_text = "—"

    def stat_card(label, value):
        return '<div class="stat"><span>%s</span><b>%s</b></div>' % (e(label), e(str(value)))

    stats_html = "".join([
        stat_card("全部藏书", stats["total"]),
        stat_card("电子书", stats["ebook"]),
        stat_card("实体书", stats["physical"]),
        stat_card("在读", stats["reading"]),
        stat_card("近 30 天新增", stats["recent30"]),
        stat_card("电子书总容量", "%.1f MB" % (stats["ebookBytes"] / 1024 / 1024)),
    ])

    status_html = "".join(
        '<div class="line"><span>%s</span><b>%d</b></div>' % (e(str(name)), int(count))
        for name, count in list(stats["byStatus"].items())[:10]
    ) or '<div class="muted">暂无数据</div>'

    tag_html = "".join(
        '<span class="tag">%s · %d</span>' % (e(str(name)), int(count))
        for name, count in list(stats["byTag"].items())[:12]
    ) or '<span class="muted">暂无标签</span>'

    max_count = max([m["count"] for m in stats["monthly"]] or [0]) or 1
    month_html = "".join(
        '<div class="bar-row"><span>%s</span><div class="bar"><i style="width:%d%%"></i></div><b>%d</b></div>' % (
            e(m["month"]), int(m["count"] * 100 / max_count), m["count"]
        )
        for m in stats["monthly"]
    )

    return Template('''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>书籍管理库 · APK 下载</title>
<style>
:root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#1f2329;background:#f5f6f8}
*{box-sizing:border-box}body{margin:0;padding:24px 16px}.wrap{max-width:860px;margin:0 auto}
h1{font-size:24px;margin:0 0 6px}.sub{color:#667085;margin-bottom:20px}
.card{background:#fff;border:1px solid #e4e7ec;border-radius:14px;padding:18px;margin-bottom:16px;box-shadow:0 1px 2px rgba(16,24,40,.04)}
.btn{display:inline-block;border:1px solid #d0d5dd;border-radius:10px;padding:10px 16px;background:#fff;color:#344054;text-decoration:none;font-weight:600}.btn.primary{background:#2563eb;border-color:#2563eb;color:#fff}.btn.disabled{color:#98a2b3;background:#f2f4f7}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.stat{border:1px solid #e4e7ec;border-radius:12px;padding:14px}.stat span{display:block;color:#667085;font-size:12px}.stat b{display:block;font-size:24px;margin-top:6px}
.line{display:flex;justify-content:space-between;border-bottom:1px dashed #e4e7ec;padding:6px 0}.muted{color:#98a2b3;font-size:13px}.tag{display:inline-block;background:#eff6ff;color:#2563eb;border-radius:12px;padding:3px 9px;font-size:12px;margin:3px 5px 0 0}
.bar-row{display:grid;grid-template-columns:72px 1fr 34px;gap:8px;align-items:center;margin:6px 0;font-size:12px}.bar{height:9px;background:#eef1f5;border-radius:5px;overflow:hidden}.bar i{display:block;height:100%;background:#2563eb}ul{margin:8px 0 0;padding-left:20px;color:#475467}
@media(max-width:640px){.grid{grid-template-columns:repeat(2,1fr)}}
</style>
</head>
<body><div class="wrap">
<h1>书籍管理库</h1>
<div class="sub">局域网 APK 下载 · 藏书统计 · 更新时间 ${updated_at}</div>
<div class="card">
  <h2 style="margin:0 0 10px">Android 安装包</h2>
  <div class="sub">版本 ${version}（versionCode ${code}） · 大小 ${size}</div>
  <p>${link_html}</p>
  <ul>${notes_html}</ul>
  <p class="muted">安装时如系统提示，请允许「安装未知应用」权限。APK 内可在「设置」中检查更新。</p>
</div>
<div class="card">
  <h2 style="margin:0 0 12px">藏书概览</h2>
  <div class="grid">${stats_html}</div>
</div>
<div class="card">
  <h2 style="margin:0 0 10px">阅读状态</h2>${status_html}
</div>
<div class="card">
  <h2 style="margin:0 0 10px">标签分布</h2>${tag_html}
</div>
<div class="card">
  <h2 style="margin:0 0 10px">近 6 个月新增</h2>${month_html}
</div>
</div></body></html>''').substitute(
        updated_at=e(str(info.get("updatedAt") or stats["generatedAt"])),
        version=e(str(info.get("version") or "")),
        code=e(str(info.get("versionCode") or "")),
        size=e(size_text),
        link_html=link_html,
        notes_html=notes_html,
        stats_html=stats_html,
        status_html=status_html,
        tag_html=tag_html,
        month_html=month_html,
    )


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


# ---- EPUB 元数据与封面提取 -------------------------------------------------
# 只读文件本身，不联网。OPF 的命名空间各家写法不一，统一按 localname 匹配。

ENRICH_FIELDS = ("title", "author", "publisher", "isbn", "year")


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def extract_epub_meta(fp):
    """返回 (元数据 dict, 封面字节, 封面扩展名)，解析失败抛 ValueError。"""
    with zipfile.ZipFile(fp) as z:
        try:
            container = ElementTree.fromstring(z.read("META-INF/container.xml"))
        except (KeyError, ElementTree.ParseError):
            raise ValueError("不是有效的 EPUB：缺少 META-INF/container.xml")

        opf_path = None
        for el in container.iter():
            if _local(el.tag) == "rootfile" and el.get("full-path"):
                opf_path = el.get("full-path")
                break
        if not opf_path:
            raise ValueError("EPUB 缺少 OPF 路径")

        opf = ElementTree.fromstring(z.read(opf_path))
        base = os.path.dirname(opf_path)

        dc = {}
        for el in opf.iter():
            name = _local(el.tag).lower()
            if name in ("title", "creator", "publisher", "date", "identifier") and name not in dc:
                text = re.sub(r"\s+", " ", el.text or "").strip()
                if text:
                    dc[name] = text

        result = {
            "title": dc.get("title"),
            "author": dc.get("creator"),
            "publisher": dc.get("publisher"),
            "isbn": None,
            "year": None,
        }
        digits = re.sub(r"[^0-9Xx]", "", dc.get("identifier") or "")
        if len(digits) in (10, 13):
            result["isbn"] = digits.upper()
        year = re.search(r"(?:19|20)\d{2}", dc.get("date") or "")
        if year:
            result["year"] = int(year.group(0))

        # 封面：优先 properties="cover-image"，其次 <meta name="cover" content="id">
        items = {}
        cover_href = None
        for el in opf.iter():
            if _local(el.tag) != "item":
                continue
            items[el.get("id")] = el
            if not cover_href and "cover-image" in (el.get("properties") or ""):
                cover_href = el.get("href")
        if not cover_href:
            cover_id = None
            for el in opf.iter():
                if _local(el.tag) == "meta" and (el.get("name") or "").lower() == "cover":
                    cover_id = el.get("content")
                    break
            if cover_id and cover_id in items:
                cover_href = items[cover_id].get("href")

        cover_bytes = None
        cover_ext = None
        if cover_href:
            # zip 内部路径永远是 POSIX 风格，不能用 os.path.join（Windows 会给反斜杠）
            target = posixpath.normpath(
                posixpath.join(base.replace("\\", "/"), urllib.parse.unquote(cover_href))
            )
            try:
                cover_bytes = z.read(target)
                ext = os.path.splitext(target)[1].lower().lstrip(".")
                cover_ext = ext if ext in ("jpg", "jpeg", "png", "webp", "gif") else "jpg"
            except KeyError:
                cover_bytes = None
        return result, cover_bytes, cover_ext


def enrich_book(book_id):
    """用电子书文件自带的元数据补全书目，并把内嵌封面存到 COVER_DIR。

    只在字段为空时填充，不覆盖手工填写的内容。
    """
    with DB_LOCK:
        row = db.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone()
    if not row or row["deleted"]:
        return {"error": "book not found", "id": book_id}

    book = row_to_book(row)
    filename = book.get("filename")
    if not filename:
        return {"error": "这本书没有关联文件，无法读取封面与信息", "id": book_id}

    fp = safe_path(filename)
    if not fp or not os.path.isfile(fp):
        return {"error": "文件不存在：%s" % filename, "id": book_id}

    ext = os.path.splitext(filename)[1].lower()
    if ext != ".epub":
        return {
            "error": "目前只能从 EPUB 提取，%s 格式请手工填写" % (ext.lstrip(".").upper() or "该"),
            "id": book_id,
        }

    try:
        parsed, cover_bytes, cover_ext = extract_epub_meta(fp)
    except Exception as e:
        return {"error": "解析失败：%s" % e, "id": book_id}

    changes = {}
    updated = {}
    stem = os.path.splitext(filename)[0]
    for key in ENRICH_FIELDS:
        value = parsed.get(key)
        if not value:
            continue
        current = book.get(key)
        current_text = str(current).strip() if current not in (None, "") else ""
        # 标题如果只是从文件名抄来的占位符（如 1752564509550），允许换成文件里的真书名
        placeholder_title = key == "title" and (
            current_text == stem or re.fullmatch(r"[0-9\s._-]{6,}", current_text or "")
        )
        if current_text and not placeholder_title:
            continue  # 已有内容，不覆盖
        changes[key] = value
        updated[key] = value

    cover_url = book.get("cover_url")
    if cover_bytes:
        name = "%s.%s" % (re.sub(r"[^A-Za-z0-9_.-]", "_", book_id), cover_ext or "jpg")
        with open(os.path.join(COVER_DIR, name), "wb") as f:
            f.write(cover_bytes)
        cover_url = "/api/covers/" + name
        if cover_url != book.get("cover_url"):
            changes["cover_url"] = cover_url
            updated["cover_url"] = cover_url

    if not changes:
        return {
            "id": book_id,
            "updated": {},
            "cover_url": cover_url,
            "book": book,
            "message": "文件里的信息与现有记录一致，没有需要补的字段",
        }

    ts = now_iso()
    changes["updated_at"] = ts
    with DB_LOCK:
        sets = ",".join(k + "=?" for k in changes)
        db.execute("UPDATE books SET " + sets + " WHERE id=?", list(changes.values()) + [book_id])
        db.commit()
        row = db.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone()

    return {
        "id": book_id,
        "updated": updated,
        "cover_url": cover_url,
        "book": row_to_book(row),
    }



def is_missing_meta(book):
    """判断这本书是否值得跑一次「同步封面信息」。"""
    if not book.get("filename"):
        return False
    if not book.get("cover_url"):
        return True
    if not str(book.get("author") or "").strip():
        return True
    stem = os.path.splitext(str(book.get("filename")))[0]
    if str(book.get("title") or "").strip() == stem:
        return True
    return False


def enrich_many(mode="missing", limit=50):
    """批量从 EPUB 里补封面与元数据。

    只处理 epub（其它格式没有统一的元数据容器），默认跳过信息已经齐全的书。
    """
    limit = max(1, min(int(limit or 50), 200))
    with DB_LOCK:
        rows = db.execute(
            "SELECT * FROM books WHERE deleted=0 AND type='ebook' AND filename IS NOT NULL AND filename<>''"
        ).fetchall()
    books = [row_to_book(r) for r in rows]
    if mode != "force":
        books = [b for b in books if b.get("filename", "").lower().endswith(".epub")]
        books = [b for b in books if is_missing_meta(b)]
    else:
        books = [b for b in books if b.get("filename", "").lower().endswith(".epub")]

    items = []
    updated = unchanged = failed = 0
    for book in books[:limit]:
        res = enrich_book(book["id"])
        if res.get("error"):
            failed += 1
            items.append({"id": book["id"], "title": book.get("title"), "error": res["error"]})
            continue
        changed = res.get("updated") or {}
        if changed:
            updated += 1
            items.append({
                "id": book["id"],
                "title": (res.get("book") or {}).get("title") or book.get("title"),
                "updated": list(changed.keys()),
            })
        else:
            unchanged += 1
    return {
        "scanned": min(len(books), limit),
        "total": len(books),
        "remaining": max(0, len(books) - limit),
        "updated": updated,
        "unchanged": unchanged,
        "failed": failed,
        "items": items,
    }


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

        if path == "/api/stats":
            return send_json(self, 200, compute_stats(attach_progress(active_books())))

        if path == "/api/app/version":
            return send_json(self, 200, read_app_version())

        if path == "/api":
            return send_json(self, 200, {
                "name": "book-library-api",
                # App「我的」页要告诉用户书和数据到底放在宿主机的哪个目录。
                # 容器里看到的是 /data、/meta，这里换成宿主机 bind mount 的真实路径，
                # 用户 ssh 上去照着找得到文件。
                "storage": {
                    "dataDir": host_path(DATA_DIR, "DATA_DIR_HOST"),
                    "metaDir": host_path(META_DIR, "META_DIR_HOST"),
                    "db": host_path(META_DIR, "META_DIR_HOST", "library.db"),
                    "covers": host_path(META_DIR, "META_DIR_HOST", "covers"),
                    "apk": host_path(APK_DIR, "APK_DIR_HOST"),
                    "onHost": bool(
                        os.environ.get("DATA_DIR_HOST")
                        or os.environ.get("META_DIR_HOST")
                        or _mount_host_path(DATA_DIR)
                    ),
                    "container": {
                        "dataDir": os.path.abspath(DATA_DIR),
                        "metaDir": os.path.abspath(META_DIR),
                        "db": os.path.abspath(DB_PATH),
                        "apk": os.path.abspath(APK_DIR),
                    },
                },
                "docs": [
                    "/api/health", "/api/stats", "/api/app/version",
                    "/api/books", "/api/books/batch/enrich", "/api/books/{id}/enrich",
                    "/api/books/find", "/api/books/import",
                    "/api/progress", "/api/isbn/{isbn}", "/api/files/{filename}",
                    "/download"
                ],
            })

        # 判重预查：App 扫到 ISBN 后先问一句，命中就不弹表单了
        if path == "/api/books/find":
            dup = find_duplicate(
                isbn=(query.get("isbn") or [""])[0],
                filename=(query.get("filename") or [""])[0],
                filesize=(query.get("filesize") or [""])[0] or None,
                title=(query.get("title") or [""])[0],
                author=(query.get("author") or [""])[0],
                book_type=(query.get("type") or [""])[0] or None,
            )
            return send_json(self, 200, {"book": row_to_book(dup) if dup else None})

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
            return send_json(self, 200, {"books": attach_progress([row_to_book(r) for r in rows]), "serverTime": now_iso()})

        if path == "/api/progress":
            since = (query.get("since") or [""])[0]
            sql = "SELECT * FROM progress"
            args = []
            if since:
                sql += " WHERE updated_at>?"
                args.append(since)
            with DB_LOCK:
                rows = db.execute(sql + " ORDER BY updated_at", args).fetchall()
            return send_json(self, 200, {
                "progress": [dict(r) for r in rows],
                "serverTime": now_iso(),
            })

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

        if path == "/download" or path == "/":
            return self.send_html(render_download_page(compute_stats(active_books()), read_app_version()))

        if path.startswith("/download/"):
            filename = os.path.basename(urllib.parse.unquote(path[len("/download/"):]))
            info = read_app_version()
            if not filename or filename != info.get("filename"):
                return send_json(self, 404, {"error": "apk not found"})
            fp = os.path.join(APK_DIR, filename)
            return self.send_file(
                fp,
                download=True,
                ctype="application/vnd.android.package-archive",
                download_name=filename,
            )

        return send_json(self, 404, {"error": "not found"})

    def send_html(self, content):
        body = content.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, fp, download=False, ctype=None, download_name=None):
        if not os.path.isfile(fp):
            return send_json(self, 404, {"error": "file not found"})
        size = os.path.getsize(fp)
        ctype = ctype or (mimetypes.guess_type(fp)[0] or "application/octet-stream")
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
            name = urllib.parse.quote(download_name or os.path.basename(fp))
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
            applied = apply_changes(changes)
            since = (body.get("since") or "") if path == "/api/sync" else ""
            where, args = (["updated_at>?"], [since]) if since else (["1=1"], [])
            with DB_LOCK:
                rows = db.execute("SELECT * FROM books WHERE " + " AND ".join(where) + " ORDER BY updated_at", args).fetchall()
            return send_json(self, 200, {"applied": applied, "books": attach_progress([row_to_book(r) for r in rows]), "serverTime": now_iso()})

        # 入库前判重：App 扫码 / 导入文件都先问这里，避免同一本书重复入库。
        # 返回 duplicate=true 时带上已有的那条，客户端直接提示「书库里已经有这本」。
        if path == "/api/books/import":
            body = self.read_json()
            dup = find_duplicate(
                isbn=body.get("isbn"),
                filename=body.get("filename"),
                filesize=body.get("filesize"),
                title=body.get("title"),
                author=body.get("author"),
                book_type=body.get("type"),
            )
            if dup:
                return send_json(self, 200, {
                    "duplicate": True,
                    "book": row_to_book(dup),
                    "reason": "isbn" if body.get("isbn") else "file",
                })
            apply_changes([{"op": "upsert", "book": body}])
            with DB_LOCK:
                row = db.execute("SELECT * FROM books WHERE id=?", (body.get("id"),)).fetchone()
            return send_json(self, 200, {"duplicate": False, "book": row_to_book(row)})

        if path == "/api/progress":
            body = self.read_json()
            items = body.get("items")
            if items is None and body.get("book_id"):
                items = [body]
            if not isinstance(items, list):
                return send_json(self, 400, {"error": "items must be a list"})
            applied = []
            with DB_LOCK:
                for item in items:
                    bid = str(item.get("book_id") or "").strip()
                    if not bid:
                        continue
                    ts = item.get("updated_at") or now_iso()
                    try:
                        pct = max(0.0, min(100.0, float(item.get("percentage") or 0)))
                    except (TypeError, ValueError):
                        pct = 0.0
                    location = item.get("location")
                    if location is not None and not isinstance(location, str):
                        location = json.dumps(location, ensure_ascii=False)
                    existing = db.execute(
                        "SELECT updated_at FROM progress WHERE book_id=?", (bid,)
                    ).fetchone()
                    if existing and existing["updated_at"] and existing["updated_at"] > ts:
                        continue  # 别的端有更新的记录，保留它
                    db.execute(
                        "INSERT INTO progress(book_id,percentage,location,updated_at) VALUES(?,?,?,?) "
                        "ON CONFLICT(book_id) DO UPDATE SET percentage=excluded.percentage,"
                        "location=excluded.location,updated_at=excluded.updated_at",
                        (bid, pct, location, ts),
                    )
                    applied.append(bid)
                db.commit()
            return send_json(self, 200, {"applied": applied, "serverTime": now_iso()})

        if path == "/api/books/batch/enrich":
            body = self.read_json()
            mode = body.get("mode") or "missing"
            limit = int(body.get("limit") or 50)
            return send_json(self, 200, enrich_many(mode, limit))

        if path.startswith("/api/books/") and path.endswith("/enrich"):
            bid = urllib.parse.unquote(path[len("/api/books/"):-len("/enrich")])
            if not bid:
                return send_json(self, 400, {"error": "bad id"})
            return send_json(self, 200, enrich_book(bid))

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
