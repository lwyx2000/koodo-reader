import React, { useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import BookDialog from "./BookDialog";
import { useServerBooks, matches, coverLetter } from "./hooks";
import type { ServerBook } from "../../services/libraryApi";
import {
  bookCoverUrl,
  bookFileUrl,
  deleteBook,
  formatSize,
  uploadEbook,
} from "../../services/libraryApi";
import { openServerBook } from "../../utils/file/serverBook";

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
  const [editing, setEditing] = useState<ServerBook | null>(null);
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const list = useMemo(() => {
    const filtered = books.filter((b) => matches(b, query));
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
  }, [books, query, sort]);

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

  const handleDelete = async (book: ServerBook) => {
    if (!window.confirm(`确定要从书库移除《${book.title}》吗？`)) return;
    try {
      await deleteBook(book.id);
      toast.success("已移除");
      reload(true);
    } catch (e) {
      toast.error("删除失败");
    }
  };

  const handleRead = (book: ServerBook) => {
    if (!book.filename) {
      toast.error("这本书还没有文件，请先导入电子书文件");
      return;
    }
    try {
      openServerBook(book);
    } catch (e) {
      toast.error((e as any)?.message || "打开失败");
    }
  };

  return (
    <PageShell
      title="电子书"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error ? "书库未连接" : `共 ${books.length} 本`}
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
          <button className="sj-btn" onClick={() => setAdding(true)}>
            补录信息
          </button>
          <button className="sj-btn ghost" onClick={() => reload()}>
            刷新
          </button>
        </>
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
            {query ? `筛选出 ${list.length} 本` : `${books.length} 本电子书`}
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
          <h3>{query ? "没有匹配的电子书" : "书架上还没有电子书"}</h3>
          <p>
            {query
              ? "换个关键词试试，支持书名、作者、出版社模糊匹配。"
              : "导入 EPUB、PDF、MOBI 等文件，文件会存到服务器，App 与电脑看到的是同一份书库。"}
          </p>
          {!query && (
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
              onDoubleClick={() => handleRead(book)}
            >
              <div className="sj-cover">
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
                  <button
                    className="sj-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (book.filename) {
                        window.open(bookFileUrl(book), "_blank");
                      } else {
                        toast.error("这本书没有文件");
                      }
                    }}
                  >
                    下载
                  </button>
                  <button
                    className="sj-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(book);
                    }}
                  >
                    移除
                  </button>
                </div>
              </div>
              <div
                className="sj-card-title"
                title={book.title}
                onClick={() => setEditing(book)}
              >
                {book.title}
              </div>
              <div className="sj-card-meta">
                {book.filename ? (
                  <span className="sj-badge">
                    {(book.filename || "").split(".").pop()?.toUpperCase()}
                  </span>
                ) : null}
                <span>{formatSize(book.filesize)}</span>
              </div>
            </div>
          ))}
        </div>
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
