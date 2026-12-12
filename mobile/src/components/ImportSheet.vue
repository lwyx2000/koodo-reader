<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { scanIsbn, MANUAL_REQUEST } from '../scanner'
import { getScanDelay, getNextScanDelay } from '../scanPrefs'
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

function startCountdown(seconds = getNextScanDelay()) {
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
  stopCountdown()
  stopWaitTimer()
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
    // 扫码覆盖层点「手动录入」：跳到拍照封面 + 书名/ISBN 查询的表单
    if (isbn === MANUAL_REQUEST) { manual(); return }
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
      handleDuplicate(found.hit)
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
        handleDuplicate(res.book)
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
  // 入库成功后自动倒计时进入下一本，秒数来自「我的 → 扫码入库」设置；0 表示手动继续
  const delay = getNextScanDelay()
  if (delay > 0) startCountdown(delay)
}

/**
 * 扫到重复：只在弹层内提示，不跳回菜单、不中断连续扫码。
 * 按「继续下一本」的设置自动倒计时再扫下一本；设为 0 时停在结果页由用户点继续。
 */
function handleDuplicate(book) {
  message.value = dupMessage(book)
  step.value = 'duplicate'
  const delay = getNextScanDelay()
  if (delay > 0) startCountdown(delay)
}

/** 停在结果页时点「停止扫码」：清掉倒计时回到菜单 */
function stopAndMenu() {
  stopCountdown()
  message.value = ''
  step.value = 'menu'
}

/** 入库成功后的「继续扫下一本」：不关弹层，直接再开扫码 */
function nextScan() {
  stopCountdown()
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
        <h2>{{ step === 'menu' ? '导入图书' : step === 'pending' ? '确认入库' : step === 'saved' ? '已入库' : step === 'duplicate' ? '重复未入库' : editing ? '修改信息' : '扫码结果' }}</h2>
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
          <button class="btn primary" style="flex: 1" :disabled="busy" @click="nextScan">
            继续扫下一本<span v-if="nextCountdown > 0">（{{ nextCountdown }}s）</span>
          </button>
          <button class="btn" :disabled="busy" @click="editSaved">修改</button>
        </div>
        <p v-if="nextCountdown > 0" class="scan-done-tip">{{ nextCountdown }} 秒后自动继续，点「修改」或「取消保存」可中止</p>
        <button class="btn danger scan-undo" :disabled="busy" @click="undo">取消保存为实体书</button>
      </template>

      <!-- 扫到重复：只提示，不跳出扫描；倒计时到点继续扫下一本 -->
      <template v-else-if="step === 'duplicate'">
        <div class="scan-dup">
          <div class="scan-dup-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 9v4M12 17h.01" />
              <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            </svg>
          </div>
          <div class="scan-dup-text">
            <b>这本书书库里已经有了</b>
            <span class="muted">{{ message }}</span>
          </div>
        </div>
        <p class="muted" style="margin: 12px 2px 0">重复的书不会入库，扫描没有中断，可以继续扫下一本。</p>
        <div class="row" style="margin-top: 14px">
          <button class="btn primary" style="flex: 1" :disabled="busy" @click="nextScan">
            继续扫下一本<span v-if="nextCountdown > 0">（{{ nextCountdown }}s）</span>
          </button>
          <button class="btn" :disabled="busy" @click="stopAndMenu">停止扫码</button>
        </div>
        <p v-if="nextCountdown > 0" class="scan-done-tip">{{ nextCountdown }} 秒后自动继续，点「停止扫码」可中止</p>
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
