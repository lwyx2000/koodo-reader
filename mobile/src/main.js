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
