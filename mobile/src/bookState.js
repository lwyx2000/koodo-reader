/** 阅读状态与进度的统一判定：书架上「在读」既包含手动标记，也包含已经有进度但没标记的书 */

export function progressPct(book) {
  const n = Number((book && book.progress) || 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(100, n)
}

export function isFinished(book) {
  return progressPct(book) >= 99.5
}

/** 有进度（1% ~ 99.5%）就算在读 */
export function isReading(book) {
  const pct = progressPct(book)
  if (pct >= 99.5) return false
  if (pct > 0) return true
  return String((book && book.status) || '').trim() === '在读'
}

/**
 * 展示用的状态：进度优先。
 * 读到 100% 就是「已读」，有进度就是「在读」，没有进度才看手动标记。
 * 这样手动标了「在读」却没进度、或标了「想读」却已经读了一半，都不会自相矛盾。
 */
export function effectiveStatus(book) {
  const pct = progressPct(book)
  if (pct >= 99.5) return '已读'
  if (pct > 0) return '在读'
  return String((book && book.status) || '').trim()
}

/** 进度变化时顺手把状态补成对应的值，让电脑端也看到「在读」；自定义状态不动 */
export function statusForProgress(status, pct) {
  const manual = String(status || '').trim()
  const n = Number(pct || 0)
  if (n >= 99.5) return manual && manual !== '在读' && manual !== '想读' ? manual : '已读'
  // 和 effectiveStatus 一样：只要读出了进度就算在读，不再卡在 1%
  if (n > 0) return manual && manual !== '想读' && manual !== '已读' ? manual : '在读'
  return manual
}
