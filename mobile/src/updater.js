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

export async function checkUpdate() {
  try {
    const info = await api.appVersion()
    if (!info || info.available === false) return null
    const remoteCode = Number(info.versionCode || 0)
    return remoteCode > APP_VERSION_CODE ? info : null
  } catch (e) {
    console.warn('check update failed', e)
    return null
  }
}

export async function downloadAndInstall(info) {
  const url = absoluteUrl(info.downloadUrl || info.apkUrl)
  if (!url) throw new Error('下载链接不可用')

  const hasNative = window.BookLibraryAndroid && typeof window.BookLibraryAndroid.installApk === 'function'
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
