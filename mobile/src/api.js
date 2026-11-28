const DEFAULT_BASE = 'http://192.168.3.53:8102'

export function getBase() {
  return localStorage.getItem('booklib.apiBase') || DEFAULT_BASE
}
export function setBase(value) {
  localStorage.setItem('booklib.apiBase', value.replace(/\/$/, ''))
}

async function request(path, options = {}, timeoutMs = 15000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(getBase() + path, { ...options, signal: controller.signal })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const text = await res.text()
    return text ? JSON.parse(text) : {}
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  info: () => request('/api', {}, 5000),
  health: () => request('/api/health', {}, 5000),
  stats: () => request('/api/stats', {}, 10000),
  appVersion: () => request('/api/app/version', {}, 5000),
  listBooks: () => request('/api/books?type=all'),
  sync: (changes, since) =>
    request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes, since })
    }),
  lookupIsbn: (isbn) => request('/api/isbn/' + encodeURIComponent(isbn), {}, 40000),
  progress: (since) =>
    request('/api/progress' + (since ? '?since=' + encodeURIComponent(since) : ''), {}, 10000),
  pushProgress: (items) =>
    request(
      '/api/progress',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items })
      },
      10000
    ),
  upload: async (filename, blob) => {
    const res = await fetch(getBase() + '/api/upload/' + encodeURIComponent(filename), {
      method: 'POST',
      body: blob
    })
    if (!res.ok) throw new Error('上传失败 HTTP ' + res.status)
    return res.json()
  },
  fileUrl: (filename) => getBase() + '/api/files/' + encodeURIComponent(filename),
  downloadUrl: (filename) => getBase() + '/api/files/' + encodeURIComponent(filename) + '?download=1',
  apkUrl: (filename) => getBase() + '/download/' + encodeURIComponent(filename || 'book-library-debug.apk'),
  coverUrl: (path) => (path && path.startsWith('/api/') ? getBase() + path : path || '')
}
