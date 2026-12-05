<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  html: { type: String, default: '' },
  settings: { type: Object, required: true },
  startPct: { type: Number, default: 0 }
})
const emit = defineEmits(['progress', 'toggle', 'ready', 'next', 'prev', 'select'])

const scroller = ref(null)
let timer = 0
let restored = false
// 选词菜单浮在正文上，正文一滚就贴不住了，滚开就收起
let selOpen = false

function report() {
  const el = scroller.value
  if (!el) return
  const max = Math.max(1, el.scrollHeight - el.clientHeight)
  const pct = Math.min(1, Math.max(0, el.scrollTop / max))
  emit('progress', { pct })
}

function onScroll() {
  if (selOpen) {
    selOpen = false
    emit('select', null)
  }
  clearTimeout(timer)
  timer = setTimeout(report, 120)
}

function onTap(e) {
  const tag = (e.target && e.target.tagName) || ''
  if (tag === 'A') return
  // 选中文字时不要顺手把工具栏切出来
  const sel = window.getSelection && window.getSelection()
  if (sel && String(sel).trim()) return
  emit('toggle')
}

/* 选词：拖选/长按后把文字和位置交给父层弹菜单 */
let selTimer = 0
function onSelection() {
  clearTimeout(selTimer)
  selTimer = setTimeout(() => {
    const sel = window.getSelection && window.getSelection()
    const text = sel ? String(sel).trim() : ''
    if (!text) {
      selOpen = false
      emit('select', null)
      return
    }
    try {
      const range = sel.rangeCount ? sel.getRangeAt(0) : null
      if (!range || range.collapsed) return
      const r = range.getBoundingClientRect()
      if (!r.width && !r.height) return
      selOpen = true
      emit('select', {
        text: text.slice(0, 4000),
        x: Math.max(60, Math.min(r.left + r.width / 2, window.innerWidth - 60)),
        y: Math.max(56, r.top)
      })
    } catch (e) {
      selOpen = false
      emit('select', null)
    }
  }, 140)
}

/* 左右滑动翻页；纵向滚动是原生行为，不做拦截 */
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

onMounted(() => {
  const el = scroller.value
  if (el) el.addEventListener('scroll', onScroll, { passive: true })
  document.addEventListener('selectionchange', onSelection, { passive: true })
  if (props.startPct > 0) {
    setTimeout(() => {
      if (!el) return
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      el.scrollTop = max * props.startPct
      restored = true
      report()
    }, 80)
  }
  setTimeout(() => emit('ready'), 30)
})

watch(
  () => props.html,
  () => {
    if (!restored) return
    restored = false
  }
)

onBeforeUnmount(() => {
  clearTimeout(timer)
  clearTimeout(selTimer)
  document.removeEventListener('selectionchange', onSelection)
  if (scroller.value) scroller.value.removeEventListener('scroll', onScroll)
})

defineExpose({
  getChapterText: () =>
    scroller.value
      ? (scroller.value.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 20000)
      : '',
  scrollBy: (dir, instant = false) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: dir * scroller.value.clientHeight * 0.9, behavior: instant ? 'auto' : 'smooth' })
  },
  next: (instant) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: scroller.value.clientHeight * 0.9, behavior: instant ? 'auto' : 'smooth' })
  },
  prev: (instant) => {
    if (!scroller.value) return
    scroller.value.scrollBy({ top: -scroller.value.clientHeight * 0.9, behavior: instant ? 'auto' : 'smooth' })
  },
  seek: (pct) => {
    if (!scroller.value) return
    const max = Math.max(0, scroller.value.scrollHeight - scroller.value.clientHeight)
    scroller.value.scrollTo({ top: max * pct, behavior: 'auto' })
  },
  top: () => {
    if (scroller.value) scroller.value.scrollTop = 0
  }
})
</script>

<template>
  <div ref="scroller" class="text-scroll" @click="onTap" @touchstart.passive="onSwipeStart" @touchend="onSwipeEnd">
    <div
      class="text-page"
      :style="{
        fontSize: settings.fontSize + 'px',
        lineHeight: settings.lineHeight,
        padding: '18px ' + settings.margin + 'px 96px'
      }"
      v-html="html"
    ></div>
  </div>
</template>
