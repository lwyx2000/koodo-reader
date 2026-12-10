import { ref } from 'vue'

/**
 * 主题化确认弹窗：替代浏览器原生 confirm / alert，
 * 风格跟纸墨 App 一致（见 ConfirmDialog.vue）。返回 Promise<boolean>。
 */
export const confirmState = ref(null)

let resolvePending = null

export function askConfirm({
  title = '提示',
  message = '',
  okText = '确定',
  cancelText = '取消',
  danger = false
} = {}) {
  // 万一上一次没关就又来一次，先把上一个按取消结算，避免弹窗叠在一起
  if (resolvePending) resolvePending(false)
  confirmState.value = { title, message, okText, cancelText, danger }
  return new Promise((resolve) => {
    resolvePending = resolve
  })
}

/** cancelText 传空串就是只有「知道了」的提示框（showInfo 用） */
export function showInfo(message, title = '提示') {
  return askConfirm({ title, message, okText: '知道了', cancelText: '' })
}

export function resolveConfirm(value) {
  confirmState.value = null
  const r = resolvePending
  resolvePending = null
  if (r) r(value)
}
