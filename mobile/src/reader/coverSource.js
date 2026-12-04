import localforage from 'localforage'
import { onBeforeUnmount, ref, watch } from 'vue'
import { api } from '../api'

// 封面缓存：联网时抓下来存本机，离线直接读本地 blob，书架不再出现裂图。
// 与文件缓存同属一个 localforage 数据库，独立 store，避免互相干扰。
const covers = localforage.createInstance({ name: 'book-library', storeName: 'covers' })

// 单张封面一般几十 KB，上限放宽到 2MB 防止异常大图占满配额
const MAX_COVER_BYTES = 2 * 1024 * 1024
const MAX_CACHE_COUNT = 500

function keyOf(url) {
  return 'c:' + url
}

/** 是否是可直接显示的 data URL（本地拍照/上传的封面） */
function isDataUrl(url) {
  return typeof url === 'string' && url.startsWith('data:')
}

/** 读取已缓存封面的 object URL，没有则返回空串 */
async function cachedSrc(coverUrl) {
  if (!coverUrl) return ''
  if (isDataUrl(coverUrl)) return coverUrl
  const hit = await covers.getItem(keyOf(coverUrl))
  if (hit && hit.blob) return URL.createObjectURL(hit.blob)
  return ''
}

/** 联网抓取封面并存本地，失败返回空串（离线且无缓存时显示占位字） */
async function fetchAndCache(coverUrl) {
  if (!coverUrl || isDataUrl(coverUrl)) return ''
  const abs = api.coverUrl(coverUrl)
  try {
    const res = await fetch(abs)
    if (!res.ok) return ''
    const blob = await res.blob()
    if (!blob || blob.size > MAX_COVER_BYTES) return ''
    try {
      await covers.setItem(keyOf(coverUrl), { blob, size: blob.size, at: Date.now() })
      await trimCache()
    } catch (e) {
      // 配额不足：清掉最旧一半后重试一次，仍失败也不影响本次显示
      try {
        await trimCache(true)
        await covers.setItem(keyOf(coverUrl), { blob, size: blob.size, at: Date.now() })
      } catch (e2) { /* 缓存失败用内存中的 blob 显示即可 */ }
    }
    return URL.createObjectURL(blob)
  } catch (e) {
    return ''
  }
}

/** 缓存条目过多时按时间清理最旧的一半 */
async function trimCache(aggressive = false) {
  const entries = []
  await covers.iterate((v, k) => {
    entries.push({ k, at: (v && v.at) || 0 })
  })
  if (entries.length <= MAX_CACHE_COUNT && !aggressive) return
  entries.sort((a, b) => a.at - b.at)
  const n = aggressive ? Math.ceil(entries.length / 2) : Math.max(0, entries.length - MAX_CACHE_COUNT)
  for (let i = 0; i < n; i++) await covers.removeItem(entries[i].k)
}

/**
 * Vue composable：给定一个 cover_url ref/getter，返回可直接用于 <img :src> 的 ref。
 * 先给本地缓存（含 data URL），再联网补抓；组件卸载时释放 object URL。
 */
export function useCoverSrc(getUrl) {
  const src = ref('')
  let objectUrl = ''
  let disposed = false

  const revoke = () => {
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl) } catch (e) { /* ignore */ }
      objectUrl = ''
    }
  }

  watch(
    getUrl,
    async (url) => {
      revoke()
      src.value = ''
      if (!url) return
      if (isDataUrl(url)) { src.value = url; return }
      // 先本地，秒开
      const cached = await cachedSrc(url)
      if (disposed) { if (cached) try { URL.revokeObjectURL(cached) } catch (e) {}; return }
      if (cached) { objectUrl = cached; src.value = cached; return }
      // 再联网
      const fetched = await fetchAndCache(url)
      if (disposed) { if (fetched) try { URL.revokeObjectURL(fetched) } catch (e) {}; return }
      if (fetched) { objectUrl = fetched; src.value = fetched }
    },
    { immediate: true }
  )

  onBeforeUnmount(() => {
    disposed = true
    revoke()
  })

  return src
}

/** 清空封面缓存（「清除本机缓存」时调用） */
export async function clearCoverCache() {
  await covers.clear()
}

/** 主动缓存一本书的封面（点「下载到本机」时顺带把封面也带上） */
export async function cacheCover(coverUrl) {
  if (!coverUrl || isDataUrl(coverUrl)) return
  const hit = await covers.getItem(keyOf(coverUrl))
  if (hit && hit.blob) return
  await fetchAndCache(coverUrl)
}
