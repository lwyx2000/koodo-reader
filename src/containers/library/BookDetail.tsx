import React, { useState } from "react";
import toast from "react-hot-toast";
import type { ServerBook } from "../../services/libraryApi";
import {
  bookCoverUrl,
  bookFileUrl,
  deleteBook,
  enrichBook,
  formatSize,
} from "../../services/libraryApi";
import { coverLetter, progressText } from "./hooks";

interface Props {
  book: ServerBook;
  onClose: () => void;
  onChanged: () => void;
  onEdit: (book: ServerBook) => void;
  onRead: (book: ServerBook) => void;
}

/**
 * 电子书详情：点卡片先进这里，不再直接跳阅读器。
 * 「同步封面信息」调用后端的 EPUB 解析接口，从文件本身补书名/作者/出版社/封面。
 */
export default function BookDetail({
  book: initial,
  onClose,
  onChanged,
  onEdit,
  onRead,
}: Props) {
  const [book, setBook] = useState<ServerBook>(initial);
  const [syncing, setSyncing] = useState(false);
  const [coverVersion, setCoverVersion] = useState(0);

  const cover = bookCoverUrl(book);
  const fields: { label: string; value?: string | number | null }[] = [
    { label: "作者", value: book.author },
    { label: "出版社", value: book.publisher },
    { label: "出版年", value: book.year },
    { label: "ISBN", value: book.isbn },
    { label: "页数", value: book.pages },
    { label: "状态", value: book.status },
    { label: "阅读进度", value: progressText(book) || "还没开始读" },
    { label: "标签", value: (book.tags || []).join("、") },
    { label: "文件", value: book.filename },
    { label: "大小", value: book.filename ? formatSize(book.filesize) : "" },
  ];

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

  const handleDelete = async () => {
    if (!window.confirm(`确定要从书库移除《${book.title}》吗？文件也会一并删除。`))
      return;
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
          </div>

          <div className="sj-detail-body">
            <h3 className="sj-detail-title">{book.title}</h3>
            <p className="sj-detail-sub">
              {book.author || "作者未知"}
              {book.publisher ? ` · ${book.publisher}` : ""}
            </p>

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
          <button
            className="sj-btn primary"
            disabled={!book.filename}
            title={book.filename ? "" : "这本书还没有文件"}
            onClick={() => onRead(book)}
          >
            开始阅读
          </button>
          <button
            className="sj-btn"
            onClick={handleSync}
            disabled={syncing || !book.filename}
            title="从 EPUB 文件里读取书名、作者、出版社与内嵌封面"
          >
            {syncing ? "同步中…" : "同步封面信息"}
          </button>
          <button className="sj-btn" onClick={() => onEdit(book)}>
            编辑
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
          <span className="sj-detail-spacer" />
          <button className="sj-btn danger" onClick={handleDelete}>
            移除
          </button>
        </div>
      </div>
    </div>
  );
}
