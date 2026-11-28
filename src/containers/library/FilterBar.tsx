import React, { useMemo } from "react";
import type { ServerBook } from "../../services/libraryApi";

/** 状态展示顺序；「在读」永远排在第一位，且没有数据时也保留入口 */
export const STATUS_OPTIONS = ["在读", "想读", "已读", "未读过"];

interface Props {
  books: ServerBook[];
  status: string;
  onStatus: (value: string) => void;
  tag: string;
  onTag: (value: string) => void;
}

/**
 * 状态 / 标签筛选条。
 * 只显示当前书库里真实存在的取值，避免一排永远点不出东西的空筛选项。
 */
export default function FilterBar({
  books,
  status,
  onStatus,
  tag,
  onTag,
}: Props) {
  const statusCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of books) {
      const key = (b.status || "").trim() || "未标记";
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [books]);

  const tags = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of books) {
      for (const t of b.tags || []) {
        const name = String(t).trim();
        if (name) map.set(name, (map.get(name) || 0) + 1);
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [books]);

  // 已知状态按固定顺序排前面，数据里出现的其它写法（如「已读完」）追加在后面
  const known = STATUS_OPTIONS.filter((s) => statusCount.has(s));
  const extra = [...statusCount.keys()].filter(
    (s) => !STATUS_OPTIONS.includes(s) && s !== "未标记"
  );
  // 「在读」即使 0 本也保留，方便随时切到”正在读”这一档
  const statuses = known.includes("在读") ? [...known, ...extra] : ["在读", ...known, ...extra];
  const untagged = statusCount.get("未标记") || 0;
  const hasFilter = !!status || !!tag;

  if (!books.length) return null;

  return (
    <div className="sj-filters">
      <div className="sj-chip-group">
        <button
          className={status ? "sj-chip" : "sj-chip is-on"}
          onClick={() => onStatus("")}
        >
          全部状态
        </button>
        {statuses.map((s) => (
          <button
            key={s}
            className={status === s ? "sj-chip is-on" : "sj-chip"}
            onClick={() => onStatus(status === s ? "" : s)}
          >
            {s}
            <i>{statusCount.get(s)}</i>
          </button>
        ))}
        {untagged > 0 ? (
          <button
            className={status === "未标记" ? "sj-chip is-on" : "sj-chip"}
            onClick={() => onStatus(status === "未标记" ? "" : "未标记")}
          >
            未标记
            <i>{untagged}</i>
          </button>
        ) : null}
      </div>

      {tags.length ? (
        <div className="sj-chip-group sj-chip-tags">
          <span className="sj-chip-label">标签</span>
          {tags.map(([name, count]) => (
            <button
              key={name}
              className={tag === name ? "sj-chip is-on" : "sj-chip"}
              onClick={() => onTag(tag === name ? "" : name)}
            >
              {name}
              <i>{count}</i>
            </button>
          ))}
        </div>
      ) : null}

      {hasFilter ? (
        <button
          className="sj-chip is-clear"
          onClick={() => {
            onStatus("");
            onTag("");
          }}
        >
          清空筛选
        </button>
      ) : null}
    </div>
  );
}

/** 按状态 / 标签过滤，与书架页面的筛选条保持一致 */
export function applyFilters(
  books: ServerBook[],
  status: string,
  tag: string
) {
  return books.filter((b) => {
    if (status) {
      const current = (b.status || "").trim() || "未标记";
      if (current !== status) return false;
    }
    if (tag && !(b.tags || []).some((t) => String(t).trim() === tag)) {
      return false;
    }
    return true;
  });
}
