// 书库服务（8102）客户端 —— PC 端与 App 共用同一份书库数据。
// 数据源：http://<host>:8102/api，允许跨域，因此无需 nginx 代理。
// 除公开接口外都需要登录令牌（Authorization: Bearer）。
import {
  clearAuth,
  getAuthToken,
  AuthUser,
} from "./auth";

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

function authHeaders(): Record<string, string> {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function handleUnauthorized() {
  clearAuth();
  try {
    localStorage.removeItem("sj_auth_user");
  } catch (e) {
    // ignore
  }
  if (typeof window !== "undefined") {
    const hash = window.location.hash || "";
    if (!hash.startsWith("#/login")) {
      window.location.hash = "#/login";
    }
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...authHeaders() };
  const body: any = init ? init.body : undefined;
  if (body && typeof body === "string") {
    headers["Content-Type"] = "application/json";
  }
  Object.assign(headers, (init && (init.headers as any)) || {});
  const res = await fetch(getApiBase() + path, { ...init, headers });
  if (!res.ok) {
    let message = "";
    try {
      const text = await res.text();
      if (text) {
        const data = JSON.parse(text);
        message = data?.error || "";
      }
    } catch (e) {
      // ignore
    }
    if (res.status === 401 && !path.startsWith("/auth/login")) {
      handleUnauthorized();
    }
    const err: any = new Error(message || `请求失败 ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/**
 * 书架默认顺序：最近看过的优先（progress_at 倒序），
 * 没看过的排在后面按导入时间（created_at 倒序）；两者都没有时退回 updated_at。
 */
export function compareBookRecency(a: ServerBook, b: ServerBook) {
  const aRead = a.progress_at || "";
  const bRead = b.progress_at || "";
  if (aRead || bRead) {
    if (!aRead) return 1;
    if (!bRead) return -1;
    const diff = bRead.localeCompare(aRead);
    if (diff) return diff;
  }
  const aIn = a.created_at || a.updated_at || "";
  const bIn = b.created_at || b.updated_at || "";
  return bIn.localeCompare(aIn);
}

export async function listBooks(type?: "ebook" | "physical" | "all") {
  const data = await request<{ books: ServerBook[] }>(
    `/books?type=${type || "all"}`
  );
  const books = (data.books || []).filter((b) => !b.deleted);
  return books.sort(compareBookRecency);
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

/** 兼容版（Android 4.4+，老设备内置 Crosswalk 内核）独立更新通道，不与标准版互相提示升级 */
export function getCompatAppVersion() {
  return request<AppVersion>("/app/version-compat");
}

export async function uploadEbook(file: File): Promise<ServerBook> {
  const safe = file.name.replace(/[^\w.\u4e00-\u9fa5-]/g, "_");
  // 批量导入时同一毫秒内可能连着传几本，拼一段随机串避免文件名 / id 撞车
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const filename = `${stamp}-${safe}`;
  const res = await fetch(
    `${getApiBase()}/upload/${encodeURIComponent(filename)}`,
    { method: "POST", body: file, headers: authHeaders() }
  );
  if (!res.ok) {
    if (res.status === 401) handleUnauthorized();
    throw new Error(`上传失败 ${res.status}`);
  }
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
  const token = getAuthToken();
  const base = `${getApiBase()}/files/${encodeURIComponent(book.filename)}`;
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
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


// ===================== 账号 / 权限 / 阅读统计 =====================

export interface UserAssignments {
  book_ids: string[];
  series: string[];
}

export interface UserItem extends AuthUser {
  disabled?: boolean;
  created_at?: string;
  updated_at?: string;
  assignments?: UserAssignments;
}

export interface ReadingBookItem {
  book_id: string;
  title: string;
  author?: string;
  series?: string;
  progress: number;
  progress_at?: string | null;
  seconds: number;
  last_read_at?: string | null;
}

export interface ReadingSummary {
  user: AuthUser;
  assigned_count: number;
  reading_books: number;
  finished: number;
  total_seconds: number;
  today_seconds: number;
  week_seconds: number;
  month_seconds: number;
  last_read_at?: string | null;
}

export interface UserReadingDetail extends ReadingSummary {
  trend: { day: string; seconds: number }[];
  books: ReadingBookItem[];
}

/** 登录：成功后由调用方保存 token 与 user */
export function login(username: string, password: string) {
  return request<{ token: string; user: AuthUser }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function logout() {
  return request<{ ok: boolean }>("/auth/logout", { method: "POST" }).catch(
    () => ({ ok: true })
  );
}

export function fetchMe() {
  return request<{ user: AuthUser }>("/auth/me");
}

export function changePassword(old_password: string, new_password: string) {
  return request<{ ok: boolean }>("/auth/password", {
    method: "POST",
    body: JSON.stringify({ old_password, new_password }),
  });
}

export function listUsers() {
  return request<{ users: UserItem[] }>("/users");
}

export function createUser(payload: {
  username: string;
  password: string;
  display_name?: string;
  role?: string;
}) {
  return request<{ user: UserItem }>("/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateUser(
  id: string,
  payload: {
    display_name?: string;
    role?: string;
    disabled?: boolean;
    password?: string;
  }
) {
  return request<{ user: UserItem }>(`/users/${encodeURIComponent(id)}`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function deleteUser(id: string) {
  return request<{ deleted: string }>(`/users/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function setUserAssignments(id: string, payload: UserAssignments) {
  return request<{ ok: boolean; assignments: UserAssignments }>(
    `/users/${encodeURIComponent(id)}/assignments`,
    { method: "POST", body: JSON.stringify(payload) }
  );
}

/** 当前登录用户自己的阅读记录（含逐本明细） */
export function getMyReading() {
  return request<UserReadingDetail>("/me/reading");
}

/** 管理员：全员阅读概况 */
export function getUsersReading() {
  return request<{ users: ReadingSummary[] }>("/users/reading");
}

/** 管理员：某个用户的阅读记录明细 */
export function getUserReading(id: string) {
  return request<UserReadingDetail>(
    `/users/${encodeURIComponent(id)}/reading`
  );
}

/** 上报阅读时长（秒），服务端按自然日累计 */
export function saveReadingTime(book_id: string, seconds: number) {
  return request<{ ok: boolean; saved: number }>("/reading", {
    method: "POST",
    body: JSON.stringify({ book_id, seconds }),
  });
}
