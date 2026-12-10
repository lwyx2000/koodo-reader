import { useCallback, useEffect, useRef, useState } from "react";
import { getStats, listBooks, listDeletedBooks } from "../../services/libraryApi";
import type { LibraryStats, ServerBook } from "../../services/libraryApi";

export function useServerBooks(type: "ebook" | "physical" | "all" = "all") {
  const [books, setBooks] = useState<ServerBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState<number>(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const data = await listBooks(type);
        if (!mounted.current) return;
        setBooks(data);
        setError("");
        setUpdatedAt(Date.now());
      } catch (e) {
        if (mounted.current) setError((e as any)?.message || "无法连接到书库服务");
      } finally {
        if (mounted.current) setLoading(false);
      }
    },
    [type]
  );

  useEffect(() => {
    reload(false);
  }, [reload]);

  return { books, loading, error, reload, setBooks, updatedAt };
}

/** 回收站：读取被软删除的书 */
export function useDeletedBooks() {
  const [books, setBooks] = useState<ServerBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const reload = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await listDeletedBooks();
      if (!mounted.current) return;
      setBooks(data.books || []);
      setError("");
    } catch (e) {
      if (mounted.current) setError((e as any)?.message || "无法读取回收站");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload(false);
  }, [reload]);

  return { books, loading, error, reload };
}

export function useStats() {
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getStats();
      setStats(data);
      setError("");
    } catch (e) {
      setError((e as any)?.message || "无法读取统计数据");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload(false);
    const timer = setInterval(() => reload(true), 30000);
    return () => clearInterval(timer);
  }, [reload]);

  return { stats, loading, error, reload };
}

export function matches(book: ServerBook, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    book.title,
    book.author,
    book.publisher,
    book.isbn,
    book.year,
    ...(book.tags || []),
  ]
    .filter(Boolean)
    .some((v) => String(v).toLowerCase().includes(q));
}

export function coverLetter(title: string) {
  const clean = (title || "").trim().replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "");
  if (!clean) return "书";
  return clean.slice(0, 1).toUpperCase();
}

/** 书架/汇总统一口径：进度优先，>=99.5 已读，>0 在读，没进度才看手动标记 */
export function effectiveStatus(book: ServerBook): string {
  const pct = Number(book.progress || 0);
  if (pct >= 99.5) return "已读";
  if (pct > 0) return "在读";
  return String(book.status || "").trim();
}

export function isReadingBook(book: ServerBook): boolean {
  return effectiveStatus(book) === "在读";
}

/** 进度文案：0 时不显示，接近读完直接说「已读完」 */
export function progressText(book: ServerBook) {
  const pct = Number(book.progress || 0);
  if (!pct) return "";
  if (pct >= 99.5) return "已读完";
  if (pct < 1) return "不到 1%";
  return `${Math.round(pct)}%`;
}
