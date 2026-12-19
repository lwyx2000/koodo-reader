<script setup>
import { reactive, ref } from 'vue'
import { api } from '../api'
import { saveBook, deleteBook } from '../db'
import { effectiveStatus } from '../bookState'
import { showToast } from '../ui/toast'
import { askConfirm } from '../ui/confirm'
import { useCoverSrc } from '../reader/coverSource'

const props = defineProps({ book: { type: Object, required: true } })
const emit = defineEmits(['close', 'read', 'updated', 'saved'])

const syncing = ref(false)
// 用户是否在详情里动过「系列」。没动过就不能把本地旧的 series 推上去，
// 否则会把电脑上刚归好的系列清空（本地还没同步到那个分组）。
const seriesTouched = ref(false)

// 「整段粘贴书目信息」：粘贴豆瓣/书页上连在一起的文字，点确认后拆进下面各栏
const pasteText = ref('')
const pasteResult = ref(0)

const form = reactive({
  // 新增的书目字段先给默认值，再让 book 里已有的值覆盖
  translator: '',
  imprint: '',
  pub_date: '',
  binding: '',
  price: '',
  ...props.book,
  // 有进度但没标状态的书，详情里也显示成「在读」，和书架保持一致
  status: props.book.status || effectiveStatus(props.book),
  series: props.book.series || '',
  tagText: (props.book.tags || []).join('、')
})

// 标签 → form 字段。顺序无关，靠长度降序匹配，避免「出品」抢在「出品方」前面。
const LABEL_ENTRIES = [
  ['出版时间', 'pub_date'], ['出版日期', 'pub_date'], ['出版年月', 'pub_date'], ['出版年', 'pub_date'],
  ['出品公司', 'imprint'], ['出品方', 'imprint'], ['出品', 'imprint'],
  ['出版社', 'publisher'], ['出版公司', 'publisher'],
  ['作者', 'author'], ['著者', 'author'],
  ['译者', 'translator'], ['翻译', 'translator'],
  ['书名', 'title'], ['标题', 'title'],
  ['isbn', 'isbn'],
  ['页数', 'pages'], ['页码', 'pages'],
  ['装帧', 'binding'], ['装订', 'binding'],
  ['定价', 'price'], ['价格', 'price'], ['售价', 'price']
]
const LABEL_MAP = Object.fromEntries(LABEL_ENTRIES.map(([label, key]) => [label.toLowerCase(), key]))
const LABEL_RE = new RegExp(
  '(' + LABEL_ENTRIES.map(([label]) => label).sort((a, b) => b.length - a.length).join('|') + ')',
  'gi'
)

/**
 * 把「作者张三译者李四出版社XX出版社出品方YY……」这种连写的书目文字拆成字段。
 * 难点：值里可能自带标签词（如出版社名「浙江科学技术出版社」里的「出版社」）——
 * 处理办法是：某标签解析出的值为空、且上一个标签与它相同，就把这个标签词并回上一个值。
 */
function parseBookMeta(text) {
  const matches = []
  let m
  LABEL_RE.lastIndex = 0
  while ((m = LABEL_RE.exec(text)) !== null) {
    matches.push({
      key: LABEL_MAP[m[1].toLowerCase()],
      label: m[1],
      start: m.index,
      end: m.index + m[1].length
    })
  }
  const segments = []
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i]
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : text.length
    const value = text.slice(cur.end, nextStart).replace(/^[\s:：,，、\-—]+/, '').trim()
    segments.push({ ...cur, value })
  }
  const merged = []
  for (const seg of segments) {
    const prev = merged[merged.length - 1]
    if (!seg.value && prev && prev.key === seg.key) {
      prev.value += seg.label // 「浙江科学技术」+「出版社」
      continue
    }
    if (seg.value) merged.push({ ...seg })
  }
  const out = {}
  for (const seg of merged) if (!(seg.key in out)) out[seg.key] = seg.value
  return out
}

function applyPastedMeta() {
  const parsed = parseBookMeta(pasteText.value || '')
  const keys = Object.keys(parsed)
  if (!keys.length) {
    showToast('没识别到可填写的字段，请检查粘贴内容', 2500)
    return
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (key === 'pub_date') {
      form.pub_date = value
      const year = value.match(/(19|20)\d{2}/)
      if (year) form.year = Number(year[0])
    } else if (key === 'pages') {
      const n = Number(value.replace(/[^\d]/g, ''))
      if (n) form.pages = n
    } else if (key in form) {
      form[key] = value
    }
  }
  pasteResult.value = keys.length
  showToast(`已识别 ${keys.length} 项并填入下方，确认无误后点「保存」`, 3000)
}
const coverSrc = useCoverSrc(() => form.cover_url)

function formatSize(bytes) {
  const n = Number(bytes || 0)
  if (!n) return '未知大小'
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  return Math.max(1, Math.round(n / 1024)) + ' KB'
}

function persisted() {
  const tags = form.tagText.split(/[、,，]/).map((s) => s.trim()).filter(Boolean)
  const record = { ...form, tags }
  // 编辑必须推进 updated_at：服务端靠它判断谁更新，也能让其它设备增量同步到本次改动。
  record.updated_at = new Date().toISOString()
  if (!seriesTouched.value) {
    // 系列是共享字段：本地可能落后于服务端，没动过就别带上去覆盖别人归好的组。
    delete record.series
  } else {
    record.series = String(form.series || '').trim()
    record.seriesTouched = true
  }
  saveBook(record)
  return record
}

function save() {
  persisted()
  emit('close')
}

function startRead() {
  const record = persisted()
  emit('read', record)
}

/**
 * 下载电子书文件。
 * App 的 WebView 不支持 <a download>：点了只会把当前阅读页导航到文件地址，
 * 遇到 Content-Disposition: attachment 就卡住/白屏，看着像「下载了却打不开」。
 * 原生环境把地址交给系统浏览器（由它下载到「下载」目录），网页端仍走普通的 a[download]。
 */
function downloadFile() {
  if (!form.filename) return
  const url = api.downloadUrl(form.filename)
  const bridge = window.BookLibraryAndroid
  if (bridge && typeof bridge.openUrl === 'function') {
    bridge.openUrl(url)
    showToast('已交给系统浏览器下载', 2500)
    return
  }
  const a = document.createElement('a')
  a.href = url
  a.download = form.filename || ''
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

async function remove() {
  const ok = await askConfirm({
    title: '删除这本书',
    message: `确定删除《${form.title || '这本书'}》？书架和回收站里的记录都会移除。`,
    okText: '删除',
    danger: true
  })
  if (!ok) return
  deleteBook(form.id)
  emit('close')
}

/** 同步封面：服务端优先读 EPUB 内嵌，PDF/mobi 等按书名联网查 */
async function syncCover(force = false) {
  if (syncing.value) return
  syncing.value = true
  try {
    const res = await api.enrichBook(form.id, force)
    if (res && res.error) {
      showToast('同步失败：' + res.error, 3500)
      return
    }
    const book = res && res.book ? res.book : null
    const updated = (res && res.updated) || {}
    if (book) {
      // 服务端已写好，本地静默更新，避免同步时把旧封面推回去
      const local = { ...props.book, ...book, updated_at: book.updated_at || new Date().toISOString() }
      await saveBook(local, false)
      Object.assign(form, book)
      form.tagText = (book.tags || []).join('、')
    } else {
      Object.assign(form, updated)
    }
    emit('saved')
    const n = Object.keys(updated).length
    if (n) showToast(`已同步 ${n} 项信息`)
    else showToast((res && res.message) || '信息与现有记录一致')
  } catch (e) {
    showToast('同步失败：' + ((e && e.message) || '请确认书库服务可用'), 3500)
  } finally {
    syncing.value = false
  }
}
</script>

<template>
  <div class="detail">
    <div class="detail-header">
      <button class="icon-btn" @click="emit('close')" aria-label="返回" title="返回">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>
      <b class="detail-title">{{ form.type === 'ebook' ? '电子书详情' : '实体书详情' }}</b>
      <button class="icon-btn" @click="remove" aria-label="删除" title="删除" style="color: var(--danger)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="M19 6l-1 14H6L5 6" />
          <path d="M10 11v6M14 11v6" />
        </svg>
      </button>
    </div>

    <div class="detail-body">
      <div class="detail-cover-wrap">
        <img v-if="coverSrc" class="detail-cover" :src="coverSrc" alt="" />
        <button
          v-if="form.type === 'ebook' && form.filename"
          class="btn detail-sync-btn"
          :disabled="syncing"
          @click="syncCover(!!form.cover_url)"
        >
          {{ syncing ? '正在查找封面…' : form.cover_url ? '重新同步封面' : '同步封面' }}
        </button>
      </div>

      <div class="settings-card">
        <div class="type-row">
          <span class="type-chip">{{ form.type === 'ebook' ? '电子书' : '实体书' }}</span>
          <span class="muted">{{ form.type === 'ebook' ? '电子文件，可下载到本机' : '纸质藏书，记录 ISBN 与书目信息' }}</span>
        </div>

        <div v-if="form.type === 'ebook'" class="progress" style="margin: 4px 0 10px">
          <div class="progress-bar">
            <i :style="{ width: Math.min(100, Number(form.progress || 0)) + '%' }"></i>
          </div>
          <span class="progress-text" :class="{ done: Number(form.progress || 0) >= 99.5 }">
            {{ !form.progress ? '尚未开始阅读' : Number(form.progress) >= 99.5 ? '已读完' : Number(form.progress) < 1 ? '刚读到开头' : '读到 ' + Math.round(form.progress) + '%' }}
          </span>
        </div>

        <!-- 整段粘贴书目信息：一次填入下面所有字段 -->
        <div class="paste-meta">
          <label>整段粘贴书目信息</label>
          <textarea
            v-model="pasteText"
            rows="4"
            placeholder="把豆瓣/书页上连在一起的文字直接粘进来，例如：&#10;作者杰拉尔德·德雷尔译者赵学坤出版社浙江科学技术出版社出品方湛庐文化出版时间2024-4ISBN9787573911667页数1048装帧平装定价229.90元"
          ></textarea>
          <div class="paste-meta-bar">
            <span class="muted">{{ pasteResult ? `已填入 ${pasteResult} 项，请核对下方` : '点确认后自动拆进下方各栏' }}</span>
            <button class="btn sm" @click="applyPastedMeta">确认填入</button>
          </div>
        </div>

        <label>书名</label>
        <input v-model="form.title" />
        <label>作者</label>
        <input v-model="form.author" />
        <label>译者</label>
        <input v-model="form.translator" />
        <label>出版社</label>
        <input v-model="form.publisher" />
        <label>出品方</label>
        <input v-model="form.imprint" />
        <div class="row">
          <div style="flex: 1"><label>出版时间</label><input v-model="form.pub_date" placeholder="如 2024-4" /></div>
          <div style="flex: 1"><label>出版年</label><input v-model.number="form.year" type="number" /></div>
        </div>
        <label>ISBN</label>
        <input v-model="form.isbn" />
        <div class="row">
          <div style="flex: 1"><label>页数</label><input v-model.number="form.pages" type="number" /></div>
          <div style="flex: 1"><label>装帧</label><input v-model="form.binding" placeholder="如 平装" /></div>
        </div>
        <label>定价</label>
        <input v-model="form.price" placeholder="如 229.90元" />

        <template v-if="form.type === 'ebook'">
          <label>电子书文件</label>
          <div class="file-info">
            <span class="file-name">{{ form.filename || '未关联文件' }}</span>
            <span class="muted">{{ formatSize(form.filesize) }}</span>
          </div>
        </template>

        <label>阅读状态</label>
        <select v-model="form.status">
          <option value="">未标记</option><option>想读</option><option>在读</option><option>已读</option>
        </select>
        <label>系列 / 丛书</label>
        <input v-model="form.series" @input="seriesTouched = true" placeholder="同一套书填同一个名字，书架上会折叠成文件夹" />
        <label>标签（用顿号或逗号分隔）</label>
        <input v-model="form.tagText" />
        <label>备注</label>
        <textarea v-model="form.note" rows="4"></textarea>
      </div>

    </div>

    <div class="detail-footer">
      <button v-if="form.type === 'ebook' && form.filename" class="btn primary" @click="startRead">开始阅读</button>
      <button class="btn" @click="save">保存</button>
      <button v-if="form.type === 'ebook' && form.filename" class="btn" @click="downloadFile">下载</button>
    </div>
  </div>
</template>
