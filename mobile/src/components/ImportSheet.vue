<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { scanIsbn } from '../scanner'
import { getScanDelay } from '../scanPrefs'
import { api } from '../api'
import { newId, saveBook, deleteBook, queueUpload } from '../db'
import { matchSeries, suggestSeries } from '../series'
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
/** 刚入库的那本：用于「取消保存」撤销和「修改信息」 */
const savedBook = ref(null)
const editing = ref(false)
/** 刚入库那本归到了哪个系列（空 = 没归组） */
const savedSeries = ref('')
/** 没归组、但看起来和库里另外几本是一套时给出的建议 */
const seriesHint = ref(null)

/** 导入电子书时的遮罩：上传进度 + 当前阶段，成功后才关闭 */
const upload = reactive({ on: false, name: '', percent: 0, stage: '' })

/** 扫到条码后的确认倒计时：等这几秒期间可以取消，后台同时在查书 */
const pending = reactive({
  isbn: '',
  total: 0,
  left: 0,
  note: '',
  lookup: null,
  resolve: null,
  /** 用户点过取消：后台查询可能还在跑，结果回来后直接丢弃，不入库 */
  aborted: false
})
let waitTimer = null

const RING_R = 27
const RING_LEN = 2 * Math.PI * RING_R
/** 环上剩余的弧长：时间越少弧越短 */
const ringOffset = computed(() => {
  if (!pending.total) return 0
  return RING_LEN * (1 - Math.max(0, pending.left) / pending.total)
})

function stopWaitTimer() {
  if (waitTimer) {
    clearInterval(waitTimer)
    waitTimer = null
  }
}

/**
 * 扫到条码先停一下再入库，时长来自「我的 → 扫码入库」（默认 3 秒）。
 * 等待期间后台已经在判重和查书了，所以不会多等；点「取消」就把结果丢掉。
 */
function waitForConfirm(isbn) {
  const total = getScanDelay()
  pending.isbn = isbn
  pending.total = total
  pending.left = total
  pending.aborted = false
  pending.note = '正在查询图书信息…'
  pending.lookup = (async () => {
    let hit = localDuplicate({ isbn })
    if (!hit) {
      try {
        hit = (await api.findBook({ isbn })).book
      } catch (e) {
        /* 离线时只信本地 */
      }
    }
    if (hit) {
      pending.note = `书库里已经有《${hit.title || '这本书'}》`
      return { hit }
    }
    let meta = {}
    try {
      meta = await api.lookupIsbn(isbn)
    } catch (e) {
      meta = { error: 'request', detail: e.message }
    }
    pending.note = meta && meta.title
      ? `已查到《${meta.title}》`
      : '没查到图书信息，稍后转为手动填写'
    return { meta }
  })()

  step.value = 'pending'
  message.value = ''

  return new Promise((resolve) => {
    pending.resolve = resolve
    if (total <= 0) {
      confirmNow()
      return
    }
    const started = Date.now()
    waitTimer = setInterval(() => {
      const left = total - (Date.now() - started) / 1000
      pending.left = Math.max(0, left)
      if (left <= 0) confirmNow()
    }, 100)
  })
}

/** 立即入库：不等倒计时走完 */
function confirmNow() {
  stopWaitTimer()
  pending.left = 0
  const done = pending.resolve
  pending.resolve = null
  if (done) done(true)
}

/**
 * 取消这次入库。倒计时没走完就直接放弃；已经走完、还在等查书结果时点也有效，
 * 结果回来后会被丢弃，不会写进书库。
 */
function cancelWait() {
  stopWaitTimer()
  pending.aborted = true
  const done = pending.resolve
  pending.resolve = null
  haptic(8)
  if (done) done(false)
}

onBeforeUnmount(() => {
  stopWaitTimer()
})

const form = reactive({
  isbn: '', title: '', author: '', publisher: '', year: null, pages: null,
  cover_url: '', summary: ''
})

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
  // 已删除的书不算重复：取消保存后再扫同一本，必须能重新入库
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

function plain(obj) {
  try {
    return JSON.parse(JSON.stringify(obj))
  } catch (e) {
    return { ...obj }
  }
}

/**
 * 入库前判断这本书要不要进系列文件夹。
 * 命中已有系列就带上系列名（扫进第 13 本不会掉队）；只是「像一套」的只给建议，不自动建。
 */
function attachSeries(record) {
  const hit = matchSeries(record.title, props.books)
  if (hit) {
    record.series = hit
    savedSeries.value = hit
    seriesHint.value = null
    return hit
  }
  savedSeries.value = ''
  seriesHint.value = suggestSeries(record.title, props.books)
  return ''
}

function clearSeriesState() {
  savedSeries.value = ''
  seriesHint.value = null
}

/** 上传中不允许关掉弹层，免得传到一半以为没反应 */
function closeSheet() {
  if (upload.on) return
  emit('close')
}

/** 把建议的系列真正建起来：刚入库这本 + 库里同基名的散书 */
async function createSeries() {
  const hint = seriesHint.value
  const book = savedBook.value
  if (!hint || !book) return
  const ids = [book.id, ...hint.books.map((b) => b.id)]
  try {
    await api.assignSeries(ids, hint.name)
    const local = plain(savedBook.value)
    local.series = hint.name
    savedBook.value = local
    await saveBook(local, false)
    savedSeries.value = hint.name
    seriesHint.value = null
    haptic(10)
    showToast(`已建系列《${hint.name}》，共 ${ids.length} 本`)
    emit('saved')
  } catch (e) {
    showToast('建系列失败，请检查网络后再试')
  }
}

/** 归错了当场撤销：把这本移出系列 */
async function leaveSeries() {
  const book = savedBook.value
  if (!book || !savedSeries.value) return
  const name = savedSeries.value
  try {
    await api.assignSeries([book.id], '')
    const local = plain(book)
    local.series = ''
    savedBook.value = local
    await saveBook(local, false)
    savedSeries.value = ''
    haptic(8)
    showToast(`《${book.title}》已移出《${name}》`)
    emit('saved')
  } catch (e) {
    showToast('操作失败，请检查网络后再试')
  }
}

async function scan() {
  busy.value = true
  message.value = '正在扫码…'
  try {
    const isbn = await scanIsbn()
    if (!isbn) { message.value = '未识别到条码'; return }
    form.isbn = isbn

    // 倒计时期间要能点「取消 / 立即入库」，所以先放开 busy
    busy.value = false
    const go = await waitForConfirm(isbn)
    if (!go) {
      message.value = '已取消入库，可以继续扫码'
      step.value = 'menu'
      return
    }
    busy.value = true

    // 等待期间已经查完了，这里直接拿结果
    const found = (await pending.lookup) || {}
    if (pending.aborted) {
      message.value = '已取消入库，可以继续扫码'
      step.value = 'menu'
      return
    }
    if (found.hit) {
      message.value = dupMessage(found.hit)
      step.value = 'menu'
      return
    }

    const meta = found.meta || {}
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
      attachSeries(record)
      const res = await persistBook(record)
      if (res.duplicate) {
        message.value = dupMessage(res.book)
        step.value = 'menu'
        return
      }
      haptic(10)
      showToast(
        `《${record.title}》已入库` + (savedSeries.value ? `，归入《${savedSeries.value}》` : '')
      )
      showSaved(record, src ? `已查到《${record.title}》· ${src}，已自动入库为实体书` : '已自动入库为实体书')
      resetForm()
      return
    }
    message.value = isbnFailText(meta)
    step.value = 'form'
  } catch (e) {
    // 相机权限被拒 / 扫码被打断：别把弹层卡在「正在扫码…」
    message.value = (e && e.message) || '扫码失败，可以手动录入或再试一次'
    step.value = 'menu'
  } finally {
    busy.value = false
  }
}

function manual() {
  form.isbn = ''
  editing.value = false
  savedBook.value = null
  clearSeriesState()
  message.value = ''
  step.value = 'form'
}

function resetForm() {
  Object.assign(form, {
    isbn: '', title: '', author: '', publisher: '', year: null, pages: null,
    cover_url: '', summary: ''
  })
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
}

/** 入库成功后的「继续扫下一本」：不关弹层，直接再开扫码 */
function nextScan() {
  savedBook.value = null
  editing.value = false
  clearSeriesState()
  resetForm()
  message.value = ''
  step.value = 'menu'
  nextTick(scan)
}

/** 取消保存：把这本从书库撤掉 */
async function undo() {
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
    clearSeriesState()
    resetForm()
    message.value = '已取消保存，可继续扫码'
    step.value = 'menu'
    emit('saved')
  } finally {
    busy.value = false
  }
}

function editSaved() {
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
    attachSeries(record)
    const res = await persistBook(record)
    if (res.duplicate) {
      message.value = dupMessage(res.book)
      step.value = 'menu'
      return
    }
    haptic(8)
    showToast(
      `《${title}》已加入实体书` + (savedSeries.value ? `，归入《${savedSeries.value}》` : '')
    )
    showSaved(record, `《${title}》已入库，可继续扫下一本`)
  } finally {
    busy.value = false
  }
}

/**
 * 导入电子书：全程盖一层遮罩显示上传进度，传完、存好才关掉。
 * 断网时退化成「先存本机」，等联网自动补传。
 */
async function onFile(event) {
  const file = event.target.files && event.target.files[0]
  if (!file) return
  const title = file.name.replace(/\.[^.]+$/, '')
  if (upload.on) return

  upload.on = true
  upload.name = file.name
  upload.percent = 0
  upload.stage = '正在检查是否重复…'

  try {
    let hit = localDuplicate({ title, filesize: file.size })
    if (!hit) {
      try {
        hit = (await api.findBook({ title, filesize: file.size })).book
      } catch (e) {
        /* 离线：只靠本地判重 */
      }
    }
    if (hit) {
      upload.on = false
      message.value = dupMessage(hit)
      return
    }

    const safe = file.name.replace(/[^\w.\u4e00-\u9fa5-]/g, '_')
    const filename = Date.now() + '-' + safe
    const book = {
      id: newId(),
      type: 'ebook',
      title,
      filename,
      filesize: file.size,
      status: '',
      tags: [],
      note: '',
      created_at: new Date().toISOString()
    }
    // 文件名就是书名：能对上已有系列就一起归进去
    const hitSeries = attachSeries(book)

    upload.stage = '正在上传文件…'
    let offline = false
    try {
      await api.uploadProgress(filename, file, (p) => {
        upload.percent = Math.round(Math.min(1, p) * 100)
      })
    } catch (e) {
      offline = true
    }

    upload.stage = offline ? '网络不可用，先存到本机…' : '正在保存书目…'
    if (offline) {
      await queueUpload(filename, file, { ...book, pendingUpload: true })
    } else {
      await saveBook(book)
    }

    upload.percent = 100
    upload.stage = offline ? '已缓存，联网后自动上传' : '导入完成'
    haptic(8)
    await new Promise((r) => setTimeout(r, offline ? 1200 : 700))
    upload.on = false
    showToast(
      offline
        ? `《${title}》已缓存到本机，联网后自动上传`
        : `《${title}》已导入` + (hitSeries ? `，归入《${hitSeries}》` : '')
    )
    emit('imported')
  } catch (e) {
    upload.on = false
    message.value = (e && e.message) || '导入失败，请再试一次'
    showToast(message.value)
  } finally {
    event.target.value = ''
  }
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
        <h2>{{ step === 'menu' ? '导入图书' : step === 'pending' ? '确认入库' : step === 'saved' ? '已入库' : editing ? '修改信息' : '扫码结果' }}</h2>
        <button class="icon-btn" @click="closeSheet" aria-label="关闭" title="关闭">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- 导入电子书遮罩：上传完成、书目存好才关闭 -->
      <div v-if="upload.on" class="upload-mask">
        <div class="upload-card">
          <div class="upload-mark" :class="{ done: upload.percent >= 100 }">
            <svg v-if="upload.percent < 100" class="upload-spin" viewBox="0 0 50 50">
              <circle cx="25" cy="25" r="20" fill="none" stroke-width="4" stroke-linecap="round" />
            </svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          </div>
          <b>{{ upload.stage }}</b>
          <span class="upload-name">{{ upload.name }}</span>
          <div class="upload-bar"><i :style="{ width: upload.percent + '%' }"></i></div>
          <span class="upload-pct">{{ upload.percent }}%</span>
        </div>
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

      <template v-else-if="step === 'pending'">
        <div class="scan-wait">
          <div class="scan-wait-ring">
            <svg viewBox="0 0 64 64" aria-hidden="true">
              <circle class="track" cx="32" cy="32" :r="RING_R" />
              <circle
                class="prog"
                cx="32"
                cy="32"
                :r="RING_R"
                :stroke-dasharray="RING_LEN"
                :stroke-dashoffset="ringOffset"
              />
            </svg>
            <b>{{ pending.left > 0 ? Math.ceil(pending.left) : '…' }}</b>
          </div>
          <div class="scan-wait-text">
            <b>{{ pending.left > 0 ? `${pending.total} 秒后自动入库` : '正在入库…' }}</b>
            <span class="muted">ISBN {{ pending.isbn }}</span>
            <span class="muted">{{ pending.note }}</span>
          </div>
        </div>
        <div class="row" style="margin-top: 14px">
          <button class="btn primary" style="flex: 1" :disabled="pending.left <= 0" @click="confirmNow">立即入库</button>
          <button class="btn" @click="cancelWait">取消</button>
        </div>
        <p class="muted" style="margin: 12px 2px 0">等待时间可以在「我的 → 扫码入库」里调整。</p>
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
        <div v-if="savedSeries" class="scan-series">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <span>已归入《{{ savedSeries }}》</span>
          <button class="link-btn" @click="leaveSeries">移出</button>
        </div>
        <div v-else-if="seriesHint" class="scan-series hint">
          <span>这本和库里另外 {{ seriesHint.books.length }} 本像是一套（{{ seriesHint.name }}）</span>
          <button class="link-btn" @click="createSeries">建为系列</button>
        </div>
        <div class="row" style="margin-top: 14px">
          <button class="btn primary" style="flex: 1" :disabled="busy" @click="nextScan">继续扫下一本</button>
          <button class="btn" :disabled="busy" @click="editSaved">修改</button>
        </div>
        <button class="btn danger scan-undo" :disabled="busy" @click="undo">取消保存为实体书</button>
      </template>

      <template v-else>
        <div class="notice" v-if="message">{{ message }}</div>
        <div v-if="form.cover_url" class="scan-cover">
          <img :src="api.coverUrl(form.cover_url)" alt="封面" @error="$event.target.style.display='none'" />
        </div>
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
