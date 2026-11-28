// 阅读进度：本机 recordLocation 仍是主存储（离线可读），
// 这里额外把它同步到书库服务，App 与其它电脑就能看到「读到哪儿了」。
import { ConfigService } from "../../assets/lib/kookit-extra-browser.min";
import type Book from "../../models/Book";
import { getApiBase } from "../../services/libraryApi";
import type { ProgressItem } from "../../services/libraryApi";

/** 进度位置对象（与 recordLocation 存的结构一致） */
export interface StoredLocation {
  percentage?: string | number;
  cfi?: string;
  text?: string;
  chapterTitle?: string;
  chapterHref?: string;
  chapterDocIndex?: string | number;
  page?: string | number;
  count?: string | number;
  savedAt?: number;
  [key: string]: unknown;
}

let cache: { at: number; map: Map<string, ProgressItem> } | null = null;
let failedAt = 0;
const CACHE_MS = 20000;
const FAIL_BACKOFF_MS = 60000;
let lastPush = 0;
let pending: ProgressItem | null = null;
let flushTimer: any = null;
const PUSH_INTERVAL = 4000;

export function parsePercent(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  if (!isFinite(n) || n <= 0) return 0;
  // epub.js 的 getPosition().percentage 是 0~1 的比例，直接当百分数存会变成「不到 1%」；
  // 老数据里也可能已经是 0~100，两种都兼容。
  const pct = n <= 1 ? n * 100 : n;
  return Math.min(100, Math.round(pct * 100) / 100);
}

export function readLocal(bookKey: string): StoredLocation {
  try {
    return (ConfigService.getObjectConfig(bookKey, "recordLocation", {}) ||
      {}) as StoredLocation;
  } catch (e) {
    return {};
  }
}

export function writeLocal(bookKey: string, location: StoredLocation) {
  try {
    ConfigService.setObjectConfig(bookKey, location, "recordLocation");
  } catch (e) {
    // 存储不可用时只影响本机记忆
  }
}

/** 带超时的 GET，阅读页不能被进度请求拖住 */
async function fetchProgress(): Promise<Map<string, ProgressItem>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.map;
  // 上次失败后一分钟内不再尝试，离线读书不能被 2s 超时拖慢每次打开
  if (failedAt && Date.now() - failedAt < FAIL_BACKOFF_MS) return cache?.map || new Map();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(`${getApiBase()}/progress`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { progress?: ProgressItem[] };
    const map = new Map<string, ProgressItem>();
    for (const item of data.progress || []) map.set(item.book_id, item);
    cache = { at: Date.now(), map };
    failedAt = 0;
    return map;
  } catch (e) {
    failedAt = Date.now();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function timeOf(value?: string | null) {
  const t = value ? Date.parse(value) : 0;
  return isFinite(t) ? t : 0;
}

/**
 * 打开书时调用：远端进度比本机新，就把本机的 recordLocation 覆盖掉，
 * 这样后面 rendition.goToPosition 会直接跳到上次读到的地方。
 */
export async function pullProgress(book: Book): Promise<boolean> {
  const serverId = (book as any).serverId;
  if (!serverId) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  try {
    const map = await fetchProgress();
    const remote = map.get(serverId);
    if (!remote || !remote.location) return false;
    const local = readLocal(book.key);
    if (timeOf(remote.updated_at) <= Number(local.savedAt || 0)) return false;
    let parsed: StoredLocation = {};
    try {
      parsed = JSON.parse(remote.location) as StoredLocation;
    } catch (e) {
      return false;
    }
    writeLocal(book.key, { ...parsed, savedAt: timeOf(remote.updated_at) });
    return true;
  } catch (e) {
    return false;
  }
}

async function send(item: ProgressItem) {
  try {
    await fetch(`${getApiBase()}/progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [item] }),
    });
    if (cache) {
      cache.map.set(item.book_id, item);
    }
  } catch (e) {
    // 离线时不报错，本机进度仍然保留
  }
}

function flush() {
  flushTimer = null;
  if (!pending) return;
  const item = pending;
  pending = null;
  lastPush = Date.now();
  send(item);
}

/**
 * 翻页/滚动时调用：节流上报，避免每次渲染都打请求。
 * 本机写入已由调用方完成（含 savedAt），这里只负责推服务端。
 */
export function reportProgress(book: Book, location: StoredLocation) {
  const serverId = (book as any).serverId;
  if (!serverId) return;
  const percentage = parsePercent(location.percentage);
  if (percentage <= 0) return; // 0% 多半是刚打开还没定位，写上去会把已有进度抹掉
  pending = {
    book_id: serverId,
    percentage,
    location: JSON.stringify(location),
    updated_at: new Date().toISOString(),
  };
  if (flushTimer) return;
  const wait = Math.max(0, PUSH_INTERVAL - (Date.now() - lastPush));
  flushTimer = setTimeout(flush, wait);
}

/** 离开阅读页时立刻把最后一次进度推上去 */
export function flushProgress() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  flush();
}

/** 进度变了之后清掉缓存，回到书库能立刻看到新数字 */
export function invalidateProgressCache() {
  cache = null;
}
