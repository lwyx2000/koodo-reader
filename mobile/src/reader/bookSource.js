import localforage from 'localforage'
import { api } from '../api'

// 电子书文件缓存：读一次就留在本机，断网/离线也能继续读
const files = localforage.createInstance({ name: 'book-library', storeName: 'files' })

const MAX_CACHE_BYTES = 300 * 1024 * 1024

function keyOf(filename) {
  return 'f:' + filename
}

export async function isCached(filename) {
  if (!filename) return false
  const hit = await files.getItem(keyOf(filename))
  return !!(hit && hit.blob)
}

export async function cacheInfo(filename) {
  const hit = await files.getItem(keyOf(filename))
  if (!hit || !hit.blob) return null
  return { size: hit.blob.size || hit.size || 0, at: hit.at || 0 }
}

export async function removeCache(filename) {
  await files.removeItem(keyOf(filename))
}

async function putCache(filename, blob) {
  if (!blob || blob.size > MAX_CACHE_BYTES) return
  try {
    await files.setItem(keyOf(filename), { blob, size: blob.size, at: Date.now() })
  } catch (e) {
    // 配额不足时清理最旧的一半缓存再重试一次
    try {
      const entries = []
      await files.iterate((v, k) => {
        entries.push({ k, at: (v && v.at) || 0 })
      })
      entries.sort((a, b) => a.at - b.at)
      const half = entries.slice(0, Math.ceil(entries.length / 2))
      for (const item of half) await files.removeItem(item.k)
      await files.setItem(keyOf(filename), { blob, size: blob.size, at: Date.now() })
    } catch (e2) {
      /* 缓存失败不影响阅读 */
    }
  }
}

/**
 * 读取电子书二进制。优先本机缓存，其次下载并落缓存。
 * @returns {Promise<{buffer: ArrayBuffer, fromCache: boolean}>}
 */
export async function loadBookFile(filename, onStatus) {
  if (!filename) throw new Error('这本书没有关联文件')
  const cached = await files.getItem(keyOf(filename))
  if (cached && cached.blob) {
    if (onStatus) onStatus('cached')
    return { buffer: await cached.blob.arrayBuffer(), fromCache: true }
  }
  if (onStatus) onStatus('downloading')
  const res = await fetch(api.fileUrl(filename))
  if (!res.ok) throw new Error('下载失败 HTTP ' + res.status)
  const blob = await res.blob()
  await putCache(filename, blob)
  if (onStatus) onStatus('ready')
  return { buffer: await blob.arrayBuffer(), fromCache: false }
}

/** 预缓存（供列表页“离线缓存”按钮使用） */
export async function cacheBook(filename) {
  const cached = await files.getItem(keyOf(filename))
  if (cached && cached.blob) return { size: cached.blob.size, fromCache: true }
  const res = await fetch(api.fileUrl(filename))
  if (!res.ok) throw new Error('下载失败 HTTP ' + res.status)
  const blob = await res.blob()
  await putCache(filename, blob)
  return { size: blob.size, fromCache: false }
}

export async function clearAllCache() {
  await files.clear()
}

export async function cacheSummary() {
  let count = 0
  let bytes = 0
  await files.iterate((v) => {
    count += 1
    bytes += (v && (v.size || (v.blob && v.blob.size))) || 0
  })
  return { count, bytes }
}
