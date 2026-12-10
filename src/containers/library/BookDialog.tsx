import React, { useState } from "react";
import toast from "react-hot-toast";
import type { ServerBook } from "../../services/libraryApi";
import { lookupIsbn, saveBook } from "../../services/libraryApi";

interface Props {
  type: "ebook" | "physical";
  book?: ServerBook | null;
  onClose: () => void;
  onSaved: () => void;
}

const emptyForm = {
  title: "",
  author: "",
  publisher: "",
  isbn: "",
  year: "",
  pages: "",
  status: "",
  series: "",
  summary: "",
};

const STATUS_OPTIONS = ["未读过", "在读", "已读", "想读"];

export default function BookDialog({ type, book, onClose, onSaved }: Props) {
  const editing = !!book;
  const [form, setForm] = useState({
    title: book?.title || emptyForm.title,
    author: book?.author || emptyForm.author,
    publisher: book?.publisher || emptyForm.publisher,
    isbn: book?.isbn || emptyForm.isbn,
    year: book?.year ? String(book.year) : emptyForm.year,
    pages: book?.pages ? String(book.pages) : emptyForm.pages,
    status: book?.status || emptyForm.status,
    series: book?.series || emptyForm.series,
    summary: book?.summary || emptyForm.summary,
  });
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  // 按 ISBN 查到封面时先记下来，保存时一并写入
  const [coverUrl, setCoverUrl] = useState<string | null>(book?.cover_url || null);

  const setField = (key: keyof typeof form, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleLookup = async () => {
    const isbn = form.isbn.replace(/[^0-9Xx]/g, "");
    if (isbn.length < 10) {
      toast.error("请输入 10 位或 13 位 ISBN");
      return;
    }
    setLooking(true);
    try {
      const meta = await lookupIsbn(isbn);
      if (meta && (meta.title || meta.author)) {
        setForm((prev) => ({
          ...prev,
          title: meta.title || prev.title,
          author: meta.author || prev.author,
          publisher: meta.publisher || prev.publisher,
          year: meta.year ? String(meta.year) : prev.year,
          pages: meta.pages ? String(meta.pages) : prev.pages,
          summary: meta.summary || prev.summary,
        }));
        if (meta.cover_url) setCoverUrl(meta.cover_url);
        toast.success(meta.cover_url ? "已获取图书信息与封面" : "已获取图书信息");
      } else {
        const attempts = (meta as { attempts?: Array<{ source: string; status: string; error?: string }> }).attempts;
        if (attempts && attempts.length) console.warn("[isbn] 查询明细", attempts);
        if (meta && meta.error === "timeout") {
          toast.error("查询超时：数据源未及时返回，请稍后重试或手动填写");
        } else {
          toast.error("没有查到这本书，可以手动填写");
        }
      }
    } catch (e) {
      toast.error("查询失败，请检查网络或手动填写");
    } finally {
      setLooking(false);
    }
  };

  const handleSave = async () => {
    if (!form.title.trim()) {
      toast.error("书名不能为空");
      return;
    }
    setBusy(true);
    const now = new Date().toISOString();
    const payload: Partial<ServerBook> = {
      id: book?.id || `${type === "physical" ? "phys" : "file"}-${Date.now()}`,
      type,
      title: form.title.trim(),
      author: form.author.trim() || null,
      publisher: form.publisher.trim() || null,
      isbn: form.isbn.trim() || null,
      year: form.year.trim() ? Number(form.year) || form.year.trim() : null,
      pages: form.pages.trim() ? Number(form.pages) || null : null,
      status: form.status || "",
      summary: form.summary.trim() || null,
      filename: book?.filename || null,
      filesize: book?.filesize || null,
      cover_url: coverUrl || book?.cover_url || null,
      created_at: book?.created_at || now,
      updated_at: now,
      tags: book?.tags || [],
      note: book?.note || "",
      series: form.series.trim() || null,
      // 显式声明这次改了系列：服务端只对带标记的请求覆盖 series，
      // 防止旧客户端用缓存里的空值抹掉电脑上归好的组
      seriesTouched: true,
    };
    try {
      await saveBook(payload);
      toast.success(editing ? "已保存" : "已加入书库");
      onSaved();
      onClose();
    } catch (e) {
      toast.error("保存失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="sj-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sj-dialog">
        <h3>
          {editing
            ? "编辑图书"
            : type === "physical"
            ? "手动录入实体书"
            : "新增电子书记录"}
        </h3>
        <p className="sj-hint">
          {type === "physical"
            ? "填写 ISBN 后可以自动获取书名、作者、出版社等信息，也可以完全手填。"
            : "电子书文件由「导入电子书」上传，这里可以补充书名、作者等元数据。"}
        </p>

        <div className="sj-form">
          {type === "physical" && (
            <div className="full">
              <label>ISBN</label>
              <div className="sj-field">
                <input
                  className="sj-input"
                  value={form.isbn}
                  placeholder="9787……"
                  onChange={(e) => setField("isbn", e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleLookup();
                  }}
                />
                <button
                  className="sj-btn"
                  onClick={handleLookup}
                  disabled={looking}
                >
                  {looking ? "查询中…" : "查询"}
                </button>
              </div>
            </div>
          )}

          <div className="full">
            <label>书名 *</label>
            <input
              className="sj-input"
              value={form.title}
              placeholder="例如：万历十五年"
              onChange={(e) => setField("title", e.target.value)}
            />
          </div>

          <div>
            <label>作者</label>
            <input
              className="sj-input"
              value={form.author}
              onChange={(e) => setField("author", e.target.value)}
            />
          </div>
          <div>
            <label>出版社</label>
            <input
              className="sj-input"
              value={form.publisher}
              onChange={(e) => setField("publisher", e.target.value)}
            />
          </div>

          <div>
            <label>出版年</label>
            <input
              className="sj-input"
              value={form.year}
              placeholder="1982"
              onChange={(e) => setField("year", e.target.value)}
            />
          </div>
          <div>
            <label>页数</label>
            <input
              className="sj-input"
              value={form.pages}
              placeholder="320"
              onChange={(e) => setField("pages", e.target.value)}
            />
          </div>

          <div className="full">
            <label>状态</label>
            <div className="sj-chip-row">
              {STATUS_OPTIONS.map((s) => (
                <button
                  key={s}
                  className={
                    form.status === s ? "sj-chip active" : "sj-chip"
                  }
                  onClick={() => setField("status", form.status === s ? "" : s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="full">
            <label>系列 / 丛书</label>
            <input
              className="sj-input"
              value={form.series}
              placeholder="留空表示不属于任何系列；同一套书填同一个名字"
              onChange={(e) => setField("series", e.target.value)}
            />
          </div>

          <div className="full">
            <label>简介 / 备注</label>
            <textarea
              value={form.summary}
              placeholder="可留空"
              onChange={(e) => setField("summary", e.target.value)}
            />
          </div>
        </div>

        <div className="sj-dialog-foot">
          <button className="sj-btn ghost" onClick={onClose}>
            取消
          </button>
          <button
            className="sj-btn primary"
            onClick={handleSave}
            disabled={busy}
          >
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
