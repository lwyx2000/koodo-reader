#!/usr/bin/env python3
"""Book library API: ebooks + physical books, offline-first sync, ISBN lookup.

Standard library only. Data and ebook files live in DATA_DIR (host bind mount).
"""
import difflib
import hashlib
import html
import hmac
import json
import mimetypes
import os
import posixpath
import queue
import re
import secrets
import socket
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
# (e.g. BookGather) sharing the same ebook folder won't mistake library.db/covers for books.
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
# 兼容版（Android 4.4+，老设备内置 Crosswalk 内核）独立通道：单独的版本文件与安装包，互不覆盖、互不提示升级
COMPAT_APK_FILENAME = "book-library-compat.apk"
COMPAT_VERSION_FILE = os.path.join(APK_DIR, "version-compat.json")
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
        -- 丛书/系列名：同一套书的系列名相同，书架上折叠成一个文件夹
        series TEXT,
        -- 书目扩展信息：App 详情页「整段粘贴解析」填入
        translator TEXT,
        imprint TEXT,
        pub_date TEXT,
        binding TEXT,
        price TEXT,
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
    -- 墓碑：已被彻底删除的 book id。App 离线删除的记录在 purge 之后才同步上来时，
    -- 靠这张表拦住，避免 apply_changes 把它当成新删除、在回收站重建幽灵记录。
    CREATE TABLE IF NOT EXISTS tombstones (
        book_id TEXT PRIMARY KEY,
        purged_at TEXT NOT NULL
    );
    -- 第三方接口的每日调用量（showapi 每天 100 次，用完就跳过）
    CREATE TABLE IF NOT EXISTS api_quota (
        name TEXT NOT NULL,
        day TEXT NOT NULL,
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (name, day)
    );
    -- 按书名查封面的结果缓存，避免批量补封面时反复请求同一本书
    CREATE TABLE IF NOT EXISTS title_cover_cache (
        qkey TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        fetched_at TEXT NOT NULL
    );
    """
)
db.commit()

# 老库补列：CREATE TABLE IF NOT EXISTS 不会给已有表加字段
with DB_LOCK:
    _cols = {r["name"] for r in db.execute("PRAGMA table_info(books)").fetchall()}
    for _name, _ddl in (
        ("series", "series TEXT"),
        # 上次「补封面」尝试的时间与结果：试过没补到的书 7 天内不再重复联网
        ("enrich_at", "enrich_at TEXT"),
        ("enrich_hit", "enrich_hit INTEGER DEFAULT 0"),
        # App「整段粘贴解析」新增的书目字段
        ("translator", "translator TEXT"),
        ("imprint", "imprint TEXT"),
        ("pub_date", "pub_date TEXT"),
        ("binding", "binding TEXT"),
        ("price", "price TEXT"),
    ):
        if _name not in _cols:
            db.execute("ALTER TABLE books ADD COLUMN " + _ddl)
            db.commit()

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36"


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")

# ---- 账号、角色、分配与每用户阅读数据 ---------------------------------------

DEFAULT_ADMIN_USERNAME = "sos"
DEFAULT_ADMIN_PASSWORD = "qwe123"
SESSION_DAYS = 30
CN_TZ = timezone(timedelta(hours=8))


def cn_today():
    return datetime.now(CN_TZ).strftime("%Y-%m-%d")


def hash_password(password):
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256", str(password).encode("utf-8"), salt.encode("ascii"), 120000
    )
    return "pbkdf2_sha256$120000$%s$%s" % (salt, dk.hex())


def verify_password(password, stored):
    try:
        scheme, iters, salt, expected = str(stored or "").split("$")
        if scheme != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256", str(password).encode("utf-8"), salt.encode("ascii"), int(iters)
        ).hex()
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def public_user(row):
    if not row:
        return None
    d = dict(row)
    return {
        "id": d.get("id"),
        "username": d.get("username"),
        "display_name": d.get("display_name") or d.get("username"),
        "role": d.get("role") or "user",
        "disabled": bool(d.get("disabled")),
        "created_at": d.get("created_at"),
        "updated_at": d.get("updated_at"),
    }


def ensure_auth_tables():
    db.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            display_name TEXT,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'user',
            disabled INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE TABLE IF NOT EXISTS assignments (
            user_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            value TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (user_id, kind, value)
        );
        CREATE TABLE IF NOT EXISTS user_progress (
            user_id TEXT NOT NULL,
            book_id TEXT NOT NULL,
            percentage REAL NOT NULL DEFAULT 0,
            location TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, book_id)
        );
        CREATE TABLE IF NOT EXISTS reading_stats (
            user_id TEXT NOT NULL,
            book_id TEXT NOT NULL,
            day TEXT NOT NULL,
            seconds INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, book_id, day)
        );
        CREATE INDEX IF NOT EXISTS idx_reading_stats_user ON reading_stats(user_id, day);
        """
    )
    db.commit()
    with DB_LOCK:
        n = db.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]
        if not n:
            ts = now_iso()
            db.execute(
                "INSERT INTO users(id,username,display_name,password_hash,role,disabled,created_at,updated_at) "
                "VALUES(?,?,?,?,?,0,?,?)",
                (
                    "u-" + uuid.uuid4().hex[:12],
                    DEFAULT_ADMIN_USERNAME,
                    "管理员",
                    hash_password(DEFAULT_ADMIN_PASSWORD),
                    "admin",
                    ts,
                    ts,
                ),
            )
            db.commit()
        admin = db.execute(
            "SELECT id FROM users WHERE username=? LIMIT 1", (DEFAULT_ADMIN_USERNAME,)
        ).fetchone()
        if not admin:
            admin = db.execute(
                "SELECT id FROM users WHERE role='admin' ORDER BY created_at LIMIT 1"
            ).fetchone()
        # 旧的单人进度归到默认管理员名下，升级后管理员的阅读历史不丢
        if admin:
            up = db.execute("SELECT COUNT(*) AS n FROM user_progress").fetchone()["n"]
            old = db.execute("SELECT COUNT(*) AS n FROM progress").fetchone()["n"]
            if not up and old:
                db.execute(
                    "INSERT OR IGNORE INTO user_progress(user_id,book_id,percentage,location,updated_at) "
                    "SELECT ?, book_id, percentage, location, updated_at FROM progress",
                    (admin["id"],),
                )
                db.commit()


def get_user_by_token(token):
    token = str(token or "").strip()
    if not token:
        return None
    with DB_LOCK:
        row = db.execute(
            "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id "
            "WHERE s.token=? AND s.expires_at>? AND u.disabled=0 LIMIT 1",
            (token, now_iso()),
        ).fetchone()
    return dict(row) if row else None


def token_from_request(handler, query=None):
    auth = handler.headers.get("Authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    tok = handler.headers.get("X-Auth-Token")
    if tok:
        return tok.strip()
    if query:
        tok = (query.get("token") or [""])[0]
        if tok:
            return tok.strip()
    return ""


def current_user(handler, query=None):
    return get_user_by_token(token_from_request(handler, query))


def is_admin_user(user):
    return bool(user) and user.get("role") == "admin"


def create_session(user_id):
    token = secrets.token_hex(32)
    now = datetime.now(timezone.utc)
    expires = (now + timedelta(days=SESSION_DAYS)).isoformat(
        timespec="milliseconds"
    ).replace("+00:00", "Z")
    with DB_LOCK:
        db.execute(
            "INSERT INTO sessions(token,user_id,created_at,expires_at) VALUES(?,?,?,?)",
            (token, user_id, now_iso(), expires),
        )
        db.commit()
    return token


def assignment_sets(user_id):
    with DB_LOCK:
        rows = db.execute(
            "SELECT kind, value FROM assignments WHERE user_id=?", (user_id,)
        ).fetchall()
    books = {str(r["value"]) for r in rows if r["kind"] == "book"}
    series = {str(r["value"]).strip() for r in rows if r["kind"] == "series" and str(r["value"]).strip()}
    return books, series


def filter_books_for_user(user, books):
    if is_admin_user(user):
        return books
    allowed_ids, allowed_series = assignment_sets(user["id"])
    out = []
    for b in books:
        # 实体书只在管理员端管理；普通用户没有可读文件，不下发也不显示
        if b.get("type") == "physical":
            continue
        if b.get("id") in allowed_ids:
            out.append(b)
            continue
        s = str(b.get("series") or "").strip()
        if s and s in allowed_series:
            out.append(b)
    return out


def user_can_access_book(user, book):
    if is_admin_user(user):
        return True
    # 普通用户不提供实体书访问（实体书只作为管理员的藏书记账）
    if book.get("type") == "physical":
        return False
    allowed_ids, allowed_series = assignment_sets(user["id"])
    if book.get("id") in allowed_ids:
        return True
    s = str(book.get("series") or "").strip()
    return bool(s and s in allowed_series)


def user_assignment_payload(user_id):
    bk, sr = assignment_sets(user_id)
    return {"book_ids": sorted(bk), "series": sorted(sr)}


def add_reading_seconds(user_id, book_id, seconds):
    try:
        sec = int(seconds)
    except (TypeError, ValueError):
        sec = 0
    if not book_id or sec <= 0:
        return 0
    sec = min(sec, 3600)
    day = cn_today()
    ts = now_iso()
    with DB_LOCK:
        db.execute(
            "INSERT INTO reading_stats(user_id,book_id,day,seconds,updated_at) VALUES(?,?,?,?,?) "
            "ON CONFLICT(user_id,book_id,day) DO UPDATE SET "
            "seconds=seconds+excluded.seconds, updated_at=excluded.updated_at",
            (user_id, book_id, day, sec, ts),
        )
        db.commit()
    return sec


def user_reading_payload(user_row, include_books=True):
    """某个用户的阅读记录：进度、累计/今日/本周/本月时长、近 30 天趋势、逐本明细。"""
    uid = user_row["id"]
    with DB_LOCK:
        brows = {
            r["id"]: dict(r)
            for r in db.execute(
                "SELECT id,title,author,series,type,filename,cover_url FROM books WHERE deleted=0"
            ).fetchall()
        }
        prows = db.execute(
            "SELECT book_id,percentage,location,updated_at FROM user_progress WHERE user_id=?",
            (uid,),
        ).fetchall()
        srows = db.execute(
            "SELECT book_id,day,seconds,updated_at FROM reading_stats WHERE user_id=?",
            (uid,),
        ).fetchall()
    progress_map = {r["book_id"]: dict(r) for r in prows}
    sec_by_book = {}
    last_by_book = {}
    day_totals = Counter()
    for r in srows:
        bid = r["book_id"]
        secs = int(r["seconds"] or 0)
        if secs:
            sec_by_book[bid] = sec_by_book.get(bid, 0) + secs
            day_totals[r["day"]] += secs
            if (r["updated_at"] or "") > last_by_book.get(bid, ""):
                last_by_book[bid] = r["updated_at"] or ""
    books = []
    book_ids = set(progress_map) | set(sec_by_book)
    if include_books:
        for bid in book_ids:
            b = brows.get(bid)
            p = progress_map.get(bid)
            if not b and not p:
                continue
            pct = round(float(p["percentage"]), 2) if p else 0
            pr_at = (p.get("updated_at") if p else "") or ""
            secs = sec_by_book.get(bid, 0)
            last_at = max(pr_at, last_by_book.get(bid, ""))
            if not pct and not secs and not p:
                continue
            books.append({
                "book_id": bid,
                "title": (b or {}).get("title") or "已删除的书",
                "author": (b or {}).get("author") or "",
                "series": (b or {}).get("series") or "",
                "progress": pct,
                "progress_at": pr_at or None,
                "seconds": secs,
                "last_read_at": last_at or None,
            })
        books.sort(key=lambda x: x.get("last_read_at") or "", reverse=True)
    today = datetime.now(CN_TZ).date()
    trend = []
    for offset in range(29, -1, -1):
        d = (today - timedelta(days=offset)).isoformat()
        trend.append({"day": d, "seconds": int(day_totals.get(d, 0))})
    total_seconds = int(sum(sec_by_book.values()))
    week_days = {(today - timedelta(days=i)).isoformat() for i in range(7)}
    month_days = {(today - timedelta(days=i)).isoformat() for i in range(30)}
    week_seconds = sum(int(day_totals.get(d, 0)) for d in week_days)
    month_seconds = sum(int(day_totals.get(d, 0)) for d in month_days)
    today_seconds = int(day_totals.get(today.isoformat(), 0))
    reading_books = 0
    finished = 0
    last_read_at = ""
    for bid in book_ids:
        p = progress_map.get(bid) or {}
        pct = float(p.get("percentage") or 0)
        secs = sec_by_book.get(bid, 0)
        if pct > 0 or secs > 0:
            reading_books += 1
        if pct >= 99.5:
            finished += 1
        last_read_at = max(
            last_read_at,
            (p.get("updated_at") or "") if p else "",
            last_by_book.get(bid, ""),
        )
    if is_admin_user(user_row):
        assigned_count = len(brows)
    else:
        assigned_count = len(filter_books_for_user(user_row, list(brows.values())))
    return {
        "user": public_user(user_row),
        "assigned_count": assigned_count,
        "reading_books": reading_books,
        "finished": finished,
        "total_seconds": total_seconds,
        "today_seconds": today_seconds,
        "week_seconds": week_seconds,
        "month_seconds": month_seconds,
        "last_read_at": last_read_at or None,
        "trend": trend,
        "books": books if include_books else [],
    }


ensure_auth_tables()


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


def clean_series(value):
    """系列名规范化：去首尾空白、合并连续空白、去掉外层书名号，最长 60 字。"""
    s = str(value or "").replace("\u3000", " ").strip()
    s = re.sub(r"\s+", " ", s)
    s = s.strip("《》<>\"' ")
    return s[:60] or None


def series_names():
    """库里已有的系列名（去重），用来判断新书该归到哪个文件夹。"""
    with DB_LOCK:
        rows = db.execute(
            "SELECT series FROM books WHERE deleted=0 AND series IS NOT NULL AND TRIM(series)<>'' "
            "GROUP BY series"
        ).fetchall()
    return [r["series"] for r in rows if r["series"]]


def title_base(title):
    """书名基名：「罗马人的故事13：最后一章」→「罗马人的故事」，「可怕的科学·数学」→「可怕的科学」。"""
    t = str(title or "").strip()
    t = re.split(r"[0-9０-９：:（(・·\-—\s/]", t, 1)[0]
    return t.strip("《》<>\"' ")


def match_series(title, names=None):
    """新书能不能直接归进已有系列。

    判定从严（宁可漏归也不错归）：书名以系列名开头、或基名与系列名完全一致，
    或系列名（≥4 字）完整出现在书名里。命中多个取最长（最具体的）那个。
    """
    title = str(title or "").strip()
    if not title:
        return None
    if names is None:
        names = series_names()
    base = title_base(title)
    best = None
    for name in names:
        name = str(name or "").strip()
        if len(name) < 2:
            continue
        got = (
            title.startswith(name)
            or base == name
            or (len(name) >= 4 and name in title)
        )
        if got and (best is None or len(name) > len(best)):
            best = name
    return best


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
    # 新书入库时用来判断归属哪个系列；取一次快照，循环里不重复查
    known_series = series_names()
    with DB_LOCK:
        for ch in changes:
            op = ch.get("op") or "upsert"
            b = ch.get("book") or {}
            bid = b.get("id") or str(uuid.uuid4())
            ts = b.get("updated_at") or now_iso()
            existing = db.execute("SELECT updated_at FROM books WHERE id=?", (bid,)).fetchone()
            # 墓碑命中：这本书已被彻底删除且文件已抹掉。忽略这条迟到的变更，
            # 但仍把它算进 applied，让客户端把这条从同步队列里清掉，避免反复重试。
            if db.execute("SELECT 1 FROM tombstones WHERE book_id=?", (bid,)).fetchone():
                applied.append(bid)
                continue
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
                "series": clean_series(b.get("series")),
                "translator": b.get("translator"),
                "imprint": b.get("imprint"),
                "pub_date": b.get("pub_date"),
                "binding": b.get("binding"),
                "price": b.get("price"),
                "updated_at": ts,
                "deleted": 0,
            }
            cols = ",".join(fields.keys())
            marks = ",".join("?" for _ in fields)
            vals = list(fields.values())
            # series 是共享字段：只有明确声明「这次改了系列」才允许覆盖。
            # 老版本 App 不带 seriesTouched，会用本地缓存的旧值（常为空）覆盖
            # 电脑上刚归好的分组；这里一律保留服务端现值挡住这种回退。
            # 「移出系列」走 /api/books/batch/series 专用接口，不受影响。
            if existing:
                cur_row = db.execute(
                    "SELECT series FROM books WHERE id=?", (bid,)
                ).fetchone()
                cur_series = clean_series(cur_row["series"]) if cur_row else ""
                if not b.get("seriesTouched"):
                    fields["series"] = cur_series
                    cols = ",".join(fields.keys())
                    marks = ",".join("?" for _ in fields)
                    vals = list(fields.values())
            # 新书没写系列时，按书名自动归入已有系列（扫进第 13 本不会掉队）。
            # 只在新建时判断：已有记录被移出系列后，同步回来不会又被塞回去。
            if not existing and not fields.get("series"):
                auto = match_series(fields.get("title"), known_series)
                if auto:
                    fields["series"] = auto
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


def attach_progress(books, user_id):
    """把该用户的阅读进度并到书目上（progress 0-100 / progress_at / progress_location）。

    进度按用户分开存（user_progress），不同人读同一本书互不影响。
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
                "SELECT book_id,percentage,location,updated_at FROM user_progress "
                "WHERE user_id=? AND book_id IN (" + marks + ")",
                [user_id] + chunk,
            ).fetchall()
            for row in rows:
                result[row["book_id"]] = dict(row)
    for book in books:
        p = result.get(book["id"])
        book["progress"] = round(float(p["percentage"]), 2) if p else 0
        book["progress_at"] = p["updated_at"] if p else None
        book["progress_location"] = p["location"] if p else None
    return books


def sort_books_by_recent_read(books):
    """默认书架顺序：最近看过的优先（progress_at 倒序），
    没看过的排在后面按导入时间（created_at 倒序）。"""
    books.sort(key=lambda b: b.get("created_at") or "", reverse=True)
    books.sort(
        key=lambda b: (bool(b.get("progress_at")), b.get("progress_at") or ""),
        reverse=True,
    )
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
    series_counter = Counter()
    no_cover = 0
    no_isbn = 0
    no_file = 0
    no_author = 0
    reading_list = []

    for book in books:
        by_type[book.get("type") or "unknown"] += 1
        by_status[book.get("status") or "未标记"] += 1
        pct = float(book.get("progress") or 0)
        status = (book.get("status") or "").strip()
        # 与书架/App 的 effectiveStatus 同一口径：进度优先（>=99.5 已读，
        # >0 在读），没有进度才看手动标记。避免汇总页与书架数字对不上。
        if pct >= 99.5:
            finished += 1
        elif pct > 0:
            in_progress += 1
        elif status == "已读":
            finished += 1
        elif status == "在读":
            in_progress += 1
        # 继续阅读只列真正有进度的书：手动标了在读但没读过的，没有进度可展示
        if 0 < pct < 99.5:
            reading_list.append(book)
        series = (book.get("series") or "").strip()
        if series:
            series_counter[series] += 1
        # 体检只看电子书：点进去落在电子书页，数字与列表必须对得上
        if book.get("type") == "ebook":
            if not book.get("cover_url"):
                no_cover += 1
            if not book.get("isbn"):
                no_isbn += 1
            if not book.get("filename"):
                no_file += 1
            if not (book.get("author") or "").strip():
                no_author += 1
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

    reading_list.sort(
        key=lambda b: (b.get("progress_at") or b.get("updated_at") or ""), reverse=True
    )
    recent_books = sorted(
        books, key=lambda b: (b.get("created_at") or ""), reverse=True
    )[:8]
    last_added = max([b.get("created_at") or "" for b in books] or [""])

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
        # ---- 汇总页「驾驶舱」用的延伸数据 ----
        "seriesCount": len(series_counter),
        "seriesBooks": sum(series_counter.values()),
        "topSeries": [
            {"name": name, "count": count}
            for name, count in series_counter.most_common(6)
        ],
        "needs": {
            "cover": no_cover,
            "isbn": no_isbn,
            "file": no_file,
            "author": no_author,
        },
        "readingList": reading_list[:6],
        "recentBooks": recent_books,
        "lastAddedAt": last_added or None,
        "generatedAt": now_iso(),
    }


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_app_version(version_file=None, default_filename=None):
    version_file = version_file or APP_VERSION_FILE
    default_filename = default_filename or APK_FILENAME
    info = {"version": "1.0.0", "versionCode": 1, "filename": default_filename, "notes": []}
    try:
        with open(version_file, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict):
            info.update(data)
    except Exception:
        pass
    filename = os.path.basename(str(info.get("filename") or default_filename))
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


# ---- ISBN 元数据：多源查询 --------------------------------------------------
# 顺序：OpenLibrary（isbnlib，无 key）→ showapi（中文书全，每天 100 次）
#       → book-id-search（conanxin）→ 豆瓣。任一源命中即返回。
#
# 这台机器的容器访问 openlibrary.org / googleapis 是 Network is unreachable，
# 而且要等 6~48 秒才报错（客户端就是这么超时的）。所以：
#   1) 每个源单独限时，超时立刻换下一个；
#   2) OpenLibrary 先做 1.5 秒连通性探测，结论缓存 15 分钟，
#      不可达就直接跳过，不让每本书都白等；
#   3) 整条链路有总预算，超出就不再尝试。
def _load_showapi_key():
    """showapi 的 appKey：优先环境变量，其次 META_DIR 下的 showapi.key。

    仓库是公开的，密钥不能写进代码/compose；放在宿主机元数据目录里，
    随 /meta 一起持久化，重建容器也不会丢。
    """
    key = os.environ.get("SHOWAPI_KEY", "").strip()
    if key:
        return key
    path = os.environ.get("SHOWAPI_KEY_FILE") or os.path.join(META_DIR, "showapi.key")
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


SHOWAPI_KEY = _load_showapi_key()
SHOWAPI_URL = "https://route.showapi.com/1626-1"
SHOWAPI_TIMEOUT = float(os.environ.get("SHOWAPI_TIMEOUT", "6"))
SHOWAPI_DAILY_LIMIT = int(os.environ.get("SHOWAPI_DAILY_LIMIT", "95"))
OPENLIB_TIMEOUT = float(os.environ.get("OPENLIB_TIMEOUT", "2.5"))
OPENLIB_PROBE_SECONDS = float(os.environ.get("OPENLIB_PROBE_SECONDS", "1.5"))
OPENLIB_PROBE_TTL = 900
ISBN_BUDGET_SECONDS = float(os.environ.get("ISBN_BUDGET_SECONDS", "26"))

try:  # isbnlib 只是 OpenLibrary 的封装，装不上时下面有等价的 HTTP 实现
    import warnings

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        import isbnlib  # type: ignore

    ISBNLIB_READY = True
except Exception:  # pragma: no cover - 依赖缺失时走原生 HTTP
    isbnlib = None
    ISBNLIB_READY = False

_openlib_probe = {"ok": None, "at": 0.0}
_openlib_lock = threading.Lock()


class SourceSkipped(Exception):
    """该源这次不参与（不可达/配额用完），不算失败。"""


def log_isbn(msg):
    print("[isbn] " + msg, flush=True)


def call_with_timeout(fn, seconds, label="request"):
    """跑一个可能自己不带超时的第三方调用（isbnlib 就是这种）。"""
    box = {}

    def runner():
        try:
            box["value"] = fn()
        except BaseException as e:  # noqa: BLE001 - 原样抛给调用方分类
            box["error"] = e

    th = threading.Thread(target=runner, daemon=True)
    th.start()
    th.join(seconds)
    if th.is_alive():
        raise TimeoutError("%s 超过 %.1f 秒未返回" % (label, seconds))
    if "error" in box:
        raise box["error"]
    return box.get("value")


def openlibrary_reachable():
    """探测 openlibrary.org:443，结果缓存 15 分钟（不可达时不必每本书都等）。"""
    now = time.time()
    with _openlib_lock:
        if _openlib_probe["ok"] is not None and now - _openlib_probe["at"] < OPENLIB_PROBE_TTL:
            return _openlib_probe["ok"]
    ok = False
    try:
        sock = socket.create_connection(("openlibrary.org", 443), timeout=OPENLIB_PROBE_SECONDS)
        sock.close()
        ok = True
    except Exception:
        ok = False
    with _openlib_lock:
        _openlib_probe["ok"] = ok
        _openlib_probe["at"] = now
    if not ok:
        log_isbn("openlibrary.org 不可达，%d 秒内跳过该源" % OPENLIB_PROBE_TTL)
    return ok


def save_remote_cover(isbn, url, timeout=8, referer=None):
    """下载封面到 COVER_DIR，返回 /api/covers/xxx 或 None。"""
    if not url:
        return None
    raw = fetch_text(url, timeout=timeout, referer=referer)
    if not raw or len(raw) < 800:  # 豆瓣/OL 的 1px 占位图
        return None
    ext = "jpg"
    low = url.lower()
    for cand in ("png", "webp", "gif", "jpeg", "jpg"):
        if "." + cand in low:
            ext = cand
            break
    if ext == "jpeg":
        ext = "jpg"
    name = "%s.%s" % (isbn, ext)
    with open(os.path.join(COVER_DIR, name), "wb") as f:
        f.write(raw)
    return "/api/covers/" + name


def lookup_openlibrary(isbn):
    """OpenLibrary：优先 isbnlib（用户指定），装不上就用等价的 HTTP 接口。"""
    if not openlibrary_reachable():
        raise SourceSkipped("openlibrary.org 网络不可达（已跳过）")

    result = {"isbn": isbn, "source": "openlibrary", "summary": None, "cover_url": None}
    if ISBNLIB_READY:
        meta = call_with_timeout(lambda: isbnlib.meta(isbn, service="openl"),
                                 OPENLIB_TIMEOUT, "isbnlib/openlibrary")
        if not meta:
            return None
        authors = meta.get("Authors") or []
        result["title"] = meta.get("Title")
        result["author"] = "、".join(authors) if authors else None
        result["publisher"] = meta.get("Publisher")
        year = str(meta.get("Year") or "")
        result["year"] = int(year) if year.isdigit() else None
    else:
        url = ("https://openlibrary.org/api/books?bibkeys=ISBN:%s&format=json&jscmd=data"
               % urllib.parse.quote(isbn))
        data = call_with_timeout(
            lambda: json.loads(fetch_text(url, timeout=OPENLIB_TIMEOUT).decode("utf-8", "ignore")),
            OPENLIB_TIMEOUT, "openlibrary api")
        item = (data or {}).get("ISBN:" + isbn) or {}
        if not item:
            return None
        authors = [a.get("name") for a in item.get("authors") or [] if a.get("name")]
        result["title"] = item.get("title")
        result["author"] = "、".join(authors) if authors else None
        result["publisher"] = "、".join(p.get("name") for p in item.get("publishers") or [] if p.get("name")) or None
        date = str(item.get("publish_date") or "")
        ym = re.search(r"(19|20)\d{2}", date)
        result["year"] = int(ym.group(0)) if ym else None
        result["pages"] = item.get("number_of_pages")

    try:
        result["cover_url"] = save_remote_cover(
            isbn, "https://covers.openlibrary.org/b/isbn/%s-L.jpg" % isbn, timeout=OPENLIB_TIMEOUT)
    except Exception:
        result["cover_url"] = None
    return result if result.get("title") else None


def showapi_quota_left():
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with DB_LOCK:
        row = db.execute("SELECT count FROM api_quota WHERE name='showapi' AND day=?", (day,)).fetchone()
    used = row["count"] if row else 0
    return max(0, SHOWAPI_DAILY_LIMIT - used)


def showapi_quota_add(n=1):
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with DB_LOCK:
        db.execute(
            "INSERT INTO api_quota(name,day,count) VALUES('showapi',?,?) "
            "ON CONFLICT(name,day) DO UPDATE SET count=count+?",
            (day, n, n),
        )
        db.commit()


def lookup_showapi(isbn):
    """showapi ISBN 查询（每天 100 次），中文书命中率高，封面也直接给。"""
    global SHOWAPI_KEY
    if not SHOWAPI_KEY:  # key 文件可能在进程启动之后才放进去
        SHOWAPI_KEY = _load_showapi_key()
    if not SHOWAPI_KEY:
        raise SourceSkipped("未配置 SHOWAPI_KEY")
    left = showapi_quota_left()
    if left <= 0:
        raise SourceSkipped("showapi 今日配额已用完（%d 次）" % SHOWAPI_DAILY_LIMIT)
    showapi_quota_add(1)

    qs = urllib.parse.urlencode({"appKey": SHOWAPI_KEY, "isbn": isbn})
    data = json.loads(fetch_text(SHOWAPI_URL + "?" + qs, timeout=SHOWAPI_TIMEOUT).decode("utf-8", "ignore"))
    # 注意：ret_code 成功时就是 0，不能用 `x or 默认值`（0 是假值，会被当成缺失）
    code = data.get("showapi_res_code")
    if code is None or int(str(code)) != 0:
        raise RuntimeError("showapi 返回错误：%s %s" % (
            data.get("showapi_res_error") or "unknown",
            json.dumps(data.get("showapi_res_body"), ensure_ascii=False)[:200]))
    body = data.get("showapi_res_body") or {}
    ret = body.get("ret_code")
    if ret is None or int(str(ret)) != 0:
        # ret_code 非 0 既可能是「没有这本书」，也可能是限流/服务异常，
        # 统一当错误记录下来，别伪装成查无此书。
        raise RuntimeError("showapi 未命中：ret_code=%s %s" % (
            ret, json.dumps(body, ensure_ascii=False)[:160]))
    d = body.get("data") or {}
    if not d.get("title"):
        return None
    # showapi 偶尔会对无效 ISBN 做模糊匹配，返回别的书，核对一下
    echoed = clean_isbn(d.get("isbn"))
    if echoed and echoed != isbn:
        log_isbn("%s showapi 返回的是另一本书（%s），丢弃" % (isbn, echoed))
        return None

    result = {
        "isbn": isbn,
        "source": "showapi",
        "title": d.get("title"),
        "author": d.get("author"),
        "publisher": d.get("publisher"),
        "summary": (d.get("gist") or "").strip() or None,
        "cover_url": None,
    }
    ym = re.search(r"(19|20)\d{2}", str(d.get("pubdate") or ""))
    result["year"] = int(ym.group(0)) if ym else None
    pages = re.sub(r"[^0-9]", "", str(d.get("page") or ""))
    result["pages"] = int(pages) if pages else None
    try:
        result["cover_url"] = save_remote_cover(isbn, d.get("img"), timeout=8)
    except Exception as e:
        log_isbn("%s showapi 封面下载失败：%s" % (isbn, e))
    return result


def lookup_public_isbn(isbn):
    """GitHub 开源项目 conanxin/book-id-search 的公开检索接口，免费无 key。只接受精确 ISBN 命中。"""
    url = "https://books.conanxin.com/api/search?q=" + urllib.parse.quote(isbn)
    data = json.loads(fetch_text(url, timeout=5).decode("utf-8", "ignore"))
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


def search_books_by_title(query, limit=12):
    """按书名关键词检索候选书目（conanxin 公开接口，免费无 key）。

    只返回文字元数据，不逐本抓封面——候选多时逐本查豆瓣太慢。
    App 选中某一本后，用其 isbn 走 /api/isbn/{isbn} 补封面即可。
    """
    q = (query or "").strip()
    if not q:
        return {"query": q, "items": []}
    url = "https://books.conanxin.com/api/search?q=" + urllib.parse.quote(q)
    try:
        data = json.loads(fetch_text(url, timeout=10).decode("utf-8", "ignore"))
    except Exception as e:
        return {"query": q, "items": [], "error": str(e)[:200]}
    items = []
    for item in data.get("items", []) or []:
        title = (item.get("title") or "").strip()
        if not title:
            continue
        items.append({
            "title": title,
            "author": item.get("author"),
            "publisher": item.get("publisher"),
            "year": item.get("year"),
            "pages": item.get("pages"),
            "isbn": str(item.get("isbn") or "") or None,
        })
        if len(items) >= limit:
            break
    return {"query": q, "items": items}


def lookup_douban(isbn):
    """豆瓣 ISBN 页面兜底，解析 JSON-LD / og meta / #info。接口非官方，失败时返回 None。"""
    html = fetch_text("https://book.douban.com/isbn/" + isbn, timeout=8).decode("utf-8", "ignore")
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
        # 豆瓣对不存在的 ISBN 也会返回一个页面（有时是别的书），必须核对页面上的 ISBN
        m_isbn = re.search(r'<span class="pl">ISBN:</span>\s*([0-9Xx-]+)', s)
        if m_isbn and clean_isbn(m_isbn.group(1)) != isbn:
            log_isbn("%s 豆瓣返回的是另一本书（页面 ISBN %s），丢弃" % (isbn, clean_isbn(m_isbn.group(1))))
            return None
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
        try:
            result["cover_url"] = save_remote_cover(
                isbn, m.group(1), timeout=8, referer="https://book.douban.com/")
        except Exception as e:
            log_isbn("%s 豆瓣封面下载失败：%s" % (isbn, e))
            result["cover_url"] = None
    if not result.get("title") or "页面不存在" in html[:4000]:
        return None
    return result


# 第一轮：能给出封面的源（openlibrary / showapi / 豆瓣）。
# book-id-search 只有文字信息、没有图，放最后一轮兜底，免得它抢答出无封面的结果。
ISBN_SOURCES = (
    ("openlibrary", lookup_openlibrary),
    ("showapi", lookup_showapi),
    ("douban", lookup_douban),
)
ISBN_FALLBACK_SOURCES = (
    ("book-id-search", lookup_public_isbn),
)


def _looks_like_timeout(err):
    text = ("%s %s" % (type(err).__name__, err)).lower()
    return "timeout" in text or "timed out" in text


def _run_isbn_source(name, fn, isbn, out):
    """一个数据源的执行体：把结果或错误塞进队列，绝不让异常逃出线程。"""
    t0 = time.time()
    try:
        meta = fn(isbn)
        ms = int((time.time() - t0) * 1000)
        if meta and meta.get("title"):
            log_isbn("%s %s ok %dms" % (isbn, name, ms))
            out.put((name, ms, meta, "ok", None))
        else:
            out.put((name, ms, None, "empty", "没有这本书"))
    except SourceSkipped as e:
        out.put((name, int((time.time() - t0) * 1000), None, "skipped", str(e)))
    except Exception as e:  # noqa: BLE001
        ms = int((time.time() - t0) * 1000)
        status = "timeout" if _looks_like_timeout(e) else "error"
        log_isbn("%s %s %s %dms %s" % (isbn, name, status, ms, e))
        out.put((name, ms, None, status, "%s: %s" % (type(e).__name__, e)))


def race_isbn_sources(isbn, sources=None, budget=ISBN_BUDGET_SECONDS):
    """并发查询一组源，先到先得；首个源（openlibrary）有 N 秒优先窗口。

    串行等待会叠加各源超时（容器里 openlibrary 要 6 秒才报不可达，再加上原
    conanxin 接口抖动就是 15 秒以上），并发后正常情况下 0.2~1.5 秒出结果。
    openlibrary 的优先窗口只在「它还可达」时有意义：已知不可达就直接跳过等待。
    """
    sources = tuple(sources or ISBN_SOURCES)
    out = queue.Queue()
    for name, fn in sources:
        threading.Thread(target=_run_isbn_source, args=(name, fn, isbn, out), daemon=True).start()

    priority = sources[0][0]
    with _openlib_lock:
        known_down = _openlib_probe["ok"] is False
    window = 0.0 if known_down else float(os.environ.get("ISBN_PRIORITY_WINDOW", "0.6"))

    start = time.time()
    attempts = []
    best = None
    pending = len(sources)
    while pending > 0:
        left = budget - (time.time() - start)
        if left <= 0:
            attempts.append({
                "source": "budget", "status": "skipped", "ms": 0,
                "error": "这轮已用 %.1f 秒，超出预算" % budget,
            })
            break
        try:
            name, ms, meta, status, error = out.get(timeout=min(0.2, left))
        except queue.Empty:
            # 已经有结果：优先窗口过了就收工，不陪慢的源耗时间
            if best is not None and time.time() - start >= window:
                break
            continue
        pending -= 1
        if status == "ok":
            attempts.append({"source": name, "status": "ok", "ms": ms})
            if best is None:
                best = meta
            if name == priority or time.time() - start >= window:
                break
        else:
            attempts.append({"source": name, "status": status, "ms": ms, "error": error})

    return best, attempts, int((time.time() - start) * 1000)


def get_isbn_meta(isbn):
    isbn = clean_isbn(isbn)
    if len(isbn) not in (10, 13):
        return {"error": "invalid isbn"}
    with DB_LOCK:
        row = db.execute("SELECT data FROM isbn_cache WHERE isbn=?", (isbn,)).fetchone()
    if row:
        d = json.loads(row["data"])
        d["cached"] = True
        d["attempts"] = [{"source": d.get("source") or "cache", "status": "cached", "ms": 0}]
        return d

    started_all = time.time()
    meta, attempts, _ = race_isbn_sources(isbn)
    if not meta:
        left = ISBN_BUDGET_SECONDS - (time.time() - started_all)
        if left > 1.0:
            meta, more, _ = race_isbn_sources(
                isbn, ISBN_FALLBACK_SOURCES, budget=left)
            attempts.extend(more)
    total_ms = int((time.time() - started_all) * 1000)
    detail_text = " | ".join(
        "%s %s%s" % (a["source"], a["status"], (": " + str(a["error"])) if a.get("error") else "")
        for a in attempts
    )

    if not meta:
        tried_result = any(a["status"] in ("ok", "empty") for a in attempts)
        timed_out = any(a["status"] == "timeout" for a in attempts)
        reason = "timeout" if (timed_out and not tried_result) else "not found"
        log_isbn("%s 全部数据源未命中 %dms（%s）:: %s" % (isbn, total_ms, reason, detail_text))
        return {
            "error": reason,
            "isbn": isbn,
            "detail": detail_text,
            "attempts": attempts,
            "elapsed_ms": total_ms,
        }

    meta["isbn"] = isbn
    meta["fetched_at"] = now_iso()
    meta["cached"] = False
    meta["attempts"] = attempts
    meta["elapsed_ms"] = total_ms
    log_isbn("%s 命中 %s %dms :: %s" % (isbn, meta.get("source"), total_ms, detail_text))
    with DB_LOCK:
        db.execute(
            "INSERT OR REPLACE INTO isbn_cache(isbn,data,fetched_at) VALUES(?,?,?)",
            (isbn, json.dumps(meta, ensure_ascii=False), meta["fetched_at"]),
        )
        db.commit()
    return meta


# ---- 按书名/作者查封面 ---------------------------------------------------
# 非 EPUB（pdf/mobi/txt...）没有统一的内嵌封面，只能联网按书名找。
# 豆瓣 subject_suggest 免费、无需 key、响应快，且直接给封面地址，作为首选；
# 书名检索接口只给 ISBN，拿到 ISBN 后再走已有的 ISBN 链路取封面，作为兜底。

TITLE_CACHE_TTL = int(os.environ.get("TITLE_CACHE_TTL", "86400"))
TITLE_MATCH_MIN = float(os.environ.get("TITLE_MATCH_MIN", "0.62"))


def clean_search_title(title, filename=None):
    """把书名/文件名整理成适合检索的词：去掉时间戳、扩展名、画质标签与卷册后缀。"""
    s = str(title or "").strip()
    if not s and filename:
        s = os.path.splitext(os.path.basename(str(filename)))[0]
    s = re.sub(r"^\d{8,}[-_\s]+", "", s)           # 1796818331770-制造漫画
    s = re.sub(r"\d{5,}_", "", s)                   # 145440_丰子恺漫画集
    s = re.sub(r"[（(](?:套装)?(?:全|共)?[\d一二三四五六七八九十百]+[册卷][)）]$", "", s)
    s = re.sub(r"[《》〈〉\[\]【】]", "", s)
    s = re.sub(r"\.(epub|pdf|mobi|azw3?|txt|fb2|cbz|cbr|md|docx|html)$", "", s, flags=re.I)
    s = re.sub(r"[_\-]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def norm_title_key(s):
    """书名归一化：只保留中英文与数字，用于相似度比较。"""
    s = str(s or "").lower()
    return re.sub(r"[^0-9a-z\u4e00-\u9fff]+", "", s)


def title_similarity(a, b):
    na, nb = norm_title_key(a), norm_title_key(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    if na in nb or nb in na:
        return 0.9 * min(len(na), len(nb)) / max(len(na), len(nb))
    return difflib.SequenceMatcher(None, na, nb).ratio()


def author_conflict(author_a, author_b):
    """两边都写了作者且明显不是一个人时，判为串书。"""
    a, b = norm_title_key(author_a), norm_title_key(author_b)
    if not a or not b:
        return False
    if a in b or b in a:
        return False
    return title_similarity(a, b) < 0.3


def _cover_key(seed):
    return "title-" + hashlib.md5(str(seed).encode("utf-8")).hexdigest()[:16]


def _douban_cover_url(pic):
    """subject_suggest 给的是小图 s/public，换成大图 l/public。"""
    return re.sub(r"/s/public/", "/l/public/", str(pic or ""))


def lookup_douban_title(title, author=None):
    """豆瓣图书联想：按书名找候选，校验标题/作者后返回带封面的书目。"""
    url = "https://book.douban.com/j/subject_suggest?q=" + urllib.parse.quote(title)
    raw = fetch_text(url, timeout=8, referer="https://book.douban.com/")
    items = json.loads(raw.decode("utf-8", "ignore"))
    if not isinstance(items, list):
        return None
    candidates = [x for x in items if isinstance(x, dict) and x.get("type") == "b"]
    best, best_score = None, 0.0
    for item in candidates:
        score = title_similarity(title, item.get("title"))
        if author_conflict(author, item.get("author_name")):
            score *= 0.45
        if score > best_score:
            best, best_score = item, score
    if not best or best_score < TITLE_MATCH_MIN:
        return None

    result = {
        "title": best.get("title") or title,
        "author": best.get("author_name"),
        "year": int(best["year"]) if str(best.get("year") or "").isdigit() else None,
        "publisher": None,
        "isbn": None,
        "summary": None,
        "source": "douban",
        "cover_url": None,
        "match_score": round(best_score, 3),
    }
    pic = _douban_cover_url(best.get("pic"))
    if pic:
        try:
            result["cover_url"] = save_remote_cover(
                _cover_key(result["title"] + str(author or "")), pic,
                timeout=8, referer="https://book.douban.com/")
        except Exception as e:
            log_isbn("书名查封面 豆瓣封面下载失败：%s" % e)
    return result


def lookup_isbn_title(title, author=None):
    """书名检索 → ISBN → 复用 ISBN 链路拿封面（豆瓣那条被封时兜底）。"""
    url = "https://books.conanxin.com/api/search?q=" + urllib.parse.quote(title)
    data = json.loads(fetch_text(url, timeout=8).decode("utf-8", "ignore"))
    best, best_score = None, 0.0
    for item in (data or {}).get("items", []):
        score = title_similarity(title, item.get("title"))
        if author_conflict(author, item.get("author")):
            score *= 0.45
        if score > best_score:
            best, best_score = item, score
    if not best or best_score < TITLE_MATCH_MIN:
        return None
    isbn = clean_isbn(best.get("isbn"))
    if len(isbn) not in (10, 13):
        return None
    # 整条 ISBN 链路有 26 秒预算，这里只给 10 秒，别让批量补封面卡死
    meta = call_with_timeout(lambda: get_isbn_meta(isbn), 10, "isbn by title")
    if not meta or meta.get("error"):
        # ISBN 链路没拿到封面也要把书名检索到的文字信息带回去
        return {
            "title": best.get("title") or title,
            "author": best.get("author"),
            "publisher": best.get("publisher"),
            "year": best.get("year"),
            "pages": best.get("pages"),
            "isbn": isbn,
            "summary": None,
            "source": "book-id-search",
            "cover_url": None,
            "match_score": round(best_score, 3),
        }
    meta["source"] = "book-id-search+" + str(meta.get("source") or "isbn")
    meta["match_score"] = round(best_score, 3)
    return meta


def lookup_cover_by_title(title, author=None, qkey=None, refresh=False):
    """按书名查封面：缓存 → 豆瓣联想 → 书名检索+ISBN。任何异常都不抛给调用方。"""
    title = clean_search_title(title)
    if not title:
        return None
    qkey = qkey or (_cover_key(title + "|" + str(author or "")) + "|" + title)
    if not refresh:
        with DB_LOCK:
            row = db.execute(
                "SELECT data,fetched_at FROM title_cover_cache WHERE qkey=?", (qkey,)
            ).fetchone()
        if row:
            try:
                age = (datetime.now(timezone.utc) - datetime.fromisoformat(
                    row["fetched_at"].replace("Z", "+00:00"))).total_seconds()
            except Exception:
                age = TITLE_CACHE_TTL + 1
            if age < TITLE_CACHE_TTL:
                d = json.loads(row["data"])
                d["cached"] = True
                return d

    result = None
    for name, fn in (("douban", lookup_douban_title), ("book-id-search", lookup_isbn_title)):
        try:
            result = fn(title, author)
        except Exception as e:
            log_isbn("书名查封面 %s 失败：%s" % (name, e))
            result = None
        if result and (result.get("cover_url") or result.get("title")):
            break

    if result and not result.get("cover_url") and not refresh:
        # 没拿到封面的结果不写缓存，下次还能再试（豆瓣偶尔抖动）
        return result
    payload = json.dumps(result or {}, ensure_ascii=False)
    with DB_LOCK:
        db.execute(
            "INSERT INTO title_cover_cache(qkey,data,fetched_at) VALUES(?,?,?) "
            "ON CONFLICT(qkey) DO UPDATE SET data=excluded.data,fetched_at=excluded.fetched_at",
            (qkey, payload, now_iso()),
        )
        db.commit()
    return result


def safe_path(filename):
    name = urllib.parse.unquote(filename)
    name = os.path.basename(name.replace("\\", "/"))
    if not name or name in (".", ".."):
        return None
    return os.path.join(DATA_DIR, name)


# ---- 回收站（软删除的复原 / 彻底删除）---------------------------------------

def deleted_books():
    """列出回收站里软删除的书，带进度。"""
    with DB_LOCK:
        rows = db.execute(
            "SELECT * FROM books WHERE deleted=1 ORDER BY updated_at DESC"
        ).fetchall()
    return [row_to_book(r) for r in rows]


def restore_books(ids):
    """把给定的书从回收站复原（deleted=0）。返回实际复原的 id。"""
    applied = []
    if not isinstance(ids, list):
        return applied
    ts = now_iso()
    with DB_LOCK:
        for bid in ids:
            bid = str(bid)
            cur = db.execute(
                "UPDATE books SET deleted=0, updated_at=? WHERE id=? AND deleted=1",
                (ts, bid),
            )
            if cur.rowcount:
                applied.append(bid)
        if applied:
            db.commit()
    return applied


def purge_books(ids):
    """彻底删除：抹掉数据库记录 + 服务器上的电子书文件与封面。返回实际删除的 id。"""
    purged = []
    if not isinstance(ids, list):
        return purged
    with DB_LOCK:
        for bid in ids:
            bid = str(bid)
            row = db.execute(
                "SELECT * FROM books WHERE id=? AND deleted=1", (bid,)
            ).fetchone()
            if not row:
                continue
            r = row_to_book(row)
            # 电子书文件（只在服务器 DATA_DIR 里，删掉不可恢复）。
            # 只有当没有别的在用书还引用同一文件名时才删——软删除的书不参与判重，
            # 同名文件可能被后来重新导入的书复用，贸然删会误伤那本书的文件。
            fn = r.get("filename")
            if fn:
                still_used = db.execute(
                    "SELECT 1 FROM books WHERE id<>? AND deleted=0 AND filename=? LIMIT 1",
                    (bid, fn),
                ).fetchone()
                if not still_used:
                    fp = safe_path(fn)
                    if fp and os.path.isfile(fp):
                        try:
                            os.remove(fp)
                        except OSError:
                            pass
            # 本地封面文件（路径形如 /api/covers/xxx.ext），按 ISBN 命名，
            # 同 ISBN 的多本书共用一张，删之前确认没有别的书还在用。
            cover = r.get("cover_url") or ""
            if cover.startswith("/api/covers/"):
                still_used = db.execute(
                    "SELECT 1 FROM books WHERE id<>? AND deleted=0 AND cover_url=? LIMIT 1",
                    (bid, cover),
                ).fetchone()
                if not still_used:
                    cname = os.path.basename(urllib.parse.unquote(cover[len("/api/covers/"):]))
                    if cname and cname not in (".", ".."):
                        cp = os.path.join(COVER_DIR, cname)
                        if os.path.isfile(cp):
                            try:
                                os.remove(cp)
                            except OSError:
                                pass
            db.execute("DELETE FROM books WHERE id=?", (bid,))
            db.execute("DELETE FROM progress WHERE book_id=?", (bid,))
            db.execute("DELETE FROM user_progress WHERE book_id=?", (bid,))
            db.execute("DELETE FROM reading_stats WHERE book_id=?", (bid,))
            db.execute(
                "INSERT OR REPLACE INTO tombstones(book_id, purged_at) VALUES(?,?)",
                (bid, now_iso()),
            )
            purged.append(bid)
        if purged:
            db.commit()
    return purged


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


def enrich_book(book_id, online=True, force=False):
    """补全电子书封面与元数据。

    优先读 EPUB 内嵌封面（最快、最准）；PDF/MOBI/TXT 等没有内嵌封面的，
    用书名（必要时带作者）联网查。默认只填空白字段，不覆盖手工填写的内容；
    force=True 时按用户主动要求重新同步，允许覆盖已有封面和信息。
    """
    with DB_LOCK:
        row = db.execute("SELECT * FROM books WHERE id=?", (book_id,)).fetchone()
    if not row or row["deleted"]:
        return {"error": "book not found", "id": book_id}

    book = row_to_book(row)
    changes = {}
    updated = {}
    sources = []
    cover_url = book.get("cover_url")

    # 第一步：文件内嵌的元数据与封面（目前只有 EPUB 有统一格式）
    parsed = None
    cover_bytes = cover_ext = None
    filename = book.get("filename")
    if filename:
        fp = safe_path(filename)
        if fp and os.path.isfile(fp) and os.path.splitext(filename)[1].lower() == ".epub":
            try:
                parsed, cover_bytes, cover_ext = extract_epub_meta(fp)
            except Exception as e:
                sources.append("EPUB 解析失败：%s" % e)
        elif not fp or not os.path.isfile(fp):
            sources.append("文件不存在：%s" % filename)

    if parsed:
        for key in ENRICH_FIELDS:
            value = parsed.get(key)
            if not value:
                continue
            current = book.get(key)
            current_text = str(current).strip() if current not in (None, "") else ""
            stem = os.path.splitext(filename)[0]
            # 标题如果只是从文件名抄来的占位符（如 1752564509550），允许换成文件里的真书名
            placeholder_title = key == "title" and (
                current_text == stem or re.fullmatch(r"[0-9\s._-]{6,}", current_text or "")
            )
            if current_text and not placeholder_title and not force:
                continue  # 已有内容，不覆盖
            # 查到的和现有的一模一样就不写：否则「标题=文件名」的书每点一次
            # 批量补封面都会重写同名标题，永远报「补全 N 本」
            if str(value).strip() == current_text:
                continue
            changes[key] = value
            updated[key] = value
        sources.append("EPUB 内嵌信息")
        if cover_bytes:
            name = "%s.%s" % (re.sub(r"[^A-Za-z0-9_.-]", "_", book_id), cover_ext or "jpg")
            with open(os.path.join(COVER_DIR, name), "wb") as f:
                f.write(cover_bytes)
            cover_url = "/api/covers/" + name
            if cover_url != book.get("cover_url"):
                changes["cover_url"] = cover_url
                updated["cover_url"] = cover_url

    # 第二步：没有封面时按书名联网查（PDF/mobi/txt 主要靠这一步）
    if online and (force or not cover_url):
        title = clean_search_title(book.get("title"), filename)
        if title and not re.fullmatch(r"[0-9\s._-]+", title):
            meta = lookup_cover_by_title(title, book.get("author"), refresh=force)
            if meta and (meta.get("cover_url") or meta.get("title")):
                for key in ENRICH_FIELDS:
                    value = meta.get(key)
                    if not value:
                        continue
                    current = book.get(key)
                    current_text = str(current).strip() if current not in (None, "") else ""
                    stem = os.path.splitext(filename or "")[0]
                    placeholder_title = key == "title" and (
                        current_text == stem or re.fullmatch(r"[0-9\s._-]{6,}", current_text or "")
                    )
                    if current_text and not placeholder_title and not force:
                        continue
                    if str(value).strip() == current_text:
                        continue
                    changes[key] = value
                    updated[key] = value
                # force 时网络封面优先；正常情况下只在还没有封面时写入
                if meta.get("cover_url") and (force or not book.get("cover_url")):
                    cover_url = meta["cover_url"]
                    changes["cover_url"] = cover_url
                    updated["cover_url"] = cover_url
                src = SOURCE_NAMES.get(meta.get("source"), meta.get("source") or "网络")
                sources.append("按书名查到 (%s)" % src)
            else:
                sources.append("按书名没查到匹配的封面")
        else:
            sources.append("书名是占位符，无法按书名查询")

    ts = now_iso()

    if not changes:
        # 没补到东西也记一笔，下次批量补封面时先跳过它，不再反复联网
        with DB_LOCK:
            db.execute(
                "UPDATE books SET enrich_at=?, enrich_hit=0 WHERE id=?", (ts, book_id)
            )
            db.commit()
        return {
            "id": book_id,
            "updated": {},
            "cover_url": cover_url,
            "book": book,
            "message": "；".join(sources) or "信息与现有记录一致，没有需要补的字段",
        }

    changes["updated_at"] = ts
    changes["enrich_at"] = ts
    changes["enrich_hit"] = 1 if updated else 0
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
        "message": "；".join(sources),
    }


SOURCE_NAMES = {
    "openlibrary": "OpenLibrary",
    "showapi": "showapi",
    "douban": "豆瓣",
    "book-id-search": "书库检索",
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
    """批量补封面与元数据：EPUB 读内嵌，其它格式按书名联网查。

    默认跳过信息已经齐全的书；force 则把有文件的电子书都过一遍。
    """
    limit = max(1, min(int(limit or 50), 200))
    with DB_LOCK:
        rows = db.execute(
            "SELECT * FROM books WHERE deleted=0 AND type='ebook' AND filename IS NOT NULL AND filename<>''"
        ).fetchall()
    books = [row_to_book(r) for r in rows]
    skipped = 0
    if mode != "force":
        # 封面缺失的排前面，保证每轮优先补最需要的书
        books = [b for b in books if is_missing_meta(b)]
        books.sort(key=lambda b: 0 if not b.get("cover_url") else 1)
        # 7 天内试过、且当场没补到任何字段的书，这轮先跳过：
        # 否则每点一次「批量补封面」都对着同样几本查不到的书反复联网。
        cutoff = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat(
            timespec="milliseconds"
        ).replace("+00:00", "Z")

        def retryable(b):
            tried_at = b.get("enrich_at") or ""
            if int(b.get("enrich_hit") or 0) == 1:
                return True
            return not (tried_at and tried_at > cutoff)

        fresh = [b for b in books if retryable(b)]
        skipped = len(books) - len(fresh)
        books = fresh
    # total 只算这轮真正要处理的书：跳过的书不该混进进度分母，
    # 否则前端会显示「同步中 5/10」然后直接结束，看起来像少做了。
    total_found = len(books)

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
        "total": total_found,
        "remaining": max(0, len(books) - limit),
        "skipped": skipped,
        "updated": updated,
        "unchanged": unchanged,
        "failed": failed,
        "items": items,
    }


# ---- OPDS 目录（Kindle 越狱装 KOReader 后直接连书库） --------------------
# OPDS 1.1 是阅读器通用的「书架协议」，KOReader 原生支持：填一个地址就能
# 浏览书库、搜索、在线打开或下载电子书，不需要邮箱、数据线或外网账号。

OPDS_NAV_CT = "application/atom+xml;profile=opds-catalog;kind=navigation"
OPDS_ACQ_CT = "application/atom+xml;profile=opds-catalog;kind=acquisition"
OPDS_SEARCH_CT = "application/opensearchdescription+xml"
OPDS_MIME = {
    ".epub": "application/epub+zip",
    ".pdf": "application/pdf",
    ".mobi": "application/x-mobipocket-ebook",
    ".azw3": "application/x-mobipocket-ebook",
    ".azw": "application/x-mobipocket-ebook",
    ".txt": "text/plain",
    ".djvu": "image/vnd.djvu",
    ".fb2": "application/x-fb2",
}


def xesc(value):
    """XML 文本/属性转义（html.escape 对 XML 同样适用）。"""
    return html.escape(str(value if value is not None else ""), quote=True)


def opds_link(rel, href, ctype=None, title=None, length=None):
    attrs = 'rel="%s" href="%s"' % (xesc(rel), xesc(href))
    if ctype:
        attrs += ' type="%s"' % xesc(ctype)
    if title:
        attrs += ' title="%s"' % xesc(title)
    if length:
        attrs += ' length="%s"' % int(length)
    return "<link %s/>" % attrs


def opds_feed(title, feed_id, self_href, kind, entries, extra_links=None, opensearch=None):
    ctype = OPDS_NAV_CT if kind == "navigation" else OPDS_ACQ_CT
    parts = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<feed xmlns="http://www.w3.org/2005/Atom" '
        'xmlns:opds="http://opds-spec.org/2010/catalog" '
        'xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">',
        "<id>%s</id>" % xesc(feed_id),
        "<title>%s</title>" % xesc(title),
        "<updated>%s</updated>" % xesc(now_iso()),
        "<author><name>我的书库</name></author>",
        opds_link("self", self_href, ctype),
        opds_link("start", "/opds", OPDS_NAV_CT, "书库首页"),
    ]
    if extra_links:
        parts.extend(extra_links)
    if opensearch:
        parts.append(opds_link("search", "/opds/search.xml", OPDS_SEARCH_CT, "搜索书库"))
    parts.extend(entries)
    parts.append("</feed>")
    return "".join(parts)


def opds_nav_entry(title, href, uid=None, summary=None):
    e = [
        "<entry>",
        "<id>%s</id>" % xesc(uid or href),
        "<title>%s</title>" % xesc(title),
        "<updated>%s</updated>" % xesc(now_iso()),
    ]
    if summary:
        e.append("<summary>%s</summary>" % xesc(summary))
    e.append(opds_link("subsection", href, OPDS_ACQ_CT))
    e.append("</entry>")
    return "".join(e)


def opds_readable(book):
    """只把真正有文件的电子书放进 OPDS，避免出现点了下载却 404 的书。"""
    if book.get("deleted") or book.get("type") != "ebook":
        return False
    fn = book.get("filename")
    return bool(fn) and bool(safe_path(fn)) and os.path.isfile(safe_path(fn))


def opds_book_entry(book):
    fn = book.get("filename") or ""
    title = book.get("title") or os.path.splitext(os.path.basename(fn))[0] or "未命名"
    author = (book.get("author") or "").strip() or "未知作者"
    e = [
        "<entry>",
        "<id>%s</id>" % xesc("urn:booklib:" + str(book.get("id"))),
        "<title>%s</title>" % xesc(title),
        "<author><name>%s</name></author>" % xesc(author),
        "<updated>%s</updated>" % xesc(book.get("updated_at") or now_iso()),
    ]
    summary = (book.get("summary") or book.get("note") or "").strip()
    if summary:
        e.append("<summary>%s</summary>" % xesc(summary[:1000]))
    if book.get("publisher"):
        e.append("<dc:publisher xmlns:dc=\"http://purl.org/dc/elements/1.1/\">%s</dc:publisher>"
                 % xesc(book["publisher"]))
    for tag in (book.get("tags") or []):
        e.append('<category term="%s" label="%s"/>' % (xesc(tag), xesc(tag)))
    cover = book.get("cover_url")
    if cover:
        href = cover if cover.startswith("/") else "/api/covers/" + cover
        e.append(opds_link("http://opds-spec.org/image", href, "image/jpeg"))
        e.append(opds_link("http://opds-spec.org/image/thumbnail", href, "image/jpeg"))
    ext = os.path.splitext(fn)[1].lower()
    e.append(opds_link(
        "http://opds-spec.org/acquisition",
        "/api/files/" + urllib.parse.quote(fn),
        OPDS_MIME.get(ext, "application/octet-stream"),
        "下载/在线阅读",
        book.get("filesize"),
    ))
    e.append("</entry>")
    return "".join(e)


def opds_book_feed(title, self_href, books, page=1, per_page=50, total=None, extra_links=None):
    page = max(1, int(page or 1))
    per_page = max(1, min(int(per_page or 50), 200))
    total = total if total is not None else len(books)
    entries = [opds_book_entry(b) for b in books]
    links = list(extra_links or [])
    # OpenSearch 分页信息，KOReader 据此显示「下一页」
    links.append('<opensearch:totalResults xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">%d</opensearch:totalResults>' % total)
    links.append('<opensearch:startIndex xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">%d</opensearch:startIndex>' % ((page - 1) * per_page + 1))
    links.append('<opensearch:itemsPerPage xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">%d</opensearch:itemsPerPage>' % per_page)
    def page_href(p):
        sep = "&" if "?" in self_href else "?"
        return "%s%spage=%d&per_page=%d" % (self_href, sep, p, per_page)
    pages = max(1, (total + per_page - 1) // per_page)
    if page > 1:
        links.append(opds_link("previous", page_href(page - 1), OPDS_ACQ_CT, "上一页"))
    if page < pages:
        links.append(opds_link("next", page_href(page + 1), OPDS_ACQ_CT, "下一页"))
    return opds_feed(title, self_href, self_href, "acquisition", entries, links, opensearch=True)


def opds_query_books(where, args, order, page, per_page):
    """按条件查电子书，同时返回总数（不含 deleted / 无文件）。"""
    page = max(1, int(page or 1))
    per_page = max(1, min(int(per_page or 50), 200))
    where_sql = "deleted=0 AND type='ebook' AND filename IS NOT NULL AND filename<>''"
    if where:
        where_sql += " AND " + where
    with DB_LOCK:
        rows = db.execute("SELECT * FROM books WHERE " + where_sql + " ORDER BY " + order, args).fetchall()
    books = [row_to_book(r) for r in rows]
    # 文件被手工删掉的书直接跳过，避免 Kindle 点了下载 404
    books = [b for b in books if opds_readable(b)]
    total = len(books)
    return books[(page - 1) * per_page:page * per_page], total


CN_DIGITS = {"零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def cn_number(text):
    """简单中文数字解析（1-999），够用于「第三册」「全十二卷」。"""
    if not text:
        return None
    if text.isdigit():
        return int(text)
    if text == "十":
        return 10
    if "十" in text:
        head, _, tail = text.partition("十")
        tens = CN_DIGITS.get(head, 1) if head else 1
        ones = CN_DIGITS.get(tail, 0) if tail else 0
        return tens * 10 + ones
    return CN_DIGITS.get(text)


def volume_number(title):
    """从书名里猜册号：第3册 / 第三卷 / 「3：」这种前缀编号。猜不到返回 None。"""
    s = str(title or "")
    m = re.search(r"第\s*([0-9]{1,3}|[一二三四五六七八九十]{1,3})\s*[册卷部集]", s)
    if m:
        return cn_number(m.group(1))
    m = re.search(r"([0-9]{1,3})\s*[：:、]", s)
    if m:
        return int(m.group(1))
    return None


def volume_sort_key(title):
    n = volume_number(title)
    return (0, n, str(title or "")) if n else (1, 0, str(title or ""))


def render_opds_root():
    entries = [
        opds_nav_entry("全部电子书", "/opds/books", "urn:booklib:opds:all", "按最近更新排序，可翻页、可搜索"),
        opds_nav_entry("最近添加", "/opds/recent", "urn:booklib:opds:recent", "最新入库的电子书"),
        opds_nav_entry("正在阅读", "/opds/reading", "urn:booklib:opds:reading", "有阅读进度的书"),
        opds_nav_entry("按作者浏览", "/opds/authors", "urn:booklib:opds:authors"),
        opds_nav_entry("按标签浏览", "/opds/tags", "urn:booklib:opds:tags"),
        opds_nav_entry("按系列浏览", "/opds/series", "urn:booklib:opds:series", "同一套书收在一起"),
    ]
    return opds_feed("我的书库", "urn:booklib:opds", "/opds", "navigation", entries, opensearch=True)


def render_opds_search_xml():
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">'
        '<ShortName>搜索我的书库</ShortName>'
        '<Description>按书名、作者、出版社或标签搜索电子书</Description>'
        '<InputEncoding>UTF-8</InputEncoding>'
        '<Url type="%s" template="/opds/search?q={searchTerms}"/>' % OPDS_ACQ_CT
        + '</OpenSearchDescription>'
    )


def render_opds_group(kind):
    """作者 / 标签 / 出版社导航页。"""
    field = {"authors": "author", "tags": "tags", "publishers": "publishers"}.get(kind)
    if not field:
        return None
    with DB_LOCK:
        rows = db.execute(
            "SELECT * FROM books WHERE deleted=0 AND type='ebook' AND filename IS NOT NULL AND filename<>''"
        ).fetchall()
    books = [row_to_book(r) for r in rows if opds_readable(row_to_book(r))]
    counts = {}
    for b in books:
        values = b.get("tags") if field == "tags" else [b.get(field)]
        for v in (values or []):
            v = str(v).strip()
            if v:
                counts[v] = counts.get(v, 0) + 1
    target = {"authors": "author", "tags": "tag", "publishers": "publisher"}[kind]
    entries = [
        opds_nav_entry("%s（%d）" % (name, n), "/opds/%s/%s" % (target, urllib.parse.quote(name)),
                       "urn:booklib:opds:%s:%s" % (kind, name))
        for name, n in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    return opds_feed("按%s浏览" % {"authors": "作者", "tags": "标签", "publishers": "出版社"}[kind],
                     "urn:booklib:opds:" + kind, "/opds/" + kind, "navigation", entries)


def render_opds(handler, path, query):
    """路由分发：返回 (xml, content_type)，未知路径返回 None。"""
    qparam = lambda k: (query.get(k) or [""])[0]
    page, per = qparam("page") or 1, qparam("per_page") or 50
    if path == "/opds":
        return render_opds_root(), OPDS_NAV_CT
    if path == "/opds/search.xml":
        return render_opds_search_xml(), OPDS_SEARCH_CT
    if path == "/opds/books":
        books, total = opds_query_books("", [], "updated_at DESC", page, per)
        return opds_book_feed("全部电子书", "/opds/books", books, page, per, total), OPDS_ACQ_CT
    if path == "/opds/recent":
        books, total = opds_query_books("", [], "created_at DESC", page, per)
        return opds_book_feed("最近添加", "/opds/recent", books, page, per, total), OPDS_ACQ_CT
    if path == "/opds/reading":
        with DB_LOCK:
            ids = [r["book_id"] for r in db.execute(
                "SELECT book_id, MAX(updated_at) AS updated_at FROM user_progress "
                "WHERE percentage>0 GROUP BY book_id ORDER BY updated_at DESC"
            ).fetchall()]
        books, total = opds_query_books("", [], "updated_at DESC", 1, 500)
        order = {bid: i for i, bid in enumerate(ids)}
        books = sorted([b for b in books if b["id"] in order], key=lambda b: order[b["id"]])
        total = len(books)
        subset = books[(int(page) - 1) * int(per):int(page) * int(per)]
        return opds_book_feed("正在阅读", "/opds/reading", subset, page, per, total), OPDS_ACQ_CT
    if path in ("/opds/authors", "/opds/tags", "/opds/publishers"):
        return render_opds_group(path.rsplit("/", 1)[-1]), OPDS_NAV_CT
    if path == "/opds/series":
        with DB_LOCK:
            rows = db.execute(
                "SELECT series, COUNT(*) AS n FROM books WHERE deleted=0 AND type='ebook' "
                "AND filename IS NOT NULL AND filename<>'' "
                "AND series IS NOT NULL AND TRIM(series)<>'' "
                "GROUP BY series ORDER BY n DESC, series"
            ).fetchall()
        entries = [
            opds_nav_entry("%s（%d 本）" % (r["series"], r["n"]),
                           "/opds/series/" + urllib.parse.quote(r["series"]),
                           "urn:booklib:opds:series:" + r["series"])
            for r in rows
        ]
        return opds_feed("按系列浏览", "urn:booklib:opds:series", "/opds/series",
                         "navigation", entries), OPDS_NAV_CT
    if path.startswith("/opds/series/"):
        name = urllib.parse.unquote(path[len("/opds/series/"):])
        with DB_LOCK:
            rows = db.execute(
                "SELECT * FROM books WHERE deleted=0 AND series=? ORDER BY updated_at DESC", (name,)
            ).fetchall()
        books = [row_to_book(r) for r in rows if opds_readable(row_to_book(r))]
        books.sort(key=lambda b: volume_sort_key(b.get("title") or ""))
        total = len(books)
        subset = books[(int(page) - 1) * int(per):int(page) * int(per)]
        return opds_book_feed("系列：%s" % name, path, subset, page, per, total), OPDS_ACQ_CT
    if path == "/opds/search":
        term = qparam("q").strip()
        if not term:
            return opds_book_feed("搜索", "/opds/search", [], page, per, 0), OPDS_ACQ_CT
        like = "%" + term + "%"
        books, total = opds_query_books(
            "(title LIKE ? OR author LIKE ? OR publisher LIKE ? OR tags LIKE ? OR isbn LIKE ? OR filename LIKE ?)",
            [like] * 6, "updated_at DESC", page, per,
        )
        return opds_book_feed("搜索：%s" % term,
                              "/opds/search?q=" + urllib.parse.quote(term),
                              books, page, per, total), OPDS_ACQ_CT
    for prefix, field in (("/opds/author/", "author"), ("/opds/tag/", "tags"),
                          ("/opds/publisher/", "publisher")):
        if path.startswith(prefix):
            value = urllib.parse.unquote(path[len(prefix):])
            if field == "tags":
                books, total = opds_query_books("tags LIKE ?", ["%\"%s\"%" % value],
                                                "updated_at DESC", page, per)
            else:
                books, total = opds_query_books(field + "=?", [value],
                                                "updated_at DESC", page, per)
            return opds_book_feed("%s：%s" % ({"author": "作者", "tags": "标签", "publisher": "出版社"}[field], value),
                                  path, books, page, per, total), OPDS_ACQ_CT
    return None


def send_json(handler, code, obj):
    body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Access-Control-Allow-Origin", "*")
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler._write_body(body)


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

    def _write_body(self, data):
        """统一写出响应体；HEAD 请求只发头不发 body。"""
        if not getattr(self, "_head_only", False) and data:
            self.wfile.write(data)

    def do_HEAD(self):
        """KOReader 等 OPDS 客户端会先 HEAD 预检资源，不支持会拿到 501 而报「无法获得书目信息」。

        复用 do_GET 的路由逻辑发出完全一致的响应头，但置位标志让 _write_body 跳过正文。
        """
        self._head_only = True
        try:
            self.do_GET()
        finally:
            self._head_only = False

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        # 公开入口：健康检查、App 版本、APK 下载、封面图、OPDS
        public = (
            path in ("/api/health", "/api/app/version", "/api/app/version-compat", "/api")
            or path.startswith("/api/covers/")
            or path in ("/download", "/")
            or path.startswith("/download/")
            or path == "/opds"
            or path.startswith("/opds/")
        )
        user = current_user(self, query)
        if not public and not user:
            return send_json(self, 401, {"error": "请先登录"})

        if path == "/api/health":
            return send_json(self, 200, {"ok": True, "time": now_iso()})

        # OPDS 目录：KOReader / 其他阅读器用这个地址连书库
        if path == "/opds" or path.startswith("/opds/"):
            result = render_opds(self, path, query)
            if result:
                xml, ctype = result
                return self.send_xml(xml, ctype)

        if path == "/api/stats":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            return send_json(self, 200, compute_stats(attach_progress(active_books(), user["id"])))

        if path == "/api/app/version":
            return send_json(self, 200, read_app_version())
        if path == "/api/app/version-compat":
            return send_json(self, 200, read_app_version(COMPAT_VERSION_FILE, COMPAT_APK_FILENAME))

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
                    "/api/health", "/api/stats", "/api/app/version", "/api/app/version-compat",
                    "/api/books", "/api/books/batch/enrich", "/api/books/{id}/enrich",
                    "/api/books/find", "/api/books/import",
                    "/api/recycle", "/api/recycle/restore", "/api/recycle/purge",
                    "/api/progress", "/api/isbn/{isbn}", "/api/search/title?q={书名}",
                    "/api/files/{filename}", "/api/series", "/api/books/batch/series",
                    "/opds", "/opds/books", "/opds/search?q=", "/download"
                ],
            })

        if path == "/api/auth/me":
            return send_json(self, 200, {"user": public_user(user)})

        if path == "/api/me/reading":
            return send_json(self, 200, user_reading_payload(user, include_books=True))

        if path == "/api/users/reading":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            with DB_LOCK:
                urows = db.execute(
                    "SELECT * FROM users ORDER BY created_at, username"
                ).fetchall()
            out = []
            for r in urows:
                ur = dict(r)
                payload = user_reading_payload(ur, include_books=False)
                out.append({
                    "user": payload["user"],
                    "assigned_count": payload["assigned_count"],
                    "reading_books": payload["reading_books"],
                    "finished": payload["finished"],
                    "total_seconds": payload["total_seconds"],
                    "today_seconds": payload["today_seconds"],
                    "week_seconds": payload["week_seconds"],
                    "month_seconds": payload["month_seconds"],
                    "last_read_at": payload["last_read_at"],
                })
            return send_json(self, 200, {"users": out})

        if path.startswith("/api/users/") and path.endswith("/reading"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            uid = urllib.parse.unquote(path[len("/api/users/"):-len("/reading")])
            with DB_LOCK:
                urow = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            if not urow:
                return send_json(self, 404, {"error": "用户不存在"})
            return send_json(self, 200, user_reading_payload(dict(urow), include_books=True))

        if path == "/api/users":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            with DB_LOCK:
                urows = db.execute(
                    "SELECT * FROM users ORDER BY created_at, username"
                ).fetchall()
            users = []
            for r in urows:
                u = public_user(r)
                u["assignments"] = user_assignment_payload(r["id"])
                users.append(u)
            return send_json(self, 200, {"users": users})

        if path == "/api/books/find":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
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
            sql = "SELECT * FROM books WHERE " + " AND ".join(where) + " ORDER BY created_at DESC"
            with DB_LOCK:
                rows = db.execute(sql, args).fetchall()
            books = [row_to_book(r) for r in rows]
            books = filter_books_for_user(user, books)
            books = sort_books_by_recent_read(attach_progress(books, user["id"]))
            return send_json(self, 200, {"books": books, "serverTime": now_iso()})

        if path == "/api/recycle":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            return send_json(self, 200, {
                "books": attach_progress(deleted_books(), user["id"]),
                "serverTime": now_iso(),
            })

        if path == "/api/series":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            with DB_LOCK:
                rows = db.execute(
                    "SELECT series, COUNT(*) AS n FROM books "
                    "WHERE deleted=0 AND series IS NOT NULL AND TRIM(series)<>'' "
                    "GROUP BY series ORDER BY n DESC, series"
                ).fetchall()
            return send_json(self, 200, {
                "series": [{"name": r["series"], "count": r["n"]} for r in rows],
            })

        if path == "/api/progress":
            since = (query.get("since") or [""])[0]
            sql = "SELECT book_id, percentage, location, updated_at FROM user_progress WHERE user_id=?"
            args = [user["id"]]
            if since:
                sql += " AND updated_at>?"
                args.append(since)
            with DB_LOCK:
                rows = db.execute(sql + " ORDER BY updated_at", args).fetchall()
            return send_json(self, 200, {
                "progress": [dict(r) for r in rows],
                "serverTime": now_iso(),
            })

        if path == "/api/search/title":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            q = (query.get("q") or [""])[0]
            try:
                limit = max(1, min(30, int((query.get("limit") or ["12"])[0])))
            except (ValueError, TypeError):
                limit = 12
            return send_json(self, 200, search_books_by_title(q, limit))

        if path.startswith("/api/isbn/"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            return send_json(self, 200, get_isbn_meta(path[len("/api/isbn/"):]))

        if path.startswith("/api/covers/"):
            name = os.path.basename(urllib.parse.unquote(path[len("/api/covers/"):]))
            fp = os.path.join(COVER_DIR, name)
            return self.send_file(fp, download=False)

        if path.startswith("/api/files/"):
            fp = safe_path(path[len("/api/files/"):])
            if not fp:
                return send_json(self, 400, {"error": "bad filename"})
            fname = os.path.basename(fp)
            with DB_LOCK:
                brow = db.execute(
                    "SELECT * FROM books WHERE deleted=0 AND filename=? LIMIT 1", (fname,)
                ).fetchone()
            if not is_admin_user(user):
                if not brow or not user_can_access_book(user, row_to_book(brow)):
                    return send_json(self, 403, {"error": "无权访问这本书"})
            return self.send_file(fp, download="download" in query)

        if path == "/download" or path == "/":
            return self.send_html(render_download_page(compute_stats(active_books()), read_app_version()))

        if path.startswith("/download/"):
            filename = os.path.basename(urllib.parse.unquote(path[len("/download/"):]))
            # 只允许下载标准版或兼容版安装包，避免任意文件读取
            allowed = {APK_FILENAME, COMPAT_APK_FILENAME}
            for _vf in (APP_VERSION_FILE, COMPAT_VERSION_FILE):
                try:
                    with open(_vf, "r", encoding="utf-8") as _f:
                        _d = json.load(_f)
                    if isinstance(_d, dict) and _d.get("filename"):
                        allowed.add(os.path.basename(str(_d["filename"])))
                except Exception:
                    pass
            if not filename or filename not in allowed:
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
        self._write_body(body)

    def send_xml(self, content, ctype=OPDS_NAV_CT):
        body = content.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self._write_body(body)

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
        if not getattr(self, "_head_only", False):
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

        if path == "/api/auth/login":
            body = self.read_json()
            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "")
            if not username or not password:
                return send_json(self, 400, {"error": "请输入账号和密码"})
            with DB_LOCK:
                row = db.execute(
                    "SELECT * FROM users WHERE username=? LIMIT 1", (username,)
                ).fetchone()
            if not row or not verify_password(password, row["password_hash"]):
                return send_json(self, 401, {"error": "账号或密码错误"})
            if row["disabled"]:
                return send_json(self, 403, {"error": "账号已停用，请联系管理员"})
            token = create_session(row["id"])
            return send_json(self, 200, {"token": token, "user": public_user(row)})

        user = current_user(self, None)
        if not user:
            return send_json(self, 401, {"error": "请先登录"})

        if path == "/api/auth/logout":
            tok = token_from_request(self, None)
            if tok:
                with DB_LOCK:
                    db.execute("DELETE FROM sessions WHERE token=?", (tok,))
                    db.commit()
            return send_json(self, 200, {"ok": True})

        if path == "/api/auth/password":
            body = self.read_json()
            old_pw = str(body.get("old_password") or "")
            new_pw = str(body.get("new_password") or "")
            if len(new_pw) < 4:
                return send_json(self, 400, {"error": "新密码至少 4 位"})
            with DB_LOCK:
                row = db.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
            if not row or not verify_password(old_pw, row["password_hash"]):
                return send_json(self, 400, {"error": "原密码不正确"})
            with DB_LOCK:
                db.execute(
                    "UPDATE users SET password_hash=?, updated_at=? WHERE id=?",
                    (hash_password(new_pw), now_iso(), user["id"]),
                )
                db.commit()
            return send_json(self, 200, {"ok": True})

        # ---- 用户管理（仅管理员） ----
        if path == "/api/users":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            body = self.read_json()
            username = str(body.get("username") or "").strip()
            password = str(body.get("password") or "")
            role = "admin" if body.get("role") == "admin" else "user"
            display_name = str(body.get("display_name") or "").strip() or username
            if not username or len(password) < 4:
                return send_json(self, 400, {"error": "账号必填，密码至少 4 位"})
            ts = now_iso()
            uid = "u-" + uuid.uuid4().hex[:12]
            with DB_LOCK:
                exists = db.execute(
                    "SELECT 1 FROM users WHERE username=? LIMIT 1", (username,)
                ).fetchone()
                if exists:
                    return send_json(self, 409, {"error": "该账号已存在"})
                db.execute(
                    "INSERT INTO users(id,username,display_name,password_hash,role,disabled,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,0,?,?)",
                    (uid, username, display_name, hash_password(password), role, ts, ts),
                )
                db.commit()
                row = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            u = public_user(row)
            u["assignments"] = {"book_ids": [], "series": []}
            return send_json(self, 200, {"user": u})

        if path.startswith("/api/users/") and path.endswith("/assignments"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            uid = urllib.parse.unquote(path[len("/api/users/"):-len("/assignments")])
            with DB_LOCK:
                urow = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            if not urow:
                return send_json(self, 404, {"error": "用户不存在"})
            body = self.read_json()
            book_ids = [str(x) for x in (body.get("book_ids") or []) if str(x).strip()]
            series = sorted({clean_series(x) for x in (body.get("series") or []) if clean_series(x)})
            ts = now_iso()
            with DB_LOCK:
                db.execute("DELETE FROM assignments WHERE user_id=?", (uid,))
                for bid in book_ids:
                    if db.execute("SELECT 1 FROM books WHERE id=? AND deleted=0", (bid,)).fetchone():
                        db.execute(
                            "INSERT OR IGNORE INTO assignments(user_id,kind,value,created_at) VALUES(?,?,?,?)",
                            (uid, "book", bid, ts),
                        )
                for name in series:
                    db.execute(
                        "INSERT OR IGNORE INTO assignments(user_id,kind,value,created_at) VALUES(?,?,?,?)",
                        (uid, "series", name, ts),
                    )
                db.commit()
            return send_json(self, 200, {"ok": True, "assignments": user_assignment_payload(uid)})

        if path.startswith("/api/users/"):
            # 修改用户（显示名 / 角色 / 停用 / 管理员重置密码）
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            uid = urllib.parse.unquote(path[len("/api/users/"):])
            with DB_LOCK:
                row = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            if not row:
                return send_json(self, 404, {"error": "用户不存在"})
            body = self.read_json()
            new_role = row["role"]
            if "role" in body:
                new_role = "admin" if body.get("role") == "admin" else "user"
            new_disabled = row["disabled"]
            if "disabled" in body:
                new_disabled = 1 if body.get("disabled") else 0
            new_name = row["display_name"]
            if "display_name" in body:
                new_name = str(body.get("display_name") or "").strip() or row["username"]
            # 至少保留一个可用的管理员
            if row["role"] == "admin" and (new_role != "admin" or new_disabled):
                with DB_LOCK:
                    others = db.execute(
                        "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND disabled=0 AND id<>?",
                        (uid,),
                    ).fetchone()["n"]
                if not others:
                    return send_json(self, 400, {"error": "至少要保留一个可用的管理员"})
            if uid == user["id"] and new_disabled:
                return send_json(self, 400, {"error": "不能停用当前登录的账号"})
            new_pw = str(body.get("password") or "")
            if new_pw and len(new_pw) < 4:
                return send_json(self, 400, {"error": "密码至少 4 位"})
            with DB_LOCK:
                db.execute(
                    "UPDATE users SET display_name=?, role=?, disabled=?, updated_at=? WHERE id=?",
                    (new_name, new_role, new_disabled, now_iso(), uid),
                )
                if new_pw:
                    db.execute(
                        "UPDATE users SET password_hash=?, updated_at=? WHERE id=?",
                        (hash_password(new_pw), now_iso(), uid),
                    )
                if new_disabled:
                    db.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
                db.commit()
                row = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
            u = public_user(row)
            u["assignments"] = user_assignment_payload(uid)
            return send_json(self, 200, {"user": u})

        if path == "/api/reading":
            body = self.read_json()
            items = body.get("items") if isinstance(body.get("items"), list) else [body]
            saved = 0
            for it in items:
                if not isinstance(it, dict):
                    continue
                bid = str(it.get("book_id") or "").strip()
                if not bid:
                    continue
                saved += add_reading_seconds(user["id"], bid, it.get("seconds"))
            return send_json(self, 200, {"ok": True, "saved": saved})

        # 回收站：复原与彻底删除。ids 来自 body，单个 id 也接受。
        if path in ("/api/recycle/restore", "/api/recycle/purge"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            body = self.read_json()
            ids = body.get("ids")
            if ids is None and body.get("id") is not None:
                ids = [body.get("id")]
            if not isinstance(ids, list):
                return send_json(self, 400, {"error": "ids must be a list"})
            if path.endswith("/restore"):
                applied = restore_books(ids)
                return send_json(self, 200, {"applied": applied, "serverTime": now_iso()})
            purged = purge_books(ids)
            return send_json(self, 200, {"purged": purged, "serverTime": now_iso()})

        if path == "/api/books" or path == "/api/sync":
            if path == "/api/books" and not is_admin_user(user):
                return send_json(self, 403, {"error": "普通用户只能阅读，不能修改书库"})
            body = self.read_json()
            if path == "/api/books":
                changes = [{"op": "upsert", "book": body}]
                applied = apply_changes(changes)
            else:
                raw_changes = body.get("changes") or []
                if not isinstance(raw_changes, list):
                    return send_json(self, 400, {"error": "changes must be a list"})
                if is_admin_user(user):
                    applied = apply_changes(raw_changes) if raw_changes else []
                else:
                    # 普通用户只拉书单：本地遗留的改动全部确认丢弃，不写库
                    applied = [str(c.get("key")) for c in raw_changes if isinstance(c, dict) and c.get("key")]
            since = (body.get("since") or "") if path == "/api/sync" else ""
            where, args = (["updated_at>?"], [since]) if since else (["1=1"], [])
            with DB_LOCK:
                rows = db.execute("SELECT * FROM books WHERE " + " AND ".join(where) + " ORDER BY updated_at", args).fetchall()
                all_active_rows = db.execute("SELECT * FROM books WHERE deleted=0").fetchall()
                # 墓碑（被彻底删除的书）：下发给 App，让它把本地仍有缓存副本的书标成「远程已删」。
                # 用同一 since 做增量；首次同步（since 为空）下发全部，保证历史已删书也能显示角标。
                if since:
                    tomb_rows = db.execute(
                        "SELECT book_id, purged_at FROM tombstones WHERE purged_at>? ORDER BY purged_at",
                        (since,),
                    ).fetchall()
                else:
                    tomb_rows = db.execute(
                        "SELECT book_id, purged_at FROM tombstones ORDER BY purged_at"
                    ).fetchall()
            out_books = filter_books_for_user(user, [row_to_book(r) for r in rows])
            active_ids = [
                b["id"]
                for b in filter_books_for_user(user, [row_to_book(r) for r in all_active_rows])
            ]
            purged = [{"id": r["book_id"], "purged_at": r["purged_at"]} for r in tomb_rows]
            return send_json(self, 200, {"applied": applied, "books": attach_progress(out_books, user["id"]), "purged": purged, "activeIds": active_ids, "serverTime": now_iso()})

        # 入库前判重：App 扫码 / 导入文件都先问这里，避免同一本书重复入库。
        # 返回 duplicate=true 时带上已有的那条，客户端直接提示「书库里已经有这本」。
        if path == "/api/books/import":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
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

        # 把多本书归到同一个系列（书架折叠成一个文件夹）；series 传空 = 移出系列
        if path == "/api/books/batch/series":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            body = self.read_json()
            ids = body.get("ids") or []
            if not isinstance(ids, list) or not ids:
                return send_json(self, 400, {"error": "ids 不能为空"})
            name = clean_series(body.get("series"))
            ts = now_iso()
            updated = 0
            with DB_LOCK:
                for bid in ids[:300]:
                    # 已删除的书（例如 PC 端删的、App 本地还留着缓存副本）也要能改系列：
                    # 否则 App 上「移出系列」会静默失败——UPDATE 命中 0 行，
                    # 接口却仍返回 ok，UI 误报成功。
                    cur = db.execute(
                        "UPDATE books SET series=?, updated_at=? WHERE id=?",
                        (name, ts, str(bid)),
                    )
                    updated += cur.rowcount or 0
                db.commit()
            return send_json(self, 200, {"ok": True, "series": name, "updated": updated})

        if path == "/api/progress":
            body = self.read_json()
            items = body.get("items")
            if items is None and body.get("book_id"):
                items = [body]
            if not isinstance(items, list):
                return send_json(self, 400, {"error": "items must be a list"})
            applied = []
            uid = user["id"]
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
                    if isinstance(location, str) and not location.strip():
                        location = None
                    existing = db.execute(
                        "SELECT percentage, location, updated_at FROM user_progress WHERE user_id=? AND book_id=?",
                        (uid, bid),
                    ).fetchone()
                    old_ts = (existing["updated_at"] or "") if existing else ""
                    # 进度保存的是「最近一次读到的位置」，不是「读得最远」：
                    # 用户可以往回翻、重读前面的章节，百分比和位置都必须跟着退回真实位置。
                    # 唯一要防的是离线补传的旧队列把新位置盖掉：时间戳比库里旧的直接忽略。
                    if existing and old_ts and str(ts) < old_ts:
                        applied.append(bid)  # 旧数据不采纳，但算已处理，让客户端清掉队列
                        continue
                    db.execute(
                        "INSERT INTO user_progress(user_id,book_id,percentage,location,updated_at) VALUES(?,?,?,?,?) "
                        "ON CONFLICT(user_id,book_id) DO UPDATE SET percentage=excluded.percentage,"
                        "location=excluded.location,updated_at=excluded.updated_at",
                        (uid, bid, pct, location, str(ts)),
                    )
                    applied.append(bid)
                db.commit()
            return send_json(self, 200, {"applied": applied, "serverTime": now_iso()})

        if path == "/api/books/batch/enrich":
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            body = self.read_json()
            mode = body.get("mode") or "missing"
            limit = int(body.get("limit") or 50)
            return send_json(self, 200, enrich_many(mode, limit))

        if path.startswith("/api/books/") and path.endswith("/enrich"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            bid = urllib.parse.unquote(path[len("/api/books/"):-len("/enrich")])
            if not bid:
                return send_json(self, 400, {"error": "bad id"})
            body = self.read_json()
            return send_json(self, 200, enrich_book(bid, force=bool(body.get("force"))))

        if path.startswith("/api/upload/"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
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
        path = parsed.path
        user = current_user(self, None)
        if not user:
            return send_json(self, 401, {"error": "请先登录"})
        if path.startswith("/api/users/"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "需要管理员权限"})
            uid = urllib.parse.unquote(path[len("/api/users/"):])
            if uid == user["id"]:
                return send_json(self, 400, {"error": "不能删除当前登录的账号"})
            with DB_LOCK:
                row = db.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()
                if not row:
                    return send_json(self, 404, {"error": "用户不存在"})
                if row["role"] == "admin":
                    others = db.execute(
                        "SELECT COUNT(*) AS n FROM users WHERE role='admin' AND disabled=0 AND id<>?",
                        (uid,),
                    ).fetchone()["n"]
                    if not others:
                        return send_json(self, 400, {"error": "至少要保留一个可用的管理员"})
                db.execute("DELETE FROM sessions WHERE user_id=?", (uid,))
                db.execute("DELETE FROM assignments WHERE user_id=?", (uid,))
                db.execute("DELETE FROM user_progress WHERE user_id=?", (uid,))
                db.execute("DELETE FROM reading_stats WHERE user_id=?", (uid,))
                db.execute("DELETE FROM users WHERE id=?", (uid,))
                db.commit()
            return send_json(self, 200, {"id": uid, "deleted": True})
        if path.startswith("/api/books/"):
            if not is_admin_user(user):
                return send_json(self, 403, {"error": "普通用户只能阅读，不能删除图书"})
            bid = urllib.parse.unquote(path[len("/api/books/"):])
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
