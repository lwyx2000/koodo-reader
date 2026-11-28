/** 原生震动反馈；浏览器环境静默忽略 */
export function haptic(ms = 12) {
  try {
    const bridge = window.BookLibraryAndroid
    if (bridge && typeof bridge.vibrate === 'function') {
      bridge.vibrate(ms)
      return
    }
    if (navigator.vibrate) navigator.vibrate(ms)
  } catch (e) {
    /* ignore */
  }
}
