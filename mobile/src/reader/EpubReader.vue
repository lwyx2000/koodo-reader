<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ePub from 'epubjs'

const props = defineProps({
  buffer: { type: [ArrayBuffer, Object], required: true },
  settings: { type: Object, required: true },
  startLoc: { type: String, default: '' }
})
const emit = defineEmits(['progress', 'toc', 'toggle', 'ready', 'error', 'next', 'prev'])

const host = ref(null)
let book = null
let rendition = null
let observer = null
let destroyed = false

const THEME = {
  paper: { color: '#2f2a24', bg: '#f4efe4', link: '#9d5327' },
  sepia: { color: '#4a3b26', bg: '#efe2c9', link: '#8a5a12' },
  night: { color: '#d9d0c1', bg: '#14120f', link: '#d99a63' }
}

function themeRules() {
  const t = THEME[props.settings.theme] || THEME.paper
  return {
    html: { background: 'transparent' },
    body: {
      background: 'transparent',
      color: t.color,
      'font-family': '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Serif SC", serif',
      'line-height': String(props.settings.lineHeight),
      padding: '0 ' + props.settings.margin + 'px',
      'text-align': 'justify',
      'word-break': 'break-word',
      'overflow-wrap': 'break-word'
    },
    p: { margin: '0 0 0.85em' },
    'h1, h2, h3, h4': { 'line-height': '1.4', 'margin': '1.2em 0 0.6em' },
    img: { 'max-width': '100%', 'height': 'auto' },
    'a, a:visited': { color: t.link },
    blockquote: { margin: '1em 0', 'padding-left': '1em', 'border-left': '3px solid ' + t.link + '55', opacity: '0.9' },
    '::selection': { background: t.link + '33' }
  }
}

function applyTheme() {
  if (!rendition) return
  rendition.themes.register('cr', themeRules())
  rendition.themes.select('cr')
  rendition.themes.fontSize(props.settings.fontSize + 'px')
}

function flattenToc(items, depth = 0, out = []) {
  for (const it of items || []) {
    if (it.label) out.push({ label: it.label.trim(), href: it.href, depth })
    if (it.subitems && it.subitems.length) flattenToc(it.subitems, depth + 1, out)
  }
  return out
}

function bindTaps(contents) {
  let doc
  try {
    doc = contents.document
  } catch (e) {
    return
  }
  if (!doc || doc.__rdBound) return
  doc.__rdBound = true
  let x0 = 0
  let y0 = 0
  let moved = false
  doc.addEventListener(
    'touchstart',
    (e) => {
      const t = e.changedTouches[0]
      x0 = t.clientX
      y0 = t.clientY
      moved = false
    },
    { passive: true }
  )
  doc.addEventListener(
    'touchmove',
    () => {
      moved = true
    },
    { passive: true }
  )
  doc.addEventListener(
    'touchend',
    (e) => {
      if (!moved) return
      const t = e.changedTouches[0]
      const dx = t.clientX - x0
      const dy = t.clientY - y0
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) emit('next')
        else emit('prev')
      }
    },
    { passive: true }
  )
  doc.addEventListener('click', (e) => {
    const tag = (e.target && e.target.tagName) || ''
    if (tag === 'A') return
    const w = doc.documentElement.clientWidth || 1
    const x = e.clientX / w
    if (x < 0.28) emit('prev')
    else if (x > 0.72) emit('next')
    else emit('toggle')
  })
}

function spineItems() {
  return (book && book.spine && book.spine.spineItems) || []
}

function percentOf(loc) {
  if (!loc || !loc.start) return 0
  try {
    if (book && book.locations && book.locations.length && book.locations.length()) {
      const p = book.locations.percentageFromCfi(loc.start.cfi)
      if (typeof p === 'number' && isFinite(p)) return Math.min(1, Math.max(0, p))
    }
  } catch (e) {
    /* 没有 locations 时回退到脊索引 */
  }
  const items = spineItems()
  if (!items.length) return 0
  const idx = typeof loc.start.index === 'number' ? loc.start.index : 0
  return Math.min(1, Math.max(0, idx / Math.max(1, items.length - 1)))
}

function emitProgress(loc) {
  if (!loc || !loc.start) return
  emit('progress', { pct: percentOf(loc), loc: loc.start.cfi || '' })
}

/**
 * 校验起读位置：只接受 epub.js 认得的 CFI / href。
 * 注意两点：
 * 1. 传进来的可能是别的阅读器留下的 JSON 位置串，直接丢给 display() 会抛
 *    “No Section Found” 并白屏；
 * 2. 它们记的 href 常常带压缩包前缀（OEBPS/Text/a.xhtml），而 spine 里是
 *    相对 OPF 的路径（Text/a.xhtml），所以逐级去掉前缀再匹配。
 */
function resolveTarget(target) {
  if (!target || !book) return undefined
  const raw = String(target).trim()
  if (!raw) return undefined
  const candidates = []
  const push = (v) => {
    if (v && candidates.indexOf(v) === -1) candidates.push(v)
  }
  const noHash = raw.split('#')[0]
  push(raw)
  push(noHash)
  let s = noHash
  while (s.indexOf('/') > -1) {
    s = s.slice(s.indexOf('/') + 1)
    push(s)
  }
  for (const c of candidates) {
    try {
      if (book.spine.get(c)) return c
    } catch (e) {
      /* 换下一个候选 */
    }
  }
  return undefined
}

let lastBox = { w: 0, h: 0 }
let resizeTimer = 0

/**
 * 尺寸变化后重排。
 * 注意 epub.js 的 manager.resize() 会 clear() 掉所有 view 却不重绘，
 * 而且它内部记录的是整数尺寸，所以这里必须先取整再比较，
 * 否则每次小数抖动都会把正文清空成白屏。
 */
function applyResize() {
  if (!rendition || !host.value || destroyed) return
  const w = Math.round(host.value.clientWidth)
  const h = Math.round(host.value.clientHeight)
  if (w < 2 || h < 2) return
  if (w === lastBox.w && h === lastBox.h) return
  lastBox = { w, h }
  let cfi = ''
  try {
    const cur = rendition.currentLocation()
    cfi = (cur && cur.start && cur.start.cfi) || ''
  } catch (e) {
    /* ignore */
  }
  rendition.resize(w, h)
  if (rendition.manager && !rendition.manager.views.length) {
    try {
      rendition.display(cfi || undefined)
    } catch (e) {
      /* ignore */
    }
  }
}

onMounted(async () => {
  try {
    book = ePub(props.buffer)
    rendition = book.renderTo(host.value, {
      width: '100%',
      height: '100%',
      flow: 'paginated',
      spread: 'none',
      allowScriptedContent: false
    })
    applyTheme()
    rendition.hooks.content.register(bindTaps)
    rendition.on('relocated', emitProgress)
    // epub.js 渲染失败只发 displayerror，promise 既不 resolve 也不 reject，
    // 不接这个事件就会一直白屏
    rendition.on('displayerror', (err) => {
      emit('error', err instanceof Error ? err : new Error((err && err.message) || '章节渲染失败'))
    })
    // 等 spine 就绪再定位，否则章节查不到会从头开始，跨端续读就丢了
    // 加超时兜底：坏文件也不该一直转圈
    await Promise.race([book.ready.catch(() => {}), new Promise((r) => setTimeout(r, 8000))])
    const startTarget = resolveTarget(props.startLoc)
    try {
      await rendition.display(startTarget)
    } catch (e) {
      // 定位失败也要把书打开，从第一章开始，别停在白屏
      if (!startTarget) throw e
      await rendition.display()
    }
    book.loaded.navigation
      .then((nav) => emit('toc', flattenToc(nav.toc)))
      .catch(() => emit('toc', []))
    if (host.value) {
      lastBox = { w: Math.round(host.value.clientWidth), h: Math.round(host.value.clientHeight) }
      observer = new ResizeObserver(() => {
        clearTimeout(resizeTimer)
        resizeTimer = setTimeout(applyResize, 140)
      })
      observer.observe(host.value)
    }
    if (!destroyed) emit('ready')
    // 后台生成定位表，让百分比变准（不阻塞首屏）
    try {
      await book.ready
      if (destroyed) return
      await book.locations.generate(1400)
      if (destroyed) return
      const cur = rendition && rendition.currentLocation()
      if (cur) emitProgress(cur)
    } catch (e) {
      /* locations 失败不影响阅读，已回退到脊索引 */
    }
  } catch (e) {
    emit('error', e)
  }
})

watch(
  () => [props.settings.fontSize, props.settings.lineHeight, props.settings.margin, props.settings.theme],
  () => applyTheme()
)

onBeforeUnmount(() => {
  destroyed = true
  clearTimeout(resizeTimer)
  if (observer) observer.disconnect()
  try {
    rendition && rendition.destroy()
  } catch (e) {
    /* ignore */
  }
  try {
    book && book.destroy()
  } catch (e) {
    /* ignore */
  }
  rendition = null
  book = null
})

/** 给 AI 助手用：取当前排版的正文，不整本上传 */
function getChapterText() {
  if (!host.value) return ''
  const frames = Array.from(host.value.querySelectorAll('iframe'))
  const parts = frames
    .map((f) => {
      try {
        const body = f.contentDocument && f.contentDocument.body
        return ((body && (body.innerText || body.textContent)) || '').replace(/\s+/g, ' ').trim()
      } catch (e) {
        return ''
      }
    })
    .filter(Boolean)
  return Array.from(new Set(parts)).join('\n').slice(0, 20000)
}

defineExpose({
  getChapterText,
  next: () => rendition && rendition.next(),
  prev: () => rendition && rendition.prev(),
  goTo: (href) => {
    const target = resolveTarget(href)
    if (target && rendition) rendition.display(target)
  },
  seek: (pct) => {
    if (!book || !rendition) return
    const ratio = Math.min(1, Math.max(0, pct))
    try {
      if (book.locations && book.locations.length && book.locations.length()) {
        // 百分比要先换成 CFI；直接 display(0.5) 会被当成脊索引
        const cfi = book.locations.cfiFromPercentage(ratio)
        if (cfi) {
          rendition.display(cfi)
          return
        }
      }
    } catch (e) {
      /* 回退到脊索引 */
    }
    const items = spineItems()
    if (!items.length) return
    const idx = Math.min(items.length - 1, Math.max(0, Math.round(ratio * (items.length - 1))))
    if (items[idx]) rendition.display(items[idx].href)
  }
})
</script>

<template>
  <div ref="host" class="epub-host"></div>
</template>
