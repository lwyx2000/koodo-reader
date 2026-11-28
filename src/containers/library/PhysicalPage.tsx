import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import BookDialog from "./BookDialog";
import FilterBar, { applyFilters } from "./FilterBar";
import { useServerBooks, matches, coverLetter } from "./hooks";
import type { ServerBook } from "../../services/libraryApi";
import { bookCoverUrl, deleteBook } from "../../services/libraryApi";

type SortKey = "recent" | "title" | "author";

export default function PhysicalPage() {
  const { books, loading, error, reload } = useServerBooks("physical");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [status, setStatus] = useState("");
  const [tag, setTag] = useState("");
  const [editing, setEditing] = useState<ServerBook | null>(null);
  const [adding, setAdding] = useState(false);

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
    }
    return sorted;
  }, [books, query, sort, status, tag]);

  const filtering = !!query || !!status || !!tag;

  const handleDelete = async (book: ServerBook) => {
    if (!window.confirm(`确定要移除《${book.title}》吗？`)) return;
    try {
      await deleteBook(book.id);
      toast.success("已移除");
      reload(true);
    } catch (e) {
      toast.error("删除失败");
    }
  };

  const withIsbn = books.filter((b) => !!b.isbn).length;
  const readCount = books.filter((b) => b.status === "已读").length;

  return (
    <PageShell
      title="实体书"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error
            ? "书库未连接"
            : `共 ${books.length} 本 · 已读 ${readCount} · 有 ISBN ${withIsbn}`}
        </>
      }
      actions={
        <>
          <button className="sj-btn primary" onClick={() => setAdding(true)}>
            扫码 / ISBN 录入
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
              placeholder="搜索书名、作者、出版社、ISBN"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            className="sj-select"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
          >
            <option value="recent">最近更新</option>
            <option value="title">按书名</option>
            <option value="author">按作者</option>
          </select>
          <span className="sj-badge grey">
            {filtering ? `筛选出 ${list.length} 本` : `${books.length} 本实体书`}
          </span>
        </>
      }
    >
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
                d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5V5.5Z"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <path d="M8 8h7M8 11.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </div>
          <h3>{filtering ? "没有匹配的实体书" : "还没有录入实体书"}</h3>
          <p>
            {filtering
              ? "换个关键词，或清空状态 / 标签筛选试试。"
              : "输入书背的 ISBN 就能自动带出书名、作者、出版社；也可以用手机 App 扫码入库，两边数据是同一份。"}
          </p>
          {!filtering && (
            <button
              className="sj-btn primary"
              style={{ marginTop: 12 }}
              onClick={() => setAdding(true)}
            >
              录入第一本
            </button>
          )}
        </div>
      ) : (
        <div className="sj-rows">
          {list.map((book) => (
            <div className="sj-row" key={book.id}>
              <div className="sj-row-cover">
                {bookCoverUrl(book) ? (
                  <img src={bookCoverUrl(book)} alt={book.title} />
                ) : (
                  coverLetter(book.title)
                )}
              </div>
              <div className="sj-row-main">
                <div className="sj-row-title">{book.title}</div>
                <div className="sj-row-sub">
                  {[book.author, book.publisher, book.year]
                    .filter(Boolean)
                    .join(" · ") || "未填写作者与出版信息"}
                </div>
                {(book.tags || []).length ? (
                  <div className="sj-row-tags">
                    {(book.tags || []).map((t) => (
                      <span key={t} className="sj-badge grey">
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="sj-row-col mono">{book.isbn || "—"}</div>
              <div className="sj-row-col">
                {book.status ? (
                  <span className="sj-badge">{book.status}</span>
                ) : (
                  <span className="sj-badge grey">未标记</span>
                )}
              </div>
              <div className="sj-row-actions">
                <button
                  className="sj-icon-btn"
                  title="编辑"
                  onClick={() => setEditing(book)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <button
                  className="sj-icon-btn"
                  title="移除"
                  onClick={() => handleDelete(book)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <path
                      d="M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <BookDialog
          type="physical"
          book={editing}
          onClose={() => setEditing(null)}
          onSaved={() => reload(true)}
        />
      )}
      {adding && (
        <BookDialog
          type="physical"
          onClose={() => setAdding(false)}
          onSaved={() => reload(true)}
        />
      )}
    </PageShell>
  );
}
