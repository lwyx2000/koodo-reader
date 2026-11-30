<script setup>
import { ref, reactive, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { scanIsbn, MANUAL_REQUEST } from '../scanner'
import { api } from '../api'
import { newId, saveBook, deleteBook, queueUpload } from '../db'
import { haptic } from '../haptics'
import { showToast } from '../ui/toast'

const props = defineProps({
  mode: { type: String, default: 'menu' },
  /** App 里已有的书目，离线时也能判重 */
  books: { type: Array, default: () => [] }
})
const emit = defineEmits(['close', 'imported', 'saved'])
const busy = ref(false)
const step = ref('menu')
const message = ref('')
const fileInput = ref(null)
/** 拍封面：手机上直接调摄像头，桌面浏览器退化为选图片文件 */
const coverInput = ref(null)
/** 本地上传封面：相册/文件选择，不强制调摄像头 */
const coverLocalInput = ref(null)
/** 刚入库的那本：用于「取消保存」撤销和「修改信息」 */
const savedBook = ref(null)
const editing = ref(false)
/** 「继续扫下一本」自动倒计时（秒）；0 表示未启动 */
const nextCountdown = ref(0)
let nextTimer = null

function stopCountdown() {
  if (nextTimer) {
    clearInterval(nextTimer)
    nextTimer = null
  }
  nextCountdown.value = 0
}

function startCountdown(seconds = 5) {
  stopCountdown()
  nextCountdown.value = seconds
  nextTimer = setInterval(() => {
    nextCountdown.value -= 1
    if (nextCountdown.value <= 0) {
      stopCountdown()
      nextScan()
    }
  }, 1000)
}

onBeforeUnmount(stopCountdown)

const form = reactive({
  isbn: '', title: '', author: '', publisher: '', year: null, pages: null,
  cover_url: '', summary: ''
})

/** 按书名检索候选：searching 控制转圈，results 是候选列表 */
const searchQuery = ref('')
const searching = ref(false)
const searchResults = ref([])
const searchDone = ref(false)

async function searchByTitle() {
  const q = searchQuery.value.trim()
  if (!q || searching.value) return
  searching.value = true
  searchDone.value = false
  searchResults.value = []
  message.value = ''
  try {
    // 输入的是 ISBN（纯数字/X，10 或 13 位）时走精确查询，一步带出字段和封面
    const digits = q.replace(/[^0-9Xx]/g, '').toUpperCase()
    if ((digits.length === 10 || digits.length === 13) && !/[^\dXx\-\s]/.test(q)) {
      const meta = await api.lookupIsbn(digits)
      if (meta && meta.title) {
        Object.assign(form, {
          title: meta.title || '',
          author: meta.author || '',
          publisher: meta.publisher || '',
          year: meta.year || null,
          pages: meta.pages || null,
          isbn: meta.isbn || digits,
          cover_url: meta.cover_url || '',
          summary: form.summary || ''
        })
        searchDone.value = true
        message.value = '已按 ISBN 带出书目信息' + (meta.cover_url ? '与封面' : '')
      } else {
        searchDone.value = true
        message.value = isbnFailText(meta) || '没查到这个 ISBN，请手动填写'
      }
      return
    }
    const res = await api.searchTitle(q, 12)
    searchResults.value = Array.isArray(res.items) ? res.items : []
    searchDone.value = true
    if (!searchResults.value.length) message.value = '没找到相关书目，请手动填写'
  } catch (e) {
    searchDone.value = true
    message.value = 'ISBN/书名查询失败：' + (e.message || '网络异常') + '，请手动填写'
  } finally {
    searching.value = false
  }
}

/** 把搜索框里输入的文字直接填进「书名」，搜不到也能继续手填其它字段 */
function useSearchAsTitle() {
  const q = searchQuery.value.trim()
  if (!q) return
  form.title = q
  message.value = '已把搜索内容填入书名'
}

/** 选中候选：先填文字字段，再用 isbn 异步补封面 */
function chooseCandidate(item) {
  Object.assign(form, {
    title: item.title || '',
    author: item.author || '',
    publisher: item.publisher || '',
    year: item.year || null,
    pages: item.pages || null,
    isbn: item.isbn || '',
    summary: form.summary || ''
  })
  searchResults.value = []
  searchDone.value = false
  const isbn = item.isbn
  if (isbn) {
    message.value = '已带入书目信息，正在补封面…'
    api.lookupIsbn(isbn).then((meta) => {
      if (meta && meta.cover_url && form.isbn === isbn) {
        form.cover_url = meta.cover_url
        message.value = '已带入书目信息与封面'
      }
    }).catch(() => { /* 补封面失败不影响已填字段 */ })
  } else {
    message.value = '已带入书目信息'
  }
}

function normIsbn(v) {
  return String(v || '').replace(/[^0-9Xx]/g, '').toUpperCase()
}

/** 服务端会带回每个数据源的耗时与状态，失败时给一句能看懂的说明 */
const SOURCE_NAMES = {
  openlibrary: 'OpenLibrary',
  showapi: 'showapi',
  douban: '豆瓣',
  'book-id-search': '书库检索'
}

function isbnFailText(meta) {
  const attempts = Array.isArray(meta && meta.attempts) ? meta.attempts : []
  if (attempts.length) console.warn('[isbn] 查询明细', attempts)
  const words = { timeout: '超时', skipped: '跳过', empty: '未命中', error: '出错', ok: '成功' }
  const brief = attempts
    .filter((a) => a.status !== 'ok')
    .slice(0, 3)
    .map((a) => `${SOURCE_NAMES[a.source] || a.source}${words[a.status] || a.status}`)
    .join('、')
  const suffix = brief ? `（${brief}）` : ''
  if (meta && meta.error === 'timeout') return '查询超时：图书数据源没有及时返回，请手动填写书名' + suffix
  if (meta && (meta.error === 'request' || meta.error === 'network')) {
    return '查询失败：' + (meta.detail || '网络错误') + '，请手动填写书名'
  }
  if (brief) return '没查到图书信息' + suffix + '，请手动填写书名'
  return '没查到图书信息，请手动填写书名'
}

/** 本机已有书目里找同一本：ISBN > 文件名 > 书名+大小 > 书名+作者 */
function localDuplicate({ isbn, title, filename, filesize, type }) {
  // 取消保存的书是软删除（deleted=1），本地列表仍带着它；判重必须跳过，
  // 否则会出现「提示已经有了、实体书列表却看不到」。
  const list = (props.books || []).filter((b) => !b.deleted)
  if (isbn) {
    const hit = list.find((b) => normIsbn(b.isbn) === normIsbn(isbn))
    if (hit) return hit
  }
  if (filename) {
    const hit = list.find((b) => b.filename && b.filename === filename)
    if (hit) return hit
  }
  if (title && filesize) {
    const hit = list.find(
      (b) => (b.title || '').trim() === title.trim() && Number(b.filesize) === Number(filesize)
    )
    if (hit) return hit
  }
  if (title && type === 'physical') {
    const hit = list.find((b) => b.type === 'physical' && (b.title || '').trim() === title.trim())
    if (hit) return hit
  }
  return null
}

function dupMessage(book) {
  haptic(12)
  const text = `书库里已经有《${book.title || '这本书'}》了，没有重复入库`
  // 弹层里那行小字容易被忽略，同时从顶部弹一次
  showToast(text, 4000)
  return text
}

async function scan() {
  busy.value = true
  message.value = '正在扫码…'
  try {
    const isbn = await scanIsbn()
    // 扫码覆盖层点「手动录入」：跳到拍照封面 + 书名/ISBN 查询的表单
    if (isbn === MANUAL_REQUEST) { manual(); return }
    if (!isbn) { message.value = '未识别到条码'; return }
    form.isbn = isbn

    // 扫到条码先判重，已有就直接提示，不再让人白填一遍
    let hit = localDuplicate({ isbn })
    if (!hit) {
      try {
        hit = (await api.findBook({ isbn })).book
      } catch (e) {
        /* 离线时只信本地 */
      }
    }
    if (hit) {
      message.value = dupMessage(hit)
      step.value = 'menu'
      return
    }

    message.value = '正在查询图书信息…'
    let meta = {}
    try { meta = await api.lookupIsbn(isbn) } catch (e) { meta = { error: 'request', detail: e.message } }
    Object.assign(form, {
      title: meta.title || '',
      author: meta.author || '',
      publisher: meta.publisher || '',
      year: meta.year || null,
      pages: meta.pages || null,
      cover_url: meta.cover_url || '',
      summary: meta.summary || ''
    })
    if (form.title) {
      // 查到即入库：实体书默认就是「扫一本存一本」，不再让人多点一次保存
      const src = SOURCE_NAMES[meta.source] || ''
      const record = buildRecord()
      const res = await persistBook(record)
      if (res.duplicate) {
        message.value = dupMessage(res.book)
        step.value = 'menu'
        return
      }
      haptic(10)
      showToast(`《${record.title}》已入库`)
      showSaved(record, src ? `已查到《${record.title}》· ${src}，已自动入库为实体书` : '已自动入库为实体书')
      resetForm()
      return
    }
    message.value = isbnFailText(meta)
    step.value = 'form'
  } finally {
    busy.value = false
  }
}

function manual() {
  form.isbn = ''
  editing.value = false
  savedBook.value = null
  message.value = ''
  clearSearch()
  step.value = 'form'
}

function clearSearch() {
  searchQuery.value = ''
  searchResults.value = []
  searchDone.value = false
  searching.value = false
}

function resetForm() {
  Object.assign(form, {
    isbn: '', title: '', author: '', publisher: '', year: null, pages: null,
    cover_url: '', summary: ''
  })
  clearSearch()
}

/**
 * 拍/选封面：input 带 capture="environment"，在手机上直接打开摄像头；
 * 桌面浏览器 capture 不生效，就退化为从相册/文件系统选图。
 * 拍到的原图可能好几 MB，先压到宽 400px 的 JPEG 再存，避免撑大同步记录。
 */
function pickCover() {
  if (coverInput.value) coverInput.value.click()
}

/** 从相册/本地文件选封面（不强制调摄像头） */
function pickCoverLocal() {
  if (coverLocalInput.value) coverLocalInput.value.click()
}

function onCoverPicked(event) {
  const file = event.target.files && event.target.files[0]
  event.target.value = '' // 允许同一张照片重拍
  if (!file) return
  if (!/^image\//.test(file.type)) {
    message.value = '请选择图片文件作为封面'
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    const img = new Image()
    img.onload = () => {
      const MAX_W = 400
      const scale = Math.min(1, MAX_W / (img.width || MAX_W))
      const w = Math.max(1, Math.round((img.width || MAX_W) * scale))
      const h = Math.max(1, Math.round((img.height || 400) * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(img, 0, 0, w, h)
      try {
        form.cover_url = canvas.toDataURL('image/jpeg', 0.82)
        message.value = '封面已拍好，保存后即可'
      } catch (e) {
        message.value = '封面处理失败，请重试'
      }
    }
    img.onerror = () => { message.value = '无法读取这张图片' }
    img.src = reader.result
  }
  reader.onerror = () => { message.value = '无法读取这张图片' }
  reader.readAsDataURL(file)
}

function removeCover() {
  form.cover_url = ''
}

function closeSheet() {
  stopCountdown()
  emit('close')
}

/** 表单 → 一条实体书记录；改信息时沿用原记录的 id、创建时间和状态 */
function buildRecord() {
  const now = new Date().toISOString()
  // savedBook 是响应式对象，直接展开会带出 Proxy，IndexedDB 结构化克隆存不进去
  let keep = null
  if (editing.value && savedBook.value) {
    try {
      keep = JSON.parse(JSON.stringify(savedBook.value))
    } catch (e) {
      keep = { ...savedBook.value }
    }
  }
  return {
    ...(keep || {}),
    id: keep ? keep.id : newId(),
    type: 'physical',
    title: form.title.trim(),
    author: form.author,
    publisher: form.publisher,
    isbn: form.isbn,
    year: form.year,
    pages: form.pages,
    cover_url: form.cover_url,
    summary: form.summary,
    status: keep ? keep.status || '' : '',
    tags: keep ? keep.tags || [] : [],
    note: keep ? keep.note || '' : '',
    created_at: keep ? keep.created_at : now,
    updated_at: now
  }
}

/** 入库：在线交给服务端判重，离线或断网就存本机等同步 */
async function persistBook(record) {
  try {
    const res = await api.importBook(record)
    if (res && res.duplicate) return { duplicate: res.book || record }
    // 本地也留一份，列表立刻能看到，撤销也有据可依
    await saveBook(record, false)
    return { ok: true, book: record }
  } catch (e) {
    await saveBook(record)
    return { ok: true, book: record }
  }
}

function showSaved(book, tip) {
  savedBook.value = book
  editing.value = false
  message.value = tip || ''
  step.value = 'saved'
  emit('saved')
  // 入库成功后自动倒计时进入下一本，连续扫码不用每次都点
  startCountdown(5)
}

/** 入库成功后的「继续扫下一本」：不关弹层，直接再开扫码 */
function nextScan() {
  stopCountdown()
  savedBook.value = null
  editing.value = false
  resetForm()
  message.value = ''
  step.value = 'menu'
  nextTick(scan)
}

/** 取消保存：把这本从书库撤掉 */
async function undo() {
  stopCountdown()
  const book = savedBook.value
  if (!book || busy.value) return
  busy.value = true
  try {
    try {
      await api.removeBook(book.id)
    } catch (e) {
      /* 离线：本地队列会在下次同步时补删 */
    }
    await deleteBook(book.id)
    haptic(12)
    showToast(`已取消《${book.title}》的入库`)
    savedBook.value = null
    editing.value = false
    resetForm()
    message.value = '已取消保存，可继续扫码'
    step.value = 'menu'
    emit('saved')
  } finally {
    busy.value = false
  }
}

function editSaved() {
  stopCountdown()
  const book = savedBook.value
  if (!book) return
  Object.assign(form, {
    isbn: book.isbn || '',
    title: book.title || '',
    author: book.author || '',
    publisher: book.publisher || '',
    year: book.year ?? null,
    pages: book.pages ?? null,
    cover_url: book.cover_url || '',
    summary: book.summary || ''
  })
  editing.value = true
  clearSearch()
  message.value = '改完点「保存修改」，库里那本会一起更新'
  step.value = 'form'
}

function backFromForm() {
  message.value = ''
  if (editing.value && savedBook.value) {
    editing.value = false
    step.value = 'saved'
    return
  }
  step.value = 'menu'
}

async function savePhysical() {
  if (!form.title.trim()) return (message.value = '请填写书名')
  const title = form.title.trim()

  // 新书先判重；改信息时不用再判，否则会把自己当成重复
  if (!editing.value) {
    let hit = localDuplicate({ isbn: form.isbn, title, type: 'physical' })
    if (!hit) {
      try {
        hit = (await api.findBook({ isbn: form.isbn, title, author: form.author, type: 'physical' })).book
      } catch (e) {
        /* 离线：只靠本地判重 */
      }
    }
    if (hit) {
      message.value = dupMessage(hit)
      step.value = 'menu'
      return
    }
  }

  const record = buildRecord()
  busy.value = true
  try {
    if (editing.value) {
      await saveBook(record)
      haptic(8)
      showToast('已更新书目信息')
      showSaved(record, `《${title}》已更新`)
      return
    }
    const res = await persistBook(record)
    if (res.duplicate) {
      message.value = dupMessage(res.book)
      step.value = 'menu'
      return
    }
    haptic(8)
    showToast(`《${title}》已加入实体书`)
    showSaved(record, `《${title}》已入库，可继续扫下一本`)
  } finally {
    busy.value = false
  }
}

async function onFile(event) {
  const file = event.target.files && event.target.files[0]
  if (!file) return
  const title = file.name.replace(/\.[^.]+$/, '')

  let hit = localDuplicate({ title, filesize: file.size })
  if (!hit) {
    try {
      hit = (await api.findBook({ title, filesize: file.size })).book
    } catch (e) {
      /* 离线：只靠本地判重 */
    }
  }
  if (hit) {
    message.value = dupMessage(hit)
    event.target.value = ''
    return
  }

  busy.value = true
  message.value = '正在导入电子书…'
  const safe = file.name.replace(/[^\w.\u4e00-\u9fa5-]/g, '_')
  const filename = Date.now() + '-' + safe
  const book = {
    id: newId(), type: 'ebook', title,
    filename, filesize: file.size, status: '', tags: [], note: '',
    created_at: new Date().toISOString()
  }
  try {
    await api.upload(filename, file)
    await saveBook(book)
  } catch (e) {
    await queueUpload(filename, file, { ...book, pendingUpload: true })
  }
  event.target.value = ''
  haptic(8)
  emit('imported')
}

onMounted(async () => {
  if (props.mode === 'scan') scan()
  if (props.mode === 'file') {
    await nextTick()
    if (fileInput.value) fileInput.value.click()
  }
})
</script>

<template>
    <div class="sheet-mask" @click.self="closeSheet">
    <div class="sheet">
      <div class="sheet-handle"></div>
      <div class="row" style="justify-content: space-between; align-items: center">
        <h2>{{ step === 'menu' ? '导入图书' : step === 'saved' ? '已入库' : editing ? '修改信息' : '扫码结果' }}</h2>
        <button class="icon-btn" @click="closeSheet" aria-label="关闭" title="关闭">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <template v-if="step === 'menu'">
        <button class="action action-scan" :disabled="busy" @click="scan">
          <span class="action-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 8V5a2 2 0 0 1 2-2h3" />
              <path d="M16 3h3a2 2 0 0 1 2 2v3" />
              <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
              <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
              <path d="M8 9v6M11 9v6M14 9v6M16.5 9v6" />
            </svg>
          </span>
          <span class="action-text">
            <b>扫码导入实体书</b>
            <span>扫描 ISBN 条码，自动带出书名、作者与封面</span>
          </span>
        </button>
        <button class="action" :disabled="busy" @click="fileInput.click()">
          <span class="action-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <path d="M14 2v6h6" />
            </svg>
          </span>
          <span class="action-text">
            <b>导入电子书文件</b>
            <span>支持 epub / pdf / mobi 等格式，离线时先缓存</span>
          </span>
        </button>
        <button class="action" :disabled="busy" @click="manual">
          <span class="action-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 20h9" />
              <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
            </svg>
          </span>
          <span class="action-text">
            <b>手动录入</b>
            <span>没有条码或查不到时，自己填写书目信息</span>
          </span>
        </button>
        <input ref="fileInput" type="file" hidden accept=".epub,.pdf,.mobi,.azw3,.azw,.txt,.fb2,.cbz,.cbr,.md,.docx,.html" @change="onFile" />
        <p class="muted" style="margin: 12px 2px 0">{{ message }}</p>
      </template>

      <template v-else-if="step === 'saved'">
        <div class="scan-done">
          <div class="scan-done-cover">
            <img
              v-if="savedBook && savedBook.cover_url"
              :src="api.coverUrl(savedBook.cover_url)"
              alt=""
              @error="$event.target.style.display = 'none'"
            />
            <span v-else>{{ (savedBook && savedBook.title ? savedBook.title : '书').slice(0, 1) }}</span>
          </div>
          <div class="scan-done-info">
            <b>已入库为实体书</b>
            <span class="scan-done-title">{{ savedBook && savedBook.title }}</span>
            <span class="muted">
              {{ [savedBook && savedBook.author, savedBook && savedBook.publisher].filter(Boolean).join(' · ') || '未填写作者' }}
            </span>
          </div>
          <span class="scan-done-check" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </span>
        </div>
        <p class="scan-done-tip">{{ message }}</p>
        <div class="row" style="margin-top: 14px">
          <button class="btn primary" style="flex: 1" :disabled="busy" @click="nextScan">
            继续扫下一本<span v-if="nextCountdown > 0">（{{ nextCountdown }}s）</span>
          </button>
          <button class="btn" :disabled="busy" @click="editSaved">修改</button>
        </div>
        <p v-if="nextCountdown > 0" class="scan-done-tip">{{ nextCountdown }} 秒后自动继续，点「修改」或「取消保存」可中止</p>
        <button class="btn danger scan-undo" :disabled="busy" @click="undo">取消保存为实体书</button>
      </template>

      <template v-else>
        <div class="notice" v-if="message">{{ message }}</div>

        <div v-if="!editing" class="title-search">
          <label>按书名 / ISBN 查询（可选）</label>
          <div class="title-search-row">
            <input
              v-model="searchQuery"
              placeholder="输入书名或 10/13 位 ISBN，带出书目信息"
              @keyup.enter="searchByTitle"
            />
            <button class="btn" :disabled="searching || !searchQuery.trim()" @click="searchByTitle">
              {{ searching ? '查询中…' : '查询' }}
            </button>
          </div>
          <button
            class="btn title-use-text"
            :disabled="!searchQuery.trim()"
            @click="useSearchAsTitle"
          >使用搜索内容作为书名</button>
          <div v-if="searchResults.length" class="title-results">
            <button
              v-for="(item, i) in searchResults" :key="i"
              class="title-result" @click="chooseCandidate(item)"
            >
              <span class="title-result-main">{{ item.title }}</span>
              <span class="title-result-sub">
                {{ [item.author, item.publisher, item.year].filter(Boolean).join(' · ') || '无详细信息' }}
              </span>
            </button>
          </div>
          <p v-else-if="searchDone" class="title-search-empty">没找到相关书目，可在下面手动填写</p>
        </div>

        <div class="cover-pick">
          <div class="cover-pick-preview">
            <img
              v-if="form.cover_url"
              :src="api.coverUrl(form.cover_url)"
              alt="封面"
              @error="$event.target.style.display='none'"
            />
            <span v-else class="cover-pick-ph">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 8V5a2 2 0 0 1 2-2h3" />
                <path d="M16 3h3a2 2 0 0 1 2 2v3" />
                <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
                <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
                <circle cx="12" cy="12" r="3.2" />
              </svg>
              <small>无封面</small>
            </span>
          </div>
          <div class="cover-pick-actions">
            <button class="btn" :disabled="busy" @click="pickCover">{{ form.cover_url ? '重拍封面' : '拍摄封面' }}</button>
            <button class="btn" :disabled="busy" @click="pickCoverLocal">本地上传封面</button>
            <button v-if="form.cover_url" class="btn cover-remove" :disabled="busy" @click="removeCover">删除封面</button>
            <span class="cover-pick-hint">拍照或从相册/本地选一张图片</span>
          </div>
        </div>
        <input
          ref="coverInput" type="file" accept="image/*" capture="environment"
          hidden @change="onCoverPicked"
        />
        <input
          ref="coverLocalInput" type="file" accept="image/*"
          hidden @change="onCoverPicked"
        />
        <label>书名</label><input v-model="form.title" />
        <label>作者</label><input v-model="form.author" />
        <label>出版社</label><input v-model="form.publisher" />
        <div class="row">
          <div style="flex: 1"><label>年份</label><input v-model.number="form.year" type="number" /></div>
          <div style="flex: 1"><label>页数</label><input v-model.number="form.pages" type="number" /></div>
        </div>
        <label>ISBN</label><input v-model="form.isbn" />
        <div class="row" style="margin-top: 16px">
          <button class="btn primary" style="flex: 1" :disabled="busy" @click="savePhysical">
            {{ editing ? '保存修改' : '保存为实体书' }}
          </button>
          <button class="btn" :disabled="busy" @click="backFromForm">{{ editing ? '不改了' : '重新扫码' }}</button>
        </div>
      </template>
    </div>
  </div>
</template>
