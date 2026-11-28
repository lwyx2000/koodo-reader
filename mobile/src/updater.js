import { Filesystem, Directory } from '@capacitor/filesystem'
import { api, getBase } from './api'

export const APP_VERSION = '1.1.0'
export const APP_VERSION_CODE = 2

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

export async function checkUpdate() {
  try {
    const info = await api.appVersion()
    if (!info.available) return null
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
  const saved = await Filesystem.writeFile({
    path: APK_PATH,
    data: bytesToBase64(bytes),
    directory: Directory.Cache,
    recursive: true
  })
  const uri = saved.uri || (await Filesystem.getUri({ path: APK_PATH, directory: Directory.Cache })).uri
  window.BookLibraryAndroid.installApk(uri)
}
