import { api } from './api'

/**
 * 阅读进度推送队列。
 * 阅读时先在本地记录，网络可用时把进度上报到服务端；
 * 离线时留在队列里，下次同步再补推，避免手机/电脑进度互相覆盖。
 */
const KEY = 'booklib.progressQueue'
const MAX = 200

function readQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(raw) ? raw : []
  } catch (e) {
    return []
  }
}

function writeQueue(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)))
  } catch (e) {
    /* 存不下就放弃本轮，下一次会重建 */
  }
}

export function queueProgress({ bookId, percentage, location }) {
  if (!bookId) return
  const list = readQueue().filter((i) => i.book_id !== bookId)
  list.push({
    book_id: bookId,
    percentage: Math.max(0, Math.min(100, Number(percentage) || 0)),
    location: location || null,
    updated_at: new Date().toISOString()
  })
  writeQueue(list)
}

export function pendingProgress() {
  return readQueue().length
}

let flushing = false

export async function flushProgress() {
  if (flushing) return
  const items = readQueue()
  if (!items.length) return
  flushing = true
  try {
    const res = await api.pushProgress(items)
    const applied = new Set(res.applied || [])
    if (applied.size) writeQueue(readQueue().filter((i) => !applied.has(i.book_id)))
  } catch (e) {
    /* 离线或服务端不可用：保留队列，下次同步重试 */
  } finally {
    flushing = false
  }
}
