<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { api } from '../api'
import { loadBookFile } from './bookSource'
import {
  FORMAT_TITLE,
  buildCbzPages,
  buildDocxHtml,
  buildTextHtml,
  detectFormat,
  revokePages
} from './formats'
import EpubReader from './EpubReader.vue'
import ScrollReader from './ScrollReader.vue'
import CbzReader from './CbzReader.vue'
import './reader.css'

// PDF 依赖较重，只在真正打开 PDF 时加载
const PdfReader = defineAsyncComponent(() => import('./PdfReader.vue'))
const props = defineProps({ book: { type: Object, required: true } })
const emit = defineEmits(['close', 'progress'])

const SETTINGS_KEY = 'booklib.reader.settings'
const DEFAULT_SETTINGS = { fontSize: 18, lineHeight: 1.85, margin: 20, theme: 'paper' }

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    return { ...DEFAULT_SETTINGS, ...raw }
  } catch (e) {
    return { ...DEFAULT_SETTINGS }
  }
}

const settings = ref(loadSettings())
const format = ref(detectFormat(props.book.filename))
const buffer = ref(null)
const html = ref('')
const pages = ref([])
const toc = ref([])
const loading = ref(true)
const error = ref('')
const errorDetail = ref('')
const statusText = ref('')
const fromCache = ref(false)
const chrome = ref(true)
const panel = ref('')
const progress = ref(0)
const pageInfo = ref({ page: 0, total: 0 })
// 文件已读到本机、只是渲染失败，可以「从头打开」
const restartable = ref(false)

const epubRef = ref(null)
const pdfRef = ref(null)
const scrollRef = ref(null)
const cbzRef = ref(null)

// 定位失败重试时，忽略本机/服务端记录的位置，从头打开
const ignoreSavedLoc = ref(false)
const startLocEff = computed(() => (ignoreSavedLoc.value ? '' : startLoc))

const posKey = computed(() => 'booklib.reader.pos.' + props.book.id)
const saved = readPos()

/**
 * 解析服务端/本地存下来的阅读位置。
 * 老数据里是别的阅读器写的 JSON（{chapterHref, percentage…}），
 * 不能直接交给 epub.js，所以这里统一归一化成 { loc, pct }。
 */
function parseLoc(raw) {
  if (!raw) return { loc: '', pct: null }
  const s = String(raw).trim()
  if (!s) return { loc: '', pct: null }
  if (s.startsWith('epubcfi(')) return { loc: s, pct: null }
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s)
      let href = o.chapterHref || ''
      // 少数记录把 CFI 数组塞进 chapterHref，App 用不上
      if (typeof href !== 'string' || href.startsWith('[')) href = ''
      let pct = Number(o.percentage)
      if (!isFinite(pct)) pct = null
      else pct = pct > 1 ? Math.min(1, pct / 100) : Math.max(0, pct)
      return { loc: href, pct }
    } catch (e) {
      return { loc: '', pct: null }
    }
  }
  if (/\.(x?html?|htm)$/i.test(s)) return { loc: s, pct: null }
  return { loc: '', pct: null }
}

const remote = parseLoc(props.book.progress_location)
// 本机记录优先，其次用服务端同步回来的阅读位置（跨端续读）
const startLoc = saved.loc || remote.loc || ''
const startPage = saved.page || 0
const startPct =
  typeof saved.pct === 'number'
    ? saved.pct
    : typeof remote.pct === 'number'
      ? remote.pct
      : Math.min(1, Math.max(0, Number(props.book.progress || 0) / 100))

const formatLabel = computed(() => FORMAT_TITLE[format.value] || '电子书')
const subtitle = computed(() => {
  if (loading.value) return statusText.value || '正在打开…'
  if (format.value === 'pdf' && pageInfo.value.total) return `${formatLabel.value} · ${pageInfo.value.page}/${pageInfo.value.total}`
  if (format.value === 'cbz' && pageInfo.value.total) return `${formatLabel.value} · ${pageInfo.value.page}/${pageInfo.value.total}`
  return formatLabel.value + (fromCache.value ? ' · 已存本机' : '')
})
const percentText = computed(() => Math.round(progress.value * 100) + '%')

const themeOptions = [
  { key: 'paper', label: '纸白' },
  { key: 'sepia', label: '暖黄' },
  { key: 'night', label: '夜间' }
]

function readPos() {
  try {
    return JSON.parse(localStorage.getItem('booklib.reader.pos.' + props.book.id) || '{}') || {}
  } catch (e) {
    return {}
  }
}

let saveTimer = 0
let lastLoc = startLoc

function persistPos() {
  const payload = {
    pct: progress.value,
    page: pageInfo.value.page || undefined,
    loc: lastLoc || undefined,
    at: Date.now()
  }
  try {
    localStorage.setItem(posKey.value, JSON.stringify(payload))
  } catch (e) {
    /* ignore */
  }
}

function savePos() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persistPos, 400)
}

function onProgress(p) {
  if (typeof p.pct === 'number' && isFinite(p.pct)) progress.value = Math.min(1, Math.max(0, p.pct))
  if (p.page) pageInfo.value = { page: p.page, total: p.total || pageInfo.value.total }
  if (p.total) pageInfo.value = { page: p.page || pageInfo.value.page, total: p.total }
  if (p.loc) lastLoc = p.loc
  savePos()
  emit('progress', { pct: progress.value, loc: lastLoc || null })
}

/** 阅读器内部渲染失败：一定要露出来，不能留白屏 */
function onReaderError(e) {
  const msg = (e && e.message) || '渲染失败'
  loading.value = false
  // 文件已经读到本机了，能从头再试一次
  restartable.value = true
  error.value = /no section|not found|invalid/i.test(msg) ? '这本书没能打开到上次的位置' : '这本书渲染失败了'
  errorDetail.value = '可以先从头打开；还是不行就下载到本机，用系统里的阅读器看。'
}

/** 定位失败后从头重开：丢掉本机位置记录，服务端进度也一并忽略 */
function reopenFromStart() {
  try {
    localStorage.removeItem(posKey.value)
  } catch (e) {
    /* ignore */
  }
  ignoreSavedLoc.value = true
  lastLoc = ''
  progress.value = 0
  open()
}

async function open() {
  loading.value = true
  error.value = ''
  restartable.value = false
  try {
    if (format.value === 'unsupported') {
      throw new Error('暂不支持在 App 内阅读该格式')
    }
    const res = await loadBookFile(props.book.filename, (s) => {
      statusText.value = s === 'downloading' ? '正在下载到本机…' : s === 'cached' ? '正在从本机缓存打开…' : '正在打开…'
    })
    buffer.value = res.buffer
    fromCache.value = res.fromCache
    if (format.value === 'docx') html.value = await buildDocxHtml(res.buffer)
    else if (['txt', 'md', 'html', 'fb2'].includes(format.value)) html.value = await buildTextHtml(res.buffer, format.value)
    else if (format.value === 'cbz') pages.value = await buildCbzPages(res.buffer)
    progress.value = startPct
    loading.value = false
  } catch (e) {
    loading.value = false
    error.value = e && e.message ? e.message : '打开失败'
    if (format.value === 'unsupported') {
      errorDetail.value = 'MOBI / AZW3 / AZW / CBR 需要专用阅读器。可以点下方「下载到本机」，再用系统里的阅读 App 打开。'
    } else {
      errorDetail.value = '请确认已连接局域网网关，或该文件仍然存在于服务器。'
    }
  }
}

function turn(dir) {
  const target = format.value === 'epub' ? epubRef.value : format.value === 'pdf' ? pdfRef.value : format.value === 'cbz' ? cbzRef.value : scrollRef.value
  if (!target) return
  if (dir > 0) target.next ? target.next() : target.scrollBy(1)
  else target.prev ? target.prev() : target.scrollBy(-1)
}

function seek(pct) {
  const target = format.value === 'epub' ? epubRef.value : format.value === 'pdf' ? pdfRef.value : format.value === 'cbz' ? cbzRef.value : scrollRef.value
  if (target && target.seek) target.seek(pct)
  progress.value = pct
}

function goToc(item) {
  panel.value = ''
  chrome.value = false
  if (epubRef.value) epubRef.value.goTo(item.href)
}

function onTapZone() {
  panel.value = ''
  chrome.value = !chrome.value
}

function onKey(e) {
  if (e.key === 'Escape') {
    if (panel.value) panel.value = ''
    else emit('close')
    return
  }
  if (panel.value) return
  if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
    e.preventDefault()
    turn(1)
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault()
    turn(-1)
  }
}

watch(
  settings,
  (val) => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(val))
    } catch (e) {
      /* ignore */
    }
  },
  { deep: true }
)

watch(
  () => props.book.id,
  () => open()
)

onMounted(() => {
  open()
  window.addEventListener('keydown', onKey)
  document.body.style.overflow = 'hidden'
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
  clearTimeout(saveTimer)
  persistPos()
  revokePages(pages.value)
})
</script>

<template>
  <div class="reader" :data-rd-theme="settings.theme">
    <header class="rd-top" :class="{ hide: !chrome }">
      <button class="rd-icon" @click="emit('close')" aria-label="返回">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>
      <div class="rd-head">
        <b>{{ book.title || '未命名' }}</b>
        <span>{{ subtitle }}</span>
      </div>
      <button v-if="toc.length" class="rd-icon" :class="{ on: panel === 'toc' }" @click="panel = panel === 'toc' ? '' : 'toc'" aria-label="目录">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
      </button>
      <button class="rd-icon" :class="{ on: panel === 'settings' }" @click="panel = panel === 'settings' ? '' : 'settings'" aria-label="阅读设置">
        <span class="rd-aa">Aa</span>
      </button>
    </header>

    <div class="rd-body">
      <div v-if="loading" class="rd-loading">
        <div class="rd-spinner"></div>
        <p>{{ statusText || '正在打开…' }}</p>
        <p class="rd-dim">{{ book.filename }}</p>
      </div>

      <div v-else-if="error" class="rd-error">
        <div class="rd-error-icon">!</div>
        <h3>{{ error }}</h3>
        <p class="rd-dim">{{ errorDetail }}</p>
        <div class="rd-error-actions">
          <a class="rd-btn" :href="api.downloadUrl(book.filename)" download>下载到本机</a>
          <button v-if="restartable" class="rd-btn ghost" @click="reopenFromStart">从头打开</button>
          <button v-else class="rd-btn ghost" @click="open">重试</button>
        </div>
      </div>

      <EpubReader
        v-else-if="format === 'epub'"
        ref="epubRef"
        :buffer="buffer"
        :settings="settings"
        :start-loc="startLocEff"
        @progress="onProgress"
        @toc="toc = $event"
        @toggle="onTapZone"
        @next="turn(1)"
        @prev="turn(-1)"
        @error="onReaderError"
      />

      <PdfReader
        v-else-if="format === 'pdf'"
        ref="pdfRef"
        :buffer="buffer"
        :settings="settings"
        :start-page="startPage"
        @progress="onProgress"
        @toggle="onTapZone"
        @error="onReaderError"
      />

      <CbzReader
        v-else-if="format === 'cbz'"
        ref="cbzRef"
        :pages="pages"
        :start-pct="startPct"
        @progress="onProgress"
        @toggle="onTapZone"
      />

      <ScrollReader
        v-else
        ref="scrollRef"
        :html="html"
        :settings="settings"
        :start-pct="startPct"
        @progress="onProgress"
        @toggle="onTapZone"
      />
    </div>

    <transition name="rd-fade">
      <div v-if="chrome && !loading && !error" class="rd-bottom">
        <button class="rd-icon sm" @click="turn(-1)" aria-label="上一页">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div class="rd-slider">
          <input
            type="range"
            min="0"
            max="1000"
            :value="Math.round(progress * 1000)"
            @input="seek($event.target.value / 1000)"
            aria-label="阅读进度"
          />
          <span class="rd-pct">{{ percentText }}</span>
        </div>
        <button class="rd-icon sm" @click="turn(1)" aria-label="下一页">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </div>
    </transition>

    <div class="rd-progress-line"><i :style="{ width: Math.round(progress * 100) + '%' }"></i></div>

    <transition name="rd-slide">
      <aside v-if="panel === 'toc'" class="rd-drawer">
        <div class="rd-drawer-head">
          <b>目录</b>
          <button class="rd-icon sm" @click="panel = ''" aria-label="关闭">×</button>
        </div>
        <div class="rd-toc">
          <button
            v-for="(item, i) in toc"
            :key="i"
            class="rd-toc-item"
            :style="{ paddingLeft: 14 + item.depth * 14 + 'px' }"
            @click="goToc(item)"
          >
            {{ item.label }}
          </button>
        </div>
      </aside>
    </transition>

    <transition name="rd-slide">
      <aside v-if="panel === 'settings'" class="rd-sheet">
        <div class="rd-sheet-head">
          <b>阅读设置</b>
          <button class="rd-icon sm" @click="panel = ''" aria-label="关闭">×</button>
        </div>

        <div class="rd-row">
          <span>字号</span>
          <div class="rd-stepper">
            <button @click="settings.fontSize = Math.max(13, settings.fontSize - 1)">A−</button>
            <em>{{ settings.fontSize }}</em>
            <button @click="settings.fontSize = Math.min(30, settings.fontSize + 1)">A+</button>
          </div>
        </div>

        <div class="rd-row">
          <span>行距</span>
          <div class="rd-stepper">
            <button @click="settings.lineHeight = Math.max(1.3, Math.round((settings.lineHeight - 0.1) * 10) / 10)">−</button>
            <em>{{ settings.lineHeight.toFixed(1) }}</em>
            <button @click="settings.lineHeight = Math.min(2.6, Math.round((settings.lineHeight + 0.1) * 10) / 10)">+</button>
          </div>
        </div>

        <div class="rd-row">
          <span>页边距</span>
          <div class="rd-stepper">
            <button @click="settings.margin = Math.max(8, settings.margin - 4)">−</button>
            <em>{{ settings.margin }}</em>
            <button @click="settings.margin = Math.min(44, settings.margin + 4)">+</button>
          </div>
        </div>

        <div class="rd-row col">
          <span>背景</span>
          <div class="rd-themes">
            <button
              v-for="t in themeOptions"
              :key="t.key"
              :class="['rd-theme', 't-' + t.key, { on: settings.theme === t.key }]"
              @click="settings.theme = t.key"
            >
              {{ t.label }}
            </button>
          </div>
        </div>

        <div v-if="format === 'pdf'" class="rd-row">
          <span>缩放</span>
          <div class="rd-stepper">
            <button @click="pdfRef && pdfRef.zoomOut()">−</button>
            <em>缩放</em>
            <button @click="pdfRef && pdfRef.zoomIn()">+</button>
          </div>
        </div>

        <p class="rd-hint">设置会保存在本机；进度自动记录，下次打开从上次位置继续。</p>
      </aside>
    </transition>
  </div>
</template>
