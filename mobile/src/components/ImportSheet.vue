<script setup>
import { ref, reactive, onMounted, nextTick } from 'vue'
import { scanIsbn } from '../scanner'
import { api } from '../api'
import { newId, saveBook, queueUpload } from '../db'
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
  const list = props.books || []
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
      // 查到了就把「正在查询」换成明确反馈，别让人以为还卡着
      const src = SOURCE_NAMES[meta.source] || ''
      message.value = src ? `已查到《${form.title}》· ${src}，请核对后保存` : `已查到《${form.title}》，请核对后保存`
    } else {
      message.value = isbnFailText(meta)
    }
    step.value = 'form'
  } finally {
    busy.value = false
  }
}

function manual() {
  form.isbn = ''
  message.value = ''
  step.value = 'form'
}

function resetForm() {
  Object.assign(form, {
    isbn: '', title: '', author: '', publisher: '', year: null, pages: null,
    cover_url: '', summary: ''
  })
}

async function savePhysical() {
  if (!form.title.trim()) return (message.value = '请填写书名')
  const title = form.title.trim()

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

  const now = new Date().toISOString()
  const book = {
    id: newId(),
    type: 'physical',
    title,
    author: form.author,
    publisher: form.publisher,
    isbn: form.isbn,
    year: form.year,
    pages: form.pages,
    cover_url: form.cover_url,
    summary: form.summary,
    status: '',
    tags: [],
    note: '',
    created_at: now,
    updated_at: now
  }
  busy.value = true
  try {
    // 在线时交给服务端再判一次重（防两台设备同时入库），离线就存本机等同步
    const res = await api.importBook(book)
    if (res.duplicate) {
      busy.value = false
      message.value = dupMessage(res.book || book)
      step.value = 'menu'
      return
    }
  } catch (e) {
    await saveBook(book)
  }
  haptic(8)
  // 保存成功：明确提示，清掉上一本的信息回到扫码入口，不关闭弹层，方便连续录入
  showToast(`《${title}》已加入实体书`)
  resetForm()
  message.value = `《${title}》已保存，可继续扫下一本`
  step.value = 'menu'
  emit('saved')
  busy.value = false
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
  <div class="sheet-mask" @click.self="emit('close')">
    <div class="sheet">
      <div class="sheet-handle"></div>
      <div class="row" style="justify-content: space-between; align-items: center">
        <h2>{{ step === 'menu' ? '导入图书' : '扫码结果' }}</h2>
        <button class="icon-btn" @click="emit('close')" aria-label="关闭" title="关闭">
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
          <button class="btn primary" style="flex: 1" :disabled="busy" @click="savePhysical">保存为实体书</button>
          <button class="btn" :disabled="busy" @click="step = 'menu'; message = ''">重新扫码</button>
        </div>
      </template>
    </div>
  </div>
</template>
