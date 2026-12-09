import React, { useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import BookDialog from "./BookDialog";
import BookDetail from "./BookDetail";
import FilterBar, { applyFilters } from "./FilterBar";
import { useServerBooks, matches, coverLetter, progressText } from "./hooks";
import type { ServerBook } from "../../services/libraryApi";
import {
  bookCoverUrl,
  enrichAll,
  formatSize,
  uploadEbook,
} from "../../services/libraryApi";
import { openServerBook } from "../../utils/file/serverBook";
import { invalidateProgressCache } from "../../utils/reader/readerProgress";

type SortKey = "recent" | "title" | "author" | "size";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "recent", label: "最近更新" },
  { key: "title", label: "按书名" },
  { key: "author", label: "按作者" },
  { key: "size", label: "按文件大小" },
];

export default function EbookPage() {
  const { books, loading, error, reload } = useServerBooks("ebook");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [status, setStatus] = useState("");
  const [tag, setTag] = useState("");
  const [editing, setEditing] = useState<ServerBook | null>(null);
  const [detail, setDetail] = useState<ServerBook | null>(null);
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [enriching, setEnriching] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const list = useMemo(() => {
    const filtered = applyFilters(
      books.filter((b) => matches(b, query)),
      status,
      tag
    );
    const sorted = [...filtered];
    if (sort === "title") {
      sorted.sort((a, b) => a.title.localeCompare(b.title, "zh-Hans-CN"));
    } else if (sort === "author") {
      sorted.sort((a, b) =>
        (a.author || "").localeCompare(b.author || "", "zh-Hans-CN")
      );
    } else if (sort === "size") {
      sorted.sort((a, b) => (b.filesize || 0) - (a.filesize || 0));
    }
    return sorted;
  }, [books, query, sort, status, tag]);

  const filtering = !!query || !!status || !!tag;

  const handleFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const arr = Array.from(files);
    setUploading(arr.length);
    let ok = 0;
    for (const file of arr) {
      try {
        await uploadEbook(file);
        ok += 1;
      } catch (e) {
        toast.error(`${file.name} 上传失败`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (ok) toast.success(`已导入 ${ok} 本电子书`);
    if (fileRef.current) fileRef.current.value = "";
    reload(true);
  };

  /** 批量补封面：EPUB 读内嵌，PDF/mobi 等按书名联网查，先把缺的补齐 */
  const handleEnrichAll = async () => {
    if (enriching) return;
    setEnriching("准备中…");
    try {
      let total = 0;
      let failed = 0;
      let first = true;
      // 服务端一次最多处理 50 本，按 remaining 继续，直到处理完
      for (let round = 0; round < 20; round += 1) {
        const res = await enrichAll("missing", 50);
        if (first) {
          if (!res.total) {
            toast("没有需要补信息的书，封面已经很齐");
            return;
          }
          first = false;
        }
        total += res.updated;
        failed += res.failed;
        setEnriching(
          `同步中 ${Math.min(res.scanned, res.total)}/${res.total}…`
        );
        if (!res.remaining) break;
      }
      if (total) {
        toast.success(
          `已补全 ${total} 本${failed ? `（${failed} 本解析失败）` : ""}`
        );
      } else {
        toast("文件里的信息与现有记录一致");
      }
      reload(true);
    } catch (e) {
      toast.error("批量补封面失败，请确认书库服务可用");
    } finally {
      setEnriching("");
    }
  };

  const handleRead = (book: ServerBook) => {
    if (!book.filename) {
      toast.error("这本书还没有文件，请先导入电子书文件");
      return;
    }
    try {
      // 进度可能在别的设备上更新过，进阅读页前清掉缓存
      invalidateProgressCache();
      openServerBook(book);
    } catch (e) {
      toast.error((e as any)?.message || "打开失败");
    }
  };

  const readingCount = books.filter((b) => b.status === "在读").length;

  return (
    <PageShell
      title="电子书"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error
            ? "书库未连接"
            : `共 ${books.length} 本 · 正在读 ${readingCount}`}
        </>
      }
      actions={
        <>
          <button
            className="sj-btn primary"
            onClick={() => fileRef.current?.click()}
            disabled={uploading > 0}
          >
            {uploading > 0 ? `上传中 ${uploading}` : "导入电子书"}
          </button>
          <button
            className="sj-btn"
            onClick={handleEnrichAll}
            disabled={!!enriching}
            title="批量补书名、作者、出版社与封面：EPUB 从文件里取，PDF/mobi 等按书名联网查，已有信息不动"
          >
            {enriching || "批量补封面"}
          </button>
          <button className="sj-btn" onClick={() => setAdding(true)}>
            补录信息
          </button>
          <button className="sj-btn ghost" onClick={() => reload()}>
            刷新
          </button>
        </>
      }
      filters={
        <FilterBar
          books={books}
          status={status}
          onStatus={setStatus}
          tag={tag}
          onTag={setTag}
        />
      }
      toolbar={
        <>
          <div className="sj-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <circle cx="11" cy="11" r="7" strokeWidth="2" />
              <path d="m20 20-3.6-3.6" strokeWidth="2" />
            </svg>
            <input
              className="sj-input"
              placeholder="搜索书名、作者、出版社"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            className="sj-select"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
          >
            {SORTS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          <span className="sj-badge grey">
            {filtering ? `筛选出 ${list.length} 本` : `${books.length} 本电子书`}
          </span>
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        accept=".epub,.pdf,.mobi,.azw3,.azw,.txt,.fb2,.cbz,.cbr,.md,.docx,.html"
        onChange={(e) => handleFiles(e.target.files)}
      />

      {loading ? (
        <div className="sj-loading">
          <i className="sj-spinner" />
          正在读取书库…
        </div>
      ) : error ? (
        <div className="sj-empty">
          <div className="sj-empty-mark">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 8v5m0 3.5h.01M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <h3>连接不上书库</h3>
          <p>
            请确认 8102 服务可用，或在「我的」里检查书库地址。
            <br />
            <span style={{ opacity: 0.7 }}>{error}</span>
          </p>
          <button
            className="sj-btn primary"
            style={{ marginTop: 12 }}
            onClick={() => reload()}
          >
            重新连接
          </button>
        </div>
      ) : list.length === 0 ? (
        <div className="sj-empty">
          <div className="sj-empty-mark">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5V5.5Z"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path d="M19 18v3H6.5A2.5 2.5 0 0 1 4 18.5" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </div>
          <h3>{filtering ? "没有匹配的电子书" : "书架上还没有电子书"}</h3>
          <p>
            {filtering
              ? "换个关键词，或清空状态 / 标签筛选试试。"
              : "导入 EPUB、PDF、MOBI 等文件，文件会存到服务器，App 与电脑看到的是同一份书库。"}
          </p>
          {!filtering && (
            <button
              className="sj-btn primary"
              style={{ marginTop: 12 }}
              onClick={() => fileRef.current?.click()}
            >
              导入电子书
            </button>
          )}
        </div>
      ) : (
        <div className="sj-grid">
          {list.map((book) => (
            <div
              key={book.id}
              className="sj-card"
              onClick={() => setDetail(book)}
              onDoubleClick={() => handleRead(book)}
            >
              <div className={book.status === "在读" ? "sj-cover is-reading" : "sj-cover"}>
                {bookCoverUrl(book) ? (
                  <img
                    src={bookCoverUrl(book)}
                    alt={book.title}
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.display = "none";
                    }}
                  />
                ) : null}
                <div className="sj-cover-fallback">{coverLetter(book.title)}</div>
                {book.status === "在读" ? (
                  <span className="sj-cover-flag">正在读</span>
                ) : null}
                <div className="sj-card-actions">
                  <button
                    className="sj-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRead(book);
                    }}
                  >
                    阅读
                  </button>
                </div>
              </div>
              <div className="sj-card-title" title={book.title}>
                {book.title}
              </div>
              <div className="sj-card-meta">
                {book.filename ? (
                  <span
                    className={
                      (book.filename || "").toLowerCase().endsWith(".epub")
                        ? "sj-badge fmt epub"
                        : "sj-badge fmt"
                    }
                  >
                    {(book.filename || "").split(".").pop()?.toUpperCase()}
                  </span>
                ) : null}
                {book.status ? (
                  <span
                    className={
                      book.status === "在读" ? "sj-badge live" : "sj-badge"
                    }
                  >
                    {book.status}
                  </span>
                ) : null}
                <span>{formatSize(book.filesize)}</span>
              </div>
              {progressText(book) ? (
                <div
                  className="sj-progress"
                  title={`阅读进度 ${progressText(book)}`}
                >
                  <div className="sj-progress-bar">
                    <i
                      style={{
                        width: `${Math.min(100, Number(book.progress || 0))}%`,
                      }}
                    />
                  </div>
                  <span
                    className={
                      Number(book.progress || 0) >= 99.5
                        ? "sj-progress-text done"
                        : "sj-progress-text"
                    }
                  >
                    {progressText(book)}
                  </span>
                </div>
              ) : (book.tags || []).length ? (
                <div className="sj-card-meta">
                  {(book.tags || []).slice(0, 3).map((t) => (
                    <span key={t} className="sj-badge grey">
                      {t}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      {detail && (
        <BookDetail
          book={detail}
          onClose={() => setDetail(null)}
          onChanged={() => reload(true)}
          onUpdated={() => reload(true)}
          onEdit={(b) => {
            setDetail(null);
            setEditing(b);
          }}
          onRead={(b) => {
            setDetail(null);
            handleRead(b);
          }}
        />
      )}
      {editing && (
        <BookDialog
          type="ebook"
          book={editing}
          onClose={() => setEditing(null)}
          onSaved={() => reload(true)}
        />
      )}
      {adding && (
        <BookDialog
          type="ebook"
          onClose={() => setAdding(false)}
          onSaved={() => reload(true)}
        />
      )}
    </PageShell>
  );
}
