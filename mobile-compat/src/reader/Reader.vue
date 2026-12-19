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
const DEFAULT_SETTINGS = {
  fontSize: 18,
  lineHeight: 1.85,
  margin: 20,
  theme: 'paper',
  // 夜间正文亮度：标准 / 柔和 / 极暗，默认柔和（比之前那档米白暗一截）
  nightLevel: 'soft'
}
const nightLevels = [
  { key: 'normal', label: '标准' },
  { key: 'soft', label: '柔和' },
  { key: 'deep', label: '极暗' }
]

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')
    const appNight = document.documentElement.dataset.theme === 'night'
    // 没在阅读器里单独挑过底色就跟着 App 的日间/夜间走，夜里点开书不会突然一片白；
    // 只在阅读器设置里点过底色的，才一直用自己选的那个
    const theme = raw.themeTouched ? raw.theme || 'paper' : appNight ? 'night' : 'paper'
    return { ...DEFAULT_SETTINGS, ...raw, theme }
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

// AI 助手：直接复用 PC 设置页保存的那份配置
// 选词菜单：{ text, x, y }，x/y 是相对视口的位置
const selection = ref(null)

const ai = ref({ ready: false, hint: '正在读取 PC 端 AI 配置…' })
const aiQuestion = ref('')
const aiSelected = ref('')
const aiAnswer = ref('')
const aiBusy = ref(false)
const aiError = ref('')
const aiThread = ref([])
let aiController = null
const aiQuick = [
  { key: 'summary', label: '总结本章', prompt: '请用简洁的中文总结这段内容，分 3-5 点。' },
  { key: 'explain', label: '解释这段话', prompt: '请解释这段文字的含义和背景，尽量通俗。' },
  { key: 'vocab', label: '列出生词', prompt: '请列出这段文字中值得学习的词语，附简短释义。' },
  { key: 'translate', label: '翻译成中文', prompt: '请把这段文字完整翻译成中文，保留原有段落。' },
  { key: 'questions', label: '出思考题', prompt: '请根据这段内容出 3 道思考题，并给出参考思路。' }
]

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
      // PDF/漫画这类按页读的格式：位置就是页码（App 自己写的 {"pdfPage":N}）
      let page = Number(o.pdfPage)
      if (!isFinite(page) || page < 1) page = 0
      return { loc: href, pct, page }
    } catch (e) {
      return { loc: '', pct: null, page: 0 }
    }
  }
  if (/\.(x?html?|htm)$/i.test(s)) return { loc: s, pct: null }
  return { loc: '', pct: null }
}

const remote = parseLoc(props.book.progress_location)
// 位置以「最近一次阅读」为准：本机 localStorage 记录和服务端同步回来的记录比时间戳，
// 谁更新用谁的。以前无条件信本机记录：旧版本写坏的值（或别处读得更新）会一直压着新位置。
const remoteAt = Date.parse(props.book.progress_at || '') || 0
const savedAt = Number(saved.at) || 0
const savedHasPos = !!(saved.loc || saved.page || typeof saved.pct === 'number')
const useSaved = savedHasPos && (!remoteAt || savedAt >= remoteAt)
const startLoc = (useSaved ? saved.loc : remote.loc) || ''
const startPage = (useSaved ? saved.page : remote.page) || 0
const startPctRaw = useSaved ? saved.pct : (typeof remote.pct === 'number' ? remote.pct : saved.pct)
const startPct =
  typeof startPctRaw === 'number' && isFinite(startPctRaw)
    ? Math.min(1, Math.max(0, startPctRaw))
    : Math.min(1, Math.max(0, Number(props.book.progress || 0) / 100))

// 打开前先按上次存下的位置占住进度与页数显示，渲染器上报真实位置后再覆盖。
// 以前这里只靠 progressFloor 兜底，续读一旦落偏，进度条就会一直停在旧数字上。
progress.value = ignoreSavedLoc.value ? 0 : startPct
if (startPage > 0) pageInfo.value = { page: startPage, total: 0 }
const startPageEff = computed(() => (ignoreSavedLoc.value ? 0 : startPage))
const startPctEff = computed(() => (ignoreSavedLoc.value ? 0 : startPct))

const formatLabel = computed(() => FORMAT_TITLE[format.value] || '电子书')
const subtitle = computed(() => {
  if (loading.value) return statusText.value || '正在打开…'
  if (format.value === 'pdf' && pageInfo.value.total) return `${formatLabel.value} · ${pageInfo.value.page}/${pageInfo.value.total}`
  if (format.value === 'cbz' && pageInfo.value.total) return `${formatLabel.value} · ${pageInfo.value.page}/${pageInfo.value.total}`
  return formatLabel.value + (fromCache.value ? ' · 已存本机' : '')
})
const percentText = computed(() => {
  const p = progress.value * 100
  if (p <= 0) return '0%'
  if (p >= 100) return '100%'
  // 小数位让长书里的小幅滚动也能看出变化，不然一直停在同一个整数
  return (p < 10 ? p.toFixed(1) : Math.round(p)) + '%'
})

const themeOptions = [
  { key: 'paper', label: '纸白' },
  { key: 'eye', label: '护眼' },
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
  if (!p) return
  // 渲染器上报的就是当前真实位置，直接采信并落盘。
  // 以前有个「刚打开 900ms 内、或百分比低于上次记录就先丢掉」的守卫：
  // 续读落到更靠前的位置（或从目录重读）后，后面的进度一直被丢掉，
  // 进度条停在旧数字、退出时又把旧数字写回去，就是「才看到目录却显示 5.2%」。
  const hasPct = typeof p.pct === 'number' && isFinite(p.pct)
  if (hasPct) progress.value = Math.min(1, Math.max(0, p.pct))
  if (p.page) pageInfo.value = { page: p.page, total: p.total || pageInfo.value.total }
  else if (p.total) pageInfo.value = { page: pageInfo.value.page, total: p.total }
  if (p.loc) lastLoc = p.loc
  // 按页读的 PDF/漫画：把页码也当位置存下来，跨端/清缓存后才能回到那一页
  else if (p.page) lastLoc = JSON.stringify({ pdfPage: p.page })
  savePos()
  const payload = { loc: lastLoc || null }
  // 百分比还没算出来（EPUB 定位表生成中）就先不报百分比，只报位置；
  // 上层会沿用上一次的百分比，别把旧数字/0 写回去
  if (hasPct || p.page) payload.pct = progress.value
  emit('progress', payload)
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
  pageInfo.value = { page: 0, total: 0 }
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
    loading.value = false
  } catch (e) {
    loading.value = false
    // 不把异常的技术信息（英文报错、堆栈）直接显示出来，老设备上看起来像"日志"。
    // 只给一句 human-friendly 的话，细节留在控制台。
    if (import.meta.env.DEV && e) console.warn('[reader] open failed', e)
    error.value = '这本书暂时打不开'
    if (format.value === 'unsupported') {
      errorDetail.value = 'MOBI / AZW3 / AZW / CBR 需要专用阅读器。可以点下方「下载到本机」，再用系统里的阅读 App 打开。'
    } else {
      errorDetail.value = '请确认已连接局域网网关，或该文件仍然存在于服务器。'
    }
  }
}

const pageFading = ref(false)
let fadeTimer = 0
let fadeInTimer = 0

/**
 * 左右翻页只做淡入淡出，正文绝不参与位移：
 *   1. 主题底色淡入，把正文整页盖住（170ms，和 CSS 过渡对齐）；
 *   2. 盖严之后瞬时跳到目标位置（instant，禁止平滑滚动）；
 *   3. 盖着再停 60ms 让浏览器把新位置画完，然后淡出。
 * 中间这一步停顿很关键：跳完立刻淡出的话，碰上首帧还没排版完，
 * 眼睛会看到正文「滑了一下」。纵向连续滚动不经过这里。
 */
function turn(dir) {
  const target = format.value === 'epub' ? epubRef.value : format.value === 'pdf' ? pdfRef.value : format.value === 'cbz' ? cbzRef.value : scrollRef.value
  if (!target || pageFading.value) return
  // 翻页了，上一页的选词菜单不该继续挂在屏幕上
  if (selection.value) clearSelection()
  pageFading.value = true
  clearTimeout(fadeTimer)
  clearTimeout(fadeInTimer)
  fadeTimer = setTimeout(() => {
    if (dir > 0) target.next ? target.next(true) : target.scrollBy(1, true)
    else target.prev ? target.prev(true) : target.scrollBy(-1, true)
    fadeInTimer = setTimeout(() => {
      pageFading.value = false
    }, 60)
  }, 170)
}

function seek(pct) {
  const target = format.value === 'epub' ? epubRef.value : format.value === 'pdf' ? pdfRef.value : format.value === 'cbz' ? cbzRef.value : scrollRef.value
  if (target && target.seek) target.seek(pct)
  progress.value = pct
}

function goToc(item) {
  panel.value = ''
  chrome.value = false
  if (selection.value) clearSelection()
  if (epubRef.value) epubRef.value.goTo(item.href)
}

function onTapZone() {
  panel.value = ''
  if (selection.value) clearSelection()
  chrome.value = !chrome.value
}

/**
 * 打开目录 / AI / 设置时先收起选词菜单：菜单是 fixed + z-index 8，
 * 不收起会浮在抽屉和设置面板上面。
 */
function togglePanel(name) {
  if (panel.value === name) {
    panel.value = ''
    return
  }
  if (selection.value) clearSelection()
  panel.value = name
  if (name === 'ai') loadAiConfig()
}

async function loadAiConfig() {
  ai.value = { ready: false, hint: '正在读取 PC 端 AI 配置…' }
  try {
    const c = await api.aiConfig()
    const ok = !!c.enabled && !!c.model
    ai.value = {
      ready: ok,
      hint: ok
        ? `已连接 · ${c.model}${c.apiKeyMasked ? ' · ' + c.apiKeyMasked : ''}`
        : '电脑版还没填 AI 配置：先在电脑「我的 → 设置 → AI 服务」里保存接口、密钥和模型。'
    }
  } catch (e) {
    ai.value = {
      ready: false,
      hint: '连不上 AI 代理，请确认手机和电脑在同一局域网，且电脑版服务正在运行。'
    }
  }
}

function activeReader() {
  if (format.value === 'epub') return epubRef.value
  if (format.value === 'pdf') return pdfRef.value
  if (format.value === 'cbz') return cbzRef.value
  return scrollRef.value
}

/** 只把当前页/章的文字发给模型，绝不整本上传 */
async function getReaderContext(selected) {
  // 选词问 AI 时只发选中的那段，整章留着给普通问答，省 token 也更准
  if (selected) return String(selected).slice(0, 8000)
  const target = activeReader()
  let text = ''
  if (target && target.getChapterText) {
    try {
      text = await target.getChapterText()
    } catch (e) {
      text = ''
    }
  }
  if (!text && html.value) {
    try {
      const doc = new DOMParser().parseFromString(html.value, 'text/html')
      text = (doc.body.textContent || '').replace(/\s+/g, ' ').trim()
    } catch (e) {
      text = ''
    }
  }
  return String(text || '').slice(0, 8000)
}

async function askAI(question, passedSelected) {
  const q = String(question || aiQuestion.value || '').trim()
  if (!q || aiBusy.value) return
  aiQuestion.value = ''
  const selected = passedSelected || aiSelected.value || undefined
  aiError.value = ''
  if (!ai.value.ready) {
    await loadAiConfig()
    if (!ai.value.ready) {
      aiError.value = ai.value.hint
      return
    }
  }
  aiBusy.value = true
  aiAnswer.value = ''
  aiController = new AbortController()
  try {
    const context = await getReaderContext(selected)
    const meta = '《' + (props.book.title || '未命名') + '》' + (props.book.author ? ' · ' + props.book.author : '')
    const history = aiThread.value
      .slice(-2)
      .map((t) => '问：' + t.q + '\n答：' + String(t.a || '').slice(0, 500))
      .join('\n\n')
    const prompt = [
      '书名：' + meta,
      '当前进度：' + percentText.value,
      context ? '当前页/章正文：\n' + context : '（当前页没有可提取的文字，请只根据书名回答）',
      history ? '之前的问答：\n' + history : '',
      '读者的问题：' + q
    ]
      .filter(Boolean)
      .join('\n\n')
    const system =
      '你是阅读 App 里的中文读书助手。只依据提供的正文回答，不要编造书中没有的内容；回答简洁清楚，用短段落或分点。'
    await api.aiChat({
      prompt,
      system,
      signal: aiController.signal,
      onChunk: (s) => {
        aiAnswer.value += s
      }
    })
    aiThread.value.push({ q, a: aiAnswer.value })
    aiSelected.value = ''
    if (aiThread.value.length > 4) aiThread.value.shift()
  } catch (e) {
    aiError.value = e && e.name === 'AbortError' ? '已停止' : (e && e.message) || 'AI 请求失败'
  } finally {
    aiBusy.value = false
    aiController = null
  }
}

function clearSelection() {
  selection.value = null
  // 清掉 iframe / 正文里的高亮，菜单关掉后不留一块选中态
  try {
    const w = window.getSelection && window.getSelection()
    if (w && w.removeAllRanges) w.removeAllRanges()
  } catch (e) { /* ignore */ }
  Array.from(document.querySelectorAll('iframe')).forEach((f) => {
    try {
      const sw = f.contentWindow && f.contentWindow.getSelection && f.contentWindow.getSelection()
      if (sw && sw.removeAllRanges) sw.removeAllRanges()
    } catch (e) { /* ignore */ }
  })
}

function onSelect(sel) {
  selection.value = sel
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).catch(() => fallbackCopy(text))
  } else {
    fallbackCopy(text)
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  try {
    document.execCommand('copy')
  } catch (e) { /* ignore */ }
  document.body.removeChild(ta)
}

/** 翻译 / 问 AI 都借 AI 抽屉：翻译直接发问题，问 AI 先把选中的文字填进输入框 */
function askAboutSelection(mode) {
  const sel = selection.value
  if (!sel || !sel.text) return
  const text = sel.text
  clearSelection()
  panel.value = 'ai'
  loadAiConfig()
  if (mode === 'translate') {
    aiQuestion.value = ''
    askAI(aiQuick.find((q) => q.key === 'translate').prompt, text)
  } else {
    aiQuestion.value = '这段文字是什么意思？请结合上下文解释。'
    // 记住选中文字，发送时作为上下文；用户也可以改成自己的问题
    aiSelected.value = text
  }
}

function webSearch(text) {
  const url = 'https://www.bing.com/search?q=' + encodeURIComponent(text.slice(0, 200))
  try {
    window.open(url, '_blank', 'noopener')
  } catch (e) {
    location.href = url
  }
}

function onSelectionAction(kind) {
  const sel = selection.value
  if (!sel || !sel.text) return
  const text = sel.text
  if (kind === 'copy') {
    copyText(text)
    clearSelection()
  } else if (kind === 'search') {
    clearSelection()
    webSearch(text)
  } else {
    askAboutSelection(kind)
  }
}

function stopAI() {
  if (aiController) aiController.abort()
}

function clearAI() {
  if (aiController) aiController.abort()
  aiAnswer.value = ''
  aiQuestion.value = ''
  aiSelected.value = ''
  aiError.value = ''
  aiThread.value = []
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
  () => {
    clearAI()
    open()
  }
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
  clearTimeout(fadeTimer)
  clearTimeout(fadeInTimer)
  if (aiController) aiController.abort()
  persistPos()
  revokePages(pages.value)
})

/**
 * 退出/切后台前调用：让各渲染器把还在防抖里的最后位置立刻上报，
 * 并把本机位置记录同步落盘。App 的 closeReader 会先调它再保存进度。
 */
function flush() {
  for (const target of [epubRef.value, pdfRef.value, cbzRef.value]) {
    try {
      if (target && target.flush) target.flush()
    } catch (e) {
      /* 单个渲染器 flush 失败不影响其它 */
    }
  }
  clearTimeout(saveTimer)
  persistPos()
}

defineExpose({ flush })
</script>

<template>
  <div class="reader" :data-rd-theme="settings.theme" :data-night-level="settings.nightLevel">
    <!-- 护眼/夜间对 PDF 与漫画扫描页做像素级颜色映射（白底->淡绿/深底，墨线保留） -->
    <svg class="rd-filters" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <filter id="rd-eye-filter" color-interpolation-filters="sRGB">
          <feColorMatrix type="matrix" values="
            0.9137 0 0 0 0
            0 0.9412 0 0 0
            0 0 0.9059 0 0
            0 0 0 1 0" />
        </filter>
        <!-- 夜间三档：白底->各档深底、墨线->各档浅字，和正文配色精确一致（同 PC 版映射机制） -->
        <filter id="rd-night-normal-filter" color-interpolation-filters="sRGB">
          <feColorMatrix type="matrix" values="
            -0.7098 0 0 0 0.7882
            0 -0.6784 0 0 0.7490
            0 0 -0.6314 0 0.6902
            0 0 0 1 0" />
        </filter>
        <filter id="rd-night-soft-filter" color-interpolation-filters="sRGB">
          <feColorMatrix type="matrix" values="
            -0.6784 0 0 0 0.7098
            0 -0.6392 0 0 0.6667
            0 0 -0.5882 0 0.6118
            0 0 0 1 0" />
        </filter>
        <filter id="rd-night-deep-filter" color-interpolation-filters="sRGB">
          <feColorMatrix type="matrix" values="
            -0.6157 0 0 0 0.6157
            0 -0.5765 0 0 0.5765
            0 0 -0.5216 0 0.5216
            0 0 0 1 0" />
        </filter>
      </defs>
    </svg>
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
      <button v-if="toc.length" class="rd-icon" :class="{ on: panel === 'toc' }" @click="togglePanel('toc')" aria-label="目录">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
      </button>
      <button class="rd-icon" :class="{ on: panel === 'ai' }" @click="togglePanel('ai')" aria-label="AI 读书助手">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3l1.7 4.5L18 9l-4.3 1.5L12 15l-1.7-4.5L6 9l4.3-1.5L12 3z" />
          <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15z" />
        </svg>
      </button>
      <button class="rd-icon" :class="{ on: panel === 'settings' }" @click="togglePanel('settings')" aria-label="阅读设置">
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
        :start-pct="startPctEff"
        :book-key="book.id"
        @progress="onProgress"
        @toc="toc = $event"
        @toggle="onTapZone"
        @select="onSelect"
        @next="turn(1)"
        @prev="turn(-1)"
        @error="onReaderError"
      />

      <PdfReader
        v-else-if="format === 'pdf'"
        ref="pdfRef"
        :buffer="buffer"
        :settings="settings"
        :start-page="startPageEff"
        :start-pct="startPctEff"
        @progress="onProgress"
        @toggle="onTapZone"
        @select="onSelect"
        @next="turn(1)"
        @prev="turn(-1)"
        @error="onReaderError"
      />

      <CbzReader
        v-else-if="format === 'cbz'"
        ref="cbzRef"
        :pages="pages"
        :start-pct="startPctEff"
        @progress="onProgress"
        @toggle="onTapZone"
        @select="onSelect"
        @next="turn(1)"
        @prev="turn(-1)"
      />

      <ScrollReader
        v-else
        ref="scrollRef"
        :html="html"
        :settings="settings"
        :start-pct="startPctEff"
        @progress="onProgress"
        @toggle="onTapZone"
        @select="onSelect"
        @next="turn(1)"
        @prev="turn(-1)"
      />

      <div class="rd-page-veil" :class="{ on: pageFading }"></div>

      <!-- 选词菜单：贴在选中文字上方，ViewBox 内做边界收拢 -->
      <transition name="rd-fade">
        <div
          v-if="selection"
          class="rd-selection-menu"
          :style="{ left: selection.x + 'px', top: selection.y + 'px' }"
          @click.stop
        >
          <button @click="onSelectionAction('translate')">翻译</button>
          <button @click="onSelectionAction('ask')">问 AI</button>
          <button @click="onSelectionAction('copy')">复制</button>
          <button @click="onSelectionAction('search')">搜网页</button>
          <span class="rd-sel-arrow"></span>
        </div>
      </transition>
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
      <aside v-if="panel === 'ai'" class="rd-drawer rd-ai">
        <div class="rd-drawer-head">
          <b>AI 读书助手</b>
          <button class="rd-icon sm" @click="panel = ''" aria-label="关闭">×</button>
        </div>
        <p class="rd-ai-status" :class="{ on: ai.ready }">{{ ai.hint }}</p>
        <div class="rd-ai-quick">
          <button v-for="q in aiQuick" :key="q.key" :disabled="aiBusy" @click="askAI(q.prompt)">
            {{ q.label }}
          </button>
        </div>
        <div class="rd-ai-stream">
          <div v-if="!aiAnswer && !aiBusy && !aiError" class="rd-ai-empty">
            选一个快捷指令，或直接问关于这一页的问题。
          </div>
          <div v-else class="rd-ai-answer">{{ aiAnswer }}<span v-if="aiBusy" class="rd-ai-caret">▍</span></div>
          <p v-if="aiError" class="rd-ai-error">{{ aiError }}</p>
        </div>
        <div class="rd-ai-input">
          <textarea v-model="aiQuestion" rows="2" placeholder="问问这一页…" @keydown.enter.exact.prevent="askAI()"></textarea>
          <div class="rd-ai-actions">
            <button class="rd-btn ghost" :disabled="!aiBusy" @click="stopAI">停止</button>
            <button class="rd-btn primary" :disabled="aiBusy || !aiQuestion.trim()" @click="askAI()">发送</button>
            <button class="rd-btn ghost" @click="clearAI">清空</button>
          </div>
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
              @click="settings.theme = t.key; settings.themeTouched = true"
            >
              {{ t.label }}
            </button>
          </div>
        </div>

        <div v-if="settings.theme === 'night'" class="rd-row col">
          <span>夜间亮度</span>
          <div class="rd-themes">
            <button
              v-for="lv in nightLevels"
              :key="lv.key"
              :class="['rd-theme', 'rd-level', { on: settings.nightLevel === lv.key }]"
              @click="settings.nightLevel = lv.key"
            >
              {{ lv.label }}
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
