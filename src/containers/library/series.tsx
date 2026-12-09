import React, { useMemo, useState } from "react";
import type { ServerBook } from "../../services/libraryApi";
import { bookCoverUrl } from "../../services/libraryApi";
import { coverLetter, progressText, isReadingBook } from "./hooks";

const CN_DIGITS: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function cnNumber(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  if (text === "十") return 10;
  if (text.includes("十")) {
    const [head, tail] = text.split("十");
    const tens = head ? CN_DIGITS[head] ?? 1 : 1;
    const ones = tail ? CN_DIGITS[tail] ?? 0 : 0;
    return tens * 10 + ones;
  }
  return CN_DIGITS[text] ?? null;
}

/** 从书名里猜册号：第3册 / 第三卷 / 「3：」这种前缀编号 */
export function parseVolume(title: string): number | null {
  const s = title || "";
  let m = s.match(/第\s*([0-9]{1,3}|[一二三四五六七八九十]{1,3})\s*[册卷部集]/);
  if (m) return cnNumber(m[1]);
  m = s.match(/([0-9]{1,3})\s*[：:、]/);
  if (m) return Number(m[1]);
  return null;
}

/** 系列内按册号排，猜不到册号的排后面按书名 */
export function sortByVolume(books: ServerBook[]): ServerBook[] {
  return [...books].sort((a, b) => {
    const na = parseVolume(a.title);
    const nb = parseVolume(b.title);
    if (na != null && nb != null && na !== nb) return na - nb;
    if (na != null && nb == null) return -1;
    if (na == null && nb != null) return 1;
    return (a.title || "").localeCompare(b.title || "", "zh-Hans-CN");
  });
}

export interface SeriesGroup {
  name: string;
  books: ServerBook[];
}

/** 按 series 字段分组，没填的留在 loose 里平铺 */
export function buildSeries(books: ServerBook[]) {
  const map = new Map<string, ServerBook[]>();
  const loose: ServerBook[] = [];
  for (const b of books) {
    const name = (b.series || "").trim();
    if (!name) {
      loose.push(b);
      continue;
    }
    if (!map.has(name)) map.set(name, []);
    map.get(name)!.push(b);
  }
  const groups: SeriesGroup[] = [...map.entries()].map(([name, list]) => ({
    name,
    books: sortByVolume(list),
  }));
  groups.sort(
    (a, b) =>
      b.books.length - a.books.length ||
      a.name.localeCompare(b.name, "zh-Hans-CN")
  );
  return { groups, loose };
}

function ranges(nums: number[]): string {
  const out: string[] = [];
  let start = nums[0];
  let prev = nums[0];
  for (let i = 1; i <= nums.length; i++) {
    const cur = nums[i];
    if (cur === prev + 1) {
      prev = cur;
      continue;
    }
    out.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = cur;
    prev = cur;
  }
  return out.join("、");
}

/** 缺册提示：比如 1-8、12 有，则返回「缺第 9–11 册」 */
export function missingVolumes(group: SeriesGroup): string {
  const nums = group.books
    .map((b) => parseVolume(b.title))
    .filter((n): n is number => n != null && n > 0)
    .sort((a, b) => a - b);
  if (nums.length < 2) return "";
  const max = nums[nums.length - 1];
  if (max < 2 || max > 200) return "";
  const have = new Set(nums);
  const missing: number[] = [];
  for (let i = 1; i <= max; i++) if (!have.has(i)) missing.push(i);
  if (!missing.length) return "";
  return `缺第 ${ranges(missing)} 册`;
}

/** 自动识别：书名基名一致（3 本以上）或前 4 字一致（3 本以上）的候补分组 */
export function detectSeries(books: ServerBook[]): SeriesGroup[] {
  const pool = books.filter((b) => !(b.series || "").trim());
  const found = new Map<string, ServerBook[]>();

  const add = (name: string, list: ServerBook[]) => {
    const key = name.trim();
    if (!key || key.length < 2 || list.length < 3) return;
    const prev = found.get(key);
    if (!prev || prev.length < list.length) found.set(key, list);
  };

  // 1) 截到第一个分隔符之前的「基名」：罗马人的故事3：xxx → 罗马人的故事
  const byBase = new Map<string, ServerBook[]>();
  for (const b of pool) {
    const title = (b.title || "").replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "");
    const base = title.split(/[0-9：:（(・·\-—\s]/)[0].trim();
    if (base.length < 2) continue;
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base)!.push(b);
  }
  byBase.forEach((list, base) => add(base, list));

  // 2) 前 4 个字的共同前缀：可怕的科学 xx / 可怕的科学 xx 系列
  const byHead = new Map<string, ServerBook[]>();
  for (const b of pool) {
    const head = (b.title || "").replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "").slice(0, 4);
    if (head.length < 4) continue;
    if (!byHead.has(head)) byHead.set(head, []);
    byHead.get(head)!.push(b);
  }
  byHead.forEach((list) => {
    let prefix = (list[0].title || "").trim();
    for (const b of list) {
      const t = (b.title || "").trim();
      let i = 0;
      while (i < prefix.length && i < t.length && prefix[i] === t[i]) i++;
      prefix = prefix.slice(0, i);
    }
    prefix = prefix.replace(/[0-9：:（(・·\-—\s]+$/, "").trim();
    add(prefix, list);
  });

  return [...found.entries()].map(([name, list]) => ({
    name,
    books: sortByVolume(list),
  }));
}

export function SeriesFolderCard({
  group,
  onClick,
  selectable,
  selected,
}: {
  group: SeriesGroup;
  onClick: () => void;
  selectable?: boolean;
  selected?: boolean;
}) {
  const count = group.books.length;
  const covers = group.books.slice(0, 3);
  const reading = group.books.filter(isReadingBook).length;
  const pcts = group.books.map((b) => Number(b.progress || 0));
  const done = group.books.filter((b) => Number(b.progress || 0) >= 99.5).length;
  const avg = Math.round(pcts.reduce((a, b) => a + b, 0) / Math.max(1, pcts.length));
  const missing = missingVolumes(group);
  const single = pcts.length === 1 ? progressText(group.books[0]) : "";

  return (
    <div
      className={
        "sj-card sj-folder" + (selected ? " is-selected" : "") + (selectable ? " is-selectable" : "")
      }
      onClick={onClick}
      title={`${group.name} · ${count} 本${missing ? " · " + missing : ""}`}
    >
      <div className="sj-folder-cover">
        <span className="sj-folder-sheet sheet-2" />
        <span className="sj-folder-sheet sheet-1" />
        <span className="sj-folder-front">
          {covers[0] && bookCoverUrl(covers[0]) ? (
            <img
              src={bookCoverUrl(covers[0])}
              alt=""
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = "none";
              }}
            />
          ) : null}
          <span className="sj-folder-letter">{coverLetter(covers[0]?.title || group.name)}</span>
          <span className="sj-folder-count">{count}</span>
        </span>
        {selectable ? (
          <span className={selected ? "sj-pick is-on" : "sj-pick"}>
            {selected ? (
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3">
                <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : null}
          </span>
        ) : null}
      </div>
      <div className="sj-card-title">{group.name}</div>
      <div className="sj-card-meta">
        <span className="sj-badge series">系列</span>
        <span>{count} 本</span>
        {reading ? <span className="sj-badge live">在读 {reading}</span> : null}
        {done ? <span className="sj-badge">{`读完 ${done}`}</span> : null}
      </div>
      {single ? (
        <div className="sj-progress">
          <div className="sj-progress-bar">
            <i style={{ width: `${Math.min(100, Number(group.books[0].progress || 0))}%` }} />
          </div>
          <span className="sj-progress-text">{single}</span>
        </div>
      ) : avg > 0 ? (
        <div className="sj-progress">
          <div className="sj-progress-bar">
            <i style={{ width: `${Math.min(100, avg)}%` }} />
          </div>
          <span className="sj-progress-text">平均 {avg}%</span>
        </div>
      ) : missing ? (
        <div className="sj-card-meta">
          <span className="sj-badge grey">{missing}</span>
        </div>
      ) : null}
    </div>
  );
}

/** 归组 / 重命名弹窗：输入系列名，或点已有的系列 */
export function SeriesDialog({
  title,
  initial,
  suggestions,
  onSubmit,
  onClose,
}: {
  title: string;
  initial?: string;
  suggestions: string[];
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial || "");
  const tips = useMemo(
    () =>
      suggestions
        .filter((s) => s && s !== initial)
        .filter((s) => (value ? s.includes(value.trim()) : true))
        .slice(0, 8),
    [suggestions, value, initial]
  );

  return (
    <div className="sj-modal" onClick={onClose}>
      <div className="sj-modal-card" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <p className="sj-modal-tip">
          同一系列的书用同一个名字，书架上就会折叠成一个文件夹。
        </p>
        <input
          className="sj-input"
          autoFocus
          placeholder="例如：罗马人的故事"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && value.trim()) onSubmit(value.trim());
          }}
        />
        {tips.length ? (
          <div className="sj-series-tips">
            {tips.map((s) => (
              <button key={s} className="sj-chip" onClick={() => setValue(s)}>
                {s}
              </button>
            ))}
          </div>
        ) : null}
        <div className="sj-modal-actions">
          <button className="sj-btn ghost" onClick={onClose}>
            取消
          </button>
          {initial ? (
            <button className="sj-btn" onClick={() => onSubmit("")}>
              移出系列
            </button>
          ) : null}
          <button
            className="sj-btn primary"
            disabled={!value.trim()}
            onClick={() => onSubmit(value.trim())}
          >
            确定
          </button>
        </div>
      </div>
    </div>
  );
}

/** 自动识别结果的确认弹窗：勾选后才写库 */
export function AutoSeriesDialog({
  groups,
  onConfirm,
  onClose,
}: {
  groups: SeriesGroup[];
  onConfirm: (picked: SeriesGroup[]) => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(groups.map((g) => [g.name, true]))
  );
  const total = groups.filter((g) => picked[g.name]).reduce((n, g) => n + g.books.length, 0);

  return (
    <div className="sj-modal" onClick={onClose}>
      <div className="sj-modal-card wide" onClick={(e) => e.stopPropagation()}>
        <h3>识别到 {groups.length} 组可能的套装</h3>
        <p className="sj-modal-tip">
          只是建议，勾选后才会归组。名字相近但不是一套的（比如「小学数学」那几本），把勾去掉即可。
        </p>
        <div className="sj-detect-list">
          {groups.map((g) => (
            <label key={g.name} className="sj-detect-row">
              <input
                type="checkbox"
                checked={!!picked[g.name]}
                onChange={(e) => setPicked((p) => ({ ...p, [g.name]: e.target.checked }))}
              />
              <span className="sj-detect-name">
                {g.name}
                <em>{g.books.length} 本</em>
              </span>
              <span className="sj-detect-books">{g.books.map((b) => b.title).join(" / ")}</span>
            </label>
          ))}
        </div>
        <div className="sj-modal-actions">
          <button className="sj-btn ghost" onClick={onClose}>
            取消
          </button>
          <button
            className="sj-btn primary"
            disabled={!total}
            onClick={() => onConfirm(groups.filter((g) => picked[g.name]))}
          >
            归组 {total} 本
          </button>
        </div>
      </div>
    </div>
  );
}
