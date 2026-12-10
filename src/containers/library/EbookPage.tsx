import React, { useMemo, useState } from "react";
import { useHistory, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import BookDialog from "./BookDialog";
import BookDetail from "./BookDetail";
import BatchImportDialog from "./BatchImportDialog";
import FilterBar, { applyFilters } from "./FilterBar";
import {
  useServerBooks,
  matches,
  coverLetter,
  progressText,
  effectiveStatus,
  isReadingBook,
} from "./hooks";
import {
  AutoSeriesDialog,
  SeriesDialog,
  SeriesFolderCard,
  buildSeries,
  detectSeries,
  missingVolumes,
  sortByVolume,
} from "./series";
import type { SeriesGroup } from "./series";
import type { ServerBook } from "../../services/libraryApi";
import {
  assignSeries,
  bookCoverUrl,
  enrichAll,
  formatSize,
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
  const location = useLocation();
  const history = useHistory();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [status, setStatus] = useState("");
  const [tag, setTag] = useState("");
  const [editing, setEditing] = useState<ServerBook | null>(null);
  const [detail, setDetail] = useState<ServerBook | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [enriching, setEnriching] = useState("");

  // 汇总页「书库体检」跳过来时带 ?need=cover|isbn|file|author
  const need = new URLSearchParams(location.search).get("need") || "";
  const NEED_LABEL: Record<string, string> = {
    cover: "封面",
    isbn: "ISBN",
    file: "文件",
    author: "作者",
  };

  const list = useMemo(() => {
    let base = books.filter((b) => matches(b, query));
    if (need === "cover") base = base.filter((b) => !b.cover_url);
    if (need === "isbn") base = base.filter((b) => !b.isbn);
    if (need === "file") base = base.filter((b) => !b.filename);
    if (need === "author") base = base.filter((b) => !(b.author || "").trim());
    const filtered = applyFilters(base, status, tag);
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
  }, [books, query, sort, status, tag, need]);

  const filtering = !!query || !!status || !!tag || !!need;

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

  /** 批量补封面：EPUB 读内嵌，PDF/mobi 等按书名联网查，先把缺的补齐 */
  const handleEnrichAll = async () => {
    if (enriching) return;
    setEnriching("准备中…");
    try {
      let total = 0;
      let failed = 0;
      let skipped = 0;
      let first = true;
      // 服务端一次最多处理 50 本，按 remaining 继续，直到处理完
      for (let round = 0; round < 20; round += 1) {
        const res = await enrichAll("missing", 50);
        if (first) {
          skipped = res.skipped || 0;
          // total 已不含被跳过的书：只有两者都是 0 才是真的没书要补
          if (!res.total && !skipped) {
            toast("没有需要补信息的书，封面已经很齐");
            return;
          }
          first = false;
        }
        total += res.updated;
        failed += res.failed;
        if (res.total) {
          setEnriching(
            `同步中 ${Math.min(res.scanned, res.total)}/${res.total}…`
          );
        }
        if (!res.remaining) break;
      }
      if (total) {
        toast.success(
          `已补全 ${total} 本${skipped ? `，另 ${skipped} 本暂时查不到` : ""}${
            failed ? `（${failed} 本解析失败）` : ""
          }`
        );
      } else if (skipped) {
        toast(
          `${skipped} 本之前试过没查到封面，7 天内不再重复查询；改过书名后可以在详情里单本再试`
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

  const readingCount = books.filter(isReadingBook).length;

  return (
    <PageShell
      title="电子书"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error
            ? "书库未连接"
            : need
            ? `待补${NEED_LABEL[need] || "资料"} ${list.length} 本`
            : `共 ${books.length} 本 · 正在读 ${readingCount}`}
        </>
      }
      actions={
        <>
          <button
            className="sj-btn primary"
            onClick={() => setImportOpen(true)}
          >
            批量导入
          </button>
          <button
            className="sj-btn"
            onClick={handleEnrichAll}
            disabled={!!enriching}
            title="批量补书名、作者、出版社与封面：EPUB 从文件里取，PDF/mobi 等按书名联网查，已有信息不动"
          >
            {enriching || "批量补封面"}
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
          {need ? (
            <span
              className="sj-badge need"
              title="点击清除这项筛选"
              onClick={() => history.replace("/manager/ebooks")}
            >
              待补{NEED_LABEL[need] || ""} · {list.length} 本 ×
            </span>
          ) : (
            <span className="sj-badge grey">
              {filtering ? `筛选出 ${list.length} 本` : `${books.length} 本电子书`}
            </span>
          )}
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
          <h3>
            {need
              ? "这一类都补全了"
              : filtering
              ? "没有匹配的电子书"
              : "书架上还没有电子书"}
          </h3>
          <p>
            {need
              ? `没有缺${NEED_LABEL[need] || "资料"}的电子书，回汇总页看看别的。`
              : filtering
              ? "换个关键词，或清空状态 / 标签筛选试试。"
              : "导入 EPUB、PDF、MOBI 等文件，文件会存到服务器，App 与电脑看到的是同一份书库。"}
          </p>
          {!filtering && (
            <button
              className="sj-btn primary"
              style={{ marginTop: 12 }}
              onClick={() => setImportOpen(true)}
            >
              批量导入电子书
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
                全部电子书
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
          {(filtering ? list : active ? active.books : grouped.loose).map((book) => (
            <div
              key={book.id}
              className={
                "sj-card" +
                (picked.includes(book.id) ? " is-selected" : "") +
                (selecting ? " is-selectable" : "")
              }
              onClick={() => (selecting ? togglePick(book.id) : setDetail(book))}
              onDoubleClick={() => (selecting ? null : handleRead(book))}
            >
              <div className={isReadingBook(book) ? "sj-cover is-reading" : "sj-cover"}>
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
                <div className="sj-cover-fallback">{coverLetter(book.title)}</div>
                {isReadingBook(book) ? (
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
                {effectiveStatus(book) ? (
                  <span
                    className={
                      isReadingBook(book) ? "sj-badge live" : "sj-badge"
                    }
                  >
                    {effectiveStatus(book)}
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
      {importOpen && (
        <BatchImportDialog
          onClose={() => setImportOpen(false)}
          onDone={() => reload(true)}
        />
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
    </PageShell>
  );
}
