import { Filesystem, Directory } from '@capacitor/filesystem'
import { api, getBase } from './api'

/* global __APP_VERSION__, __APP_VERSION_CODE__ */

// Version comes from mobile/package.json at build time (vite `define`) and from
// the same file in android/app/build.gradle, so the installed APK and the
// in-app update check can never drift apart.
export const APP_VERSION = __APP_VERSION__
export const APP_VERSION_CODE = __APP_VERSION_CODE__

const APK_PATH = 'apk/book-library-debug.apk'

function absoluteUrl(url) {
  if (!url) return ''
  if (/^https?:\/\//i.test(url)) return url
  return getBase() + (url.startsWith('/') ? url : '/' + url)
}

function bytesToBase64(bytes) {
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function openExternally(url) {
  if (window.BookLibraryAndroid && typeof window.BookLibraryAndroid.openUrl === 'function') {
    window.BookLibraryAndroid.openUrl(url)
  } else {
    window.open(url, '_blank')
  }
}

async function sha256Hex(bytes) {
  if (!window.crypto || !window.crypto.subtle) return ''
  const digest = await window.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** 1.5.14 → [1,5,14]，用来比较「这个版本是不是真的比本机新」 */
function versionParts(v) {
  return String(v || '')
    .split(/[^0-9]+/)
    .filter((s) => s !== '')
    .map(Number)
}

/** a 比 b 新返回 >0，相同返回 0，更旧返回 <0 */
export function compareVersion(a, b) {
  const pa = versionParts(a)
  const pb = versionParts(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0
    const y = pb[i] || 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/* 用户点过「忽略」的版本记在本机：同一个版本不再反复弹，等下一个版本再说 */
const IGNORE_KEY = 'booklib.update.ignored'

function ignoredVersions() {
  try {
    const arr = JSON.parse(localStorage.getItem(IGNORE_KEY) || '[]')
    return Array.isArray(arr) ? arr : []
  } catch (e) {
    return []
  }
}

export function ignoreVersion(version) {
  if (!version) return
  const list = ignoredVersions().filter((v) => compareVersion(v, version) !== 0)
  list.push(String(version))
  try {
    localStorage.setItem(IGNORE_KEY, JSON.stringify(list.slice(-5)))
  } catch (e) {
    /* 隐私模式下写不进去就算了 */
  }
}

/**
 * 只有服务端版本号「确实比本机新」才提示。
 * 之前只比 versionCode：重打包同名版本时本机构建号没跟上，就会一直提示
 * 安装同一个版本。现在以版本名为准，同名的包一律不弹。
 */
export async function checkUpdate(manual = false) {
  try {
    const info = await api.appVersion()
    if (!info || info.available === false) return null
    if (compareVersion(info.version, APP_VERSION) <= 0) return null
    // 启动时自动检查会跳过用户忽略过的版本；手动点「检查更新」要照实说
    if (!manual && ignoredVersions().some((v) => compareVersion(v, info.version) === 0)) return null
    return info
  } catch (e) {
    console.warn('check update failed', e)
    return null
  }
}

/**
 * 老设备壳（Android 4.4 等内置 Crosswalk 内核的 LegacyActivity）提供的原生下载：
 * 由原生线程边下边写缓存并校验 sha256，完成后再回调 JS（老设备内存小，不在 JS 里整包转 base64）。
 */
function nativeDownloadApk(url, fileName, sha256) {
  return new Promise((resolve, reject) => {
    const bridge = window.BookLibraryAndroid
    if (!bridge || typeof bridge.downloadApk !== 'function') {
      reject(new Error('NO_NATIVE_DOWNLOAD'))
      return
    }
    let done = false
    const finish = (res) => {
      if (done) return
      done = true
      try { delete window.__booklibApkDownloaded } catch (e) { window.__booklibApkDownloaded = null }
      if (res && res.ok) resolve(res)
      else reject(new Error((res && res.error) || '下载失败'))
    }
    window.__booklibApkDownloaded = finish
    try {
      bridge.downloadApk(url, fileName, sha256 || '')
    } catch (e) {
      finish({ ok: false, error: '下载失败' })
    }
  })
}

export async function downloadAndInstall(info) {
  const url = absoluteUrl(info.downloadUrl || info.apkUrl)
  if (!url) throw new Error('下载链接不可用')

  const bridge = window.BookLibraryAndroid
  const hasNative = bridge && typeof bridge.installApk === 'function'
  const hasNativeDownload = hasNative && typeof bridge.downloadApk === 'function'
  if (hasNativeDownload) {
    const saved = await nativeDownloadApk(url, 'update.apk', info.sha256 || '')
    const path = (saved && (saved.path || saved.uri)) || ''
    const installed = bridge.installApk(path)
    if (installed === 'need-permission') {
      throw new Error('请在系统设置中允许「安装未知应用」后重试')
    }
    if (installed === 'failed') {
      throw new Error('无法调起系统安装程序')
    }
    return
  }
  if (!hasNative) {
    openExternally(url)
    return
  }

  const res = await fetch(url)
  if (!res.ok) throw new Error('下载失败 HTTP ' + res.status)
  const bytes = new Uint8Array(await res.arrayBuffer())

  // The server publishes a sha256 next to the APK; reject a truncated download
  // instead of handing a broken file to the installer.
  if (info.sha256) {
    const actual = await sha256Hex(bytes)
    if (actual && actual !== String(info.sha256).toLowerCase()) {
      throw new Error('安装包校验失败，请重试')
    }
  }

  await Filesystem.writeFile({
    path: APK_PATH,
    data: bytesToBase64(bytes),
    directory: Directory.Cache,
    recursive: true
  })
  const saved = await Filesystem.getUri({
    path: APK_PATH,
    directory: Directory.Cache
  })
  const uri = saved && saved.uri ? saved.uri : ''

  const result = window.BookLibraryAndroid.installApk(uri)
  if (result === 'need-permission') {
    throw new Error('请在系统设置中允许「安装未知应用」后重试')
  }
  if (result === 'failed') {
    throw new Error('无法调起系统安装程序')
  }
}
