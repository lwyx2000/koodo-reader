import React, { useState } from "react";
import toast from "react-hot-toast";
import type { ServerBook } from "../../services/libraryApi";
import {
  assignSeries,
  bookCoverUrl,
  bookFileUrl,
  deleteBook,
  enrichBook,
  formatSize,
  listSeriesNames,
  saveBook,
} from "../../services/libraryApi";
import { coverLetter, progressText, isReadingBook } from "./hooks";
import { SeriesDialog } from "./series";

interface Props {
  book: ServerBook;
  onClose: () => void;
  onChanged: () => void;
  onEdit: (book: ServerBook) => void;
  onRead?: (book: ServerBook) => void;
  /** 状态等本地改动后，把最新的书回传给调用方，避免列表状态过期 */
  onUpdated?: (book: ServerBook) => void;
}

const QUICK_STATUS = ["未读过", "在读", "已读", "想读"];

/**
 * 书籍详情：点卡片先进这里，不再直接跳阅读器。
 * 电子书可以「同步封面信息」——调用后端的 EPUB 解析接口补书名/作者/出版社/封面。
 * 实体书没有文件，因此这里给的是「正在读 / 已读」这类状态操作。
 */
export default function BookDetail({
  book: initial,
  onClose,
  onChanged,
  onEdit,
  onRead,
  onUpdated,
}: Props) {
  const [book, setBook] = useState<ServerBook>(initial);
  const [syncing, setSyncing] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [coverVersion, setCoverVersion] = useState(0);
  /** 「添加到系列」弹窗：把当前这本书归入某个系列 */
  const [seriesOpen, setSeriesOpen] = useState(false);
  const [seriesNames, setSeriesNames] = useState<string[]>([]);

  const isPhysical = book.type === "physical";
  const reading = isReadingBook(book);

  const cover = bookCoverUrl(book);
  const fields: { label: string; value?: string | number | null }[] = [
    { label: "作者", value: book.author },
    { label: "出版社", value: book.publisher },
    { label: "出版年", value: book.year },
    { label: "ISBN", value: book.isbn },
    { label: "页数", value: book.pages },
  ];

  if (!isPhysical) {
    fields.push(
      { label: "阅读进度", value: progressText(book) || "还没开始读" },
      { label: "文件", value: book.filename },
      { label: "大小", value: book.filename ? formatSize(book.filesize) : "" }
    );
  }
  fields.push({ label: "标签", value: (book.tags || []).join("、") });
  fields.push({ label: "系列", value: book.series });

  const applyBook = (next: ServerBook) => {
    setBook(next);
    onUpdated?.(next);
  };

  const setStatus = async (status: string) => {
    if (savingStatus || status === book.status) return;
    setSavingStatus(true);
    const prev = book;
    const optimistic: ServerBook = { ...book, status };
    applyBook(optimistic);
    try {
      // 服务端 POST /books 是全量 upsert，必须带完整记录，只发 id+status 会把其它字段清空。
      // 时间戳交给服务端重新打，否则增量同步看不到这次改动。
      const payload: Partial<ServerBook> = { ...optimistic, status };
      delete payload.created_at;
      delete payload.updated_at;
      await saveBook(payload);
      onChanged();
    } catch (e) {
      applyBook(prev);
      toast.error("状态没保存成功，请确认书库服务可用");
    } finally {
      setSavingStatus(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await enrichBook(book.id);
      if (res.error) {
        toast.error(res.error);
        return;
      }
      const merged = res.book ? res.book : { ...book, ...(res.updated || {}) };
      setBook({ ...book, ...merged });
      setCoverVersion((v) => v + 1);
      const count = Object.keys(res.updated || {}).length;
      if (count > 0) toast.success(`已补全 ${count} 项信息`);
      else toast(res.message || "文件里的信息与现有记录一致");
      onChanged();
    } catch (e) {
      toast.error("同步失败，请确认书库服务可用");
    } finally {
      setSyncing(false);
    }
  };

  /** 打开系列选择弹窗，顺带拉取已有系列名做建议 */
  const openSeries = async () => {
    try {
      const res = await listSeriesNames();
      setSeriesNames((res.series || []).map((s) => s.name).filter(Boolean));
    } catch (e) {
      setSeriesNames([]);
    }
    setSeriesOpen(true);
  };

  /** 把这本书归入所选系列（传空字符串即从系列移出） */
  const doAssignSeries = async (name: string) => {
    setSeriesOpen(false);
    try {
      await assignSeries([book.id], name);
      applyBook({ ...book, series: name || undefined });
      toast.success(name ? `已归入「${name}」` : "已移出系列");
      onChanged();
    } catch (e) {
      toast.error("操作失败，请稍后重试");
    }
  };

  const handleDelete = async () => {
    const tip = `确定要从书库移除《${book.title}》吗？移除后可在回收站复原。`;
    if (!window.confirm(tip)) return;
    try {
      await deleteBook(book.id);
      toast.success("已移除");
      onChanged();
      onClose();
    } catch (e) {
      toast.error("删除失败");
    }
  };

  return (
    <>
    <div className="sj-mask" onClick={onClose}>
      <div
        className="sj-dialog sj-detail"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="sj-detail-close" onClick={onClose} title="关闭">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path
              d="M6 6l12 12M18 6 6 18"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <div className="sj-detail-main">
          <div className="sj-detail-cover">
            {cover ? (
              <img
                key={coverVersion}
                src={`${cover}${cover.includes("?") ? "&" : "?"}v=${coverVersion}`}
                alt={book.title}
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = "none";
                }}
              />
            ) : null}
            <div className="sj-cover-fallback">{coverLetter(book.title)}</div>
            {reading ? <span className="sj-cover-flag">正在读</span> : null}
          </div>

          <div className="sj-detail-body">
            <h3 className="sj-detail-title">{book.title}</h3>
            <p className="sj-detail-sub">
              {book.author || "作者未知"}
              {book.publisher ? ` · ${book.publisher}` : ""}
            </p>

            <div className="sj-status-switch">
              {QUICK_STATUS.map((s) => (
                <button
                  key={s}
                  className={book.status === s ? "sj-chip is-on" : "sj-chip"}
                  disabled={savingStatus}
                  onClick={() => setStatus(s)}
                >
                  {s === "在读" ? "正在读" : s}
                </button>
              ))}
            </div>

            <dl className="sj-detail-fields">
              {fields.map((f) => (
                <div key={f.label} className="sj-detail-field">
                  <dt>{f.label}</dt>
                  <dd className={f.value ? "" : "empty"}>{f.value || "—"}</dd>
                </div>
              ))}
            </dl>

            {book.summary ? (
              <p className="sj-detail-summary">{book.summary}</p>
            ) : null}

            {book.note ? (
              <p className="sj-detail-note">备注：{book.note}</p>
            ) : null}
          </div>
        </div>

        <div className="sj-detail-actions">
          {isPhysical ? (
            reading ? (
              <button
                className="sj-btn primary"
                disabled={savingStatus}
                onClick={() => setStatus("已读")}
              >
                标记已读完
              </button>
            ) : (
              <button
                className="sj-btn primary"
                disabled={savingStatus}
                onClick={() => setStatus("在读")}
              >
                标记正在读
              </button>
            )
          ) : (
            <>
              <button
                className="sj-btn primary"
                disabled={!book.filename}
                title={book.filename ? "" : "这本书还没有文件"}
                onClick={() => onRead?.(book)}
              >
                {Number(book.progress || 0) > 0 ? "继续阅读" : "开始阅读"}
              </button>
              <button
                className="sj-btn"
                onClick={handleSync}
                disabled={syncing || !book.filename}
                title="从 EPUB 文件里读取书名、作者、出版社与内嵌封面"
              >
                {syncing ? "同步中…" : "同步封面信息"}
              </button>
              <button
                className="sj-btn ghost"
                disabled={!book.filename}
                onClick={() => {
                  if (book.filename) window.open(bookFileUrl(book), "_blank");
                }}
              >
                下载文件
              </button>
            </>
          )}
          <button className="sj-btn" onClick={() => onEdit(book)}>
            编辑
          </button>
          <button className="sj-btn" onClick={openSeries} title="把这本书归入某个系列">
            添加到系列
          </button>
          <span className="sj-detail-spacer" />
          <button className="sj-btn danger" onClick={handleDelete}>
            移除
          </button>
        </div>
      </div>
    </div>

    {seriesOpen ? (
      <SeriesDialog
        title={book.series ? "调整系列" : "添加到系列"}
        initial={book.series || ""}
        suggestions={seriesNames}
        onSubmit={doAssignSeries}
        onClose={() => setSeriesOpen(false)}
      />
    ) : null}
    </>
  );
}
