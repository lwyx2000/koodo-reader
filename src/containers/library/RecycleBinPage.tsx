import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import { useDeletedBooks, matches, coverLetter } from "./hooks";
import type { ServerBook } from "../../services/libraryApi";
import { bookCoverUrl, purgeBooks, restoreBooks } from "../../services/libraryApi";

/**
 * 回收站：这里只显示被「移除」的书（服务端软删除 deleted=1），电子书与实体书都有。
 * 「复原」把书放回书架；「彻底删除」抹掉记录并删除服务器上的电子书文件，不可恢复。
 * App 端不展示回收站，也没有复原入口。
 */
export default function RecycleBinPage() {
  const { books, loading, error, reload } = useDeletedBooks();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");

  const list = useMemo(
    () => books.filter((b) => matches(b, query)),
    [books, query]
  );

  const ebookCount = books.filter((b) => b.type === "ebook").length;
  const physicalCount = books.filter((b) => b.type === "physical").length;

  const restore = async (book: ServerBook) => {
    if (busy) return;
    setBusy(book.id);
    try {
      await restoreBooks([book.id]);
      toast.success(`已复原《${book.title}》`);
      reload(true);
    } catch (e) {
      toast.error("复原失败，请确认书库服务可用");
    } finally {
      setBusy("");
    }
  };

  const restoreAll = async () => {
    if (busy || !books.length) return;
    if (!window.confirm(`把回收站里的 ${books.length} 本书全部复原？`)) return;
    setBusy("all");
    try {
      const res = await restoreBooks(books.map((b) => b.id));
      toast.success(`已复原 ${res.applied.length} 本`);
      reload(true);
    } catch (e) {
      toast.error("复原失败，请确认书库服务可用");
    } finally {
      setBusy("");
    }
  };

  const purge = async (book: ServerBook) => {
    if (busy) return;
    const extra =
      book.type === "ebook" && book.filename
        ? "\n\n服务器上的电子书文件也会一并删除，无法恢复。"
        : "\n\n此操作不可恢复。";
    if (!window.confirm(`彻底删除《${book.title}》？${extra}`)) return;
    setBusy(book.id);
    try {
      await purgeBooks([book.id]);
      toast.success("已彻底删除");
      reload(true);
    } catch (e) {
      toast.error("删除失败，请确认书库服务可用");
    } finally {
      setBusy("");
    }
  };

  const purgeAll = async () => {
    if (busy || !books.length) return;
    if (
      !window.confirm(
        `彻底清空回收站里的 ${books.length} 本书？\n\n服务器上的电子书文件会一并删除，此操作不可恢复。`
      )
    )
      return;
    setBusy("all");
    try {
      const res = await purgeBooks(books.map((b) => b.id));
      toast.success(`已彻底删除 ${res.purged.length} 本`);
      reload(true);
    } catch (e) {
      toast.error("删除失败，请确认书库服务可用");
    } finally {
      setBusy("");
    }
  };

  return (
    <PageShell
      title="回收站"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error
            ? "书库未连接"
            : `共 ${books.length} 本 · 电子书 ${ebookCount} · 实体书 ${physicalCount}`}
        </>
      }
      actions={
        <>
          <button
            className="sj-btn"
            onClick={restoreAll}
            disabled={!!busy || !books.length}
          >
            {busy === "all" ? "处理中…" : "全部复原"}
          </button>
          <button
            className="sj-btn danger"
            onClick={purgeAll}
            disabled={!!busy || !books.length}
          >
            清空回收站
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
          <span className="sj-badge grey">{list.length} 本</span>
        </>
      }
    >
      {loading ? (
        <div className="sj-loading">
          <i className="sj-spinner" />
          正在读取回收站…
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
          <p>{error}</p>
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
                d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h3>{query ? "没有匹配的书" : "回收站是空的"}</h3>
          <p>
            {query
              ? "换个关键词试试。"
              : "在电子书或实体书里「移除」的书会先来到这里，可以复原，也可以彻底删除。"}
          </p>
        </div>
      ) : (
        <div className="sj-grid">
          {list.map((book) => (
            <div key={book.id} className="sj-card">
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
              </div>
              <div className="sj-card-title" title={book.title}>
                {book.title}
              </div>
              <div className="sj-card-meta">
                <span className="sj-badge grey">
                  {book.type === "ebook" ? "电子书" : "实体书"}
                </span>
                {book.status ? <span className="sj-badge">{book.status}</span> : null}
              </div>
              <div className="sj-card-sub">
                {[book.author, book.publisher].filter(Boolean).join(" · ") ||
                  "未填写作者与出版信息"}
              </div>
              <div className="sj-card-actions sj-actions-static">
                <button
                  className="sj-btn"
                  disabled={!!busy}
                  onClick={() => restore(book)}
                >
                  复原
                </button>
                <button
                  className="sj-btn danger"
                  disabled={!!busy}
                  onClick={() => purge(book)}
                >
                  彻底删除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </PageShell>
  );
}
