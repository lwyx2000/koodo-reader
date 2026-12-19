// 兼容版跑在老 WebView 上，会抛出一些无害的运行时提示（浏览器实现差异、
// 第三方库内部事件），它们不影响看书，绝不能像日志一样显示给用户。
// 在捕获阶段拦掉，避免任何全局错误处理器把它们渲染成红字浮层。
function isBenignMessage(msg) {
  if (typeof msg !== 'string') return false
  return (
    msg.indexOf('ResizeObserver loop limit') !== -1 ||
    msg.indexOf('ResizeObserver loop completed') !== -1 ||
    msg.indexOf('Script error') !== -1
  )
}
window.addEventListener('error', function (e) {
  if (isBenignMessage(e && e.message)) {
    e.stopImmediatePropagation && e.stopImmediatePropagation()
    e.preventDefault && e.preventDefault()
  }
}, true)
window.addEventListener('unhandledrejection', function (e) {
  var r = e && e.reason
  var msg = (r && r.message) || (typeof r === 'string' ? r : '')
  if (isBenignMessage(msg)) {
    e.stopImmediatePropagation && e.stopImmediatePropagation()
    e.preventDefault && e.preventDefault()
  }
}, true)

import './polyfills'
import { watch } from 'vue'
import { createApp } from 'vue'
import App from './App.vue'
import './styles.css'
import { followSystem, initTheme, theme } from './theme'

// 原生桥能拿到真实的状态栏/导航栏高度：WebView 是全屏铺开的（edge-to-edge），
// Android WebView 对 env(safe-area-inset-*) 支持不可靠，靠这两个变量把界面推到
// 摄像头挖孔、电量图标和手势条之外。
function applySystemInsets() {
  const bridge = window.BookLibraryAndroid
  if (!bridge) return
  try {
    const top = Number(bridge.statusBarHeight && bridge.statusBarHeight()) || 0
    const bottom = Number(bridge.navigationBarHeight && bridge.navigationBarHeight()) || 0
    if (top > 0) document.documentElement.style.setProperty('--sat', top + 'px')
    if (bottom > 0) document.documentElement.style.setProperty('--sab', bottom + 'px')
  } catch (e) {
    /* 浏览器环境忽略 */
  }
}

applySystemInsets()
window.addEventListener('resize', applySystemInsets)

followSystem()
initTheme()

// 让原生状态栏图标跟着日间/夜间切换（桥存在时才有）
function syncStatusBar() {
  const bridge = window.BookLibraryAndroid
  if (!bridge || !bridge.setDarkMode) return
  try {
    bridge.setDarkMode(theme.value === 'night')
  } catch (e) {
    /* 老版本 APK 没有这个方法 */
  }
}
syncStatusBar()
watch(theme, syncStatusBar)

createApp(App).mount('#app')
