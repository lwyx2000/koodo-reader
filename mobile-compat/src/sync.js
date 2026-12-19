import { api } from './api'
import { cacheCover } from './reader/coverSource'
import {
  allBooks,
  getBook,
  getMeta,
  setMeta,
  pendingChanges,
  clearChange,
  saveBook,
  pendingUploads,
  clearUpload,
  addPurged,
  setServerIds,
  pendingPurges,
  clearPurge
} from './db'

/** 后端是否可达（5s 超时，不抛错） */
export async function ping() {
  try {
    await api.health()
    return true
  } catch (e) {
    return false
  }
}

/**
 * 双向同步：
 * 1) 先补传离线缓存的电子书文件
 * 2) 推送本机变更，只清除服务端确认 applied 的队列项（避免本地修改被静默丢弃）
 * 3) 拉取远端变更，本地有未推送修改或更新的记录时不覆盖
 */
export async function syncNow() {
  const summary = { uploaded: 0, pushed: 0, pulled: 0, pending: 0, serverTime: '' }

  for (const item of await pendingUploads()) {
    try {
      await api.upload(item.filename, item.blob)
      await clearUpload(item.filename)
      if (item.book) await saveBook({ ...item.book, pendingUpload: false }, false)
      summary.uploaded++
    } catch (e) {
      console.warn('upload pending, retry later', item.filename, e)
    }
  }

  // app 端发起的彻底删除：联网后先把队列里的书在服务端真正抹掉（不进回收站）。
  // 成功后清掉待办并记墓碑；服务端墓碑会在下面 res.purged 里再次确认。
  const purges = await pendingPurges()
  if (purges.length) {
    try {
      await api.purgeBooks(purges)
      await clearPurge(purges)
      await addPurged(purges)
    } catch (e) {
      console.warn('purge queued books failed, retry later', e)
    }
  }
  // 还没删成功的书：拉取阶段跳过，避免服务器还没 purge 时又把它们拉回书架。
  const stillPurging = new Set(await pendingPurges())

  const changes = await pendingChanges()
  const since = await getMeta('lastSync', '')
  const res = await api.sync(changes, since)

  const applied = new Set(res.applied || [])
  for (const change of changes) {
    if (applied.has(change.key)) {
      await clearChange(change.key)
      summary.pushed++
    }
  }

  // 服务器彻底删除的书（墓碑）：记住 id，供书架把本地仍有缓存副本的书标成「远程已删」。
  if (Array.isArray(res.purged) && res.purged.length) {
    await addPurged(res.purged.map((p) => p.id || p.book_id).filter(Boolean))
  }

  // 服务器当前有效书单的全量快照：本地有、但这里没有的书 = 已被服务器删除。
  // 只有同步成功才写入；兼容旧服务端（未下发 activeIds）时不覆盖已有判断。
  if (Array.isArray(res.activeIds)) {
    await setServerIds(res.activeIds)
  }

  const local = new Map((await allBooks()).map((b) => [b.id, b]))
  const pendingIds = new Set(changes.map((c) => c.key))
  for (const book of res.books || []) {
    if (stillPurging.has(String(book.id))) continue
    const mine = local.get(book.id)
    if (pendingIds.has(book.id)) continue
    if (mine && (mine.updated_at || '') > (book.updated_at || '')) continue
    // 阅读进度是「最近一次读到的位置」，不是读得最远：谁的最后阅读时间更新用谁的。
    if (
      mine &&
      String(mine.progress_at || '') > String(book.progress_at || '') &&
      String(mine.progress_at || '')
    ) {
      book.progress = mine.progress
      book.progress_at = mine.progress_at
      book.progress_location = mine.progress_location
    }
    await saveBook(book, false)
    // 联网同步到的封面顺手缓存一份，离线也能显示（不阻塞同步）
    if (book.cover_url) cacheCover(book.cover_url).catch(() => {})
    summary.pulled++
  }

  // 阅读进度存在独立的表里（进度变化不该改动书目的 updated_at），
  // 所以要在书目同步之后单独拉一次，否则手机上永远看不到电脑读到哪儿。
  try {
    const sinceProgress = await getMeta('lastProgressSync', '')
    const progressRes = await api.progress(sinceProgress)
    for (const item of progressRes.progress || []) {
      const mine = await getBook(item.book_id)
      if (!mine || mine.deleted) continue
      // 进度以「最近一次阅读」为准：服务端这条进度比本机新就整条采纳（百分比和位置一起换），
      // 往回重读时百分比/位置都要能跟着退回真实位置；时间不比本机新的当作旧数据跳过。
      const remoteAt = String(item.updated_at || '')
      if (!remoteAt || remoteAt <= String(mine.progress_at || '')) continue
      const remotePct = Math.round(Number(item.percentage || 0) * 100) / 100
      await saveBook(
        {
          ...mine,
          progress: remotePct,
          progress_at: remoteAt,
          progress_location: item.location || null
        },
        false
      )
      summary.pulled++
    }
    if (progressRes.serverTime) await setMeta('lastProgressSync', progressRes.serverTime)
  } catch (e) {
    console.warn('progress sync skipped', e)
  }

  const serverTime = res.serverTime || new Date().toISOString()
  await setMeta('lastSync', serverTime)
  await setMeta('lastSyncLocal', new Date().toISOString())
  summary.serverTime = serverTime
  summary.pending = (await pendingChanges()).length
  return summary
}

export async function bootstrap() {
  const local = await allBooks()
  if (local.length) return local
  try {
    const remote = await api.listBooks()
    for (const book of remote.books || []) await saveBook(book, false)
    await setMeta('lastSync', remote.serverTime)
    return remote.books || []
  } catch (e) {
    return []
  }
}
