// 老内核（Crosswalk Chromium 53 / Chrome 64 以下的系统 WebView）缺少的 DOM API。
// ES 语法/内置对象（Promise、Object.entries、padStart…）由 @vitejs/plugin-legacy 的 core-js 包覆盖，
// 这里只补 DOM 侧：
// - ResizeObserver（Chrome 64+）
// - AbortController / 可中止的 fetch（Chrome 66+）
// - scrollTo/scrollBy 的 options 对象写法（Chrome 61+）
import 'abortcontroller-polyfill/dist/polyfill-patch-fetch'
import ResizeObserverPolyfill from 'resize-observer-polyfill'

if (typeof window.ResizeObserver === 'undefined') {
  window.ResizeObserver = ResizeObserverPolyfill
}

;(function () {
  try {
    var style = document.documentElement && document.documentElement.style
    if (style && 'scrollBehavior' in style) return
    var proto = Element.prototype
    var origTo = proto.scrollTo
    var origBy = proto.scrollBy
    proto.scrollTo = function (a, b) {
      if (a && typeof a === 'object') {
        if (typeof a.left === 'number') this.scrollLeft = a.left
        if (typeof a.top === 'number') this.scrollTop = a.top
        return
      }
      return origTo.apply(this, arguments)
    }
    proto.scrollBy = function (a, b) {
      if (a && typeof a === 'object') {
        if (typeof a.left === 'number') this.scrollLeft += a.left
        if (typeof a.top === 'number') this.scrollTop += a.top
        return
      }
      return origBy.apply(this, arguments)
    }
  } catch (e) {
    /* ignore */
  }
})()
