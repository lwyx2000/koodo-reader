import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import BookDialog from "./BookDialog";
import BookDetail from "./BookDetail";
import FilterBar, { applyFilters } from "./FilterBar";
import { useServerBooks, matches, coverLetter, isReadingBook } from "./hooks";
import {
  AutoSeriesDialog,
  SeriesDialog,
  SeriesFolderCard,
  buildSeries,
  detectSeries,
  missingVolumes,
} from "./series";
import type { SeriesGroup } from "./series";
import type { ServerBook } from "../../services/libraryApi";
import { assignSeries, bookCoverUrl, deleteBook } from "../../services/libraryApi";

type SortKey = "recent" | "title" | "author";

export default function PhysicalPage() {
  const { books, loading, error, reload } = useServerBooks("physical");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [status, setStatus] = useState("");
  const [tag, setTag] = useState("");
  const [editing, setEditing] = useState<ServerBook | null>(null);
  const [detail, setDetail] = useState<ServerBook | null>(null);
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

  // ---------- 系列（套装书折叠） ----------
  const [activeSeries, setActiveSeries] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [seriesDialog, setSeriesDialog] = useState<{ ids: string[]; initial: string } | null>(null);
  const [autoGroups, setAutoGroups] = useState<SeriesGroup[] | null>(null);

  const seriesNames = useMemo(() => {
    const set = new Set<string>();
    books.forEach((b) => {
      const s = (b.series || "").trim();
      if (s) set.add(s);
    });
    return [...set].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  }, [books]);

  const grouped = useMemo(() => buildSeries(list), [list]);
  const active = activeSeries ? grouped.groups.find((g) => g.name === activeSeries) : undefined;

  const togglePick = (id: string) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const toggleGroup = (group: SeriesGroup) => {
    const ids = group.books.map((b) => b.id);
    const allIn = ids.every((id) => picked.includes(id));
    setPicked((prev) => (allIn ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };

  const runAssign = async (ids: string[], name: string) => {
    if (!ids.length) return;
    try {
      await assignSeries(ids, name);
      toast.success(name ? `已归入「${name}」` : "已移出系列");
      setSeriesDialog(null);
      setPicked([]);
      setSelecting(false);
      if (!name) setActiveSeries("");
      reload(true);
    } catch (e) {
      toast.error("操作失败，请稍后重试");
    }
  };

  const handleDetect = () => {
    const groups = detectSeries(books).filter((g) => !seriesNames.includes(g.name));
    if (!groups.length) {
      toast("没发现明显的套装，可以先用「整理」勾选几本手动归组");
      return;
    }
    setAutoGroups(groups);
  };

  const confirmAuto = async (groups: SeriesGroup[]) => {
    setAutoGroups(null);
    let total = 0;
    for (const g of groups) {
      try {
        await assignSeries(g.books.map((b) => b.id), g.name);
        total += g.books.length;
      } catch (e) {
        // 单组失败不影响其它组
      }
    }
    toast.success(total ? `已归组 ${total} 本` : "没有变化");
    reload(true);
  };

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
  const readingCount = books.filter(isReadingBook).length;
  const readCount = books.filter((b) => b.status === "已读").length;

  return (
    <PageShell
      title="实体书"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error
            ? "书库未连接"
            : `共 ${books.length} 本 · 正在读 ${readingCount} · 已读 ${readCount} · 有 ISBN ${withIsbn}`}
        </>
      }
      actions={
        <>
          <button className="sj-btn primary" onClick={() => setAdding(true)}>
            扫码 / ISBN 录入
          </button>
          <button
            className="sj-btn"
            onClick={handleDetect}
            title="按书名和作者找同一套的书，给出建议，勾选确认后才归组"
          >
            自动识别套装
          </button>
          <button
            className={selecting ? "sj-btn primary" : "sj-btn"}
            onClick={() => {
              setSelecting((v) => !v);
              setPicked([]);
            }}
            title="多选几本书，一起归到同一个系列文件夹"
          >
            {selecting ? "退出整理" : "归入系列"}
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
          <h3>
            {filtering
              ? status === "在读" && !query && !tag
                ? "还没有标记为正在读的实体书"
                : "没有匹配的实体书"
              : "还没有录入实体书"}
          </h3>
          <p>
            {filtering
              ? status === "在读" && !query && !tag
                ? "在书库里点开一本书，把它标记成「在读」，下次就能从这里接着看。"
                : "换个关键词，或清空状态 / 标签筛选试试。"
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
        <div className="sj-shelf">
          {!filtering && !active ? (
            <div className="sj-grid">
              {grouped.groups.map((g) => (
                <SeriesFolderCard
                  key={"series:" + g.name}
                  group={g}
                  selectable={selecting}
                  selected={g.books.every((b) => picked.includes(b.id))}
                  onClick={() => (selecting ? toggleGroup(g) : setActiveSeries(g.name))}
                />
              ))}
            </div>
          ) : null}

          {active && !filtering ? (
            <div className="sj-series-head">
              <button className="sj-back" onClick={() => setActiveSeries("")}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="m15 18-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                全部实体书
              </button>
              <div className="sj-series-title">
                <h3>{active.name}</h3>
                <span>
                  {active.books.length} 本
                  {missingVolumes(active) ? " · " + missingVolumes(active) : ""}
                </span>
              </div>
              <div className="sj-series-ops">
                <button
                  className="sj-btn"
                  onClick={() =>
                    setSeriesDialog({
                      ids: active.books.map((b) => b.id),
                      initial: active.name,
                    })
                  }
                >
                  重命名
                </button>
                <button
                  className="sj-btn ghost"
                  onClick={() => {
                    if (
                      window.confirm(
                        `把「${active.name}」这 ${active.books.length} 本移出系列？书本身不会被删。`
                      )
                    ) {
                      runAssign(active.books.map((b) => b.id), "");
                    }
                  }}
                >
                  移出系列
                </button>
              </div>
            </div>
          ) : null}

          {selecting ? (
            <div className="sj-pickbar">
              <span>已选 {picked.length} 本</span>
              <button
                className="sj-btn primary"
                disabled={!picked.length}
                onClick={() => setSeriesDialog({ ids: picked, initial: "" })}
              >
                归入系列
              </button>
              <button
                className="sj-btn"
                disabled={!picked.length}
                onClick={() => runAssign(picked, "")}
              >
                移出系列
              </button>
              <button
                className="sj-btn ghost"
                onClick={() => {
                  setPicked([]);
                  setSelecting(false);
                }}
              >
                取消
              </button>
            </div>
          ) : null}

          <div className="sj-grid">
          {(filtering ? list : active ? active.books : grouped.loose).map((book) => {
            const reading = isReadingBook(book);
            return (
              <div
                key={book.id}
                className={
                  "sj-card" +
                  (picked.includes(book.id) ? " is-selected" : "") +
                  (selecting ? " is-selectable" : "")
                }
                onClick={() => (selecting ? togglePick(book.id) : setDetail(book))}
              >
                <div className={reading ? "sj-cover is-reading" : "sj-cover"}>
                  {selecting ? (
                    <span className={picked.includes(book.id) ? "sj-pick is-on" : "sj-pick"}>
                      {picked.includes(book.id) ? (
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3">
                          <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      ) : null}
                    </span>
                  ) : null}
                  {bookCoverUrl(book) ? (
                    <img
                      src={bookCoverUrl(book)}
                      alt={book.title}
                      onError={(e) => {
                        (e.target as HTMLImageElement).style.display = "none";
                      }}
                    />
                  ) : null}
                  <div className="sj-cover-fallback">
                    {coverLetter(book.title)}
                  </div>
                  {reading ? (
                    <span className="sj-cover-flag">正在读</span>
                  ) : null}
                  <div className="sj-card-actions">
                    <button
                      className="sj-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(book);
                      }}
                    >
                      编辑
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
                <div className="sj-card-title" title={book.title}>
                  {book.title}
                </div>
                <div className="sj-card-meta">
                  {book.status ? (
                    <span className={reading ? "sj-badge live" : "sj-badge"}>
                      {book.status}
                    </span>
                  ) : (
                    <span className="sj-badge grey">未标记</span>
                  )}
                  {book.year ? <span>{book.year}</span> : null}
                  {book.pages ? <span>{book.pages} 页</span> : null}
                </div>
                <div className="sj-card-sub" title={book.isbn || ""}>
                  {[book.author, book.publisher].filter(Boolean).join(" · ") ||
                    book.isbn ||
                    "未填写作者与出版信息"}
                </div>
                {(book.tags || []).length ? (
                  <div className="sj-card-meta">
                    {(book.tags || []).slice(0, 3).map((t) => (
                      <span key={t} className="sj-badge grey">
                        {t}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
          </div>
        </div>
      )}

      {seriesDialog ? (
        <SeriesDialog
          title={seriesDialog.initial ? "重命名系列" : "归入系列"}
          initial={seriesDialog.initial}
          suggestions={seriesNames}
          onSubmit={(name) => runAssign(seriesDialog.ids, name)}
          onClose={() => setSeriesDialog(null)}
        />
      ) : null}
      {autoGroups ? (
        <AutoSeriesDialog
          groups={autoGroups}
          onConfirm={confirmAuto}
          onClose={() => setAutoGroups(null)}
        />
      ) : null}

      {detail && (
        <BookDetail
          book={detail}
          onClose={() => setDetail(null)}
          onChanged={() => reload(true)}
          onEdit={(b) => {
            setDetail(null);
            setEditing(b);
          }}
          onRead={() => {
            /* 实体书没有文件，不会走到这里 */
          }}
          onUpdated={(b) => {
            setDetail(b);
            // 状态改了就刷新列表，卡片上的「正在读」标记要跟着变
            reload(true);
          }}
        />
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
