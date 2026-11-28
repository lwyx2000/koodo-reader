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
    await rendition.display(props.startLoc || undefined)
    book.loaded.navigation
      .then((nav) => emit('toc', flattenToc(nav.toc)))
      .catch(() => emit('toc', []))
    if (host.value) {
      observer = new ResizeObserver(() => {
        if (rendition && host.value) {
          const r = host.value.getBoundingClientRect()
          rendition.resize(Math.max(1, r.width), Math.max(1, r.height))
        }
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

defineExpose({
  next: () => rendition && rendition.next(),
  prev: () => rendition && rendition.prev(),
  goTo: (href) => rendition && rendition.display(href),
  seek: (pct) => {
    if (!book) return
    try {
      if (book.locations && book.locations.length && book.locations.length()) {
        rendition.display(pct)
        return
      }
    } catch (e) {
      /* 回退到脊索引 */
    }
    const items = spineItems()
    if (!items.length) return
    const idx = Math.min(items.length - 1, Math.max(0, Math.round(pct * (items.length - 1))))
    if (items[idx]) rendition.display(items[idx].href)
  }
})
</script>

<template>
  <div ref="host" class="epub-host"></div>
</template>
