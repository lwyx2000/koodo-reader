import { api } from './api'
import { purgeLocal, queuePurge, clearPurge, addPurged } from './db'
import { removeCache } from './reader/bookSource'
import { askConfirm } from './ui/confirm'
import { showToast } from './ui/toast'
import { haptic } from './haptics'

/**
 * app 端「彻底删除」：不进回收站、不可恢复。
 * - 先确认；
 * - 本地移除记录 + 清掉下载副本；
 * - 服务端先置 deleted 再 purge 抹掉记录与文件；离线则排队，下次同步补删。
 * 返回是否真的删了（用户取消则 false）。
 */
export async function purgeBooksPermanently(books, emitChanged) {
  const list = (books || []).filter(Boolean)
  if (!list.length) return false

  const names = list.map((b) => `《${b.title || '这本书'}》`).join('、')
  const ok = await askConfirm({
    title: '彻底删除',
    message: `${names}\n\n将从书架彻底删除，不进回收站、不可恢复；服务器上的文件也会一并删除。确定吗？`,
    okText: '彻底删除',
    danger: true
  })
  if (!ok) return false

  const ids = list.map((b) => String(b.id))
  // 先排队：即使离线或删除失败，下次同步也会在服务端补删
  await queuePurge(ids)

  for (const b of list) {
    if (b.filename) {
      try {
        await removeCache(b.filename)
      } catch (e) {
        /* 缓存可能已不存在 */
      }
    }
    await purgeLocal(String(b.id))
  }

  try {
    await api.purgeBooks(ids)
    await clearPurge(ids)
    await addPurged(ids)
  } catch (e) {
    // 离线/失败没关系：队列会在下次同步时重试
    console.warn('purge now failed, queued for sync', e)
  }

  haptic(12)
  showToast(`已彻底删除 ${list.length} 本`)
  if (typeof emitChanged === 'function') emitChanged()
  return true
}
