import localforage from 'localforage'

const books = localforage.createInstance({ name: 'book-library', storeName: 'books' })
const queue = localforage.createInstance({ name: 'book-library', storeName: 'queue' })
const meta = localforage.createInstance({ name: 'book-library', storeName: 'meta' })
const uploads = localforage.createInstance({ name: 'book-library', storeName: 'uploads' })

export function newId() {
  return 'b-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
}

export async function allBooks() {
  const out = []
  // localforage 的 iterate 在回调返回非 undefined 时会中止遍历，
  // 所以这里必须用块体（返回值 undefined），不能用 `(v) => out.push(v)`
  await books.iterate((value) => {
    out.push(value)
  })
  return out.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))
}

export async function getBook(id) {
  return books.getItem(id)
}

export async function saveBook(book, queueChange = true) {
  const record = { ...book, updated_at: book.updated_at || new Date().toISOString() }
  await books.setItem(record.id, record)
  if (queueChange) {
    await queue.setItem(record.id, { key: record.id, op: 'upsert', book: record })
  }
  return record
}

export async function deleteBook(id) {
  const book = await books.getItem(id)
  if (book) {
    await books.setItem(id, { ...book, deleted: true, updated_at: new Date().toISOString() })
  }
  await queue.setItem(id, { key: id, op: 'delete', book: { id } })
}

/** 仅从本机彻底移除一本书的记录（服务器已删的书，不需要往同步队列发删除） */
export async function purgeLocal(id) {
  await books.removeItem(id)
  await queue.removeItem(id)
}

export async function pendingChanges() {
  const out = []
  await queue.iterate((value) => {
    out.push(value)
  })
  return out
}

export async function clearChange(key) {
  await queue.removeItem(key)
}

export async function queueUpload(filename, blob, book) {
  await uploads.setItem(filename, { filename, blob, book })
  await saveBook(book)
}

export async function pendingUploads() {
  const out = []
  await uploads.iterate((value) => {
    out.push(value)
  })
  return out
}

export async function clearUpload(filename) {
  await uploads.removeItem(filename)
}

export async function getMeta(key, fallback = '') {
  return (await meta.getItem(key)) ?? fallback
}

export async function setMeta(key, value) {
  await meta.setItem(key, value)
}

// 本地发起的「彻底删除」待办：这些 id 正在等服务器确认 purge。
// 拉取时跳过它们，避免服务器还没删掉时把书又拉回来；purge 成功后清除。
const PURGE_PENDING_KEY = 'purgePending'
export async function pendingPurges() {
  const v = await meta.getItem(PURGE_PENDING_KEY)
  return Array.isArray(v) ? v : []
}
export async function queuePurge(ids) {
  if (!ids || !ids.length) return
  const set = new Set(await pendingPurges())
  for (const id of ids) set.add(String(id))
  await meta.setItem(PURGE_PENDING_KEY, [...set])
}
export async function clearPurge(ids) {
  if (!ids || !ids.length) return
  const remove = new Set(ids.map((id) => String(id)))
  const cur = await pendingPurges()
  await meta.setItem(PURGE_PENDING_KEY, cur.filter((id) => !remove.has(id)))
}

// 已被服务器「彻底删除」的书 id（墓碑）。本地若仍留着缓存副本，标成「远程已删」。
const PURGED_KEY = 'purgedIds'
export async function allPurged() {
  const v = await meta.getItem(PURGED_KEY)
  return Array.isArray(v) ? v : []
}
export async function addPurged(ids) {
  if (!ids || !ids.length) return
  const cur = await allPurged()
  const set = new Set(cur)
  for (const id of ids) set.add(String(id))
  await meta.setItem(PURGED_KEY, [...set])
}

// 服务器当前「有效书单」的全量 id 快照。首次同步成功后写入（可能是空数组），
// 未同步过时为 null——App 据此判定哪些本地书已被服务器删除，避免离线时误伤。
const SERVER_IDS_KEY = 'serverActiveIds'
export async function getServerIds() {
  const v = await meta.getItem(SERVER_IDS_KEY)
  return Array.isArray(v) ? v : null
}
export async function setServerIds(ids) {
  await meta.setItem(SERVER_IDS_KEY, (ids || []).map(String))
}

/** 待同步数量：本地变更队列 + 待上传文件 */
export async function pendingCounts() {
  let changes = 0
  let uploadCount = 0
  await queue.iterate(() => {
    changes++
  })
  await uploads.iterate(() => {
    uploadCount++
  })
  return { changes, uploads: uploadCount }
}

/**
 * 清空本机缓存并重新从服务端拉取。
 * 只动 localforage，不碰服务端数据；清完由调用方 bootstrap 重建。
 */
export async function clearLocalData() {
  await books.clear()
  await queue.clear()
  await uploads.clear()
  await meta.clear()
}
