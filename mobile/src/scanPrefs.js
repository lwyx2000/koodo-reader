/**
 * 扫码入库的等待时间设置。
 *
 * 扫到条码后先停一下再自动入库：连续录入时难免扫错，这段时间点「取消」就能放弃。
 * 后台同时在查书，所以等待不会让整体变慢。默认 3 秒，可在「我的 → 扫码入库」里改。
 */

const KEY = 'booklib.scan.delay'

/** 可选秒数；0 表示扫到就入库，不等 */
export const SCAN_DELAY_OPTIONS = [0, 1, 2, 3, 5, 10]

export const DEFAULT_SCAN_DELAY = 3

export function getScanDelay() {
  const raw = localStorage.getItem(KEY)
  // 没设置过就是默认 3 秒；注意 Number(null) 是 0，别把「没设置」当成「立即」
  if (raw === null || raw === '') return DEFAULT_SCAN_DELAY
  const n = Number(raw)
  return SCAN_DELAY_OPTIONS.includes(n) ? n : DEFAULT_SCAN_DELAY
}

export function setScanDelay(seconds) {
  const v = SCAN_DELAY_OPTIONS.includes(Number(seconds)) ? Number(seconds) : DEFAULT_SCAN_DELAY
  try {
    localStorage.setItem(KEY, String(v))
  } catch (e) {
    /* 隐私模式下写不进去就用默认值 */
  }
  return v
}

/**
 * 扫完一本后自动继续扫下一本的等待时间设置。
 * 连续录入时不用每本都点「继续扫下一本」；0 表示停在结果页由用户手动点继续。
 */
const NEXT_KEY = 'booklib.scan.nextDelay'

/** 可选秒数；0 表示不自动、手动点继续 */
export const NEXT_SCAN_DELAY_OPTIONS = [0, 1, 2, 3, 5, 10]

export const DEFAULT_NEXT_SCAN_DELAY = 5

export function getNextScanDelay() {
  const raw = localStorage.getItem(NEXT_KEY)
  if (raw === null || raw === '') return DEFAULT_NEXT_SCAN_DELAY
  const n = Number(raw)
  return NEXT_SCAN_DELAY_OPTIONS.includes(n) ? n : DEFAULT_NEXT_SCAN_DELAY
}

export function setNextScanDelay(seconds) {
  const v = NEXT_SCAN_DELAY_OPTIONS.includes(Number(seconds)) ? Number(seconds) : DEFAULT_NEXT_SCAN_DELAY
  try {
    localStorage.setItem(NEXT_KEY, String(v))
  } catch (e) {
    /* 隐私模式下写不进去就用默认值 */
  }
  return v
}
