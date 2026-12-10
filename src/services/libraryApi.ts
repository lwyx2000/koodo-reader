// 书库服务（8102）客户端 —— PC 端与 App 共用同一份书库数据。
// 数据源：http://<host>:8102/api，允许跨域，因此无需 nginx 代理。

const CONFIG_KEY = "sj_library_api";

export interface ServerBook {
  id: string;
  type: "ebook" | "physical";
  title: string;
  author?: string | null;
  publisher?: string | null;
  isbn?: string | null;
  year?: string | number | null;
  pages?: number | null;
  cover_url?: string | null;
  summary?: string | null;
  filename?: string | null;
  filesize?: number | null;
  status?: string | null;
  tags?: string[];
  note?: string | null;
  /** 系列 / 丛书名：同一套书的系列名相同，书架上折叠成一个文件夹 */
  series?: string | null;
  /** 上传标记：显式声明这次改了系列，服务端才允许覆盖 series 字段 */
  seriesTouched?: boolean;
  created_at?: string;
  updated_at?: string;
  deleted?: boolean;
  /** 阅读进度 0-100，来自服务端 progress 表 */
  progress?: number;
  progress_at?: string | null;
  progress_location?: string | null;
}

export interface LibraryStats {
  total: number;
  ebook: number;
  physical: number;
  reading: number;
  byType: Record<string, number>;
  byStatus: Record<string, number>;
  byTag: Record<string, number>;
  monthly: { month: string; count: number }[];
  recent7: number;
  recent30: number;
  totalBytes: number;
  ebookBytes: number;
  ebookWithFile: number;
  withIsbn: number;
  withCover: number;
  inProgress?: number;
  finished?: number;
  generatedAt?: string;
  /** 系列（套装书）总数与覆盖册数 */
  seriesCount?: number;
  seriesBooks?: number;
  topSeries?: { name: string; count: number }[];
  /** 书库体检：缺封面 / 缺 ISBN / 电子书缺文件 / 缺作者 */
  needs?: { cover: number; isbn: number; file: number; author: number };
  /** 在读（有进度未读完），按最近阅读排序 */
  readingList?: ServerBook[];
  /** 最近入库的 8 本 */
  recentBooks?: ServerBook[];
  lastAddedAt?: string | null;
}

function guessDefaultBase() {
  const host =
    typeof window !== "undefined" ? window.location.hostname : "localhost";
  if (!host || host === "localhost" || host === "127.0.0.1") {
    return "http://192.168.3.53:8102/api";
  }
  return `${window.location.protocol}//${host}:8102/api`;
}

export function getApiBase(): string {
  try {
    const saved = localStorage.getItem(CONFIG_KEY);
    if (saved) return saved.replace(/\/+$/, "");
  } catch (e) {
    // localStorage 不可用时退回默认值
  }
  return guessDefaultBase();
}

export function setApiBase(base: string) {
  const value = (base || "").trim().replace(/\/+$/, "");
  try {
    if (value) localStorage.setItem(CONFIG_KEY, value);
    else localStorage.removeItem(CONFIG_KEY);
  } catch (e) {
    // ignore
  }
}

export function resetApiBase() {
  try {
    localStorage.removeItem(CONFIG_KEY);
  } catch (e) {
    // ignore
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {};
  const body: any = init ? init.body : undefined;
  if (body && typeof body === "string") {
    headers["Content-Type"] = "application/json";
  }
  Object.assign(headers, (init && (init.headers as any)) || {});
  const res = await fetch(getApiBase() + path, { ...init, headers });
  if (!res.ok) {
    throw new Error(`请求失败 ${res.status}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export async function listBooks(type?: "ebook" | "physical" | "all") {
  const data = await request<{ books: ServerBook[] }>(
    `/books?type=${type || "all"}`
  );
  const books = (data.books || []).filter((b) => !b.deleted);
  return books.sort((a, b) =>
    (b.updated_at || "").localeCompare(a.updated_at || "")
  );
}

export function getStats() {
  return request<LibraryStats>("/stats");
}

export function saveBook(book: Partial<ServerBook>) {
  return request<{ applied: string[]; books?: ServerBook[] }>("/books", {
    method: "POST",
    body: JSON.stringify(book),
  });
}

/** 入库前判重：命中返回已有那本，否则 book 为 null */
export function findBook(params: { title?: string; filesize?: number; isbn?: string }) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  });
  return request<{ book: ServerBook | null }>(`/books/find?${qs.toString()}`);
}

export function deleteBook(id: string) {
  return request<{ id: string }>(`/books/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/** 回收站：列出被软删除（移除）的书 */
export function listDeletedBooks() {
  return request<{ books: ServerBook[]; serverTime: string }>(`/recycle`);
}

/** 回收站：复原一批书（deleted=0） */
export function restoreBooks(ids: string[]) {
  return request<{ applied: string[] }>(`/recycle/restore`, {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
}

/** 回收站：彻底删除一批书（抹掉记录并删除服务器上的文件，不可恢复） */
export function purgeBooks(ids: string[]) {
  return request<{ purged: string[] }>(`/recycle/purge`, {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
}

/** 把多本书归到同一个系列；series 传空字符串表示移出系列 */
export function assignSeries(ids: string[], series: string) {
  return request<{ ok: boolean; series: string | null; updated: number }>(
    "/books/batch/series",
    { method: "POST", body: JSON.stringify({ ids, series }) }
  );
}

/** 书库里已有的系列名，用于输入时给建议 */
export function listSeriesNames() {
  return request<{ series: Array<{ name: string; count: number }> }>("/series");
}

export function lookupIsbn(isbn: string) {
  return request<Partial<ServerBook> & { error?: string }>(
    `/isbn/${encodeURIComponent(isbn)}`
  );
}

export interface EnrichResult {
  id: string;
  /** 本次实际补上的字段 */
  updated?: Partial<ServerBook>;
  cover_url?: string | null;
  book?: ServerBook;
  error?: string;
  message?: string;
}

/** 同步封面与书目信息：EPUB 读内嵌，其它格式按书名联网查；force 重新查 */
export function enrichBook(id: string, force = false) {
  return request<EnrichResult>(`/books/${encodeURIComponent(id)}/enrich`, {
    method: "POST",
    body: JSON.stringify({ force }),
  });
}

export interface EnrichAllResult {
  scanned: number;
  /** 本轮待处理的书，不含 skipped（进度分母用这个） */
  total: number;
  remaining: number;
  /** 以前试过、这几天内没查到信息的书，本轮直接跳过 */
  skipped?: number;
  updated: number;
  unchanged: number;
  failed: number;
  items: { id: string; title?: string; updated?: string[]; error?: string }[];
}

/** 批量补封面与元数据；默认只处理缺封面/缺作者/标题还是文件名的书 */
export function enrichAll(mode: "missing" | "force" = "missing", limit = 50) {
  return request<EnrichAllResult>("/books/batch/enrich", {
    method: "POST",
    body: JSON.stringify({ mode, limit }),
  });
}

export interface ProgressItem {
  book_id: string;
  percentage: number;
  location?: string | null;
  updated_at: string;
}

/**
 * 上报阅读进度。服务端按 updated_at 做后写覆盖，
 * 因此多端同时读同一本书时不会把进度往回退。
 */
export function saveProgress(items: ProgressItem[]) {
  return request<{ applied: string[] }>("/progress", {
    method: "POST",
    body: JSON.stringify({ items }),
  });
}

export function getProgress(since?: string) {
  return request<{ progress: ProgressItem[] }>(
    `/progress${since ? `?since=${encodeURIComponent(since)}` : ""}`
  );
}

export function health() {
  return request<{ ok?: boolean; status?: string; time?: string; books?: number }>(
    "/health"
  );
}

export interface AppVersion {
  version: string;
  versionCode?: number;
  notes?: string[];
  size?: number;
  available?: boolean;
  downloadUrl?: string;
  builtAt?: string;
}

export function getAppVersion() {
  return request<AppVersion>("/app/version");
}

export async function uploadEbook(file: File): Promise<ServerBook> {
  const safe = file.name.replace(/[^\w.\u4e00-\u9fa5-]/g, "_");
  // 批量导入时同一毫秒内可能连着传几本，拼一段随机串避免文件名 / id 撞车
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const filename = `${stamp}-${safe}`;
  const res = await fetch(
    `${getApiBase()}/upload/${encodeURIComponent(filename)}`,
    { method: "POST", body: file }
  );
  if (!res.ok) throw new Error(`上传失败 ${res.status}`);
  const title = file.name.replace(/\.[^.]+$/, "");
  const book: Partial<ServerBook> = {
    id: `file-${stamp}`,
    type: "ebook",
    title,
    filename,
    filesize: file.size,
    status: "",
    tags: [],
    note: "",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  // 服务端建记录时可能按书名自动归入已有系列，用返回的记录覆盖本地这份
  const saved = await saveBook(book);
  const fromServer = saved?.books?.find((b) => b.id === book.id);
  return (fromServer || book) as ServerBook;
}

export function absoluteUrl(pathOrUrl?: string | null) {
  if (!pathOrUrl) return "";
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const origin = getApiBase().replace(/\/api$/, "");
  return origin + (pathOrUrl.startsWith("/") ? pathOrUrl : `/${pathOrUrl}`);
}

export function bookFileUrl(book: ServerBook) {
  if (!book.filename) return "";
  return `${getApiBase()}/files/${encodeURIComponent(book.filename)}`;
}

export function bookCoverUrl(book: ServerBook) {
  return book.cover_url ? absoluteUrl(book.cover_url) : "";
}

export function appDownloadUrl(info?: AppVersion) {
  if (info && info.downloadUrl) return absoluteUrl(info.downloadUrl);
  return absoluteUrl("/download/book-library-debug.apk");
}

export function formatSize(bytes?: number | null) {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}
