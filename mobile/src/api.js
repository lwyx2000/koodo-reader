const DEFAULT_BASE = 'http://192.168.3.53:8102'

export function getBase() {
  return localStorage.getItem('booklib.apiBase') || DEFAULT_BASE
}
export function setBase(value) {
  localStorage.setItem('booklib.apiBase', value.replace(/\/$/, ''))
}

/** AI 走 PC 端已有的代理（同一台机器的 8101 端口），配置只在 PC 设置页填一次 */
export function getAiBase() {
  const custom = localStorage.getItem('booklib.aiBase')
  if (custom) return custom.replace(/\/$/, '')
  try {
    const u = new URL(getBase())
    return u.protocol + '//' + u.hostname + ':8101'
  } catch (e) {
    return 'http://192.168.3.53:8101'
  }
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
  lookupIsbn: (isbn) => request('/api/isbn/' + encodeURIComponent(isbn), {}, 30000),
  /** 按书名关键词检索候选书目，供手动录入时带出信息 */
  searchTitle: (q, limit = 12) =>
    request('/api/search/title?q=' + encodeURIComponent(q) + '&limit=' + limit, {}, 20000),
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
  /** 带进度的上传：onProgress(0~1)，用于导入时的遮罩层进度条 */
  uploadProgress: (filename, blob, onProgress) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', getBase() + '/api/upload/' + encodeURIComponent(filename))
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total)
      }
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText || '{}'))
          } catch (e) {
            resolve({})
          }
        } else {
          reject(new Error('上传失败 HTTP ' + xhr.status))
        }
      }
      xhr.onerror = () => reject(new Error('上传失败：网络中断'))
      xhr.ontimeout = () => reject(new Error('上传超时'))
      xhr.timeout = 10 * 60 * 1000
      xhr.send(blob)
    }),
  /** 入库前判重：命中返回 { book }，没有则 { book: null } */
  findBook: (params = {}) => {
    const qs = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
    })
    return request('/api/books/find?' + qs.toString(), {}, 8000)
  },
  /** 判重 + 入库一步到位：{ duplicate, book } */
  importBook: (book) =>
    request(
      '/api/books/import',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(book)
      },
      15000
    ),
  /** 同步封面与书目信息：EPUB 读内嵌，其它格式按书名联网查；force 重新查 */
  enrichBook: (id, force = false) =>
    request(
      '/api/books/' + encodeURIComponent(id) + '/enrich',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force })
      },
      60000
    ),
  /** 撤销刚入库的书（服务端置 deleted） */
  removeBook: (id) => request('/api/books/' + encodeURIComponent(id), { method: 'DELETE' }, 8000),
  /** 彻底删除一批书（不进回收站）：先逐本置 deleted，再 purge 抹掉记录与文件 */
  purgeBooks: async (ids) => {
    for (const id of ids || []) {
      try {
        await request('/api/books/' + encodeURIComponent(id), { method: 'DELETE' }, 8000)
      } catch (e) {
        /* 书可能已不在，继续下一本 */
      }
    }
    return request(
      '/api/recycle/purge',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      },
      15000
    )
  },
  /** 从 EPUB 文件里补书名/作者/出版社/封面，只填空字段、不覆盖手填内容 */
  enrichBook: (id) =>
    request('/api/books/' + encodeURIComponent(id) + '/enrich', {}, 30000),
  /** 批量补信息：mode=missing 只补缺的，limit 单次上限 */
  enrichAll: (mode = 'missing', limit = 50) =>
    request(
      '/api/books/batch/enrich',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, limit })
      },
      60000
    ),
  /** 把多本书归到同一个系列；series 传空字符串表示移出 */
  assignSeries: (ids, series) =>
    request('/api/books/batch/series', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, series })
    }, 15000),
  fileUrl: (filename) => getBase() + '/api/files/' + encodeURIComponent(filename),
  downloadUrl: (filename) => getBase() + '/api/files/' + encodeURIComponent(filename) + '?download=1',
  apkUrl: (filename) => getBase() + '/download/' + encodeURIComponent(filename || 'book-library-debug.apk'),
  coverUrl: (path) => (path && path.startsWith('/api/') ? getBase() + path : path || ''),
  /** PC 端保存的 AI 配置（只返回脱敏 key） */
  aiConfig: async () => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 6000)
    try {
      const res = await fetch(getAiBase() + '/api/ai/config', { signal: ctrl.signal })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return await res.json()
    } finally {
      clearTimeout(timer)
    }
  },
  /** 流式问答：onChunk 增量文字，onDone 结束；signal 可中止 */
  aiChat: async ({ prompt, system, onChunk, onDone, signal }) => {
    const res = await fetch(getAiBase() + '/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, system, stream: true }),
      signal
    })
    if (!res.ok) {
      let msg = 'AI 请求失败（HTTP ' + res.status + '）'
      try {
        const j = await res.json()
        msg = j.error || msg
      } catch (e) { /* ignore */ }
      throw new Error(msg)
    }
    if (!res.body) throw new Error('浏览器不支持流式读取')
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    let finished = false
    const handleLine = (raw) => {
      const line = raw.trim()
      if (!line.startsWith('data:')) return
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') return
      try {
        const obj = JSON.parse(data)
        if (obj.done) finished = true
        else if (obj.text) onChunk(obj.text)
      } catch (e) { /* ignore malformed chunk */ }
    }
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx
      while ((idx = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, idx))
        buf = buf.slice(idx + 1)
      }
    }
    if (buf.trim()) handleLine(buf)
    if (!finished && onDone) onDone()
  }
}
