<script setup>
import { onBeforeUnmount, onMounted, ref, watch, nextTick } from 'vue'
// 兼容版要跑在 Android 6~10 的老 WebView（Chrome 83 等）上：
// pdfjs-dist 6.x 用了 Promise.withResolvers / Array.at / 私有字段等新语法和新 API，
// 老 WebView 直接报错，PDF 会一直打不开、白屏。这里固定用 2.16 的 legacy 构建（ES5+polyfill）。
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.js'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.js?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

const props = defineProps({
  buffer: { type: [ArrayBuffer, Object], required: true },
  settings: { type: Object, required: true },
  startPage: { type: Number, default: 0 },
  // 老记录/别的阅读器只留了百分比（没有页码位置）：按总页数换算成页码再定位
  startPct: { type: Number, default: 0 }
})
const emit = defineEmits(['progress', 'toggle', 'ready', 'error', 'next', 'prev'])

const scroller = ref(null)
const canvasHost = ref(null)
const total = ref(0)
const zoom = ref(1)
const current = ref(1)
const ready = ref(false)

let doc = null
let pages = [] // { el, canvas, ratio, rendered, task, viewportW }
let observer = null
let ro = null
let gen = 0
let scrollTimer = 0
let layoutWidth = 0

// 纸面底色统一走阅读器的 CSS 变量（--rd-bg），夜间三档才能和正文完全一致
function pad() {
  return Math.max(8, Math.min(props.settings.margin, 40))
}

function targetWidth() {
  const w = layoutWidth || (scroller.value ? scroller.value.clientWidth : 360)
  return Math.max(120, w - pad() * 2)
}

function scaleFor(ratio) {
  // 以“页面在 scale=1 时的宽度”为基准，避免把宽高比当成缩放因子
  const baseWidth = baseWidthPx || 612
  return (targetWidth() * zoom.value) / Math.max(1, baseWidth)
}

async function renderPage(item) {
  if (!doc || item.rendered || item.rendering) return
  item.rendering = true
  const myGen = gen
  try {
    const page = await doc.getPage(item.number)
    if (myGen !== gen) return
    const scale = scaleFor(item.ratio)
    const viewport = page.getViewport({ scale })
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    const canvas = item.canvas
    canvas.width = Math.floor(viewport.width * dpr)
    canvas.height = Math.floor(viewport.height * dpr)
    canvas.style.width = Math.floor(viewport.width) + 'px'
    canvas.style.height = Math.floor(viewport.height) + 'px'
    const ctx = canvas.getContext('2d', { alpha: false })
    ctx.save()
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    const task = page.render({ canvasContext: ctx, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null })
    item.task = task
    await task.promise
    if (myGen !== gen) return
    item.rendered = true
    item.el.style.height = Math.floor(viewport.height) + 'px'
  } catch (e) {
    if (e && e.name !== 'RenderingCancelledException') {
      item.failed = true
    }
  } finally {
    item.rendering = false
  }
}

function resetPages() {
  gen += 1
  if (observer) observer.disconnect()
  if (!canvasHost.value) return
  canvasHost.value.innerHTML = ''
  pages = []
  const ratio = baseRatio || 0.7071
  for (let i = 1; i <= total.value; i += 1) {
    const el = document.createElement('div')
    el.className = 'pdf-page'
    el.dataset.page = String(i)
    const canvas = document.createElement('canvas')
    el.appendChild(canvas)
    el.style.height = Math.floor(scaleFor(ratio) * (baseWidthPx || 612) * ratio) + 'px'
    canvasHost.value.appendChild(el)
    pages.push({ number: i, el, canvas, ratio, rendered: false, rendering: false })
  }
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const idx = Number(entry.target.dataset.page) - 1
        const item = pages[idx]
        if (item) renderPage(item)
        // 预热下一页
        const nxt = pages[idx + 1]
        if (nxt) renderPage(nxt)
      }
    },
    { root: scroller.value, rootMargin: '900px 0px' }
  )
  for (const item of pages) observer.observe(item.el)
}

let baseRatio = 0.7071
let baseWidthPx = 612

function onScroll() {
  if (!scroller.value || !pages.length) return
  const top = scroller.value.scrollTop
  const mid = top + scroller.value.clientHeight * 0.35
  let found = 1
  for (const item of pages) {
    const start = item.el.offsetTop
    if (start <= mid) found = item.number
    else break
  }
  if (found !== current.value) current.value = found
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    // 百分比按页码算（与进度条拖动 seek、初始进度同一公式），不按像素比例：
    // 像素比例受页面渲染高度影响，和页码换算出来的值对不上
    emitProgress(found)
  }, 120)
}

function scrollToPage(n, smooth = true) {
  const item = pages[n - 1]
  if (!item || !scroller.value) return
  scroller.value.scrollTo({ top: item.el.offsetTop - 4, behavior: smooth ? 'smooth' : 'auto' })
}

function onTap() {
  emit('toggle')
}

function scrollByView(dir, instant = false) {
  if (!scroller.value) return
  scroller.value.scrollBy({ top: dir * scroller.value.clientHeight * 0.92, behavior: instant ? 'auto' : 'smooth' })
}

/* 左右滑动翻页；纵向滚动交给原生，不去抢它的手势 */
let swipeX = 0
let swipeY = 0
let swiping = false

function onSwipeStart(e) {
  if (e.touches.length !== 1) return
  swipeX = e.touches[0].clientX
  swipeY = e.touches[0].clientY
  swiping = true
}

function onSwipeEnd(e) {
  if (!swiping) return
  swiping = false
  const t = e.changedTouches[0]
  const dx = t.clientX - swipeX
  const dy = t.clientY - swipeY
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
    emit(dx < 0 ? 'next' : 'prev')
  }
}

async function load() {
  try {
    // 中文 PDF 常用 CMap 和标准字体：必须给出地址，否则字形加载失败、页面可能一片空白
    let base = './'
    try {
      base = new URL('/pdfjs/', window.location.href).href
    } catch (e) { /* ignore */ }
    doc = await pdfjsLib.getDocument({
      data: props.buffer,
      isEvalSupported: false,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/'
    }).promise
    total.value = doc.numPages
    const p1 = await doc.getPage(1)
    const vp = p1.getViewport({ scale: 1 })
    baseRatio = vp.height / Math.max(1, vp.width)
    baseWidthPx = vp.width
    layoutWidth = scroller.value ? scroller.value.clientWidth : 360
    await nextTick()
    resetPages()
    ready.value = true
    if (props.startPage > 0 && props.startPage <= total.value) {
      current.value = props.startPage
      setTimeout(() => scrollToPage(props.startPage, false), 60)
    } else if (props.startPct > 0.005 && total.value > 1) {
      const page = Math.min(total.value, Math.max(1, Math.round(props.startPct * (total.value - 1)) + 1))
      current.value = page
      setTimeout(() => scrollToPage(page, false), 60)
    }
    emit('ready')
    emitProgress(current.value)
  } catch (e) {
    emit('error', e)
  }
}

function emitProgress(page) {
  const n = Math.max(1, total.value)
  const pct = n > 1 ? Math.min(1, Math.max(0, (page - 1) / (n - 1))) : 0
  emit('progress', { pct, page, total: total.value })
}

/** 退出/切后台前立刻上报当前页，别等滚动防抖 */
function flush() {
  clearTimeout(scrollTimer)
  if (total.value > 0) emitProgress(current.value)
}

function setZoom(next) {
  const v = Math.min(3, Math.max(0.6, next))
  if (Math.abs(v - zoom.value) < 0.01) return
  zoom.value = v
  const keep = current.value
  resetPages()
  setTimeout(() => scrollToPage(keep, false), 50)
}

onMounted(() => {
  load()
  if (scroller.value) {
    scroller.value.addEventListener('scroll', onScroll, { passive: true })
    ro = new ResizeObserver(() => {
      const w = scroller.value.clientWidth
      if (Math.abs(w - layoutWidth) > 2) {
        layoutWidth = w
        const keep = current.value
        resetPages()
        setTimeout(() => scrollToPage(keep, false), 50)
      }
    })
    ro.observe(scroller.value)
  }
})

watch(
  () => props.settings.margin,
  () => {
    if (!ready.value) return
    const keep = current.value
    layoutWidth = scroller.value ? scroller.value.clientWidth : layoutWidth
    resetPages()
    setTimeout(() => scrollToPage(keep, false), 50)
  }
)

onBeforeUnmount(() => {
  gen += 1
  clearTimeout(scrollTimer)
  if (observer) observer.disconnect()
  if (ro) ro.disconnect()
  if (scroller.value) scroller.value.removeEventListener('scroll', onScroll)
  for (const item of pages) {
    if (item.task) {
      try {
        item.task.cancel()
      } catch (e) {
        /* ignore */
      }
    }
  }
  if (doc) {
    try {
      doc.destroy()
    } catch (e) {
      /* ignore */
    }
  }
  doc = null
})

/** 给 AI 助手用：只取当前页的文字层 */
async function getChapterText() {
  if (!doc) return ''
  try {
    const page = await doc.getPage(current.value)
    const tc = await page.getTextContent()
    return tc.items
      .map((item) => item.str || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 20000)
  } catch (e) {
    return ''
  }
}

defineExpose({
  getChapterText,
  flush,
  next: (instant) => scrollByView(1, instant),
  prev: (instant) => scrollByView(-1, instant),
  scrollBy: scrollByView,
  seek: (pct) => {
    const n = Math.min(total.value, Math.max(1, Math.round(pct * (total.value - 1)) + 1))
    scrollToPage(n, true)
  },
  zoomIn: () => setZoom(zoom.value + 0.2),
  zoomOut: () => setZoom(zoom.value - 0.2),
  currentPage: () => current.value,
  totalPages: () => total.value
})
</script>

<template>
  <div
    ref="scroller"
    class="pdf-scroll"
    :style="{ background: 'var(--rd-bg)' }"
    @click="onTap"
    @touchstart.passive="onSwipeStart"
    @touchend="onSwipeEnd"
  >
    <div
      ref="canvasHost"
      class="pdf-pages"
      :style="{ padding: pad() + 'px' }"
    ></div>
    <div v-if="!ready" class="rd-loading">正在解析 PDF…</div>
  </div>
</template>
