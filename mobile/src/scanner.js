import { Capacitor } from '@capacitor/core'
import { BarcodeScanner, BarcodeFormat, LensFacing } from '@capacitor-mlkit/barcode-scanning'

export function normalizeIsbn(value) {
  const v = String(value || '').replace(/[^0-9Xx]/g, '').toUpperCase()
  return v.length === 10 || v.length === 13 ? v : null
}

function showScannerOverlay(onCancel) {
  const overlay = document.createElement('div')
  overlay.className = 'scanner-overlay'
  overlay.innerHTML =
    '<div class="scanner-frame"></div>' +
    '<button class="scanner-cancel">取消</button>'
  document.body.appendChild(overlay)
  overlay.querySelector('.scanner-cancel').addEventListener('click', onCancel)
  return overlay
}

export async function scanIsbn() {
  if (!Capacitor.isNativePlatform()) {
    const input = prompt('浏览器环境无法调用原生扫码，请输入 ISBN：')
    return input ? normalizeIsbn(input) || input.trim() : null
  }

  const permission = await BarcodeScanner.requestPermissions()
  if (permission.camera !== 'granted') {
    alert('需要相机权限才能扫码')
    return null
  }

  return new Promise((resolve) => {
    let finished = false
    let listener = null
    let overlay = null

    const finish = async (value) => {
      if (finished) return
      finished = true
      if (overlay) overlay.remove()
      document.body.classList.remove('barcode-scanner-active')
      try {
        if (listener) await listener.remove()
        await BarcodeScanner.removeAllListeners()
        await BarcodeScanner.stopScan()
      } catch (e) {
        console.warn('stop scan error', e)
      }
      resolve(value)
    }

    ;(async () => {
      try {
        listener = await BarcodeScanner.addListener('barcodesScanned', (event) => {
          const first = (event.barcodes || [])[0]
          const raw = first ? first.rawValue || first.value || '' : ''
          const isbn = normalizeIsbn(raw)
          if (isbn) finish(isbn)
        })
        overlay = showScannerOverlay(() => finish(null))
        document.body.classList.add('barcode-scanner-active')
        await BarcodeScanner.startScan({
          formats: [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.UpcA, BarcodeFormat.QrCode],
          lensFacing: LensFacing.Back
        })
      } catch (e) {
        console.warn('native scan failed', e)
        finish(null)
      }
    })()
  })
}
