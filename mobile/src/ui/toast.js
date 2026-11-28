import { ref } from 'vue'

/** 全局轻提示：挂在 App 根部，从顶部弹出，样式沿用原来的浅黄卡片 */
export const toastText = ref('')

let timer = null

export function showToast(text, ttl = 2600) {
  if (!text) return
  toastText.value = text
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    toastText.value = ''
    timer = null
  }, ttl)
}

export function hideToast() {
  if (timer) clearTimeout(timer)
  timer = null
  toastText.value = ''
}
