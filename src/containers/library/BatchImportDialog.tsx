import React, { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import {
  absoluteUrl,
  enrichBook,
  findBook,
  formatSize,
  uploadEbook,
} from "../../services/libraryApi";

const ACCEPT =
  ".epub,.pdf,.mobi,.azw3,.azw,.txt,.fb2,.cbz,.cbr,.md,.docx,.html";
/** 拖拽进来的文件不走 accept 过滤，用它兜底 */
const ALLOWED_EXT = new Set(ACCEPT.split(","));

/** 只有从系统里拖文件才算，网页内的图片/文字/链接不算 */
function hasFiles(e: React.DragEvent) {
  return Array.from(e.dataTransfer?.types || []).includes("Files");
}

type Status =
  | "wait"
  | "checking"
  | "uploading"
  | "enriching"
  | "ok"
  | "dup"
  | "fail";

interface Row {
  key: string;
  file: File;
  status: Status;
  note?: string;
  series?: string | null;
  cover?: string | null;
  id?: string;
}

const STATUS_TEXT: Record<Status, string> = {
  wait: "等待导入",
  checking: "检查是否重复…",
  uploading: "上传中…",
  enriching: "补书名 / 封面…",
  ok: "已导入",
  dup: "已存在，跳过",
  fail: "导入失败",
};

export default function BatchImportDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [phase, setPhase] = useState<"pick" | "running" | "done">("pick");
  const [drag, setDrag] = useState(false);
  const [autoEnrich, setAutoEnrich] = useState(true);
  const [current, setCurrent] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const total = useMemo(() => rows.length, [rows]);
  const stats = useMemo(() => {
    const count = (s: Status) => rows.filter((r) => r.status === s).length;
    return {
      ok: count("ok"),
      dup: count("dup"),
      fail: count("fail"),
      grouped: rows.filter((r) => r.status === "ok" && r.series).length,
    };
  }, [rows]);

  // 关掉时把文件句柄放掉，避免多次导入越攒越多
  useEffect(() => {
    if (phase !== "running") return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [phase]);

  const patch = (key: string, next: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...next } : r)));

  const addFiles = (files: FileList | File[] | null) => {
    const arr = Array.from(files || []);
    if (!arr.length) return;
    setRows((prev) => {
      const seen = new Set(prev.map((r) => `${r.file.name}|${r.file.size}`));
      const next = [...prev];
      let skipped = 0;
      let rejected = 0;
      for (const f of arr) {
        // 拖拽不受 accept 限制，这里自己拦一下，别把压缩包、安装程序传上来
        const ext = "." + (f.name.split(".").pop() || "").toLowerCase();
        if (!ALLOWED_EXT.has(ext)) {
          rejected += 1;
          continue;
        }
        const sig = `${f.name}|${f.size}`;
        if (seen.has(sig)) {
          skipped += 1;
          continue;
        }
        seen.add(sig);
        next.push({
          key: `${sig}|${next.length}`,
          file: f,
          status: "wait",
        });
      }
      if (rejected) toast.error(`${rejected} 个文件格式不支持，已跳过`);
      if (skipped) toast(`${skipped} 个文件已在列表里，跳过`);
      return next;
    });
  };

  const start = async () => {
    const list = rows.filter((r) => r.status === "wait");
    if (!list.length) return;
    setPhase("running");
    setCurrent(0);
    let ok = 0;
    let dup = 0;
    let fail = 0;
    let grouped = 0;

    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      const title = row.file.name.replace(/\.[^.]+$/, "");
      setCurrent(i + 1);
      patch(row.key, { status: "checking", note: STATUS_TEXT.checking });
      try {
        // 同名同大小视为同一本，直接跳过，避免重复占空间
        const found = await findBook({
          title,
          filesize: row.file.size,
        }).catch(() => null);
        if (found && found.book) {
          patch(row.key, {
            status: "dup",
            note: `书库里已有《${found.book.title}》`,
          });
          dup += 1;
          continue;
        }

        patch(row.key, { status: "uploading", note: STATUS_TEXT.uploading });
        const book = await uploadEbook(row.file);

        let cover = book.cover_url || null;
        if (autoEnrich && book.id) {
          patch(row.key, { status: "enriching", note: STATUS_TEXT.enriching });
          try {
            const res = await enrichBook(book.id);
            if (res && res.cover_url) cover = res.cover_url;
          } catch (e) {
            /* 补信息失败不影响已导入的书 */
          }
        }

        patch(row.key, {
          status: "ok",
          note: "",
          series: book.series || null,
          cover,
          id: book.id,
        });
        ok += 1;
        if (book.series) grouped += 1;
      } catch (e) {
        patch(row.key, {
          status: "fail",
          note: (e as Error)?.message || "上传失败",
        });
        fail += 1;
      }
    }

    setPhase("done");
    onDone();
    if (ok) {
      toast.success(
        `已导入 ${ok} 本${grouped ? `，其中 ${grouped} 本归入已有系列` : ""}`
      );
    }
    if (dup) toast(`跳过 ${dup} 本已存在的书`);
    if (fail) toast.error(`${fail} 本导入失败，可重新选文件再试`);
  };

  const busy = phase === "running";

  return (
    <div className="sj-modal">
      <div className="sj-modal-card wide sj-import">
        <div className="sj-import-head">
          <h3>
            {phase === "done"
              ? "导入结果"
              : busy
              ? "正在导入电子书"
              : "批量导入电子书"}
          </h3>
          <button
            className="sj-icon-btn"
            onClick={() => {
              if (busy) return;
              onClose();
            }}
            disabled={busy}
            title={busy ? "导入中，请稍候" : "关闭"}
            aria-label="关闭"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {phase === "pick" && (
          <>
            <div
              className={drag ? "sj-drop is-over" : "sj-drop"}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                // 只认「文件」拖拽：从网页里拖封面、拖选中的文字不该亮成上传区
                if (hasFiles(e)) setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                if (hasFiles(e)) addFiles(e.dataTransfer.files);
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 16V4" />
                <path d="m7 9 5-5 5 5" />
                <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
              </svg>
              <b>把文件拖到这里，或点击选择</b>
              <span>支持 epub / pdf / mobi / azw3 / txt 等，可一次选多本</span>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              accept={ACCEPT}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />

            {total > 0 && (
              <div className="sj-import-list">
                {rows.map((r) => (
                  <div key={r.key} className="sj-import-row">
                    <span className="sj-import-name" title={r.file.name}>
                      {r.file.name}
                    </span>
                    <span className="sj-import-size">{formatSize(r.file.size)}</span>
                    <button
                      className="sj-import-del"
                      onClick={() =>
                        setRows((prev) => prev.filter((x) => x.key !== r.key))
                      }
                      title="移出列表"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <label className="sj-check">
              <input
                type="checkbox"
                checked={autoEnrich}
                onChange={(e) => setAutoEnrich(e.target.checked)}
              />
              <span>导入后自动补书名、作者与封面（EPUB 读文件内嵌，其它按书名联网查）</span>
            </label>
            <p className="sj-modal-tip">
              书名对得上已有系列的书，会自动归入那个文件夹，不用再手动整理。
            </p>

            <div className="sj-modal-actions">
              <button className="sj-btn ghost" onClick={onClose}>
                取消
              </button>
              <button
                className="sj-btn primary"
                disabled={!total}
                onClick={start}
              >
                开始导入{total ? `（${total} 本）` : ""}
              </button>
            </div>
          </>
        )}

        {busy && (
          <>
            <div className="sj-import-progress">
              <div className="sj-import-count">
                <b>{current}</b>
                <span>/ {total}</span>
              </div>
              <div className="sj-import-bar">
                <i
                  style={{
                    width: `${total ? Math.round(((current - 1) / total) * 100) : 0}%`,
                  }}
                />
              </div>
              <p className="sj-import-current">
                {rows[current - 1]
                  ? `${rows[current - 1].file.name} · ${STATUS_TEXT[rows[current - 1].status]}`
                  : "准备中…"}
              </p>
            </div>
            <div className="sj-import-list compact">
              {rows.map((r) => (
                <div key={r.key} className={`sj-import-row is-${r.status}`}>
                  <span className="sj-import-dot" />
                  <span className="sj-import-name" title={r.file.name}>
                    {r.file.name}
                  </span>
                  <span className="sj-import-state">
                    {r.note || STATUS_TEXT[r.status]}
                  </span>
                </div>
              ))}
            </div>
            <p className="sj-modal-tip">
              请保持页面打开，全部传完会自动关闭这层遮罩。
            </p>
          </>
        )}

        {phase === "done" && (
          <>
            <div className="sj-import-sum">
              <span className="ok">成功 {stats.ok}</span>
              {stats.dup > 0 && <span className="dup">已存在 {stats.dup}</span>}
              {stats.fail > 0 && <span className="fail">失败 {stats.fail}</span>}
              {stats.grouped > 0 && (
                <span className="series">自动归组 {stats.grouped}</span>
              )}
            </div>
            <div className="sj-import-list">
              {rows.map((r) => (
                <div key={r.key} className={`sj-import-row is-${r.status}`}>
                  <span className="sj-import-dot" />
                  {r.cover ? (
                    <img
                      className="sj-import-cover"
                      src={absoluteUrl(r.cover)}
                      alt=""
                    />
                  ) : null}
                  <span className="sj-import-name" title={r.file.name}>
                    {r.file.name}
                    {r.series && <em>归入《{r.series}》</em>}
                  </span>
                  <span className="sj-import-state">
                    {r.status === "ok" ? "已导入" : r.note || STATUS_TEXT[r.status]}
                  </span>
                </div>
              ))}
            </div>
            <div className="sj-modal-actions">
              <button
                className="sj-btn ghost"
                onClick={() => {
                  setRows([]);
                  setPhase("pick");
                }}
              >
                再导入一批
              </button>
              <button className="sj-btn primary" onClick={onClose}>
                完成
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
