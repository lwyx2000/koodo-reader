import React from "react";
import PageShell from "./PageShell";
import { useStats } from "./hooks";
import { formatSize } from "../../services/libraryApi";

export default function StatsPage() {
  const { stats, loading, error, reload } = useStats();

  const monthly = stats?.monthly || [];
  const maxMonth = Math.max(1, ...monthly.map((m) => m.count));
  const total = stats?.total || 0;
  const ebook = stats?.ebook || 0;
  const physical = stats?.physical || 0;
  const ebookPct = total ? Math.round((ebook / total) * 100) : 0;

  return (
    <PageShell
      title="汇总"
      sub={
        <>
          <i className={error ? "sj-dot off" : "sj-dot on"} />
          {error ? "书库未连接" : "与 App 同一份书库数据"}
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
          <div className="sj-hero">
            <div>
              <div className="sj-hero-label">藏书总览</div>
              <div className="sj-hero-num">
                {total}
                <small>本</small>
              </div>
            </div>
            <div className="sj-hero-side">
              <div>
                <span>电子书</span>
                <strong>{ebook}</strong>
              </div>
              <div>
                <span>实体书</span>
                <strong>{physical}</strong>
              </div>
            </div>
          </div>

          <div className="sj-stat-grid">
            <div className="sj-stat">
              <span>电子书占用空间</span>
              <strong>{formatSize(stats?.ebookBytes)}</strong>
            </div>
            <div className="sj-stat">
              <span>近 7 天新增</span>
              <strong>{stats?.recent7 ?? 0}</strong>
              <em>本</em>
            </div>
            <div className="sj-stat">
              <span>近 30 天新增</span>
              <strong>{stats?.recent30 ?? 0}</strong>
              <em>本</em>
            </div>
            <div className="sj-stat">
              <span>有 ISBN 的书</span>
              <strong>{stats?.withIsbn ?? 0}</strong>
              <em>本</em>
            </div>
            <div className="sj-stat">
              <span>正在读</span>
              <strong>{stats?.inProgress ?? 0}</strong>
              <em>本</em>
            </div>
            <div className="sj-stat">
              <span>已读完</span>
              <strong>{stats?.finished ?? 0}</strong>
              <em>本</em>
            </div>
            <div className="sj-stat">
              <span>有封面的书</span>
              <strong>{stats?.withCover ?? 0}</strong>
              <em>本</em>
            </div>
          </div>

          <div className="sj-panel">
            <h3>
              近半年入库
              <small>按创建时间统计</small>
            </h3>
            <div className="sj-bars">
              {monthly.map((m) => (
                <div className="sj-bar-col" key={m.month}>
                  <div
                    className={m.count ? "sj-bar" : "sj-bar zero"}
                    style={{
                      height: `${Math.max(3, (m.count / maxMonth) * 118)}px`,
                    }}
                    title={`${m.month} · ${m.count} 本`}
                  />
                  <span className="sj-bar-label">{m.month.slice(5)}月</span>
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
          </div>
        </>
      )}
    </PageShell>
  );
}
