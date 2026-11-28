import { createApp } from 'vue'
import App from './App.vue'
import './styles.css'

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

createApp(App).mount('#app')
