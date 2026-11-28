import { ref } from 'vue'

const KEY = 'booklib.theme'

export const theme = ref(localStorage.getItem(KEY) === 'night' ? 'night' : 'day')

export function applyTheme(value) {
  const next = value === 'night' ? 'night' : 'day'
  theme.value = next
  document.documentElement.dataset.theme = next
  document.documentElement.style.colorScheme = next === 'night' ? 'dark' : 'light'
  try {
    localStorage.setItem(KEY, next)
  } catch (e) {
    /* 隐私模式下忽略 */
  }
}

export function toggleTheme() {
  applyTheme(theme.value === 'night' ? 'day' : 'night')
}

export function initTheme() {
  applyTheme(theme.value)
}

// 跟随系统：用户没有手动选择过时，跟随 prefers-color-scheme
export function followSystem() {
  if (localStorage.getItem(KEY)) return
  const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)')
  if (mq && mq.matches) applyTheme('night')
}
