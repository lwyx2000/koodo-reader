import { Capacitor } from '@capacitor/core'
import { BarcodeScanner, BarcodeFormat, LensFacing } from '@capacitor-mlkit/barcode-scanning'
import { haptic } from './haptics'
import { showInfo } from './ui/confirm'

/** 扫码覆盖层点「手动录入」时返回的标记：让上层跳到手动录入表单，而不是弹 ISBN 数字框 */
export const MANUAL_REQUEST = '__MANUAL_FORM__'

export function normalizeIsbn(value) {
  const v = String(value || '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase()
  return v.length === 10 || v.length === 13 ? v : null
}

const FORMATS = [
  BarcodeFormat.Ean13,
  BarcodeFormat.Ean8,
  BarcodeFormat.UpcA,
  BarcodeFormat.QrCode
]

/**
 * 扫码覆盖层。
 * 摄像头预览由原生层插到 WebView 下方（插件 addView(previewView, 0)），
 * 所以整个文档链（html / body / #app）必须同时透明，否则只会看到一片纯色。
 */
function mountOverlay({ onCancel, onTorch, onManual }) {
  const el = document.createElement('div')
  el.className = 'scanner-overlay'
  el.innerHTML = `
    <div class="scanner-top">
      <span class="scanner-title">扫描 ISBN 条码</span>
      <span class="scanner-hint">把书背的条码放进取景框，自动识别</span>
    </div>
    <div class="scanner-frame"><span class="scanner-line"></span></div>
    <div class="scanner-controls">
      <button class="scanner-ctrl" data-act="torch" hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>
        <span>手电筒</span>
      </button>
      <button class="scanner-ctrl" data-act="manual">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
        <span>手动录入</span>
      </button>
      <button class="scanner-ctrl" data-act="cancel">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        <span>取消</span>
      </button>
    </div>
  `
  document.body.appendChild(el)

  const torchBtn = el.querySelector('[data-act="torch"]')

  el.querySelector('[data-act="cancel"]').addEventListener('click', onCancel)
  // 点「手动录入」直接退回上层进入手动录入表单（拍照封面 + 书名/ISBN 查询）
  el.querySelector('[data-act="manual"]').addEventListener('click', onManual)
  torchBtn.addEventListener('click', () => onTorch(torchBtn))

  return { el, torchBtn }
}

export async function scanIsbn() {
  if (!Capacitor.isNativePlatform()) {
    const input = prompt('浏览器环境无法调用原生扫码，请输入 ISBN：')
    return input ? normalizeIsbn(input) || input.trim() : null
  }

  const permission = await BarcodeScanner.requestPermissions()
  if (permission.camera !== 'granted') {
    showInfo('需要相机权限才能扫码，请在系统设置中允许后重试', '相机权限')
    return null
  }

  const root = document.documentElement
  document.body.classList.add('barcode-scanner-active')
  root.classList.add('scanning')

  return new Promise((resolve) => {
    let finished = false
    let listener = null
    let overlay = null

    const cleanup = async () => {
      document.body.classList.remove('barcode-scanner-active')
      root.classList.remove('scanning')
      if (overlay) overlay.remove()
      try {
        if (listener) await listener.remove()
        await BarcodeScanner.removeAllListeners()
        await BarcodeScanner.stopScan()
      } catch (e) {
        console.warn('stop scan error', e)
      }
    }

    const finish = async (value) => {
      if (finished) return
      finished = true
      await cleanup()
      resolve(value)
    }

    ;(async () => {
      try {
        listener = await BarcodeScanner.addListener('barcodesScanned', (event) => {
          const first = (event.barcodes || [])[0]
          const raw = first ? first.rawValue || first.value || '' : ''
          const isbn = normalizeIsbn(raw)
          if (isbn) {
            haptic(35)
            finish(isbn)
          }
        })

        const mounted = mountOverlay({
          onCancel: () => finish(null),
          onManual: () => finish(MANUAL_REQUEST),
          onTorch: async (btn) => {
            try {
              await BarcodeScanner.toggleTorch()
              btn.classList.toggle('is-on')
            } catch (e) {
              console.warn('torch failed', e)
            }
          }
        })
        overlay = mounted.el

        try {
          const torch = await BarcodeScanner.isTorchAvailable()
          if (torch && torch.available) mounted.torchBtn.hidden = false
        } catch (e) {
          /* 无闪光灯时保持隐藏 */
        }

        await BarcodeScanner.startScan({ formats: FORMATS, lensFacing: LensFacing.Back })
      } catch (e) {
        console.warn('native scan failed', e)
        finish(null)
      }
    })()
  })
}
