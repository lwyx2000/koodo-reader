import React from "react";
import { useHistory } from "react-router-dom";
import toast from "react-hot-toast";
import PageShell from "./PageShell";
import BookDetail from "./BookDetail";
import BookDialog from "./BookDialog";
import { coverLetter, useStats } from "./hooks";
import { bookCoverUrl, formatSize } from "../../services/libraryApi";
import type { ServerBook } from "../../services/libraryApi";
import { openServerBook } from "../../utils/file/serverBook";

/** 把入库时间说成人话，汇总页里到处要用 */
function ago(iso?: string | null) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!t) return "";
  const days = Math.floor((Date.now() - t) / 86400000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} 个月前`;
  return `${Math.floor(months / 12)} 年前`;
}

const NEEDS = [
  { key: "cover", label: "缺封面", hint: "自动配不到的书，可以手动换一张" },
  { key: "isbn", label: "缺 ISBN", hint: "补上 ISBN 才能按版次查重、补资料" },
  { key: "file", label: "缺文件", hint: "有记录但文件没传成功，需要重新导入" },
  { key: "author", label: "缺作者", hint: "作者为空，按作者分组会散到最后" },
] as const;

export default function StatsPage() {
  const { stats, loading, error, reload } = useStats();
  const history = useHistory();
  const [detail, setDetail] = React.useState<ServerBook | null>(null);
  const [editing, setEditing] = React.useState<ServerBook | null>(null);

  const monthly = stats?.monthly || [];
  const maxMonth = Math.max(1, ...monthly.map((m) => m.count));
  const thisMonth = monthly[monthly.length - 1]?.count ?? 0;
  const lastMonth = monthly[monthly.length - 2]?.count ?? 0;
  const total = stats?.total || 0;
  const ebook = stats?.ebook || 0;
  const physical = stats?.physical || 0;
  const ebookPct = total ? Math.round((ebook / total) * 100) : 0;
  const seriesCount = stats?.seriesCount || 0;
  const seriesBooks = stats?.seriesBooks || 0;
  const readingList = stats?.readingList || [];
  const recentBooks = stats?.recentBooks || [];
  const needs = stats?.needs || { cover: 0, isbn: 0, file: 0, author: 0 };
  const needsTotal =
    needs.cover + needs.isbn + needs.file + needs.author || 0;

  const openBook = (book: ServerBook) => setDetail(book);

  const readNow = (book: ServerBook) => {
    try {
      openServerBook(book);
    } catch (e) {
      toast.error((e as any)?.message || "打不开这本书");
    }
  };

  return (
    <PageShell
      title="汇总"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error
            ? "书库未连接"
            : stats?.lastAddedAt
            ? `与 App 同一份书库 · ${ago(stats.lastAddedAt)}入库`
            : "与 App 同一份书库数据"}
        </>
      }
      actions={
        <button className="sj-btn ghost" onClick={() => reload()}>
          刷新
        </button>
      }
    >
      {loading && !stats ? (
        <div className="sj-loading">
          <i className="sj-spinner" />
          正在统计…
        </div>
      ) : error && !stats ? (
        <div className="sj-empty">
          <h3>暂时读不到统计</h3>
          <p>{error}</p>
          <button
            className="sj-btn primary"
            style={{ marginTop: 12 }}
            onClick={() => reload()}
          >
            重试
          </button>
        </div>
      ) : (
        <>
          <div className="sj-overview">
            <div className="sj-overview-main">
              <span className="sj-overview-label">藏书总览</span>
              <div className="sj-overview-num">
                {total}
                <small>本</small>
              </div>
              <div className="sj-overview-sub">
                电子书 {ebook} · 实体书 {physical}
                {seriesCount ? ` · ${seriesCount} 套系列含 ${seriesBooks} 本` : ""}
              </div>
            </div>
            <div className="sj-overview-stats">
              <div className="sj-overview-stat is-hot">
                <span>在读</span>
                <strong>{stats?.inProgress ?? 0}</strong>
              </div>
              <div className="sj-overview-stat">
                <span>已读完</span>
                <strong>{stats?.finished ?? 0}</strong>
              </div>
              <div className="sj-overview-stat">
                <span>近 7 天新增</span>
                <strong>{stats?.recent7 ?? 0}</strong>
              </div>
              <div className="sj-overview-stat">
                <span>电子书体积</span>
                <strong>{formatSize(stats?.ebookBytes)}</strong>
              </div>
            </div>
          </div>

          <div className="sj-panel">
            <h3>
              继续阅读
              <small>
                {readingList.length
                  ? `${readingList.length} 本在读，按最近翻看排序`
                  : "读完一本，这里就会记下进度"}
              </small>
            </h3>
            {readingList.length ? (
              <div className="sj-reading-list">
                {readingList.map((book) => {
                  const pct = Math.min(100, Math.max(0, book.progress || 0));
                  return (
                    <div
                      className="sj-reading"
                      key={book.id}
                      onClick={() => openBook(book)}
                    >
                      <div className="sj-reading-cover">
                        {bookCoverUrl(book) ? (
                          <img
                            src={bookCoverUrl(book)}
                            alt={book.title}
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display =
                                "none";
                            }}
                          />
                        ) : null}
                        <span>{coverLetter(book.title)}</span>
                      </div>
                      <div className="sj-reading-body">
                        <div className="sj-reading-title" title={book.title}>
                          {book.title}
                        </div>
                        <div className="sj-reading-meta">
                          {book.author || "作者未填写"}
                          {book.series ? ` · ${book.series}` : ""}
                        </div>
                        <div className="sj-prog">
                          <i style={{ width: `${Math.max(2, pct)}%` }} />
                        </div>
                        <div className="sj-reading-foot">
                          <span>已读 {pct.toFixed(0)}%</span>
                          <button
                            className="sj-reading-go"
                            onClick={(e) => {
                              e.stopPropagation();
                              readNow(book);
                            }}
                          >
                            继续读 →
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="sj-reading-empty">
                <span>还没有在读书目。打开任意一本电子书，进度会自动同步到这里。</span>
                <button
                  className="sj-btn ghost"
                  onClick={() => history.push("/manager/ebooks")}
                >
                  去书架挑一本
                </button>
              </div>
            )}
          </div>

          <div className="sj-two-col">
            <div className="sj-panel">
              <h3>
                近半年入库
                <small>
                  本月 +{thisMonth}
                  {lastMonth
                    ? ` · 上月 +${lastMonth}`
                    : ""}
                </small>
              </h3>
              <div className="sj-bars">
                {monthly.map((m, i) => (
                  <div className="sj-bar-col" key={m.month}>
                    <div
                      className={
                        (i === monthly.length - 1 ? "sj-bar is-now" : "sj-bar") +
                        (m.count ? "" : " zero")
                      }
                      style={{
                        height: `${Math.max(3, (m.count / maxMonth) * 118)}px`,
                      }}
                      title={`${m.month} · ${m.count} 本`}
                    />
                    <span className="sj-bar-label">
                      {m.month.slice(5)}月
                      {m.count ? <b>{m.count}</b> : null}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="sj-panel">
              <h3>
                类型占比
                <small>{ebookPct}% 为电子书</small>
              </h3>
              <div className="sj-split">
                <i
                  style={{
                    width: `${ebookPct}%`,
                    background: "linear-gradient(90deg,#9d5327,#b97046)",
                  }}
                />
                <i
                  style={{
                    width: `${100 - ebookPct}%`,
                    background: "rgba(62,56,47,0.28)",
                  }}
                />
              </div>
              <div className="sj-split-legend">
                <span>
                  <b style={{ background: "#9d5327" }} />
                  电子书 {ebook} 本
                </span>
                <span>
                  <b style={{ background: "rgba(62,56,47,0.28)" }} />
                  实体书 {physical} 本
                </span>
              </div>
              <div className="sj-mini-facts">
                <div>
                  <span>有封面</span>
                  <strong>{stats?.withCover ?? 0}</strong>
                </div>
                <div>
                  <span>有 ISBN</span>
                  <strong>{stats?.withIsbn ?? 0}</strong>
                </div>
                <div>
                  <span>系列套数</span>
                  <strong>{seriesCount}</strong>
                </div>
              </div>
            </div>
          </div>

          <div className="sj-panel">
            <h3>
              书库体检
              <small>
                {needsTotal
                  ? `电子书 ${needsTotal} 处待补，点一项直接过去处理`
                  : "电子书资料都很齐全"}
              </small>
            </h3>
            <div className="sj-check-grid">
              {NEEDS.map((item) => {
                const value = needs[item.key] || 0;
                return (
                  <button
                    type="button"
                    key={item.key}
                    className={value ? "sj-check" : "sj-check is-zero"}
                    disabled={!value}
                    onClick={() =>
                      history.push(`/manager/ebooks?need=${item.key}`)
                    }
                  >
                    <span className="sj-check-num">
                      {value ? value : "✓"}
                      {value ? <em>本</em> : null}
                    </span>
                    <span className="sj-check-label">{item.label}</span>
                    <span className="sj-check-hint">
                      {value ? item.hint : "已齐全"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sj-panel">
            <h3>
              最近入库
              <small>最新 8 本</small>
            </h3>
            {recentBooks.length ? (
              <div className="sj-recent">
                {recentBooks.map((book) => (
                  <div
                    className="sj-recent-item"
                    key={book.id}
                    onClick={() => openBook(book)}
                    title={`${book.title} · ${ago(book.created_at)}`}
                  >
                    <div className="sj-cover">
                      {bookCoverUrl(book) ? (
                        <img
                          src={bookCoverUrl(book)}
                          alt={book.title}
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display =
                              "none";
                          }}
                        />
                      ) : null}
                      <div className="sj-cover-fallback">
                        {coverLetter(book.title)}
                      </div>
                    </div>
                    <div className="sj-recent-title">{book.title}</div>
                    <div className="sj-recent-meta">{ago(book.created_at)}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="sj-hint">书库还是空的，先去电子书页导入几本。</p>
            )}
          </div>
        </>
      )}

      {detail ? (
        <BookDetail
          book={detail}
          onClose={() => setDetail(null)}
          onChanged={() => reload()}
          onEdit={(book) => {
            setDetail(null);
            setEditing(book);
          }}
          onRead={readNow}
          onUpdated={(book) => {
            setDetail(book);
            reload();
          }}
        />
      ) : null}

      {editing ? (
        <BookDialog
          type={(editing.type as "ebook" | "physical") || "ebook"}
          book={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}
    </PageShell>
  );
}
